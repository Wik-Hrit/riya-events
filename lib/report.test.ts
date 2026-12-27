import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { startTestDb } from "./test-db.ts";

const { sql, stop } = await startTestDb(5598);
const { duration, findCustomer, getReport, groupByCustomer, headline, money } = await import("./report.ts");
after(stop);

beforeEach(async () => {
  await sql`truncate events, deliveries, attempts, outages restart identity`;
  await sql`update apps set down_since = null`;
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

// Adds a payment. `delivered` is how many minutes ago the Store app got it, or null if it hasn't.
async function pay(customer: string, received: number, delivered: number | null, { status = "waiting", failed = false } = {}) {
  const [event] = await sql`
    insert into events (sender, sender_event_id, type, customer, amount, currency, headers, body, received_at)
    values ('stripe', gen_random_uuid()::text, 'payment_intent.succeeded', ${customer}, 4900, 'usd', '{}', '{}', ${ago(received)}) returning id`;
  const [delivery] = await sql`
    insert into deliveries (event_id, app_id, status, created_at, delivered_at)
    values (${event.id}, 'store', ${delivered === null ? status : "delivered"}, ${ago(received)}, ${delivered === null ? null : ago(delivered)}) returning id`;
  if (failed) await sql`
    insert into attempts (delivery_id, started_at, finished_at, answer_status) values (${delivery.id}, ${ago(received - 0.01)}, ${ago(received - 0.01)}, 500)`;
}
const outage = (start: number, end: number | null) =>
  sql`insert into outages (app_id, started_at, ended_at) values ('store', ${ago(start)}, ${end === null ? null : ago(end)})`;
const report = async () => headline(await getReport());

test("nothing yet, and a quiet day", async () => {
  assert.equal((await report()).title, "Nothing has arrived yet.");
  await pay("ana@example.com", 5, 5);
  assert.deepEqual(await report(), {
    tone: "calm",
    title: "Nothing needs you. Every event was delivered.",
    detail: "1 event in the last 24 hours, none held up by an outage.",
  });
});

test("one finished outage", async () => {
  await outage(60, 40);
  await pay("ana@example.com", 59, 40, { failed: true });
  await pay("ana@example.com", 58, 40);
  await pay("tom@example.com", 57, 40);
  await pay("early@example.com", 90, 90); // Before the outage.
  await pay("later@example.com", 10, 10); // After it.
  assert.deepEqual(await report(), {
    tone: "calm",
    title: "Your Store app was down for 20 minutes. Everything has now been delivered.",
    detail: "3 events arrived late. 2 customers affected.",
  });
});

test("several outages add up, and a customer hit twice counts once", async () => {
  for (const start of [600, 400, 200]) {
    await outage(start, start - 10);
    await pay("ana@example.com", start - 1, start - 10, { failed: true });
  }
  const result = await report();
  assert.equal(result.title, "Your Store app was down 3 times, 30 minutes in total. Everything has now been delivered.");
  assert.equal(result.detail, "3 events arrived late. 1 customer affected.");
});

test("an outage that ended more than 24 hours ago leaves a calm headline, but stays listed for 7 days", async () => {
  await outage(2 * 1440, 2 * 1440 - 20);
  await pay("ana@example.com", 2 * 1440 - 1, 2 * 1440 - 20, { failed: true });
  await outage(9 * 1440, 9 * 1440 - 20);
  await pay("old@example.com", 9 * 1440 - 1, 9 * 1440 - 20, { failed: true });
  const data = await getReport();
  assert.equal(headline(data).title, "Nothing needs you. Every event was delivered.");
  assert.equal(data.outages.length, 1);
  assert.deepEqual(groupByCustomer(data.late).map((customer) => customer.email), ["ana@example.com"]);
  assert.equal((await findCustomer("old@")).length, 1); // Search goes back further.
});

test("an outage that began days ago and is still going stays at the top, in red", async () => {
  await sql`update apps set down_since = ${ago(3 * 1440)} where id = 'store'`;
  await outage(3 * 1440, null);
  await pay("ana@example.com", 3 * 1440, null);
  const result = await report();
  assert.equal(result.tone, "needs-riya");
  assert.equal(result.title, "Your Store app has been down for 3 days. Please take a look.");
});

test("a short outage still going is not red", async () => {
  await sql`update apps set down_since = ${ago(2)} where id = 'store'`;
  await outage(2, null);
  await pay("ana@example.com", 1, null);
  const result = await report();
  assert.equal(result.tone, "waiting");
  assert.equal(result.title, "Your Store app is down. Nothing is lost.");
});

test("a payment the app keeps refusing is red, however old, and never called an outage or delivered", async () => {
  await outage(4000, 3990);
  await pay("ana@example.com", 4000, null, { status: "needs_riya", failed: true });
  const data = await getReport();
  assert.equal(headline(data).tone, "needs-riya");
  assert.equal(headline(data).title, "1 payment needs you. Your Store app keeps refusing it.");
  assert.equal(data.outages.length, 0);
});

test("never says everything was delivered while an old event is waiting", async () => {
  await outage(60, 40);
  await pay("tom@example.com", 59, 40, { failed: true });
  await pay("ana@example.com", 58, null);
  assert.equal((await report()).title, "Your Store app is catching up.");
});

test("a refused payment and a down app are both mentioned", async () => {
  await pay("ana@example.com", 30, null, { status: "needs_riya" });
  await sql`update apps set down_since = ${ago(2)} where id = 'email'`;
  const result = await report();
  assert.equal(result.title, "1 payment needs you. Your Store app keeps refusing it.");
  assert.match(result.detail, /^Your Email app is also down, and 0 deliveries waiting safely\./);
});

test("several payments from one customer are added up", async () => {
  await outage(60, 40);
  for (let i = 0; i < 3; i++) await pay("ana@example.com", 59 - i, 40, { failed: true });
  const [ana] = groupByCustomer((await getReport()).late);
  assert.equal(ana.what, "3 payments, $147.00 in total");
});

test("customers still waiting come first", async () => {
  await outage(60, 40);
  await pay("done@example.com", 59, 40, { failed: true });
  await pay("waiting@example.com", 45, null);
  const [first, second] = groupByCustomer((await getReport()).late);
  assert.equal(first.email, "waiting@example.com");
  assert.equal(second.what, "Paid $49.00");
  assert.equal(duration(second.lateSeconds), "19 minutes");
});

test("search finds part of an email and says if the app was down", async () => {
  await outage(60, 40);
  await pay("ana.reyes@example.com", 59, 40, { failed: true });
  const [found] = await findCustomer(" Reyes ");
  assert.equal(found.was_down, true);
  assert.equal((await findCustomer("nobody@example.com")).length, 0);
});

test("durations and money read naturally", () => {
  assert.deepEqual([0, 1, 45, 59.8, 60, 3570, 3600, 7500, 86400, 100000].map(duration), [
    "1 second", "1 second", "45 seconds", "1 minute", "1 minute", "1 hour", "1 hour", "2 hours 5 minutes", "1 day", "1 day 4 hours",
  ]);
  assert.equal(money("4900", "usd"), "$49.00");
  assert.equal(money("4900", "jpy"), "¥4,900");
  assert.equal(money("4900", "nonsense"), "4900 nonsense");
});
