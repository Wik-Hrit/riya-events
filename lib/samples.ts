import { createHmac, randomUUID } from "node:crypto";

// Made-up events, signed the way the real senders sign them.
const CUSTOMERS = ["Ana Reyes", "Tom Okafor", "Mei Lin", "Jonas Berg", "Priya Nair", "Sam Whitlock", "Leila Haddad", "Omar Diaz", "Ruth Adeyemi", "Kaito Mori", "Elif Kaya", "Noah Fischer"];
const PRODUCTS = ["Linen apron", "Walnut spoon set", "Stoneware mug", "Beeswax candle", "Wool throw"];

function hmac(data: string, secret: string | undefined, encoding: "hex" | "base64") {
  return createHmac("sha256", secret ?? "").update(data).digest(encoding);
}

type Sample = { sender: string; body: string; headers: Record<string, string> };

// In every 10 events: 6 Stripe payments, 3 Shopify orders and 1 GitHub push.
export function makeSample(index: number): Sample {
  const id = `sample_${randomUUID()}`;
  const name = CUSTOMERS[index % CUSTOMERS.length];
  const email = `${name.toLowerCase().replace(" ", ".")}@example.com`;
  const amount = 1200 + ((index * 1370) % 9000);

  if (index % 10 === 9) {
    const body = JSON.stringify({ ref: "refs/heads/main", repository: { full_name: "riya/store" }, head_commit: { message: "Fix the basket total" } });
    return {
      sender: "github",
      body,
      headers: { "x-github-event": "push", "x-github-delivery": id, "x-hub-signature-256": `sha256=${hmac(body, process.env.GITHUB_SECRET, "hex")}` },
    };
  }

  if (index % 10 >= 6) {
    // One in ten is a very large order, because real events are not all tidy.
    const items = Array.from({ length: index % 10 === 8 ? 80 : 2 }, (_, i) => ({ title: PRODUCTS[i % PRODUCTS.length], quantity: 1 + (i % 3) }));
    const body = JSON.stringify({ name: `#${1000 + index}`, email, total_price: (amount / 100).toFixed(2), financial_status: "paid", line_items: items });
    return {
      sender: "shopify",
      body,
      headers: { "x-shopify-topic": "orders/updated", "x-shopify-webhook-id": id, "x-shopify-hmac-sha256": hmac(body, process.env.SHOPIFY_SECRET, "base64") },
    };
  }

  const body = JSON.stringify({ id, type: "payment_intent.succeeded", data: { object: { amount, currency: "usd", receipt_email: email } } });
  const time = Math.floor(Date.now() / 1000);
  return {
    sender: "stripe",
    body,
    headers: { "stripe-signature": `t=${time},v1=${hmac(`${time}.${body}`, process.env.STRIPE_SECRET, "hex")}` },
  };
}

// Sends samples through the same front door the real senders use. Returns how many were saved.
export async function sendSamples(count: number, site: string) {
  const answers = await Promise.allSettled(
    Array.from({ length: count }, async (_, index) => {
      const { sender, headers, body } = makeSample(index);
      const response = await fetch(`${site}/api/in/${sender}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      return response.ok;
    }),
  );
  return answers.filter((answer) => answer.status === "fulfilled" && answer.value).length;
}
