"use server";

import { refresh } from "next/cache";
import { sql } from "../../lib/db.ts";
import { sendBrokenPayment, sendSamples } from "../../lib/samples.ts";
import { siteUrl } from "../../lib/worker.ts";

// This page is public, so it accepts only these choices and has an hourly limit.
const COUNTS = [1, 10, 100];
const MODES = ["ok", "down", "slow"];
const HOURLY_LIMIT = 3000;

export async function send(count: number): Promise<string> {
  if (!COUNTS.includes(count)) return "Choose 1, 10 or 100 events.";
  try {
    const [recent] = await sql<{ count: number }>`
      select count(*)::int as count from events where received_at > now() - interval '1 hour'`;
    if (recent.count + count > HOURLY_LIMIT) return "That’s a lot of practice for one hour. Please try again later.";

    const saved = await sendSamples(count, siteUrl());
    refresh();
    if (saved < count) return `Only ${saved} of ${count} were saved. The rest were refused. Please try again.`;
    return count === 1 ? "1 event sent and saved." : `${count} events sent and saved.`;
  } catch (error) {
    console.error("Could not send samples:", error);
    return "We can’t reach the database, so nothing was sent. Please try again.";
  }
}

// Sends a payment the Store app always refuses, then a normal one. Accepting the second
// proves the app is working, so the first payment is the problem.
export async function setRefusing(refuses: boolean): Promise<string> {
  try {
    if (!refuses) {
      await sql`update apps set practice_refuses = false where id = 'store'`;
      refresh();
      return "Fixed. Now open your report and tap Send again.";
    }
    await sql`update apps set practice_refuses = true, practice_mode = 'ok' where id = 'store'`;
    const saved = (await sendBrokenPayment(siteUrl())) + (await sendSamples(1, siteUrl()));
    refresh();
    return saved === 2 ? "Sent. Your report turns red in under a minute." : "Not everything was saved. Please try again.";
  } catch (error) {
    console.error("Could not send a broken payment:", error);
    return "We can’t reach the database. Please try again.";
  }
}

export async function setMode(appId: string, mode: string): Promise<string> {
  if (!MODES.includes(mode)) return "Choose Works, Fails or Slow.";
  try {
    await sql`update apps set practice_mode = ${mode} where id = ${appId}`;
    refresh();
    return "";
  } catch (error) {
    console.error("Could not change the practice app:", error);
    return "That didn’t change, because we can’t reach the database. Please try again.";
  }
}
