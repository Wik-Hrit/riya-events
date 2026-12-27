import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "../../../lib/db.ts";
import { duration, eventTitle, secondsLate, times } from "../../../lib/report.ts";
import { sendAgain } from "../../actions.ts";
import { ActionButton, LocalTime, Refresh } from "../../small-parts.tsx";

export const metadata: Metadata = { title: "Event" };
const TRIES_SHOWN = 6;

type Event = { id: string; sender: string; sender_event_id: string; type: string; customer: string | null; amount: string | null; currency: string | null; headers: Record<string, string>; body: string; received_at: Date };
type Try = { id: string; started_at: string; seconds: number | null; answer_status: number | null; answer: string | null; by_hand: boolean };
type Delivery = { id: string; app: string; status: string; is_down: boolean; delivered_at: Date | null; tries: Try[] };

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [event] = /^\d{1,15}$/.test(id) ? await sql<Event>`select * from events where id = ${id}` : [];
  if (!event) notFound();
  const deliveries = await sql<Delivery>`
    select deliveries.id, name as app, status, down_since is not null as is_down, delivered_at,
      coalesce((select json_agg(tries) from (
        select id::text, started_at, extract(epoch from finished_at - started_at)::float as seconds, answer_status, answer, by_hand
        from attempts where delivery_id = deliveries.id order by attempts.id desc limit 200
      ) tries), '[]') as tries
    from deliveries join apps on apps.id = app_id where event_id = ${id} order by name desc`;

  return (
    <main className="practice">
      {deliveries.some((delivery) => delivery.status !== "delivered") && <Refresh everyMs={3000} />}
      <Link href="/events" className="back">All events</Link>
      <h1>{eventTitle(event)}</h1>
      <p>
        {event.customer && <><Link href={`/?customer=${encodeURIComponent(event.customer)}#customer`}>{event.customer}</Link>. </>}
        From {event.sender}, <LocalTime iso={event.received_at.toISOString()} seconds />
      </p>
      {deliveries.map((delivery) => <AppDelivery key={delivery.id} event={event} delivery={delivery} />)}
      <section>
        <h2>What arrived</h2>
        <pre tabIndex={0}>{pretty(event.body)}</pre>
        <details>
          <summary>Headers and IDs</summary>
          <pre tabIndex={0}>{JSON.stringify({ "id we send to apps": `event_${event.id}`, [`id from ${event.sender}`]: event.sender_event_id, ...event.headers }, null, 2)}</pre>
        </details>
      </section>
    </main>
  );
}

function AppDelivery({ event, delivery }: { event: Event; delivery: Delivery }) {
  const { app, status, tries } = delivery;
  const accepted = tries.findLast((entry) => entry.answer_status !== null && entry.answer_status >= 200 && entry.answer_status < 300);
  return (
    <section>
      <h2>{app}</h2>
      {status === "delivered" && <p className="answer">Delivered{secondsLate({ ...event, ...delivery }) >= 10 && `, ${duration(secondsLate({ ...event, ...delivery }))} late`}.</p>}
      {status === "waiting" && <p className="answer waiting">Not delivered yet. {delivery.is_down ? `${app} is down.` : "We keep trying."}</p>}
      {status === "needs_riya" && <p className="answer needs-riya">{app} keeps refusing this. It needs you.</p>}
      {status !== "delivered" && <ActionButton label="Send again now" action={sendAgain.bind(null, "event", event.id)} />}
      <ol className="timeline">
        {tries.slice(0, TRIES_SHOWN).map((entry) => <TryRow key={entry.id} entry={entry} />)}
        {tries.length === 0 && <li><span>Not tried yet.</span></li>}
      </ol>
      {tries.length > TRIES_SHOWN && (
        <details>
          <summary>Show {tries.length - TRIES_SHOWN} earlier tries</summary>
          <ol className="timeline">{tries.slice(TRIES_SHOWN).map((entry) => <TryRow key={entry.id} entry={entry} />)}</ol>
        </details>
      )}
      {status === "delivered" && (
        <details>
          <summary>Send it again anyway</summary>
          <p className="warning">
            {app} already accepted this{accepted && <> at <LocalTime iso={new Date(accepted.started_at).toISOString()} /></>}. Sending it again could create a second order, unless your app ignores repeats.
          </p>
          <ActionButton label={`Send to ${app} once more`} action={sendAgain.bind(null, "delivered", delivery.id)} />
        </details>
      )}
    </section>
  );
}

function TryRow({ entry }: { entry: Try }) {
  const finished = entry.seconds !== null;
  return (
    <li>
      <LocalTime iso={new Date(entry.started_at).toISOString()} seconds />
      <strong>
        {!finished ? "No answer recorded" : entry.answer_status === null ? "No answer" : `Answered ${entry.answer_status}`}
        {entry.by_hand && ", sent by hand"}
      </strong>
      <span>{finished ? `${entry.answer?.slice(0, 500)} (${entry.seconds!.toFixed(1)}s)` : "Still sending, or cut off part-way. If it was cut off, we send it again."}</span>
    </li>
  );
}

function pretty(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
