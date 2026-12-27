import { createHash, createHmac } from "node:crypto";
import { isSame } from "./signing.ts";

// Each sender signs, names and numbers its events differently.
// To support a new one, add an entry to `senders` below.
type Sender = {
  secret: () => string | undefined;
  isGenuine: (body: Buffer, headers: Headers, secret: string) => boolean;
  eventId: (json: any, headers: Headers) => string | null | undefined;
  type: (json: any, headers: Headers) => string | null | undefined;
  customer: (json: any) => string | null | undefined;
  payment?: (json: any) => { amount?: number; currency?: string } | null;
};

const STRIPE_MAX_AGE_SECONDS = 5 * 60;

export const senders: Record<string, Sender> = {
  stripe: {
    secret: () => process.env.STRIPE_SECRET,
    isGenuine: (body, headers, secret) => {
      const parts = (headers.get("stripe-signature") ?? "").split(",").map((part) => part.trim().split("="));
      const time = parts.find(([key]) => key === "t")?.[1] ?? "";
      const age = Math.abs(Date.now() / 1000 - Number(time));
      if (!time || !(age <= STRIPE_MAX_AGE_SECONDS)) return false;

      const expected = sign(Buffer.concat([Buffer.from(`${time}.`), body]), secret, "hex");
      // Stripe sends two signatures while a secret is being replaced.
      return parts.some(([key, value]) => key === "v1" && isSame(value ?? "", expected));
    },
    eventId: (json) => json?.id,
    type: (json) => json?.type,
    customer: (json) => {
      const object = json?.data?.object;
      return (
        object?.receipt_email ?? object?.customer_details?.email ?? object?.billing_details?.email ?? object?.customer_email ??
        object?.last_payment_error?.payment_method?.billing_details?.email
      );
    },
    // Stripe sends several events per payment. We count only this one, so no payment counts twice.
    payment: (json) => (json?.type === "payment_intent.succeeded" ? json.data?.object : null),
  },

  shopify: {
    secret: () => process.env.SHOPIFY_SECRET,
    isGenuine: (body, headers, secret) =>
      isSame(headers.get("x-shopify-hmac-sha256") ?? "", sign(body, secret, "base64")),
    eventId: (_json, headers) => headers.get("x-shopify-webhook-id"),
    type: (_json, headers) => headers.get("x-shopify-topic"),
    customer: (json) => json?.email ?? json?.customer?.email,
  },

  github: {
    secret: () => process.env.GITHUB_SECRET,
    isGenuine: (body, headers, secret) =>
      isSame(headers.get("x-hub-signature-256") ?? "", `sha256=${sign(body, secret, "hex")}`),
    eventId: (_json, headers) => headers.get("x-github-delivery"),
    type: (_json, headers) => headers.get("x-github-event"),
    customer: () => null,
  },
};

// Pulls out the few facts we search and sort by. The full body is saved as well,
// so an event we can't read is still kept.
export function describe(sender: Sender, body: Buffer, headers: Headers) {
  let json: unknown = null;
  try {
    json = JSON.parse(body.toString("utf8"));
  } catch {}

  const payment = sender.payment?.(json);

  return {
    eventId: String(sender.eventId(json, headers) || createHash("sha256").update(body).digest("hex")),
    type: String(sender.type(json, headers) || "unknown"),
    customer: sender.customer(json)?.toString().toLowerCase() ?? null,
    amount: Number.isSafeInteger(payment?.amount) ? payment!.amount! : null,
    currency: payment?.currency?.toString().toLowerCase() ?? null,
  };
}

function sign(data: Buffer, secret: string, encoding: "hex" | "base64") {
  return createHmac("sha256", secret).update(data).digest(encoding);
}
