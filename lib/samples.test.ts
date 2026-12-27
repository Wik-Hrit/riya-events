import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSamples } from "./samples.ts";
import { describe, senders } from "./senders.ts";

for (const name of ["STRIPE", "SHOPIFY", "GITHUB"]) process.env[`${name}_SECRET`] = `${name} test secret`;

function read(count: number) {
  return makeSamples(count).map((sample) => {
    const sender = senders[sample.sender];
    const headers = new Headers(sample.headers);
    const body = Buffer.from(sample.body);
    assert.equal(sender.isGenuine(body, headers, sender.secret()!), true);
    return describe(sender, body, headers);
  });
}

test("every sample passes the same checks as a real event", () => {
  assert.equal(read(10).length, 10);
  const types = new Set(read(300).map((fact) => fact.type));
  assert.deepEqual([...types].sort(), ["orders/updated", "payment_intent.payment_failed", "payment_intent.succeeded", "push"]);
  assert.equal(read(1)[0].type, "payment_intent.succeeded");
});

test("100 samples look like a real shop: nobody pays twice, and amounts vary", () => {
  const payments = read(100).filter((fact) => fact.amount !== null);
  assert.equal(new Set(payments.map((payment) => payment.customer)).size, payments.length);
  assert.ok(new Set(payments.map((payment) => payment.amount)).size > payments.length / 2);
});
