import { attachDatabasePool } from "@vercel/functions";
import pg from "pg";

const url = process.env.DATABASE_URL ?? "";

// Vercel runs many copies of this app during a burst, and Supabase allows 200 connections
// in total. So each copy uses one, and gives it back before Vercel pauses the copy.
export const pool = new pg.Pool({
  connectionString: url,
  max: 1,
  idleTimeoutMillis: 5_000,
  connectionTimeoutMillis: 4_000, // Senders give up after a few seconds, so we do too.
  // Encrypts the connection. Supabase signs its certificate itself, so we can't check who issued it.
  ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
});
pool.on("error", (error) => console.error("A database connection dropped:", error.message));
attachDatabasePool(pool);

// Lets us write sql`select ... where id = ${id}`. Values are sent separately from the
// query text, so nothing inside an event can change the query.
export async function sql<Row = any>(text: TemplateStringsArray, ...values: unknown[]): Promise<Row[]> {
  const query = text.reduce((before, after, i) => `${before}$${i}${after}`);
  return (await pool.query(query, values)).rows;
}
