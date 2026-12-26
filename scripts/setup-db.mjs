// Creates the tables. Safe to run again.
// Add your live address to set the alarm clock too: npm run db -- https://your-site.vercel.app
import { readFile } from "node:fs/promises";
import { pool } from "../lib/db.ts";

const site = process.argv[2] && new URL(process.argv[2]).origin;

await pool.query(await readFile("db/schema.sql", "utf8"));
console.log("Tables are ready.");
if (site) {
  await pool.query((await readFile("db/alarm.sql", "utf8")).replaceAll("SITE_URL", site));
  console.log(`The alarm clock will wake ${site}.`);
}
await pool.end();
