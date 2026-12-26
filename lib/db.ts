import postgres from "postgres";

// Supabase's pooler shares connections, so prepared statements must be off.
// Senders give up after a few seconds, so we stop waiting for a connection early.
export const sql = postgres(process.env.DATABASE_URL ?? "", {
  prepare: false,
  max: Number(process.env.DATABASE_CONNECTIONS ?? 3),
  connect_timeout: 4,
  idle_timeout: 20,
});
