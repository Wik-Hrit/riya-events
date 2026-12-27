import { sql } from "./db.ts";

// Everything the morning report says is worked out here. The page only displays it.

export type Outage = { id: string; app: string; started_at: Date; ended_at: Date | null; seconds: number; is_recent: boolean };
export type LateDelivery = {
  event_id: string;
  app: string;
  type: string;
  customer: string | null;
  amount: string | null;
  currency: string | null;
  status: string;
  received_at: Date;
  delivered_at: Date | null;
};
export type StuckEvent = { event_id: string; app: string; type: string; customer: string | null; amount: string | null; currency: string | null; tries: number; answer_status: number | null; answer: string | null };
type AppState = { name: string; down_seconds: number | null; undelivered: number; oldest_seconds: number | null; answer_status: number | null; answer: string | null };
export type Report = { recentEvents: number; everEvents: boolean; apps: AppState[]; stuck: StuckEvent[]; outages: Outage[]; late: LateDelivery[] };

export const DOWN_TOO_LONG_SECONDS = 10 * 60;
// New events are normally delivered within a second or two. Older ones mean an app is behind.
const BEHIND_AFTER_SECONDS = 30;

export async function getReport(): Promise<Report> {
  const [events] = await sql<{ recent: number; ever: boolean }>`
    select count(*)::int as recent, exists (select 1 from events) as ever
    from events where received_at > now() - interval '1 day'`;

  const apps = await sql<AppState>`
    select name, extract(epoch from now() - down_since)::float as down_seconds, waiting.*, last_try.*
    from apps
    cross join lateral (
      select count(*)::int as undelivered, extract(epoch from now() - min(created_at))::float as oldest_seconds
      from deliveries where app_id = apps.id and status = 'waiting'
    ) waiting
    left join lateral (
      select answer_status, answer from attempts join deliveries on deliveries.id = delivery_id
      where apps.down_since is not null and app_id = apps.id and finished_at is not null
      order by attempts.id desc limit 1
    ) last_try on true
    order by name`;

  const stuck = await sql<StuckEvent>`
    select event_id, apps.name as app, type, customer, amount, currency, tries, last_try.*
    from deliveries
    join events on events.id = event_id
    join apps on apps.id = app_id
    left join lateral (
      select answer_status, answer from attempts
      where delivery_id = deliveries.id and finished_at is not null order by id desc limit 1
    ) last_try on true
    where status = 'needs_riya' order by received_at`;

  // One broken event can briefly make an app look down. A finished outage only counts
  // if several events failed, or if the one that failed went through afterwards.
  const outages = await sql<Outage>`
    select outages.id, apps.name as app, started_at, ended_at,
      extract(epoch from coalesce(ended_at, now()) - started_at)::float as seconds,
      coalesce(ended_at, now()) > now() - interval '1 day' as is_recent
    from outages join apps on apps.id = app_id
    where coalesce(ended_at, now()) > now() - interval '7 days' and (ended_at is null or exists (
      select 1 from attempts join deliveries on deliveries.id = delivery_id
      where deliveries.app_id = outages.app_id
        and attempts.started_at between outages.started_at and outages.ended_at
        and finished_at is not null and (answer_status is null or answer_status not between 200 and 299)
      having count(distinct deliveries.id) > 1 or bool_or(delivered_at < outages.ended_at + interval '30 seconds')
    ))
    order by started_at desc`;

  return { recentEvents: events.recent, everEvents: events.ever, apps, stuck, outages, late: await getLate(headlineOutages(outages).map((outage) => outage.id)) };
}

// The outages the page is about: the last 24 hours, or if that was quiet, the last 7 days.
export function headlineOutages(outages: Outage[]) {
  const recent = outages.filter((outage) => outage.is_recent);
  return recent.length > 0 ? recent : outages;
}

