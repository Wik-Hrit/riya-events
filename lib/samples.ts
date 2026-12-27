import { createHmac, randomInt, randomUUID } from "node:crypto";

// Made-up shoppers and orders, signed the way the real senders sign them.
const FIRST_NAMES = ["Ana", "Tom", "Mei", "Jonas", "Priya", "Sam", "Leila", "Omar", "Ruth", "Kaito", "Elif", "Noah", "Ingrid", "Mateo", "Zanele", "Hugo", "Farah", "Callum", "Yuki", "Bianca", "Dev", "Astrid", "Kofi", "Marta", "Ravi", "Nina", "Tariq", "Chloe", "Pavel", "Aisha", "Luca", "Wren"];
const LAST_NAMES = ["Reyes", "Okafor", "Lin", "Berg", "Nair", "Whitlock", "Haddad", "Diaz", "Adeyemi", "Mori", "Kaya", "Fischer", "Solberg", "Vargas", "Dlamini", "Laurent", "Rahimi", "Murray", "Tanaka", "Rossi", "Kapoor", "Nilsson", "Mensah", "Kowalska", "Iyer", "Petrov", "Aziz", "Bennett", "Novak", "Siddiqui", "Ferrari", "Hale"];
const PRODUCTS = [
  { title: "Linen apron", price: 3800 },
  { title: "Walnut spoon set", price: 2450 },
  { title: "Stoneware mug", price: 1800 },
  { title: "Beeswax candle", price: 1295 },
  { title: "Wool throw", price: 8900 },
  { title: "Cast iron pan", price: 6475 },
  { title: "Olive wood board", price: 4250 },
  { title: "Cotton napkins", price: 2199 },
  { title: "Glass carafe", price: 3150 },
];
const COMMITS = ["Fix the basket total", "Speed up the product page", "Update delivery prices", "Show stock on mobile"];

// The practice Store app can be told to refuse payments that use this coupon.
export const BROKEN_COUPON = "WINTER25";

type Sample = { sender: string; body: string; headers: Record<string, string> };
type Purchase = { email: string; items: { title: string; price: number; quantity: number }[]; total: number };

// A purchase sends two events, as in a real shop: Stripe's payment, then Shopify's order.
// Every tenth event is a GitHub push.
export function makeSamples(count: number): Sample[] {
  const samples: Sample[] = [];
  const shoppers = new Set<string>();
  while (samples.length < count) {
    if (samples.length % 10 === 9) {
      samples.push(push());
      continue;
    }
    const purchase = makePurchase(shoppers);
    samples.push(payment(purchase));
    if (samples.length < count && samples.length % 10 !== 9) samples.push(order(purchase));
  }
  return samples;
}

function makePurchase(shoppers: Set<string>): Purchase {
  let email: string;
  do email = `${pick(FIRST_NAMES)}.${pick(LAST_NAMES)}@example.com`.toLowerCase();
  while (shoppers.has(email)); // Nobody buys twice in one go.
  shoppers.add(email);

  // About one order in 25 is a big one, because real events are not all small and tidy.
  const lines = randomInt(25) === 0 ? 40 : randomInt(1, 4);
  const items = Array.from({ length: lines }, () => ({ ...pick(PRODUCTS), quantity: randomInt(1, 3) }));
  return { email, items, total: items.reduce((sum, item) => sum + item.price * item.quantity, 0) };
}

function payment({ email, total }: Purchase, coupon?: string): Sample {
  const body = JSON.stringify({ id: sampleId(), type: "payment_intent.succeeded", data: { object: { amount: total, currency: "usd", receipt_email: email, metadata: { coupon } } } });
  const time = Math.floor(Date.now() / 1000);
  return { sender: "stripe", body, headers: { "stripe-signature": `t=${time},v1=${hmac(`${time}.${body}`, process.env.STRIPE_SECRET, "hex")}` } };
}

function order({ email, items, total }: Purchase): Sample {
  const line_items = items.map(({ title, price, quantity }) => ({ title, quantity, price: (price / 100).toFixed(2) }));
  const body = JSON.stringify({ name: `#${randomInt(10_000, 99_999)}`, email, total_price: (total / 100).toFixed(2), financial_status: "paid", line_items });
  return {
    sender: "shopify",
    body,
    headers: { "x-shopify-topic": "orders/updated", "x-shopify-webhook-id": sampleId(), "x-shopify-hmac-sha256": hmac(body, process.env.SHOPIFY_SECRET, "base64") },
  };
}

function push(): Sample {
  const body = JSON.stringify({ ref: "refs/heads/main", repository: { full_name: "riya/store" }, head_commit: { message: pick(COMMITS) } });
  return {
    sender: "github",
    body,
    headers: { "x-github-event": "push", "x-github-delivery": sampleId(), "x-hub-signature-256": `sha256=${hmac(body, process.env.GITHUB_SECRET, "hex")}` },
  };
}

// Sends samples through the same front door the real senders use. Returns how many were saved.
export function sendSamples(count: number, site: string) {
  return sendAll(makeSamples(count), site);
}

export function sendBrokenPayment(site: string) {
  return sendAll([payment(makePurchase(new Set()), BROKEN_COUPON)], site);
}

async function sendAll(samples: Sample[], site: string) {
  const answers = await Promise.allSettled(
    samples.map(async ({ sender, headers, body }) => {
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

function sampleId() {
  return `sample_${randomUUID()}`;
}
function pick<Item>(items: Item[]) {
  return items[randomInt(items.length)];
}
function hmac(data: string, secret: string | undefined, encoding: "hex" | "base64") {
  return createHmac("sha256", secret ?? "").update(data).digest(encoding);
}
