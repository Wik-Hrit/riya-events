import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, beforeEach, test } from "node:test";
import { startTestDb } from "./test-db.ts";

// These tests use a real temporary Postgres and real web servers.
const { sql, stop } = await startTestDb(5599);
const { runWorker } = await import("./worker.ts");
const { sendDeliveredAgain, sendMissingAgain } = await import("./resend.ts");

// A pretend app. `answer` decides the status for each event body.
function pretendApp() {
  const app = { received: [] as string[], ids: [] as string[], answer: async (_body: string) => 200 };
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    app.received.push(body);
    app.ids.push(String(request.headers["webhook-id"]));
    response.writeHead(await app.answer(body)).end("answer");
  });
  return Object.assign(app, { server });
}
let store = pretendApp();
let email = pretendApp();

beforeEach(async () => {
  for (const app of [store, email]) app.server.close();
  store = pretendApp();
  email = pretendApp();
  await sql`truncate events, deliveries, attempts, outages, alerts restart identity`;
  await sql`update apps set last_success_at = null, down_since = null, next_test_at = null, turn_ends_at = null`;
  for (const [id, app] of [["store", store], ["email", email]] as const) {
    await new Promise<void>((ready) => app.server.listen(0, "127.0.0.1", ready));
    await sql`update apps set url = ${`http://127.0.0.1:${(app.server.address() as AddressInfo).port}/`} where id = ${id}`;
  }
});

after(async () => {
  for (const app of [store, email]) app.server.close();
  await stop();
});

async function addEvents(...bodies: string[]) {
  for (const body of bodies) {
    await sql`
      with event as (
        insert into events (sender, sender_event_id, type, headers, body)
        values ('stripe', ${body}, 'test', '{}', ${body}) returning id
      )
      insert into deliveries (event_id, app_id) select event.id, apps.id from event cross join apps`;
  }
}
const numbered = (count: number) => Array.from({ length: count }, (_, i) => `event ${i + 1}`);

async function count(app: string, status: string) {
  const [row] = await sql`select count(*)::int as count from deliveries where app_id = ${app} and status = ${status}`;
  return row.count;
}
// Skips the wait between tests of a down app.
const nextTestIsDue = () => sql`update apps set next_test_at = now()`;

test("sends every event to both apps", async () => {
  await addEvents(...numbered(12));
  await runWorker();
  assert.equal(await count("store", "delivered"), 12);
  assert.equal(await count("email", "delivered"), 12);
});

test("a down app keeps its events, and the other app still gets everything", async () => {
  store.answer = async () => 500;
  await addEvents(...numbered(12));
  await runWorker();
  assert.equal(await count("store", "waiting"), 12);
  assert.equal(await count("email", "delivered"), 12);
});

test("a slow app does not delay the other", async () => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  store.answer = async () => (await held, 200);
  await addEvents(...numbered(12));
  const working = runWorker();
  while ((await count("email", "delivered")) < 12) await new Promise((next) => setTimeout(next, 20));
  assert.equal(await count("store", "delivered"), 0);
  release();
  await working;
  assert.equal(await count("store", "delivered"), 12);
});

test("while an app is down, each test uses a different event", async () => {
  store.answer = async () => 500;
  await addEvents(...numbered(12));
  await runWorker(); // Sends the first batch of 5, then sees the app is down.
  store.received.length = 0;
  for (let i = 0; i < 12; i++) {
    await nextTestIsDue();
    await runWorker();
  }
  assert.equal(store.received.length, 12);
  assert.equal(new Set(store.received).size, 12);
});

test("a broken event cannot block the rest when the app comes back", async () => {
  store.answer = async () => 500;
  await addEvents("broken", ...numbered(9));
  await runWorker();

  // The app is back, but it can never accept the broken event. Make that one next in line.
  store.answer = async (body) => (body === "broken" ? 500 : 200);
  await sql`update deliveries set last_tried_at = now() - case when event_id = 1 then interval '1 hour' else interval '1 minute' end`;
  store.received.length = 0;
  await nextTestIsDue();
  await runWorker();
  assert.deepEqual(store.received, ["broken"]);

  await nextTestIsDue();
  await runWorker();
  assert.equal(await count("store", "delivered"), 9);
  assert.equal(await count("store", "waiting"), 1);
  const [app] = await sql`select down_since from apps where id = 'store'`;
  assert.equal(app.down_since, null);
});

