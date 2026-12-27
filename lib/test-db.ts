import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

// Starts a real temporary Postgres for a test file. Each file needs its own port.
export async function startTestDb(port: number) {
  const pg = await PGlite.create();
  const server = new PGLiteSocketServer({ db: pg, port, maxConnections: 10 });
  await server.start();
  process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
  const { pool, sql } = await import("./db.ts");
  await pool.query(await readFile("db/schema.sql", "utf8"));

  const stop = async () => {
    await pool.end();
    await server.stop();
    await pg.close();
  };
  return { sql, stop };
}
