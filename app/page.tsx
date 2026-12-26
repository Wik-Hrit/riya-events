import Link from "next/link";
import { sql } from "../lib/db.ts";

export const dynamic = "force-dynamic";

type AppCount = { id: string; name: string; is_down: boolean; delivered: number; waiting: number; needs_riya: number };

// A placeholder until the morning report. It has no login yet, so it shows no event contents.
export default async function Home() {
  let count: number;
  let apps: AppCount[];
  try {
    [{ count }] = await sql<{ count: number }>`select count(*)::int as count from events`;
    apps = await sql<AppCount>`
      select apps.id, name, down_since is not null as is_down,
        count(*) filter (where status = 'delivered')::int as delivered,
        count(*) filter (where status = 'waiting')::int as waiting,
        count(*) filter (where status = 'needs_riya')::int as needs_riya
      from apps left join deliveries on app_id = apps.id
      group by apps.id order by name`;
  } catch (error) {
    console.error("Could not read events:", error);
    return (
      <main>
        <h1>We can’t reach the database.</h1>
        <p>New events are being refused, not lost quietly. Stripe and Shopify will try again. GitHub won’t.</p>
      </main>
    );
  }

  return (
    <main>
      <h1>{count === 0 ? "Nothing has arrived yet." : `${count} ${count === 1 ? "event" : "events"} saved.`}</h1>
      <p>{count === 0 ? "Events will be counted here as they come in." : "Each one was saved before we told the sender OK."}</p>
      <ul>
        {apps.map((app) => (
          <li key={app.id}>
            <strong>{app.name}</strong> {app.is_down ? "is not answering. We keep trying. " : ""}
            {app.delivered} delivered, {app.waiting} waiting{app.needs_riya > 0 && `, ${app.needs_riya} need you`}
          </li>
        ))}
      </ul>
      <Link href="/practice" className="button">Try it with sample events</Link>
    </main>
  );
}
