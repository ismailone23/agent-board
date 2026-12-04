import { Hono } from "hono";
import { logger } from "hono/logger";
import { migrate, sql } from "./db.ts";

const app = new Hono();
app.use("*", logger());

app.get("/api/health", async (c) => {
  const [row] = await sql`select 1 as ok, now() as at`;
  return c.json({ ok: true, db: row.ok === 1, at: row.at });
});

await migrate();
const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
console.log(`Factory Board API listening on http://${host}:${port}`);

export default { port, hostname: host, fetch: app.fetch };