// Every delivery that had to wait because of these outages. One hit by two outages appears once.
function getLate(outageIds: string[]) {
  return sql<LateDelivery>`
    select distinct on (deliveries.id) event_id, apps.name as app, type, customer, amount, currency, status, received_at, delivered_at
    from outages
    join deliveries on deliveries.app_id = outages.app_id
      and created_at <= coalesce(ended_at, now()) and coalesce(delivered_at, now()) >= started_at
    join events on events.id = event_id
    join apps on apps.id = deliveries.app_id
    where outages.id = any(${outageIds}::bigint[])
    order by deliveries.id`;
}

export type Tone = "calm" | "waiting" | "needs-riya";

// The one sentence at the top. The most urgent thing that is true wins.
export function headline({ recentEvents, everEvents, apps, stuck, outages, late }: Report): { tone: Tone; title: string; detail: string } {
  if (!everEvents) return { tone: "calm", title: "Nothing has arrived yet.", detail: "Send a few sample events to see how this works." };

  const down = apps.filter((app) => app.down_seconds !== null);
  const downTooLong = down.filter((app) => app.down_seconds! >= DOWN_TOO_LONG_SECONDS);
  const safe = plural(sum(down.map((app) => app.undelivered)), "delivery", "deliveries");

  if (downTooLong.length > 0) {
    const longest = Math.max(...downTooLong.map((app) => app.down_seconds!));
    return {
      tone: "needs-riya",
      title: `Your ${names(downTooLong)} ${have(downTooLong)} been down for ${duration(longest)}. Please take a look.`,
      detail: `${safe} waiting safely. They will go out by themselves once it answers. ${customersWaiting(late, downTooLong)}`,
    };
  }
  if (stuck.length > 0) {
    const payments = stuck.every((event) => event.amount !== null);
    const things = payments ? plural(stuck.length, "payment") : plural(stuck.length, "event");
    const by = [...new Set(stuck.map((event) => event.app))].map((name) => ({ name }));
    return {
      tone: "needs-riya",
      title: `${things} ${stuck.length === 1 ? "needs" : "need"} you. Your ${names(by)} ${by.length === 1 ? "keeps" : "keep"} refusing ${stuck.length === 1 ? "it" : "them"}.`,
      detail: `${down.length > 0 ? `Your ${names(down)} ${down.length === 1 ? "is" : "are"} also down, and ${safe} waiting safely.` : "Everything else is still being delivered."} We keep trying these, so once your app is fixed they go through.`,
    };
  }
  if (down.length > 0) {
    return {
      tone: "waiting",
      title: `Your ${names(down)} ${down.length === 1 ? "is" : "are"} down. Nothing is lost.`,
      detail: `${safe} waiting safely. We’ll send them as soon as it’s back. ${customersWaiting(late, down)}`,
    };
  }
  const behind = apps.filter((app) => (app.oldest_seconds ?? 0) > BEHIND_AFTER_SECONDS);
  if (behind.length > 0) {
    return {
      tone: "waiting",
      title: `Your ${names(behind)} ${behind.length === 1 ? "is" : "are"} catching up.`,
      detail: `${plural(sum(behind.map((app) => app.undelivered)), "delivery", "deliveries")} to go. You don’t need to do anything.`,
    };
  }

  const recent = outages.filter((outage) => outage.is_recent);
  if (recent.length > 0) {
    const affected = [...new Set(recent.map((outage) => outage.app))].map((name) => ({ name }));
    const total = duration(sum(recent.map((outage) => outage.seconds)));
    const what =
      affected.length > 1
        ? `Your ${names(affected)} were down in the last 24 hours.`
        : `Your ${names(affected)} was down ${recent.length === 1 ? `for ${total}` : `${times(recent.length)}, ${total} in total`}.`;
    const events = new Set(late.map((delivery) => delivery.event_id)).size;
    return { tone: "calm", title: `${what} Everything has now been delivered.`, detail: `${plural(events, "event")} arrived late. ${customers(late)}` };
  }
  return {
    tone: "calm",
    title: "Nothing needs you. Every event was delivered.",
    detail: recentEvents === 0 ? "No events arrived in the last 24 hours." : `${plural(recentEvents, "event")} in the last 24 hours, none held up by an outage.`,
  };
}

