import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSample } from "./samples.ts";
import { describe, senders } from "./senders.ts";

test("every kind of sample passes the same checks as a real event", () => {
  for (const name of ["STRIPE", "SHOPIFY", "GITHUB"]) process.env[`${name}_SECRET`] = `${name} test secret`;
  const seen = new Set<string>();
  for (let index = 0; index < 10; index++) {
    const sample = makeSample(index);
    const sender = senders[sample.sender];
    const headers = new Headers(sample.headers);
    const body = Buffer.from(sample.body);
    assert.equal(sender.isGenuine(body, headers, sender.secret()!), true);
    const facts = describe(sender, body, headers);
    assert.match(facts.eventId, /^sample_/);
    assert.equal(facts.customer !== null, sample.sender !== "github");
    seen.add(facts.type);
  }
  assert.deepEqual([...seen].sort(), ["orders/updated", "payment_intent.succeeded", "push"]);
});
