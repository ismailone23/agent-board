import { Hono } from "hono";
import { sql } from "../db.ts";
import { emit } from "../events.ts";
import { body, requireAgent } from "../middleware.ts";

export const agentApi = new Hono();
agentApi.use("*", requireAgent);

agentApi.get("/whoami", (c) => c.json({ agent: c.get("agent") }));

/** Start a run against a task the agent owns. */
agentApi.post("/runs", async (c) => {
  const agent = c.get("agent")!;
  const { task_id, model, harness, skills } = await body<{
    task_id?: string; model?: string; harness?: string; skills?: string[];
  }>(c);
  if (!task_id) return c.json({ error: "task_id required" }, 400);

  const [task] = await sql`
    select id, status, claimed_by_agent_id from tasks where id = ${task_id}
  `;
  if (!task) return c.json({ error: "task not found" }, 404);
  if (task.claimed_by_agent_id !== agent.id) return c.json({ error: "task is not claimed by this agent" }, 403);
  if (task.status === "done" || task.status === "cancelled") return c.json({ error: `task is ${task.status}` }, 409);

  const [run] = await sql`
    insert into runs (task_id, agent_id, model, harness)
    values (${task_id}, ${agent.id}, ${model ?? null}, ${harness ?? null})
    returning *
  `;

  // Record which registry skills this run used, so version drift is visible.
  // Accepts either skill UUIDs or "name@version" references.
  const used: string[] = [];
  for (const ref of skills ?? []) {
    const [skill] = ref.includes("@")
      ? await sql`select id, name, version from skills where name = ${ref.split("@")[0]} and version = ${ref.split("@")[1]} limit 1`
      : await sql`select id, name, version from skills where id::text = ${ref} limit 1`;
    if (skill) {
      await sql`insert into run_skills (run_id, skill_id) values (${run.id}, ${skill.id}) on conflict do nothing`;
      used.push(`${skill.name}@${skill.version}`);
    }
  }

  // A claimed task that starts running is in progress.
  await sql`
    update tasks set status = 'in_progress', updated_at = now()
    where id = ${task_id} and status in ('claimed','blocked','failed')
  `;
  await emit({
    actorType: "agent", actorId: agent.id, actorName: agent.name,
    verb: "started run", entityType: "run", entityId: run.id,
    payload: { task_id, model, harness, skills: used },
  });
  return c.json({ run, skills: used }, 201);
});

/** Finish a run and record usage + outcome. */
agentApi.post("/runs/:id/finish", async (c) => {
  const agent = c.get("agent")!;
  const id = c.req.param("id");
  const { status, tokens_in, tokens_out, cost_usd, summary, log_url } = await body<{
    status?: string; tokens_in?: number; tokens_out?: number; cost_usd?: number; summary?: string; log_url?: string;
  }>(c);

  const allowed = ["passed", "failed", "needs_human", "cancelled"];
  if (!status || !allowed.includes(status)) {
    return c.json({ error: `status must be one of ${allowed.join(", ")}` }, 400);
  }

  const [run] = await sql`
    update runs set
      status     = ${status},
      ended_at   = now(),
      tokens_in  = ${Math.max(0, Math.round(tokens_in ?? 0))},
      tokens_out = ${Math.max(0, Math.round(tokens_out ?? 0))},
      cost_usd   = ${Math.max(0, cost_usd ?? 0)},
      summary    = ${summary ?? null},
      log_url    = ${log_url ?? null}
    where id = ${id} and agent_id = ${agent.id} and status = 'running'
    returning *
  `;
  if (!run) return c.json({ error: "run not found, not yours, or already finished" }, 404);

  // Drive the task forward based on the run outcome.
  const nextTaskStatus =
    status === "passed" ? "review" :
    status === "failed" ? "failed" :
    status === "needs_human" ? "review" : null;
  if (nextTaskStatus) {
    await sql`
      update tasks set status = ${nextTaskStatus}, updated_at = now()
      where id = ${run.task_id} and status not in ('done','cancelled')
    `;
  }

  await emit({
    actorType: "agent", actorId: agent.id, actorName: agent.name,
    verb: `finished run (${status})`, entityType: "run", entityId: run.id,
    payload: { task_id: run.task_id, tokens_in: run.tokens_in, tokens_out: run.tokens_out, cost_usd: run.cost_usd },
  });
  return c.json({ run });
});

/** Attach proof of work to a run. */
agentApi.post("/runs/:id/artifacts", async (c) => {
  const agent = c.get("agent")!;
  const id = c.req.param("id");
  const { kind, url, meta } = await body<{ kind?: string; url?: string; meta?: Record<string, unknown> }>(c);
  if (!url) return c.json({ error: "url required" }, 400);
  const kinds = ["log", "screenshot", "patch", "test_report", "coverage", "other"];
  if (kind && !kinds.includes(kind)) return c.json({ error: `kind must be one of ${kinds.join(", ")}` }, 400);

  const [run] = await sql`select id, task_id from runs where id = ${id} and agent_id = ${agent.id}`;
  if (!run) return c.json({ error: "run not found or not yours" }, 404);

  const [artifact] = await sql`
    insert into artifacts (run_id, kind, url, meta)
    values (${id}, ${kind ?? "log"}, ${url}, ${sql.json((meta ?? {}) as any)})
    returning *
  `;
  await emit({
    actorType: "agent", actorId: agent.id, actorName: agent.name,
    verb: `attached ${artifact.kind}`, entityType: "run", entityId: id, payload: { task_id: run.task_id },
  });
  return c.json({ artifact }, 201);
});
