import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { duration, eventTitle, getEvent, secondsLate, type EventDelivery, type SavedEvent, type Try } from "../../../lib/report.ts";
import { sendAgain } from "../../actions.ts";
import { ActionButton, LocalTime, Refresh } from "../../small-parts.tsx";

export const metadata: Metadata = { title: "Event" };
const TRIES_SHOWN = 6;

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const story = /^\d{1,15}$/.test(id) ? await getEvent(id) : null;
  if (!story) notFound();
  const { event, deliveries } = story;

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

function AppDelivery({ event, delivery }: { event: SavedEvent; delivery: EventDelivery }) {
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
