import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { describe, senders } from "./senders.ts";

const SECRET = "test-secret";
const body = Buffer.from('{"id":"evt_1","type":"payment_intent.succeeded","data":{"object":{"amount":4900,"currency":"usd","receipt_email":"Ana@Example.com"}}}');
const now = () => Math.floor(Date.now() / 1000);

function hmac(data: string | Buffer, encoding: "hex" | "base64" = "hex", secret = SECRET) {
  return createHmac("sha256", secret).update(data).digest(encoding);
}
function stripeHeaders(time: number, secret = SECRET) {
  return new Headers({ "stripe-signature": `t=${time},v1=${hmac(`${time}.${body}`, "hex", secret)}` });
}

test("Stripe: accepts a genuine event", () => {
  assert.equal(senders.stripe.isGenuine(body, stripeHeaders(now()), SECRET), true);
});

test("Stripe: refuses a wrong secret, a changed body, an old event and a missing signature", () => {
  assert.equal(senders.stripe.isGenuine(body, stripeHeaders(now(), "wrong"), SECRET), false);
  assert.equal(senders.stripe.isGenuine(Buffer.from("{}"), stripeHeaders(now()), SECRET), false);
  assert.equal(senders.stripe.isGenuine(body, stripeHeaders(now() - 600), SECRET), false);
  assert.equal(senders.stripe.isGenuine(body, new Headers(), SECRET), false);
});

test("Stripe: accepts either signature while a secret is being replaced", () => {
  const time = now();
  const header = `t=${time},v1=${hmac(`${time}.${body}`, "hex", "old")},v1=${hmac(`${time}.${body}`)}`;
  assert.equal(senders.stripe.isGenuine(body, new Headers({ "stripe-signature": header }), SECRET), true);
});

test("Shopify and GitHub: accept genuine events and refuse changed ones", () => {
  const shopify = new Headers({ "x-shopify-hmac-sha256": hmac(body, "base64") });
  assert.equal(senders.shopify.isGenuine(body, shopify, SECRET), true);
  assert.equal(senders.shopify.isGenuine(Buffer.from("{}"), shopify, SECRET), false);

  const github = new Headers({ "x-hub-signature-256": `sha256=${hmac(body)}` });
  assert.equal(senders.github.isGenuine(body, github, SECRET), true);
  assert.equal(senders.github.isGenuine(Buffer.from("{}"), github, SECRET), false);
});

test("reads the event id, type, customer and amount", () => {
  assert.deepEqual(describe(senders.stripe, body, new Headers()), {
    eventId: "evt_1",
    type: "payment_intent.succeeded",
    customer: "ana@example.com",
    amount: 4900,
    currency: "usd",
  });
});

test("an unreadable body still gets a stable id, so it can be saved once", () => {
  const broken = Buffer.from("not json");
  const first = describe(senders.stripe, broken, new Headers());
  assert.equal(first.type, "unknown");
  assert.equal(first.eventId, describe(senders.stripe, broken, new Headers()).eventId);
});
