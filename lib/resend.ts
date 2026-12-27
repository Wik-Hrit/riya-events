import { sql } from "./db.ts";
import { plural } from "./report.ts";
import { post } from "./worker.ts";

// Puts undelivered events at the front of the line. Delivered ones are never touched,
// so pressing this twice, or on 100 events, cannot create a double order.
export async function sendMissingAgain({ eventId = null, outageId = null, refused = false }: { eventId?: string | null; outageId?: string | null; refused?: boolean }) {
  const rows = await sql<{ status: string; is_down: boolean; app: string }>`
    with chosen as (
      select deliveries.id, status, apps.name as app, down_since is not null as is_down
      from deliveries join apps on apps.id = app_id
      where event_id = ${eventId}::bigint
        or (${refused}::boolean and status = 'needs_riya')
        or exists (
          select 1 from outages where outages.id = ${outageId}::bigint and outages.app_id = deliveries.app_id
            and created_at <= coalesce(ended_at, now()) and coalesce(delivered_at, now()) >= started_at
        )
    ), moved as (
      update deliveries set next_try_at = now() from chosen
      where deliveries.id = chosen.id and deliveries.status <> 'delivered'
    )
    select status, app, is_down from chosen`;

  const missing = rows.filter((row) => row.status !== "delivered");
  const skipped = rows.length - missing.length;
  const down = missing.find((row) => row.is_down);
  const parts = [];
  if (missing.length === 0) parts.push("Nothing to send.");
  else if (down) parts.push(`Your ${down.app} is still down. ${plural(missing.length, "delivery", "deliveries")} will go out as soon as it’s back.`);
  else parts.push(`Sending ${plural(missing.length, "delivery", "deliveries")} again.`);
  if (skipped > 0) parts.push(`${skipped} skipped, because ${skipped === 1 ? "it was" : "they were"} already delivered.`);
  return parts.join(" ");
}

// Sends one delivered event once more. Riya sees a warning before she can do this.
export async function sendDeliveredAgain(deliveryId: string) {
  // Claiming the delivery first means a double tap sends it only once.
  const [delivery] = await sql<{ event_id: string; attempt_id: string; headers: Record<string, string>; body: string; id: string; url: string; secret: string; name: string }>`
    with claimed as (
      update deliveries set last_tried_at = now()
      where id = ${deliveryId}::bigint and status = 'delivered' and last_tried_at < now() - interval '10 seconds'
      returning id, event_id, app_id
    ), logged as (
      insert into attempts (delivery_id, by_hand) select id, true from claimed returning id
    )
    select event_id, logged.id as attempt_id, headers, body, apps.id, url, secret, name
    from claimed cross join logged join events on events.id = event_id join apps on apps.id = app_id`;
  if (!delivery) return "It was sent a moment ago, so we didn’t send it twice.";

  const { accepted, status, answer } = await post(delivery, delivery);
  await sql`update attempts set finished_at = now(), answer_status = ${status}::int, answer = ${answer}::text where id = ${delivery.attempt_id}`;
  return accepted ? `Sent again. ${delivery.name} answered: ${status} ${answer.slice(0, 120)}` : `${delivery.name} didn’t accept it: ${status ?? ""} ${answer.slice(0, 120)}`;
}
