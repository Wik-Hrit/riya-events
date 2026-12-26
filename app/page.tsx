import { sql } from "../lib/db.ts";

export const dynamic = "force-dynamic";

// A placeholder until the morning report. It has no login yet, so it shows no event contents.
export default async function Home() {
  let count: number;
  try {
    [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from events`;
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
    </main>
  );
}
