// Changes how a practice app behaves, until part 3 adds buttons.
// Usage: npm run practice -- store down     (apps: store, email. modes: ok, down, slow)
import { pool, sql } from "../lib/db.ts";

const [app, mode] = process.argv.slice(2);
if (!["store", "email"].includes(app) || !["ok", "down", "slow"].includes(mode)) {
  console.error("Usage: npm run practice -- <store|email> <ok|down|slow>");
  process.exit(1);
}
await sql`update apps set practice_mode = ${mode} where id = ${app}`;
await pool.end();
console.log(`${app} is now ${mode}.`);
