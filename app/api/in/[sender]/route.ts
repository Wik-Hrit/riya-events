import { after } from "next/server";
import { sql } from "../../../../lib/db.ts";
import { describe, senders } from "../../../../lib/senders.ts";
import { runWorker } from "../../../../lib/worker.ts";

export const maxDuration = 60;

const HEADERS_TO_KEEP = /^(content-type|user-agent|stripe-|x-shopify-|x-github-|x-hub-)/;

// The front door. The rule: only answer 200 once the event is saved.
// Any other answer tells the sender we do not have it.
export async function POST(request: Request, { params }: { params: Promise<{ sender: string }> }) {
  const { sender: name } = await params;
  const sender = Object.hasOwn(senders, name) ? senders[name] : undefined;
  if (!sender) return Response.json({ error: `Unknown sender "${name}".` }, { status: 404 });

  const secret = sender.secret();
  if (!secret) {
    console.error(`No signing secret is set for ${name}.`);
    return Response.json({ error: `No signing secret is set for ${name}.` }, { status: 500 });
  }

  const body = Buffer.from(await request.arrayBuffer());
  if (!sender.isGenuine(body, request.headers, secret)) {
    return Response.json({ error: "The signature does not match, so the event was not saved." }, { status: 401 });
  }

  const event = describe(sender, body, request.headers);
  const headers = Object.fromEntries([...request.headers].filter(([key]) => HEADERS_TO_KEEP.test(key)));

  try {
    // One statement, so an event can never be saved without its deliveries.
    const saved = await sql`
      with event as (
        insert into events (sender, sender_event_id, type, customer, amount, currency, headers, body)
        values (${name}, ${event.eventId}, ${event.type}, ${event.customer}, ${event.amount}, ${event.currency}, ${JSON.stringify(headers)}, ${body.toString("utf8")})
        on conflict (sender, sender_event_id) do nothing
        returning id
      ), copies as (
        insert into deliveries (event_id, app_id) select event.id, apps.id from event cross join apps
      )
      select id from event`;
    if (saved.length > 0) after(runWorker); // Runs once we have answered the sender.
    return Response.json({ saved: true, duplicate: saved.length === 0 });
  } catch (error) {
    console.error("Could not save an event:", error);
    return Response.json({ error: "The event could not be saved. Please send it again." }, { status: 503 });
  }
}
