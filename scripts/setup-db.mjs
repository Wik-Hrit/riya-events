// Creates the tables. Safe to run again.
import { readFile } from "node:fs/promises";
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, { prepare: false, onnotice: () => {} });
await sql.unsafe(await readFile("db/schema.sql", "utf8"));
await sql.end();
console.log("Tables are ready.");
