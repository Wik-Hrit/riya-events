import Link from "next/link";
import * as report from "../lib/report.ts";
import { CopyEmails, LocalTime, Refresh } from "./small-parts.tsx";

export const dynamic = "force-dynamic";

const CUSTOMERS_SHOWN = 6;
const OUTAGES_SHOWN = 5;
const SHORTEST_SEARCH = 3;

type Props = { searchParams: Promise<{ customer?: string | string[] }> };

export default async function MorningReport({ searchParams }: Props) {
  const { customer } = await searchParams;
  const search = String(customer ?? "").trim();
  let data: report.Report;
  let found: report.FoundEvent[] = [];
  try {
    data = await report.getReport();
    if (search.length >= SHORTEST_SEARCH) found = await report.findCustomer(search);
  } catch (error) {
    console.error("Could not read the report:", error);
    return (
      <main>
        <h1>We can’t reach the database.</h1>
        <p>New events are being refused, not lost quietly. Stripe and Shopify will try again. GitHub won’t.</p>
        <Refresh everyMs={5000} />
      </main>
    );
  }

  const { tone, title, detail } = report.headline(data);
  const customers = report.groupByCustomer(data.late);

  return (
    <main>
      <Refresh everyMs={tone === "calm" ? 15_000 : 3000} />
      <h1 className={tone}>{title}</h1>
      <p className="detail">{detail}</p>
      {data.apps.map((app) => app.down_seconds !== null && <p key={app.name}>{app.name}’s last answer: {answer(app)}</p>)}

      {data.stuck.length > 0 && <Stuck events={data.stuck} />}
      {data.everEvents && (
        <section id="customer">
          <h2>Has a customer written in?</h2>
          <form action="/#customer" className="search">
            <input type="search" name="customer" defaultValue={search} required minLength={SHORTEST_SEARCH} inputMode="email" autoCapitalize="none" placeholder="Email or part of it" aria-label="Customer’s email, or part of it" />
            <button>Look up</button>
          </form>
          {search.length >= SHORTEST_SEARCH && <Found search={search} events={found} />}
        </section>
      )}
      {customers.length > 0 && <Affected customers={customers} isRecent={data.outages.some((outage) => outage.is_recent)} />}
      {data.outages.length > 0 && <Outages outages={data.outages} />}

      <Link href="/practice" className="button">{data.everEvents ? "Practice an outage" : "Try it with sample events"}</Link>
    </main>
  );
}

function Stuck({ events }: { events: report.StuckEvent[] }) {
  return (
    <section>
      <h2>What needs you</h2>
      <ul>
        {events.slice(0, CUSTOMERS_SHOWN).map((event) => (
          <li key={`${event.event_id} ${event.app}`}>
            <strong>{event.customer ?? event.type}</strong>
            <span>{what(event)}. {event.app} refused it {report.plural(event.tries, "time")}. Its last answer: {answer(event)}</span>
          </li>
        ))}
      </ul>
      {events.length > CUSTOMERS_SHOWN && <p>And {events.length - CUSTOMERS_SHOWN} more.</p>}
    </section>
  );
}

function Found({ search, events }: { search: string; events: report.FoundEvent[] }) {
  if (events.length === 0) {
    return (
      <div className="found" role="status">
        <p><strong>We never received a payment or order from “{search}”.</strong></p>
        <p>Check Stripe next. They may have paid with a different email.</p>
      </div>
    );
  }
  const groups = [...Map.groupBy(events, (event) => event.event_id).values()];
  const allDelivered = events.every((event) => event.status === "delivered");
  return (
    <div className="found" role="status">
      <ul>
        {groups.map((deliveries) => (
          <li key={deliveries[0].event_id}>
            <strong>{deliveries[0].customer}</strong>
            <span>{what(deliveries[0])}, <LocalTime iso={deliveries[0].received_at.toISOString()} /></span>
            {deliveries.map((delivery) => <span key={delivery.app}>{journey(delivery)}</span>)}
          </li>
        ))}
      </ul>
      {!events.some((event) => event.amount !== null) && <p>We have no payment from this email, only the events above.</p>}
      {allDelivered && <p>If the order still isn’t there, the problem is inside your app: it accepted everything above.</p>}
    </div>
  );
}

function Affected({ customers, isRecent }: { customers: report.AffectedCustomer[]; isRecent: boolean }) {
  const row = (customer: report.AffectedCustomer) => (
    <li key={customer.email}>
      <strong>{customer.email}</strong>
      <span>{customer.what}</span>
      <span className={customer.waiting ? "waiting" : ""}>
        {customer.waiting ? `Still waiting, ${report.duration(customer.lateSeconds)} so far` : `Delivered ${report.duration(customer.lateSeconds)} late`}
      </span>
    </li>
  );
  return (
    <section>
      <div className="heading">
        <h2>{report.plural(customers.length, "customer")} affected {isRecent ? "in the last 24 hours" : "earlier this week"}</h2>
        <CopyEmails emails={customers.map((customer) => customer.email)} />
      </div>
      <ul>{customers.slice(0, CUSTOMERS_SHOWN).map(row)}</ul>
      {customers.length > CUSTOMERS_SHOWN && (
        <details>
          <summary>Show {customers.length - CUSTOMERS_SHOWN} more</summary>
          <ul>{customers.slice(CUSTOMERS_SHOWN).map(row)}</ul>
        </details>
      )}
    </section>
  );
}

function Outages({ outages }: { outages: report.Outage[] }) {
  const row = (outage: report.Outage) => (
    <li key={outage.id}>
      <strong>{outage.app}</strong>
      <span>
        <LocalTime iso={outage.started_at.toISOString()} />, {outage.ended_at ? `down for ${report.duration(outage.seconds)}` : `still down after ${report.duration(outage.seconds)}`}
      </span>
    </li>
  );
  return (
    <section>
      <h2>Outages in the last 7 days</h2>
      <ul>{outages.slice(0, OUTAGES_SHOWN).map(row)}</ul>
      {outages.length > OUTAGES_SHOWN && (
        <details>
          <summary>Show {outages.length - OUTAGES_SHOWN} more</summary>
          <ul>{outages.slice(OUTAGES_SHOWN).map(row)}</ul>
        </details>
      )}
    </section>
  );
}

function what({ amount, currency, type }: { amount: string | null; currency: string | null; type: string }) {
  return amount === null ? type : `Paid ${report.money(amount, currency)}`;
}

function journey(delivery: report.FoundEvent) {
  const late = report.secondsLate(delivery);
  if (delivery.status === "needs_riya") return `${delivery.app} keeps refusing it.`;
  if (delivery.status === "waiting") return `${delivery.app} hasn’t got it yet. It’s safe, and we keep trying.`;
  if (delivery.was_down) return `${delivery.app} was down, so it got this ${report.duration(late)} late.`;
  return late < 10 ? `${delivery.app} got it straight away.` : `${delivery.app} got it after ${report.duration(late)}.`;
}

function answer({ answer_status, answer }: { answer_status: number | null; answer: string | null }) {
  const text = (answer ?? "").slice(0, 160);
  return answer_status === null ? text || "none yet." : `${answer_status} ${text}`;
}
