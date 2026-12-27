import { sql } from "./db.ts";
import { DOWN_TOO_LONG_SECONDS, plainReason, plural } from "./report.ts";
import { siteUrl } from "./site.ts";

// The practice page is public, so nobody can use it to flood Riya's phone.
const MESSAGES_PER_HOUR = 6;

export type Alert = { id: string; app: string; kind: "refused" | "down"; started_at: Date; resolved_at: Date | null; sent_at: Date | null; held_back: boolean; error: string | null };
type Problem = { id: string; app: string; kind: "refused" | "down"; refused: number; answer_status: number | null; answer: string | null };

// Sends one Discord message for each new problem that turns the report red.
// The database allows one open alert per app and kind, so workers can't send it twice.
export async function checkAlerts() {
  await sql`
    update alerts set resolved_at = now() from apps
    where apps.id = app_id and resolved_at is null and case kind
      when 'down' then down_since is null
      else not exists (select 1 from deliveries where app_id = apps.id and status = 'needs_riya') end`;
  await sql`
    insert into alerts (app_id, kind)
    select id, 'down' from apps where down_since < now() - ${DOWN_TOO_LONG_SECONDS} * interval '1 second'
    union all
    select distinct app_id, 'refused' from deliveries where status = 'needs_riya'
    on conflict (app_id, kind) where resolved_at is null do nothing`;

  // If a message fails, or we crash while sending it, it is tried again a minute later.
  const problems = await sql<Problem>`
    with claimed as (
      update alerts set claimed_at = now()
      where resolved_at is null and sent_at is null and not held_back
        and (claimed_at is null or claimed_at < now() - interval '1 minute')
      returning id, app_id, kind
    )
    select claimed.id, name as app, kind, last_try.*,
      (select count(*)::int from deliveries where app_id = apps.id and status = 'needs_riya') as refused
    from claimed join apps on apps.id = app_id
    left join lateral (
      select answer_status, answer from attempts join deliveries on deliveries.id = delivery_id
      where app_id = apps.id and finished_at is not null and (kind = 'down' or status = 'needs_riya')
      order by attempts.id desc limit 1
    ) last_try on true`;
  for (const problem of problems) await sendAlert(problem);
}

async function sendAlert(problem: Problem) {
  const [{ sent }] = await sql<{ sent: number }>`select count(*)::int as sent from alerts where sent_at > now() - interval '1 hour'`;
  if (sent >= MESSAGES_PER_HOUR) {
    await sql`update alerts set held_back = true where id = ${problem.id}`;
    return;
  }
  const error = await postToDiscord(describeProblem(problem));
  await sql`update alerts set sent_at = case when ${error}::text is null then now() end, error = ${error}::text where id = ${problem.id}`;
}

function describeProblem({ app, kind, refused, answer_status, answer }: Problem) {
  const title =
    kind === "down"
      ? `Your ${app} has been down for ${DOWN_TOO_LONG_SECONDS / 60} minutes. Its events are safe and will go out when it’s back.`
      : `Your ${app} keeps refusing ${plural(refused, "event")}. Everything else is still being delivered.`;
  return `**${title}**\nOn the last try, it ${plainReason(answer_status, answer)}\n${siteUrl()}`;
}

// Returns what went wrong, or null if Discord accepted the message.
async function postToDiscord(content: string) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return "No Discord address is set.";
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // The app's own words are in the message, so they must not be able to ping people.
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) return null;
    console.error("Discord refused a message:", response.status);
    return "Discord didn’t accept the message.";
  } catch {
    return "Discord didn’t answer."; // Never store the error itself: it could contain the secret address.
  }
}

export function getAlerts() {
  return sql<Alert>`
    select alerts.id, name as app, kind, started_at, resolved_at, sent_at, held_back, error
    from alerts join apps on apps.id = app_id
    where resolved_at is null or started_at > now() - interval '7 days'
    order by alerts.id desc limit 20`;
}
