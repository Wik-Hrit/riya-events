import Link from "next/link";
import { getAlerts, type Alert } from "../lib/alerts.ts";
import * as report from "../lib/report.ts";
import { AlertLine } from "./alert-line.tsx";
import { sendAgain } from "./actions.ts";
import { ActionButton, CopyEmails, LocalTime, Refresh } from "./small-parts.tsx";

export const dynamic = "force-dynamic";

const CUSTOMERS_SHOWN = 6;
const OUTAGES_SHOWN = 5;
const ALERTS_SHOWN = 5;
const SHORTEST_SEARCH = 3;

type Props = { searchParams: Promise<{ customer?: string | string[] }> };

export default async function MorningReport({ searchParams }: Props) {
  const { customer } = await searchParams;
  const search = String(customer ?? "").trim();
  let data: report.Report;
  let alerts: Alert[];
  let matches: string[] = [];
  let found: report.FoundEvent[] = [];
  try {
    data = await report.getReport();
    alerts = await getAlerts();
    if (search.length >= SHORTEST_SEARCH) matches = await report.matchCustomers(search);
    if (matches.length === 1) found = await report.getCustomerEvents(matches[0]);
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
      <p className="intro">
        Catches Stripe, Shopify and GitHub events when your server is down, and delivers them when it’s back.{" "}
        <Link href="/practice">Practice an outage</Link>
      </p>
      <h1 className={tone}>{title}</h1>
      <p className="detail">{detail}</p>
      {data.apps.map((app) => app.down_seconds !== null && <p key={app.name}>On the last try, your {app.name} {report.plainReason(app.answer_status, app.answer)}</p>)}

      {alerts.filter((alert) => !alert.resolved_at).map((alert) => <p key={alert.id}><AlertLine alert={alert} /></p>)}

      {data.stuck.length > 0 && <Stuck events={data.stuck} />}
      {data.everEvents && (
        <section id="customer">
          <h2>Has a customer written in?</h2>
          <form action="/#customer" className="search">
            <input type="search" name="customer" defaultValue={search} required minLength={SHORTEST_SEARCH} inputMode="email" autoCapitalize="none" placeholder="Email or part of it" aria-label="Customer’s email, or part of it" />
            <button>Look up</button>
          </form>
          {search.length >= SHORTEST_SEARCH && <Found search={search} matches={matches} events={found} />}
        </section>
      )}
      {customers.length > 0 && <Affected customers={customers} isRecent={data.outages.some((outage) => outage.is_recent)} />}
      {data.outages.length > 0 && <Outages outages={data.outages} />}
      {alerts.length > 0 && <Alerts alerts={alerts.slice(0, ALERTS_SHOWN)} />}

      {data.everEvents && <Link href="/events" className="button secondary">All events</Link>}{" "}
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
            <Link href={`/event/${event.event_id}`}>{event.customer ?? report.eventTitle(event)}</Link>
            <span>{report.eventTitle(event)}. Refused {report.times(event.tries)}. Your {event.app} {report.plainReason(event.answer_status, event.answer)}</span>
          </li>
        ))}
      </ul>
      {events.length > CUSTOMERS_SHOWN && <p>And {events.length - CUSTOMERS_SHOWN} more.</p>}
      <ActionButton label={events.length === 1 ? "Send again" : `Send all ${events.length} again`} action={sendAgain.bind(null, "refused", "")} hint="Open one to see your app’s full answer. Fix your app first, then send again. Anything already delivered is skipped." />
    </section>
  );
}

function Found({ search, matches, events }: { search: string; matches: string[]; events: report.FoundEvent[] }) {
  if (matches.length === 0) {
    return (
      <div className="found" role="status">
        <p className="answer">We never received a payment or order from “{search}”.</p>
        <p>Check Stripe next. They may have paid with a different email.</p>
      </div>
    );
  }
  if (matches.length > 1) {
    return (
      <div className="found" role="status">
        <p className="answer">{matches.length} customers match “{search}”. Which one wrote in?</p>
        <ul>
          {matches.map((email) => (
            <li key={email}><Link href={`/?customer=${encodeURIComponent(email)}#customer`}>{email}</Link></li>
          ))}
        </ul>
      </div>
    );
  }
  const story = report.customerStory(matches[0], events);
  return (
    <div className="found" role="status">
      <p className="answer">{story.title}</p>
      {story.apps.map((sentence) => <p key={sentence}>{sentence}</p>)}
      <Group title="Not delivered yet" events={story.undelivered} />
      <Group title="Arrived late" events={story.late} />
      <Group title="Arrived on time" events={story.onTime} />
      {story.undelivered.length === 0 && <p className="hint">If the order still isn’t there, the problem is inside your app: it accepted everything above.</p>}
    </div>
  );
}

function Group({ title, events }: { title: string; events: report.FoundEvent[][] }) {
  if (events.length === 0) return null;
  const row = (deliveries: report.FoundEvent[]) => (
    <li key={deliveries[0].event_id}>
      <Link href={`/event/${deliveries[0].event_id}`}>{report.eventTitle(deliveries[0])}</Link>
      <span><LocalTime iso={deliveries[0].received_at.toISOString()} /></span>
      <dl>
        {deliveries.map((delivery) => (
          <div key={delivery.app}>
            <dt>{delivery.app}</dt>
            <dd className={delivery.status !== "delivered" || report.isLate(delivery) ? "waiting" : ""}>{journey(delivery)}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
  return (
    <div className="group">
      <h3>{title} ({events.length})</h3>
      <ul>{events.slice(0, CUSTOMERS_SHOWN).map(row)}</ul>
      {events.length > CUSTOMERS_SHOWN && (
        <details>
          <summary>Show {events.length - CUSTOMERS_SHOWN} more</summary>
          <ul>{events.slice(CUSTOMERS_SHOWN).map(row)}</ul>
        </details>
      )}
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
      <Link href={`/outage/${outage.id}`}>{outage.app}: see what happened</Link>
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

function Alerts({ alerts }: { alerts: Alert[] }) {
  return (
    <section>
      <h2>Latest alerts</h2>
      <ul>
        {alerts.map((alert) => (
          <li key={alert.id}>
            <strong>{alert.app} {alert.kind === "down" ? "stayed down" : "kept refusing an event"}</strong>
            <span><AlertLine alert={alert} /></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function journey(delivery: report.FoundEvent) {
  if (delivery.status === "needs_riya") return "Keeps refusing it";
  if (delivery.status === "waiting") return "Waiting, still trying";
  return report.isLate(delivery) ? `${report.duration(report.secondsLate(delivery))} late` : "On time";
}
