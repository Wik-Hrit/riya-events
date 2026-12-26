// Sends made-up Stripe payments, all at once.
// Usage: npm run send -- 100 https://your-site.vercel.app
import { createHmac, randomUUID } from "node:crypto";

const count = Number(process.argv[2] ?? 1);
const site = process.argv[3] ?? "http://localhost:3000";

async function sendPayment(number) {
  const body = JSON.stringify({
    id: `evt_${randomUUID()}`,
    type: "payment_intent.succeeded",
    data: { object: { amount: 4900, currency: "usd", receipt_email: `customer${number}@example.com` } },
  });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", process.env.STRIPE_SECRET).update(`${time}.${body}`).digest("hex");
  const response = await fetch(`${site}/api/in/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": `t=${time},v1=${signature}` },
    body,
  });
  return response.status;
}

const start = Date.now();
const results = await Promise.allSettled(Array.from({ length: count }, (_, i) => sendPayment(i + 1)));
const tally = {};
for (const result of results) {
  const answer = result.status === "fulfilled" ? result.value : "no answer";
  tally[answer] = (tally[answer] ?? 0) + 1;
}
console.log(`Sent ${count} in ${((Date.now() - start) / 1000).toFixed(1)}s. Answers:`, tally);