// Why an app said no, to follow its name: `said: “Unknown coupon.”` or "answered with an error."
// The app's own words are best. The full answer, with its code, is only on the event's own page.
export function plainReason(status: number | null, answer: string | null) {
  if (status === null) return "didn’t answer.";
  const words = readableWords(answer ?? "");
  if (words) return `said: “${words}”`;
  if (status === 401 || status === 403) return "turned us away. Check that its secret matches ours.";
  if (status === 404 || status === 410) return "couldn’t be found at its address.";
  if (status === 429) return "asked us to slow down.";
  if (status >= 400 && status < 500) return "said something in this event is wrong.";
  return "answered with an error.";
}

const LONGEST_REASON = 140;

// Finds a sentence a person can read, in plain text or in JSON such as {"error":"Unknown coupon."}.
// Returns null for anything else: web pages, code, single words like "null", or very long text.
function readableWords(answer: string) {
  let found: unknown = answer;
  try {
    found = JSON.parse(answer);
  } catch {} // Not JSON, so it may be plain text.
  for (let depth = 0; depth < 3 && found && typeof found === "object"; depth++) {
    const { error, message, detail, reason } = found as Record<string, unknown>;
    found = (typeof error === "string" ? message ?? detail ?? reason : undefined) ?? error ?? message ?? detail ?? reason;
  }
  if (typeof found !== "string") return null;
  const words = found.trim().replace(/\s+/g, " ");
  return words.length <= LONGEST_REASON && words.includes(" ") && !/[<>{}[\]\\]|https?:/.test(words) ? words : null;
}

export type AffectedCustomer = { email: string; what: string; lateSeconds: number; waiting: boolean };

// One line per customer, with anyone still waiting first, then the latest deliveries.
export function groupByCustomer(late: LateDelivery[], now = Date.now()): AffectedCustomer[] {
  const groups = Map.groupBy(late.filter((delivery) => delivery.customer), (delivery) => delivery.customer!);
  return [...groups]
    .map(([email, deliveries]) => {
      const events = [...new Map(deliveries.map((delivery) => [delivery.event_id, delivery])).values()];
      const payments = events.filter((event) => event.amount !== null);
      return {
        email,
        what: payments.length > 0 ? describePayments(payments) : describeEvents(events),
        lateSeconds: Math.max(...deliveries.map((delivery) => secondsLate(delivery, now))),
        waiting: deliveries.some((delivery) => delivery.status !== "delivered"),
      };
    })
    .sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.lateSeconds - a.lateSeconds);
}

function describePayments(payments: LateDelivery[]) {
  if (payments.length === 1) return `Paid ${money(payments[0].amount!, payments[0].currency)}`;
  return plural(payments.length, "payment") + inTotal(payments);
}

// Empty if the payments are in different currencies, because they can't be added up.
function inTotal(payments: LateDelivery[]) {
  if (new Set(payments.map((payment) => payment.currency)).size > 1) return "";
  return `, ${money(String(sum(payments.map((payment) => Number(payment.amount)))), payments[0].currency)} in total`;
}

const EVENT_NAMES: Record<string, [one: string, many: string]> = {
  "payment_intent.succeeded": ["payment", "payments"],
  "orders/updated": ["order update", "order updates"],
  push: ["code push", "code pushes"],
};

// "6 payments, 5 order updates and 1 code push"
export function describeEvents(events: { type: string }[]) {
  const kinds = [...Map.groupBy(events, (event) => event.type)].sort(([, a], [, b]) => b.length - a.length);
  return new Intl.ListFormat("en-GB").format(kinds.map(([type, { length }]) => plural(length, ...(EVENT_NAMES[type] ?? [`“${type}” event`]))));
}

// "Paid $49.00" or "Order update"
export function eventTitle({ amount, currency, type }: { amount: string | null; currency: string | null; type: string }) {
  if (amount !== null) return `Paid ${money(amount, currency)}`;
  const [name] = EVENT_NAMES[type] ?? [type];
  return name[0].toUpperCase() + name.slice(1);
}

