import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { startTestDb } from "./test-db.ts";

const { sql, stop } = await startTestDb(5598);
const { customerStory, describeEvents, duration, getCustomerEvents, getEvent, getOutage, getReport, groupByCustomer, headline, matchCustomers, money, plainReason } = await import("./report.ts");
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
  assert.deepEqual(await matchCustomers("old@"), ["old@example.com"]); // Search goes back further.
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

test("search finds part of an email, and an exact email wins", async () => {
  await pay("ana@example.com", 5, 5);
  await pay("juana@example.com", 5, 5);
  assert.equal((await matchCustomers(" ANA@ ")).length, 2);
  assert.deepEqual(await matchCustomers("ana@example.com"), ["ana@example.com"]);
  assert.deepEqual(await matchCustomers("nobody@example.com"), []);
});

const story = async (email: string) => customerStory(email, await getCustomerEvents(email));

test("a customer's story starts with whether they paid, then whether the app got it", async () => {
  await outage(60, 40);
  await pay("ana@example.com", 59, 40, { failed: true });
  const once = await story("ana@example.com");
  assert.equal(once.title, "ana@example.com paid once, $49.00. The payment went through.");
  assert.deepEqual(once.apps, ["Your Store app got it 19 minutes late."]);

  await pay("ana@example.com", 10, 10);
  const twice = await story("ana@example.com");
  assert.equal(twice.title, "ana@example.com paid twice, $98.00 in total. Both payments went through.");
  assert.deepEqual(twice.apps, ["Your Store app got both events, 1 of them late."]);
  assert.deepEqual([twice.undelivered.length, twice.late.length, twice.onTime.length], [0, 1, 1]);
});

test("a customer's story never says the app got a payment that is still waiting or refused", async () => {
  await pay("ana@example.com", 1, null);
  assert.deepEqual((await story("ana@example.com")).apps, ["Your Store app hasn’t got it yet. We keep trying."]);
  await pay("tom@example.com", 60, null, { status: "needs_riya" });
  const tom = await story("tom@example.com");
  assert.deepEqual(tom.apps, ["Your Store app keeps refusing it."]);
  assert.equal(tom.undelivered.length, 1);
});

test("durations and money read naturally", () => {
  assert.deepEqual([0, 1, 45, 59.8, 60, 3570, 3600, 7500, 86400, 100000].map(duration), [
    "1 second", "1 second", "45 seconds", "1 minute", "1 minute", "1 hour", "1 hour", "2 hours 5 minutes", "1 day", "1 day 4 hours",
  ]);
  assert.equal(money("4900", "usd"), "$49.00");
  assert.equal(money("4900", "jpy"), "¥4,900");
  assert.equal(money("4900", "nonsense"), "4900 nonsense");
});

test("one outage tells its whole story", async () => {
  await outage(60, 40);
  await pay("ana@example.com", 59, 40, { failed: true });
  await pay("tom@example.com", 58, 40, { failed: true });
  await pay("later@example.com", 10, 10);
  await sql`insert into deliveries (event_id, app_id, status, created_at, delivered_at) select id, 'email', 'delivered', received_at, received_at from events`;
  const story = await getOutage("1");
  assert.equal(story!.outage.failed_tries, 2);
  assert.equal(story!.outage.answer_status, 500);
  assert.equal(describeEvents(story!.events), "2 payments");
  assert.deepEqual(story!.otherApps, [{ name: "Email app", on_time: 2 }]);
  assert.equal(await getOutage("999"), null);
});

test("one event shows what arrived and every try", async () => {
  await pay("ana@example.com", 5, null, { failed: true });
  const story = await getEvent("1");
  assert.equal(story!.event.customer, "ana@example.com");
  assert.equal(story!.deliveries[0].tries.length, 1);
  assert.equal(story!.deliveries[0].tries[0].answer_status, 500);
  assert.equal(await getEvent("999"), null);
});

test("during an outage the headline counts only customers waiting now, not everyone affected today", async () => {
  await outage(300, 290);
  for (const name of ["ana", "tom", "eva"]) await pay(`${name}@example.com`, 295, 290, { failed: true });
  await sql`update apps set down_since = ${ago(2)} where id = 'store'`;
  await outage(2, null);
  await pay("ana@example.com", 1, null);
  await pay("ana@example.com", 1, null);
  await pay("leo@example.com", 1, null);
  const data = await getReport();
  assert.equal(headline(data).detail, "3 deliveries waiting safely. We’ll send them as soon as it’s back. 2 customers are waiting.");
  assert.equal(groupByCustomer(data.late).length, 4); // The day's list still has everyone.

  await sql`update apps set down_since = ${ago(11)} where id = 'store'`;
  assert.match((await report()).detail, /2 customers are waiting\.$/);
});

test("a readable reason is shown in the app's own words, without the code or brackets", () => {
  const words = "said: “Unknown coupon WINTER25. Order not created.”";
  assert.equal(plainReason(422, '{"error":"Unknown coupon WINTER25. Order not created."}'), words);
  assert.equal(plainReason(422, '{"error":{"message":"Unknown coupon WINTER25. Order not created."}}'), words);
  assert.equal(plainReason(400, '{"error":"bad_request","message":"Unknown coupon WINTER25. Order not created."}'), words);
  assert.equal(plainReason(503, "Practice app is switched off."), "said: “Practice app is switched off.”");
});

test("without a readable reason, a general sentence is used", () => {
  assert.equal(plainReason(null, "fetch failed: connection refused"), "didn’t answer.");
  for (const answer of [null, "", "null", '{"error":"E_COUPON"}', '{"code":17}', '{"error":"Unknown cou', "<html><body>Bad gateway</body></html>", "word ".repeat(60)]) {
    assert.equal(plainReason(503, answer), "answered with an error.");
    assert.equal(plainReason(422, answer), "said something in this event is wrong.");
  }
});
