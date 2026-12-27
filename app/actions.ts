"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { sendDeliveredAgain, sendMissingAgain } from "../lib/resend.ts";
import { runWorker } from "../lib/worker.ts";

const isId = (id: unknown): id is string => typeof id === "string" && /^\d{1,15}$/.test(id);

export async function sendAgain(what: "refused" | "outage" | "event" | "delivered", id = ""): Promise<string> {
  if (what !== "refused" && !isId(id)) return "We can’t find that event.";
  try {
    if (what === "delivered") return await sendDeliveredAgain(id);
    const message = await sendMissingAgain(what === "refused" ? { refused: true } : what === "outage" ? { outageId: id } : { eventId: id });
    after(runWorker);
    return message;
  } catch (error) {
    console.error("Could not send again:", error);
    return "We can’t reach the database, so nothing was sent. Please try again.";
  } finally {
    refresh();
  }
}
