import type { Alert } from "../lib/alerts.ts";
import { LocalTime } from "./small-parts.tsx";

// Says whether Riya was told about a problem, for anyone who can't see her Discord.
export function AlertLine({ alert }: { alert: Alert }) {
  if (alert.sent_at) return <>Discord message sent at <LocalTime iso={alert.sent_at.toISOString()} seconds />.</>;
  if (alert.held_back) return <>No message sent: the limit of 6 an hour was reached.</>;
  if (alert.resolved_at) return <>Fixed before a message was sent.</>;
  return <>{alert.error ?? "Sending a Discord message."} {alert.error && "We’ll try again in a minute."}</>;
}
