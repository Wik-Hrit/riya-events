// Changes how a practice app behaves, until part 3 adds buttons.
// Usage: npm run practice -- store down     (apps: store, email. modes: ok, down, slow)
import postgres from "postgres";

const [app, mode] = process.argv.slice(2);
if (!["store", "email"].includes(app) || !["ok", "down", "slow"].includes(mode)) {
  console.error("Usage: npm run practice -- <store|email> <ok|down|slow>");
  process.exit(1);
}
const sql = postgres(process.env.DATABASE_URL, { prepare: false });
await sql`update apps set practice_mode = ${mode} where id = ${app}`;
await sql.end();
console.log(`${app} is now ${mode}.`);
