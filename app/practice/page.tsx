import type { Metadata } from "next";
import Link from "next/link";
import { getAlerts } from "../../lib/alerts.ts";
import { sql } from "../../lib/db.ts";
import { AlertLine } from "../alert-line.tsx";
import { Practice, type PracticeApp } from "./practice.tsx";

export const metadata: Metadata = { title: "Practice" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function PracticePage() {
  const apps = await sql<PracticeApp>`
    select apps.id, name, practice_mode as mode, practice_refuses as refuses, down_since is not null as is_down,
      count(*) filter (where status = 'delivered')::int as delivered,
      count(*) filter (where status = 'waiting')::int as waiting,
      count(*) filter (where status = 'needs_riya')::int as refused
    from apps left join deliveries on app_id = apps.id
    group by apps.id order by name desc`.catch((error) => {
    console.error("Could not read the practice apps:", error);
    return null;
  });

  const [latest] = await getAlerts().catch(() => []);

  return (
    <main className="practice">
      <Link href="/" className="back">Morning report</Link>
      <h1>Make an app fail, send events, then make it work again.</h1>
      {apps ? <Practice apps={apps} /> : <p>We can’t reach the database right now. Refresh the page to try again.</p>}
      {latest && <p>Latest alert: <AlertLine alert={latest} /></p>}
      <Link href="/" className="button secondary">See your morning report</Link>
    </main>
  );
}
