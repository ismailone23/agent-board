import { Hono } from "hono";
import { sql } from "../db.ts";
import { subscribe } from "../events.ts";
import { requireUser } from "../middleware.ts";

export const activityRoutes = new Hono();
activityRoutes.use("*", requireUser);

activityRoutes.get("/activity", async (c) => {
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const events = await sql`
    select * from events order by id desc limit ${limit}
  `;
  return c.json({ events });
});

activityRoutes.get("/stats", async (c) => {
  const [tasks] = await sql`
    select
      count(*)::int as total,
      count(*) filter (where status = 'done')::int as done,
      count(*) filter (where status in ('review','validated'))::int as awaiting_review,
      count(*) filter (where status in ('claimed','in_progress'))::int as in_flight,
      count(*) filter (where status = 'ready')::int as queued,
      count(*) filter (where status = 'failed')::int as failed,
      count(*) filter (where status = 'blocked')::int as blocked,
      count(*) filter (where status = 'cancelled')::int as cancelled
    from tasks
  `;
  const [runs] = await sql`
    select
      count(*)::int as total,
      count(*) filter (where status = 'passed')::int as passed,
      count(*) filter (where status = 'failed')::int as failed,
      count(*) filter (where status = 'running')::int as running,
      count(*) filter (where status = 'cancelled')::int as cancelled,
      coalesce(sum(cost_usd), 0) as cost_usd,
      coalesce(sum(tokens_in + tokens_out), 0)::bigint as tokens
    from runs
  `;
  const [agents] = await sql`
    select count(*)::int as total,
           count(*) filter (where last_seen_at > now() - interval '1 hour')::int as active
    from agents where enabled
  `;
  const byAgent = await sql`
    select a.name, count(r.id)::int as runs, coalesce(sum(r.cost_usd),0) as cost
    from agents a left join runs r on r.agent_id = a.id
    group by a.id, a.name order by runs desc limit 10
  `;
  const passRate = runs.total > 0 ? Math.round((runs.passed / runs.total) * 100) : 0;
  return c.json({ tasks, runs: { ...runs, pass_rate: passRate }, agents, byAgent });});

/** Server-sent events: the live factory floor. */
activityRoutes.get("/stream", async (c) => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));

      send({ type: "hello", at: new Date().toISOString() });
      const unsubscribe = subscribe(send);
      const ping = setInterval(() => controller.enqueue(encoder.encode(`: ping\n\n`)), 20_000);

      c.req.raw.signal.addEventListener("abort", () => {
        clearInterval(ping);
        unsubscribe();
        try { controller.close(); } catch { /* already closed */ }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
});
