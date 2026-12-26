import { after } from "next/server";
import { sql } from "../../../lib/db.ts";
import { isSame } from "../../../lib/signing.ts";
import { runWorker } from "../../../lib/worker.ts";

export const maxDuration = 60;

// The alarm clock calls this. We answer at once and do the sending afterwards.
export async function POST(request: Request) {
  const [alarm] = await sql<{ password: string }[]>`select password from alarm`;
  if (!alarm || !isSame(request.headers.get("authorization") ?? "", `Bearer ${alarm.password}`)) {
    return Response.json({ error: "Wrong password." }, { status: 401 });
  }
  after(runWorker);
  return Response.json({ awake: true }, { status: 202 });
}
