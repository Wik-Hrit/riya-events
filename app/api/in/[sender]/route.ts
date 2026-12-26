import { sql } from "../../../../lib/db.ts";
import { describe, senders } from "../../../../lib/senders.ts";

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
    const saved = await sql`
      insert into events (sender, sender_event_id, type, customer, headers, body)
      values (${name}, ${event.eventId}, ${event.type}, ${event.customer}, ${sql.json(headers)}, ${body.toString("utf8")})
      on conflict (sender, sender_event_id) do nothing
      returning id`;
    return Response.json({ saved: true, duplicate: saved.length === 0 });
  } catch (error) {
    console.error("Could not save an event:", error);
    return Response.json({ error: "The event could not be saved. Please send it again." }, { status: 503 });
  }
}