export type SavedEvent = { id: string; sender: string; sender_event_id: string; type: string; customer: string | null; amount: string | null; currency: string | null; headers: Record<string, string>; body: string; received_at: Date };
export type Try = { id: string; started_at: string; seconds: number | null; answer_status: number | null; answer: string | null; by_hand: boolean };
export type EventDelivery = { id: string; app: string; status: string; is_down: boolean; delivered_at: Date | null; tries: Try[] };

// One event: what arrived, and every try at delivering it, newest first.
export async function getEvent(id: string) {
  const [event] = await sql<SavedEvent>`select * from events where id = ${id}::bigint`;
  if (!event) return null;
  const deliveries = await sql<EventDelivery>`
    select deliveries.id, name as app, status, down_since is not null as is_down, delivered_at,
      coalesce((select json_agg(history) from (
        select attempts.id::text, started_at, extract(epoch from finished_at - started_at)::float as seconds, answer_status, answer, by_hand
        from attempts where delivery_id = deliveries.id order by attempts.id desc limit 200
      ) history), '[]') as tries
    from deliveries join apps on apps.id = app_id where event_id = ${id}::bigint order by name desc`;
  return { event, deliveries };
}

// Everything that happened during one outage.
export async function getOutage(id: string) {
  const [outage] = await sql<Outage & { app_id: string; failed_tries: number; answer_status: number | null; answer: string | null }>`
    select outages.id, app_id, apps.name as app, started_at, ended_at,
      extract(epoch from coalesce(ended_at, now()) - started_at)::float as seconds, true as is_recent, tries.*
    from outages
    join apps on apps.id = app_id
    cross join lateral (
      select count(*)::int as failed_tries, (array_agg(answer_status order by attempts.id))[1] as answer_status, (array_agg(answer order by attempts.id))[1] as answer
      from attempts join deliveries on deliveries.id = delivery_id
      where deliveries.app_id = outages.app_id and finished_at is not null
        and attempts.started_at between outages.started_at and coalesce(ended_at, now())
        and (answer_status is null or answer_status not between 200 and 299)
    ) tries
    where outages.id = ${id}::bigint`;
  if (!outage) return null;

  const events = await getLate([id]);
  const otherApps = await sql<{ name: string; on_time: number }>`
    select apps.name, count(*) filter (where delivered_at < received_at + ${LATE_AFTER_SECONDS} * interval '1 second')::int as on_time
    from deliveries join apps on apps.id = app_id join events on events.id = event_id
    where event_id = any(${events.map((event) => event.event_id)}::bigint[]) and app_id <> ${outage.app_id}
    group by apps.name order by apps.name`;
  return { outage, events, otherApps };
}

const LATE_AFTER_SECONDS = 10;

export type FoundEvent = LateDelivery & { was_down: boolean };

// Emails that match a search. An exact match wins over partial ones.
export async function matchCustomers(search: string) {
  const text = search.trim().toLowerCase();
  const rows = await sql<{ customer: string }>`
    select customer from events where position(${text} in customer) > 0
    group by customer order by max(received_at) desc limit 20`;
  const emails = rows.map((row) => row.customer);
  return emails.includes(text) ? [text] : emails;
}

// Everything we ever received for one customer, not only recent events.
export function getCustomerEvents(email: string) {
  return sql<FoundEvent>`
    select event_id, apps.name as app, type, customer, amount, currency, status, received_at, delivered_at,
      exists (select 1 from outages where outages.app_id = apps.id
        and created_at <= coalesce(ended_at, now()) and coalesce(delivered_at, now()) >= started_at) as was_down
    from events
    join deliveries on event_id = events.id
    join apps on apps.id = app_id
    where customer = ${email}
    order by received_at desc, events.id desc, apps.name desc`;
}

export function isLate(delivery: FoundEvent) {
  return delivery.was_down || secondsLate(delivery) >= LATE_AFTER_SECONDS;
}