test("a broken event retries alone, does not make the app look down, and ends up needing Riya", async () => {
  store.answer = async (body) => (body === "broken" ? 500 : 200);
  await addEvents("broken", "fine");
  await runWorker();
  for (let tries = 2; tries <= 4; tries++) {
    assert.equal(await count("store", "waiting"), 1);
    await sql`update deliveries set next_try_at = now() where status = 'waiting'`;
    await runWorker();
  }
  const [app] = await sql`select down_since from apps where id = 'store'`;
  assert.equal(app.down_since, null);
  assert.equal(await count("store", "needs_riya"), 1);

  // Once Riya fixes her app, it goes through by itself.
  store.answer = async () => 200;
  await sql`update deliveries set next_try_at = now() where status = 'needs_riya'`;
  await runWorker();
  assert.equal(await count("store", "delivered"), 2);
});

test("one success releases everything in the same run", async () => {
  store.answer = async () => 500;
  await addEvents(...numbered(100));
  await runWorker();
  store.answer = async () => 200;
  await nextTestIsDue();
  await runWorker();
  assert.equal(await count("store", "delivered"), 100);
});

test("many workers at once never send an event twice", async () => {
  await addEvents(...numbered(30));
  await Promise.all(Array.from({ length: 10 }, () => runWorker()));
  assert.equal(store.received.length, 30);
  assert.equal(new Set(store.received).size, 30);
});

test("work cut off by a crash is sent again with the same id", async () => {
  await addEvents("one");
  // What the database looks like if a worker dies halfway through a delivery.
  await sql`update deliveries set tries = 1, last_tried_at = now() where app_id = 'store'`;
  await sql`update apps set turn = gen_random_uuid(), turn_ends_at = now() + interval '30 seconds' where id = 'store'`;
  await runWorker();
  assert.equal(await count("store", "waiting"), 1); // Its turn has not run out yet.
  await sql`update apps set turn_ends_at = now() - interval '1 second' where id = 'store'`;
  await runWorker();
  assert.equal(await count("store", "delivered"), 1);
  assert.deepEqual(store.ids, ["event_1"]);
});

test("records what came back from each try", async () => {
  store.answer = async () => 418;
  await addEvents("one");
  await runWorker();
  const [attempt] = await sql`
    select answer_status, answer, finished_at from attempts join deliveries on deliveries.id = delivery_id
    where app_id = 'store'`;
  assert.equal(attempt.answer_status, 418);
  assert.equal(attempt.answer, "answer");
  assert.ok(attempt.finished_at);
});

test("remembers when an app went down and came back, as one outage", async () => {
  store.answer = async () => 500;
  await addEvents(...numbered(3));
  await runWorker();
  await nextTestIsDue();
  await runWorker();
  const open = await sql`select app_id, ended_at from outages`;
  assert.deepEqual(open, [{ app_id: "store", ended_at: null }]);

  store.answer = async () => 200;
  await nextTestIsDue();
  await runWorker();
  const [closed] = await sql`select ended_at > started_at as ok, count(*) over ()::int as total from outages`;
  assert.deepEqual(closed, { ok: true, total: 1 });
});

test("an app that comes back and drops again looks down, and its events are not blamed", async () => {
  store.answer = async () => 500;
  await addEvents(...numbered(20));
  await runWorker();
  // Back for the test event and one batch, then down again.
  let accepts = 6;
  store.answer = async () => (accepts-- > 0 ? 200 : 500);
  await nextTestIsDue();
  await runWorker();
  assert.equal(await count("store", "delivered"), 6);
  assert.equal(await count("store", "needs_riya"), 0);
  const [app] = await sql`select down_since from apps where id = 'store'`;
  assert.ok(app.down_since);
});

