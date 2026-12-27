import type { Metadata } from "next";
import Link from "next/link";
import { sql } from "../../lib/db.ts";
import { eventTitle } from "../../lib/report.ts";
import { LocalTime } from "../small-parts.tsx";

export const metadata: Metadata = { title: "All events" };
const PAGE_SIZE = 30;

type Row = { id: string; type: string; customer: string | null; amount: string | null; currency: string | null; received_at: Date; waiting: number; refused: number };

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ before?: string | string[] }> }) {
  const { before } = await searchParams;
  const from = /^\d{1,15}$/.test(String(before)) ? String(before) : null;
  const events = await sql<Row>`
    select id, type, customer, amount, currency, received_at,
      (select count(*)::int from deliveries where event_id = events.id and status = 'waiting') as waiting,
      (select count(*)::int from deliveries where event_id = events.id and status = 'needs_riya') as refused
    from events where ${from}::bigint is null or id < ${from}::bigint
    order by id desc limit ${PAGE_SIZE + 1}`;

  return (
    <main className="practice">
      <Link href="/" className="back">Morning report</Link>
      <h1>All events</h1>
      {events.length === 0 && <p>{from ? "That’s the end. There are no older events." : "Nothing has arrived yet."}</p>}
      <section>
        <ul>
          {events.slice(0, PAGE_SIZE).map((event) => (
            <li key={event.id}>
              <Link href={`/event/${event.id}`}>{eventTitle(event)}</Link>
              {event.customer && <span>{event.customer}</span>}
              <span>
                <LocalTime iso={event.received_at.toISOString()} seconds />,{" "}
                {event.refused > 0 ? <b className="needs-riya">needs you</b> : event.waiting > 0 ? <b className="waiting">waiting</b> : "delivered"}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {events.length > PAGE_SIZE && <Link href={`/events?before=${events[PAGE_SIZE - 1].id}`} className="button secondary">Older events</Link>}
    </main>
  );
}