// Answers a customer's message: did they pay, and did each app hear about it?
export function customerStory(email: string, deliveries: FoundEvent[]) {
  const events = [...Map.groupBy(deliveries, (delivery) => delivery.event_id).values()];
  const payments = events.map(([event]) => event).filter((event) => event.amount !== null);

  let title: string;
  if (payments.length === 0) title = `${email} has not paid, as far as we know. We only have ${describeEvents(events.map(([event]) => event))}.`;
  else if (payments.length === 1) title = `${email} paid once, ${money(payments[0].amount!, payments[0].currency)}. The payment went through.`;
  else title = `${email} paid ${times(payments.length)}${inTotal(payments)}. ${payments.length === 2 ? "Both" : "All"} payments went through.`;

  const byApp = Map.groupBy(deliveries, (delivery) => delivery.app);
  const undelivered = events.filter((event) => event.some((delivery) => delivery.status !== "delivered"));
  const late = events.filter((event) => !undelivered.includes(event) && event.some(isLate));
  return {
    title,
    apps: [...byApp].map(([app, own]) => appStory(app, own)),
    undelivered,
    late,
    onTime: events.filter((event) => !undelivered.includes(event) && !late.includes(event)),
  };
}

function appStory(app: string, deliveries: FoundEvent[]) {
  const total = deliveries.length;
  const refused = deliveries.filter((delivery) => delivery.status === "needs_riya").length;
  const waiting = deliveries.filter((delivery) => delivery.status === "waiting").length;
  const late = deliveries.filter(isLate);
  if (total === 1) {
    if (refused) return `Your ${app} keeps refusing it.`;
    if (waiting) return `Your ${app} hasn’t got it yet. We keep trying.`;
    return `Your ${app} got it ${late.length ? `${duration(secondsLate(late[0]))} late` : "on time"}.`;
  }
  if (refused) return `Your ${app} keeps refusing ${refused} of ${total} events.`;
  if (waiting) return `Your ${app} is still missing ${waiting} of ${total} events. We keep trying.`;
  const all = total === 2 ? "both events" : `all ${total} events`;
  if (late.length === total) return `Your ${app} got ${all}, but late.`;
  return `Your ${app} got ${all}, ${late.length ? `${late.length} of them late` : "on time"}.`;
}

export function secondsLate({ received_at, delivered_at }: Pick<LateDelivery, "received_at" | "delivered_at">, now = Date.now()) {
  return Math.max(0, ((delivered_at?.getTime() ?? now) - received_at.getTime()) / 1000);
}

export function duration(seconds: number) {
  if (seconds < 59.5) return plural(Math.max(1, Math.round(seconds)), "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const [big, small, size] = minutes < 24 * 60 ? ["hour", "minute", 60] as const : ["day", "hour", 24] as const;
  const units = size === 60 ? minutes : Math.round(minutes / 60);
  const rest = units % size;
  return plural(Math.floor(units / size), big) + (rest > 0 ? ` ${plural(rest, small)}` : "");
}

// Stripe counts in the smallest unit: 4900 is $49.00, but in yen it is ¥4,900.
export function money(amount: string, currency: string | null) {
  if (!currency) return amount;
  try {
    const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
    return format.format(Number(amount) / 10 ** format.resolvedOptions().maximumFractionDigits!);
  } catch {
    return `${amount} ${currency}`;
  }
}

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

function customers(late: LateDelivery[]) {
  const count = new Set(late.map((delivery) => delivery.customer).filter(Boolean)).size;
  return count === 0 ? "No customers were affected." : `${plural(count, "customer")} affected.`;
}
// Only customers held up right now, not everyone affected by earlier outages today.
function customersWaiting(late: LateDelivery[], down: { name: string }[]) {
  const waiting = late.filter(({ app, status }) => status === "waiting" && down.some(({ name }) => name === app));
  const count = new Set(waiting.map((delivery) => delivery.customer).filter(Boolean)).size;
  return count === 0 ? "No customers are waiting." : `${plural(count, "customer")} ${count === 1 ? "is" : "are"} waiting.`;
}
function names(apps: { name: string }[]) {
  return new Intl.ListFormat("en").format(apps.map((app) => app.name));
}
function have(apps: unknown[]) {
  return apps.length === 1 ? "has" : "have";
}
export function times(count: number) {
  return count === 1 ? "once" : count === 2 ? "twice" : `${count} times`;
}
function sum(numbers: number[]) {
  return numbers.reduce((total, number) => total + number, 0);
}