test("sending 100 events again never repeats the delivered ones, even if pressed twice", async () => {
  // One outage held up 100 events. 88 were delivered and the app refused 12.
  const refused = numbered(12);
  await addEvents(...numbered(100));
  await runWorker();
  await sql`update deliveries set status = 'needs_riya', delivered_at = null, next_try_at = now() + interval '1 hour' where app_id = 'store' and event_id <= 12`;
  await sql`insert into outages (app_id, started_at, ended_at) values ('store', now() - interval '1 hour', now())`;

  store.received.length = 0;
  const [{ id }] = await sql`select id from outages where app_id = 'store' limit 1`;
  const [message] = await Promise.all([sendMissingAgain({ outageId: id }), sendMissingAgain({ outageId: id })]);
  assert.equal(message, "Sending 12 deliveries again. 88 skipped, because they were already delivered.");
  await Promise.all([runWorker(), runWorker()]);
  assert.deepEqual([...store.received].sort(), refused.sort());
  assert.equal(await sendMissingAgain({ outageId: id }), "Nothing to send. 100 skipped, because they were already delivered.");
});

test("a delivered event sent again by hand goes once, with the same id, even on a double tap", async () => {
  await addEvents("one");
  await runWorker();
  await sql`update deliveries set last_tried_at = now() - interval '1 minute'`;
  const [{ id }] = await sql`select id from deliveries where app_id = 'store'`;
  await Promise.all([sendDeliveredAgain(id), sendDeliveredAgain(id)]);
  assert.deepEqual(store.ids, ["event_1", "event_1"]);
  assert.equal(await count("store", "delivered"), 1);
});

// A pretend Discord that remembers its messages.
async function pretendDiscord(status = 204) {
  const discord = pretendApp();
  discord.answer = async () => status;
  await new Promise<void>((ready) => discord.server.listen(0, "127.0.0.1", ready));
  process.env.DISCORD_WEBHOOK_URL = `http://127.0.0.1:${(discord.server.address() as AddressInfo).port}/`;
  return discord;
}
const refuse = () => sql`update deliveries set status = 'needs_riya', delivered_at = null, next_try_at = now() + interval '1 hour' where app_id = 'store'`;

test("each problem sends one Discord message, however many workers and events there are", async (t) => {
  const discord = await pretendDiscord();
  t.after(() => discord.server.close());
  await addEvents("one", "two");
  await runWorker();
  assert.equal(discord.received.length, 0);

  await refuse();
  await sql`update attempts set answer_status = 422, answer = '{"error":"Unknown coupon WINTER25."}'`;
  await Promise.all(Array.from({ length: 5 }, () => runWorker()));
  await runWorker();
  assert.equal(discord.received.length, 1);
  assert.match(JSON.parse(discord.received[0]).content, /Store app keeps refusing 2 events/);
  assert.match(JSON.parse(discord.received[0]).content, /On the last try, it said: “Unknown coupon WINTER25.”/);
  assert.doesNotMatch(JSON.parse(discord.received[0]).content, /422|[{}]/);

  // Fixed, then broken again: that is a new problem.
  await sql`update deliveries set status = 'delivered'`;
  await runWorker();
  await refuse();
  await runWorker();
  assert.equal(discord.received.length, 2);
});

test("an app down for 10 minutes sends one message, a shorter outage none", async (t) => {
  const discord = await pretendDiscord();
  t.after(() => discord.server.close());
  store.answer = async () => 500;
  await addEvents("one");
  await runWorker();
  assert.equal(discord.received.length, 0);
  await sql`update apps set down_since = now() - interval '11 minutes' where id = 'store'`;
  await runWorker();
  await runWorker();
  assert.equal(discord.received.length, 1);
});

test("a message Discord refuses is tried again, and the hourly limit holds", async (t) => {
  const discord = await pretendDiscord(500);
  t.after(() => discord.server.close());
  await addEvents("one");
  await runWorker();
  await refuse();
  await runWorker();
  assert.equal((await sql`select error from alerts`)[0].error, "Discord didn’t accept the message.");

  discord.answer = async () => 204;
  await sql`update alerts set claimed_at = now() - interval '2 minutes'`;
  await runWorker();
  assert.equal(discord.received.length, 2);
  assert.ok((await sql`select sent_at from alerts`)[0].sent_at);

  await sql`update alerts set resolved_at = now()`;
  await sql`insert into alerts (app_id, kind, resolved_at, sent_at) select 'store', 'refused', now(), now() from generate_series(1, 5)`;
  await runWorker();
  assert.equal(discord.received.length, 2);
  assert.equal((await sql`select held_back from alerts order by id desc limit 1`)[0].held_back, true);
});
