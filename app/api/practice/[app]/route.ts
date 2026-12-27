import { setTimeout as wait } from "node:timers/promises";
import { sql } from "../../../../lib/db.ts";
import { BROKEN_COUPON } from "../../../../lib/samples.ts";
import { isSame, signDelivery } from "../../../../lib/signing.ts";

// A stand-in for one of Riya's apps. It checks our signature as a real app should.
export async function POST(request: Request, { params }: { params: Promise<{ app: string }> }) {
  const { app: id } = await params;
  const [app] = await sql<{ secret: string; practice_mode: string; practice_refuses: boolean }>`
    select secret, practice_mode, practice_refuses from apps where id = ${id}`;
  if (!app) return Response.json({ error: "No such app." }, { status: 404 });

  const header = (name: string) => request.headers.get(name) ?? "";
  const body = await request.text();
  const expected = signDelivery(header("webhook-id"), header("webhook-timestamp"), body, app.secret);
  if (!isSame(header("webhook-signature"), expected)) {
    return Response.json({ error: "The signature does not match." }, { status: 401 });
  }

  if (app.practice_mode === "down") return Response.json({ error: "Practice app is switched off." }, { status: 503 });
  if (app.practice_refuses && body.includes(BROKEN_COUPON)) {
    return Response.json({ error: `Unknown coupon ${BROKEN_COUPON}. Order not created.` }, { status: 422 });
  }
  if (app.practice_mode === "slow") await wait(8000);

  // The same event can arrive twice, so a careful app remembers the ids it has handled.
  const isNew = await sql`
    insert into practice_handled (app_id, event_id) values (${id}, ${header("webhook-id")})
    on conflict do nothing returning event_id`;
  return Response.json(isNew.length > 0 ? { received: header("webhook-id") } : { ignored: "Already handled this event." });
}
