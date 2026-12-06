import { Hono } from "hono";
import { sql } from "../db.ts";
import { requireUser } from "../middleware.ts";

export const dashboardRoutes = new Hono();
dashboardRoutes.use("*", requireUser);

/**
 * One call that answers "what is happening right now".
 * Keeps the home view fast: a single round trip instead of six.
 */
dashboardRoutes.get("/dashboard", async (c) => {
  const [tasks] = await sql`
    select
      count(*)::int as total,
      count(*) filter (where status = 'ready')::int as ready,
      count(*) filter (where status in ('claimed','in_progress'))::int as in_flight,
      count(*) filter (where status = 'review')::int as needs_review,
      count(*) filter (where status = 'done')::int as done,
      count(*) filter (where status = 'failed')::int as failed,
      count(*) filter (where status = 'blocked')::int as blocked
    from tasks
  `;

  const [runs] = await sql`
    select
      count(*)::int as total,
      count(*) filter (where status = 'passed')::int as passed,
      count(*) filter (where status = 'failed')::int as failed,
      coalesce(sum(cost_usd), 0) as cost_usd,
      coalesce(sum(tokens_in + tokens_out), 0)::bigint as tokens
    from runs
  `;
  const passRate = runs.total ? Math.round((runs.passed / runs.total) * 100) : 0;

  const [agents] = await sql`
    select count(*)::int as total,
           count(*) filter (where enabled and last_seen_at > now() - interval '30 minutes')::int as online
    from agents
  `;

  const [skills] = await sql`
    select count(*)::int as total,
           count(*) filter (where status = 'certified')::int as certified
    from skills
  `;
  const drift = await sql`
    select name, count(*)::int as versions from skills
    group by name having count(*) > 1
  `;

  const [projects] = await sql`select count(*)::int as total from projects`;

  // Per-project health: the thing you want to see on an ops dashboard.
  const projectSummary = await sql`
    select p.id, p.key, p.name, p.mission, p.docs,
           (select count(*)::int from tasks t where t.project_id = p.id) as task_count,
           (select count(*)::int from tasks t where t.project_id = p.id and t.status = 'done') as done_count,
           (select count(*)::int from tasks t where t.project_id = p.id and t.status = 'review') as review_count,
           (select coalesce(sum(r.cost_usd), 0) from runs r
              join tasks t on t.id = r.task_id where t.project_id = p.id) as spend,
           (select coalesce(sum(r.tokens_in + r.tokens_out), 0)::bigint from runs r
              join tasks t on t.id = r.task_id where t.project_id = p.id) as tokens
    from projects p
    order by p.created_at
  `;

  // Work in flight: the agent avatar feed people actually want to see.
  const inFlight = await sql`
    select t.id, t.title, t.status, t.priority, p.key as project_key,
           a.name as agent_name, t.updated_at
    from tasks t
    join projects p on p.id = t.project_id
    left join agents a on a.id = t.claimed_by_agent_id
    where t.status in ('claimed','in_progress','review','blocked','failed')
    order by
      case t.status when 'blocked' then 0 when 'failed' then 1 when 'in_progress' then 2 when 'claimed' then 3 else 4 end,
      t.updated_at desc
    limit 8
  `;

  // Ready queue: what an agent would pick next.
  const ready = await sql`
    select t.id, t.title, t.priority, t.project_id, p.key as project_key
    from tasks t join projects p on p.id = t.project_id
    where t.status = 'ready'
    order by t.priority asc, t.created_at asc
    limit 5
  `;

  // Projects missing the context that makes agents useful.
  const incomplete = await sql`
    select id, key, name, mission, out_of_scope, docs
    from projects
    order by created_at
  `;
  const needsContext = incomplete
    .map((p) => {
      const missing: string[] = [];
      if (!p.mission?.trim()) missing.push("mission");
      if (!(p.out_of_scope ?? []).length) missing.push("non-goals");
      if (!Object.values(p.docs ?? {}).some((v) => String(v ?? "").trim())) missing.push("docs");
      return { id: p.id, key: p.key, name: p.name, missing };
    })
    .filter((p) => p.missing.length);

  const recent = await sql`
    select * from events order by id desc limit 12
  `;

  return c.json({
    tasks,
    runs: { ...runs, pass_rate: passRate },
    agents,
    skills: { ...skills, drift: drift.length, drift_names: drift.map((d) => d.name) },
    projects,
    projectSummary,
    inFlight,
    ready,
    needsContext,
    recent,
  });
});
