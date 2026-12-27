import { randomUUID } from "node:crypto";
import { sql } from "./db.ts";
import { signDelivery } from "./signing.ts";

const BATCH_SIZE = 5;
const TIMEOUT_MS = 10_000;
const WORK_FOR_MS = 40_000;
// How long an event waits after its 1st, 2nd, 3rd... failure. The last gap repeats for ever,
// so we never give up on an event.
const RETRY_GAPS_SECONDS = [5, 10, 20, 120, 600, 1800, 3600];
// If an app refuses one event this many times while accepting others, Riya needs to look.
const REFUSALS_BEFORE_RIYA = 3;
const SIGNATURE_HEADERS = /signature|hmac/;

type App = { id: string; url: string; secret: string; is_down: boolean; is_resting: boolean };
type Delivery = {
  id: string;
  event_id: string;
  attempt_id: string;
  tries: number;
  headers: Record<string, string>;
  body: string;
  // Above 0 if the app has accepted something else since this event first failed.
  // Then the event is the problem, not the app.
  refusals: number;
};

// Sends whatever is waiting. Each app runs on its own, so none can hold up another.
export async function runWorker() {
  const stopAt = Date.now() + WORK_FOR_MS;
  const apps = await sql<{ id: string }>`select id from apps`;
  const results = await Promise.allSettled(apps.map((app) => sendToApp(app.id, stopAt)));
  for (const result of results) {
    if (result.status === "rejected") console.error("The worker stopped early:", result.reason);
  }
}

async function sendToApp(appId: string, stopAt: number) {
  const turn = randomUUID();
  const taken = await sql`
    update apps set turn = ${turn}, turn_ends_at = now() + interval '30 seconds'
    where id = ${appId} and (turn_ends_at is null or turn_ends_at < now())
    returning id`;
  if (taken.length === 0) return; // Another worker is already sending to this app.

  try {
    // Batches follow each other with no pause until nothing is ready.
    while (Date.now() < stopAt && (await sendBatch(appId, turn)));
  } finally {
    await sql`update apps set turn_ends_at = null where id = ${appId} and turn = ${turn}`;
  }
}

// Returns false when there is nothing to send right now.
async function sendBatch(appId: string, turn: string) {
  const [app] = await sql<App>`
    update apps set turn_ends_at = now() + interval '30 seconds'
    where id = ${appId} and turn = ${turn}
    returning id, url, secret, down_since is not null as is_down,
      down_since is not null and next_test_at > now() as is_resting`;
  if (!app || app.is_resting) return false;

  const batch = await startBatch(app);
  if (batch.length === 0) return false;

  const accepted = await Promise.all(batch.map((delivery) => send(app, delivery)));

  // Known broken events failing again say nothing about the app, unless a whole batch fails.
  if (accepted.includes(true)) {
    await markWorking(app);
  } else if (app.is_down || batch.some((delivery) => delivery.refusals === 0) || batch.length === BATCH_SIZE) {
    await markDown(app);
  }
  return true;
}

// Picks the next events and records that we are about to try them.
// If the app looks down we send one test event: the one tried longest ago. That way
// each test uses a different event, and a broken event can't block the rest.
function startBatch(app: App) {
  return sql<Delivery>`
    with picked as (
      select id, last_tried_at from deliveries
      where app_id = ${app.id} and status <> 'delivered' and (${app.is_down}::boolean or next_try_at <= now())
      order by case when ${app.is_down}::boolean then last_tried_at end nulls first, next_try_at, id
      limit ${app.is_down ? 1 : BATCH_SIZE}
    ), started as (
      update deliveries set tries = tries + 1, last_tried_at = now(),
        refusals = refusals + case when refusals > 0 or apps.last_success_at > picked.last_tried_at then 1 else 0 end
      from picked, apps where deliveries.id = picked.id and apps.id = app_id
      returning deliveries.id, event_id, tries, refusals
    ), logged as (
      insert into attempts (delivery_id) select id from started returning id, delivery_id
    )
    select started.id, event_id, logged.id as attempt_id, tries, refusals, headers, body
    from started
    join logged on logged.delivery_id = started.id
    join events on events.id = started.event_id`;
}

async function send(app: App, delivery: Delivery) {
  const { accepted, status, answer } = await post(app, delivery);
  const gap = RETRY_GAPS_SECONDS[Math.min(delivery.tries, RETRY_GAPS_SECONDS.length) - 1];

  await sql`
    with logged as (
      update attempts set finished_at = now(), answer_status = ${status}::int, answer = ${answer}::text
      where id = ${delivery.attempt_id}
    )
    update deliveries set
      status = case
        when ${accepted}::boolean then 'delivered'
        when ${delivery.refusals >= REFUSALS_BEFORE_RIYA}::boolean then 'needs_riya'
        else status end,
      delivered_at = case when ${accepted}::boolean then now() end,
      next_try_at = now() + ${gap}::int * interval '1 second'
    where id = ${delivery.id}`;
  return accepted;
}

export async function post(app: Pick<App, "url" | "secret">, delivery: Pick<Delivery, "event_id" | "headers" | "body">) {
  const id = `event_${delivery.event_id}`; // The same on every try, so apps can spot repeats.
  const time = String(Math.floor(Date.now() / 1000));
  const original = Object.entries(delivery.headers).filter(([key]) => !SIGNATURE_HEADERS.test(key));
  try {
    const response = await fetch(new URL(app.url, siteUrl()), {
      method: "POST",
      headers: {
        ...Object.fromEntries(original),
        "webhook-id": id,
        "webhook-timestamp": time,
        "webhook-signature": signDelivery(id, time, delivery.body, app.secret),
      },
      body: delivery.body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await response.text()).slice(0, 2000).replaceAll("\0", "");
    return { accepted: response.ok, status: response.status, answer };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { accepted: false, status: null, answer: timedOut ? "No answer within 10 seconds." : "Could not connect." };
  }
}

// The app accepted something. If it was down, everything waiting can go now.
async function markWorking(app: App) {
  await sql`
    with working as (
      update apps set last_success_at = now(), down_since = null, next_test_at = null where id = ${app.id}
    ), outage_over as (
      update outages set ended_at = now() where app_id = ${app.id} and ended_at is null
    )
    update deliveries set next_try_at = now()
    where ${app.is_down}::boolean and app_id = ${app.id} and status <> 'delivered'`;
}

// Test again in about 5 seconds, or 30 once it has been down for an hour.
// 4 seconds, not 5, so the 5-second alarm never arrives just too early.
async function markDown(app: App) {
  // The outage began when we sent the batch that failed, not when the answers came back.
  await sql`
    with outage as (
      insert into outages (app_id, started_at)
      select ${app.id}, max(last_tried_at) from deliveries where app_id = ${app.id}
      on conflict (app_id) where ended_at is null do nothing
    )
    update apps set
      down_since = coalesce(down_since, now()),
      next_test_at = now() + case when down_since < now() - interval '1 hour' then interval '29 seconds' else interval '4 seconds' end
    where id = ${app.id}`;
}

// The practice apps live on this site, so their addresses are just paths.
export function siteUrl() {
  const live = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return live ? `https://${live}` : `http://localhost:${process.env.PORT ?? 3000}`;
}
