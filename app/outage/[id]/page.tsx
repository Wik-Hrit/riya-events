import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { describeEvents, duration, eventTitle, getOutage, plural, secondsLate, times, type LateDelivery } from "../../../lib/report.ts";
import { sendAgain } from "../../actions.ts";
import { ActionButton, LocalTime, Refresh } from "../../small-parts.tsx";

export const metadata: Metadata = { title: "What happened" };
const EVENTS_SHOWN = 10;

export default async function OutagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const story = /^\d{1,15}$/.test(id) ? await getOutage(id) : null;
  if (!story) notFound();

  const { outage, events, otherApps } = story;
  const waiting = events.filter((event) => event.status !== "delivered").length;
  const lastDelivered = events.reduce<Date | null>((last, { delivered_at }) => (delivered_at && (!last || delivered_at > last) ? delivered_at : last), null);
  const time = (date: Date) => <LocalTime iso={date.toISOString()} seconds />;

  return (
    <main className="practice">
      {waiting > 0 && <Refresh everyMs={3000} />}
      <Link href="/" className="back">Morning report</Link>
      <h1>{outage.ended_at ? `Your ${outage.app} was down for ${duration(outage.seconds)}.` : `Your ${outage.app} is still down.`}</h1>
      <ol className="timeline">
        <li>
          {time(outage.started_at)}
          <strong>{outage.app} stopped accepting events</strong>
          {outage.failed_tries > 0 && <span>It answered: {outage.answer_status} {outage.answer?.slice(0, 160)}</span>}
        </li>
        <li>
          <span>While it was down</span>
          <strong>We saved {plural(events.length, "event")} for it</strong>
          {events.length > 0 && <span>{describeEvents(events)}</span>}
          <span>We tried {times(outage.failed_tries)}, and it {outage.failed_tries === 1 ? "said no" : "said no each time"}.</span>
          {otherApps.map((app) => (
            <span key={app.name}>{app.name} got {app.on_time === events.length ? "all of them" : `${app.on_time} of them`} on time.</span>
          ))}
        </li>
        {outage.ended_at && (
          <li>
            {time(outage.ended_at)}
            <strong>{outage.app} came back</strong>
          </li>
        )}
        {waiting > 0 ? (
          <li>
            <span>Now</span>
            <strong className="waiting">{plural(waiting, "event")} still waiting safely</strong>
          </li>
        ) : (
          lastDelivered && (
            <li>
              {time(lastDelivered)}
              <strong>The last waiting event was delivered</strong>
            </li>
          )
        )}
      </ol>

      <section>
        <h2>Every event that had to wait</h2>
        <ActionButton label="Send anything missing again" action={sendAgain.bind(null, "outage", outage.id)} hint="Events already delivered are skipped, so no order is created twice." />
        <EventList events={events.slice(0, EVENTS_SHOWN)} />
        {events.length > EVENTS_SHOWN && (
          <details>
            <summary>Show {events.length - EVENTS_SHOWN} more</summary>
            <EventList events={events.slice(EVENTS_SHOWN)} />
          </details>
        )}
      </section>
    </main>
  );
}

function EventList({ events }: { events: LateDelivery[] }) {
  return (
    <ul>
      {events.map((event) => (
        <li key={event.event_id}>
          <Link href={`/event/${event.event_id}`}>{eventTitle(event)}</Link>
          {event.customer && <Link href={`/?customer=${encodeURIComponent(event.customer)}#customer`}>{event.customer}</Link>}
          <span>
            Arrived <LocalTime iso={event.received_at.toISOString()} seconds />, {event.status === "delivered" ? `delivered ${duration(secondsLate(event))} late` : "still waiting"}
          </span>
        </li>
      ))}
    </ul>
  );
}
