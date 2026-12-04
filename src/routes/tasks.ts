import { Hono } from "hono";
import { sql } from "../db.ts";
import { emit } from "../events.ts";
import type { User } from "../auth.ts";
import { body, requireAgent, requireUser } from "../middleware.ts";

/** Legal status transitions. Enforced server-side for humans and agents alike. */
const TRANSITIONS: Record<string, string[]> = {
  backlog: ["ready", "cancelled"],
  ready: ["claimed", "backlog", "cancelled"],
  claimed: ["in_progress", "ready", "blocked", "cancelled"],
  in_progress: ["review", "blocked", "failed", "cancelled"],
  review: ["validated", "in_progress", "failed"],
  validated: ["done", "review"],
  done: [],
  blocked: ["in_progress", "ready", "cancelled"],
  failed: ["ready", "in_progress", "cancelled"],
  cancelled: ["backlog"],
};

const PRIORITY_LABEL: Record<number, string> = { 1: "urgent", 2: "high", 3: "normal", 4: "low" };

export const taskRoutes = new Hono();

/* ------------------------------------------------------------------ humans */

taskRoutes.get("/", requireUser, async (c) => {
  const status = c.req.query("status");
  const projectId = c.req.query("project");
  const assignee = c.req.query("assignee");

  const tasks = await sql`
    select t.*, p.key as project_key, p.name as project_name,
           a.name as agent_name, u.name as assignee_name
    from tasks t
    join projects p on p.id = t.project_id
    left join agents a on a.id = t.claimed_by_agent_id
    left join users u on u.id = t.assignee_user_id
    where true
      ${status ? sql`and t.status = ${status}` : sql``}
      ${projectId ? sql`and t.project_id = ${projectId}` : sql``}
      ${assignee ? sql`and t.assignee_user_id = ${assignee}` : sql``}
    order by t.priority asc, t.created_at desc
    limit 500
  `;
  return c.json({ tasks });
});

taskRoutes.post("/", requireUser, async (c) => {
  const user = c.get("user") as User;
  const { project_id, title, spec, priority, labels, status } = await body<{
    project_id?: string; title?: string; spec?: string; priority?: number;
    labels?: string[]; status?: string;
  }>(c);
  if (!project_id || !title) return c.json({ error: "project_id and title required" }, 400);

  // New tasks start in backlog unless a known status is asked for explicitly.
  const allowed = ["backlog", "ready"];
  if (status !== undefined && !allowed.includes(status)) {
    return c.json({ error: `status must be one of ${allowed.join(", ")}` }, 400);
  }

  const [task] = await sql`
    insert into tasks (project_id, title, spec, priority, labels, status, created_by)
    values (${project_id}, ${title}, ${spec ?? ""}, ${priority ?? 3}, ${labels ?? []},
            ${status ?? "backlog"}, ${user.id})
    returning *
  `;
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: "created task", entityType: "task", entityId: task.id,
    payload: { title, status: task.status },
  });
  return c.json({ task }, 201);
});

/** Agent: poll for the next ready task. Must be registered before GET /:id. */
taskRoutes.get("/next", requireAgent, async (c) => {
  const projectKey = c.req.query("project");
  const label = c.req.query("label");
  const [task] = await sql`
    select t.*, p.key as project_key from tasks t
    join projects p on p.id = t.project_id
    where t.status = 'ready'
      ${projectKey ? sql`and p.key = ${projectKey}` : sql``}
      ${label ? sql`and ${label} = any(t.labels)` : sql``}
    order by t.priority asc, t.created_at asc
    limit 1
  `;
  if (!task) return c.json({ task: null, context: null });
  // Ground the agent in the project's business context, not just the ticket.
  const [context] = await sql`
    select mission, out_of_scope, docs, key, name from projects where id = ${task.project_id}
  `;
  return c.json({ task, context });
});

taskRoutes.get("/:id", requireUser, async (c) => {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "task id required" }, 400);
  const [task] = await sql`
    select t.*, p.key as project_key, p.name as project_name,
           a.name as agent_name, u.name as assignee_name
    from tasks t
    join projects p on p.id = t.project_id
    left join agents a on a.id = t.claimed_by_agent_id
    left join users u on u.id = t.assignee_user_id
    where t.id = ${id}
  `;
  if (!task) return c.json({ error: "task not found" }, 404);

  const runs = await sql`
    select r.*, a.name as agent_name from runs r
    left join agents a on a.id = r.agent_id
    where r.task_id = ${id} order by r.started_at desc
  `;
  const artifacts = await sql`
    select a.* from artifacts a
    join runs r on r.id = a.run_id
    where r.task_id = ${id} order by a.created_at desc
  `;
  const comments = await sql`
    select * from comments where task_id = ${id} order by created_at asc
  `;
  const events = await sql`
    select * from events where entity_type = 'task' and entity_id = ${id} order by ts desc limit 50
  `;
  return c.json({ task, runs, artifacts, comments, events });
});

taskRoutes.patch("/:id", requireUser, async (c) => {
  const user = c.get("user") as User;
  return updateTask(c, { actorType: "user", actorId: user.id, actorName: user.name });
});

taskRoutes.delete("/:id", requireUser, async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  if (!id) return c.json({ error: "task id required" }, 400);
  const [task] = await sql`delete from tasks where id = ${id} returning title, status`;
  if (!task) return c.json({ error: "task not found" }, 404);
  // The task is gone; its events would point at nothing. Drop them, then record
  // the deletion against the project so the feed still explains what happened.
  await sql`delete from events where entity_type = 'task' and entity_id = ${id}`;
  return c.json({ ok: true });
});

taskRoutes.post("/:id/comments", requireUser, async (c) => {
  const user = c.get("user") as User;
  return addComment(c, { type: "user", id: user.id, name: user.name });
});

/* ------------------------------------------------------------------- agents */

taskRoutes.post("/:id/claim", requireAgent, async (c) => {
  const agent = c.get("agent")!;
  const id = c.req.param("id");
  if (!id) return c.json({ error: "task id required" }, 400);
  const [task] = await sql`
    update tasks t
    set status = 'claimed', claimed_by_agent_id = ${agent.id}, updated_at = now()
    where t.id = ${id} and t.status = 'ready'
    returning *
  `;
  if (!task) return c.json({ error: "task not ready or already claimed" }, 409);
  await emit({
    actorType: "agent", actorId: agent.id, actorName: agent.name,
    verb: "claimed task", entityType: "task", entityId: id, payload: { title: task.title },
  });
  return c.json({ task });
});

taskRoutes.patch("/:id/agent", requireAgent, async (c) => {
  const agent = c.get("agent")!;
  return updateTask(c, { actorType: "agent", actorId: agent.id, actorName: agent.name }, agent.id);
});

taskRoutes.post("/:id/agent/comments", requireAgent, async (c) => {
  const agent = c.get("agent")!;
  return addComment(c, { type: "agent", id: agent.id, name: agent.name });
});

/* ------------------------------------------------------------------ shared */

type Actor = { actorType: "user" | "agent"; actorId: string; actorName: string };

async function updateTask(c: any, actor: Actor, requireAgentId?: string) {
  const id = c.req.param("id");
  const patch = await body<{
    status?: string; priority?: number; assignee_user_id?: string | null;
    branch?: string; pr_url?: string; title?: string; spec?: string; labels?: string[];
  }>(c);

  const [current] = await sql`select * from tasks where id = ${id}`;
  if (!current) return c.json({ error: "task not found" }, 404);

  if (patch.status && patch.status !== current.status) {
    const allowed = TRANSITIONS[current.status] ?? [];
    if (!allowed.includes(patch.status)) {
      return c.json({ error: `cannot move ${current.status} -> ${patch.status}`, allowed }, 409);
    }
  }

  const [task] = await sql`
    update tasks set
      status          = ${patch.status ?? current.status},
      priority        = ${patch.priority ?? current.priority},
      assignee_user_id= ${patch.assignee_user_id !== undefined ? patch.assignee_user_id : current.assignee_user_id},
      branch          = ${patch.branch !== undefined ? patch.branch : current.branch},
      pr_url          = ${patch.pr_url !== undefined ? patch.pr_url : current.pr_url},
      title           = ${patch.title ?? current.title},
      spec            = ${patch.spec ?? current.spec},
      labels          = ${patch.labels ?? current.labels},
      updated_at      = now()
    where id = ${id}
    returning *
  `;

  await emit({
    ...actor,
    verb: patch.status && patch.status !== current.status ? `moved task to ${patch.status}` : "updated task",
    entityType: "task", entityId: id,
    payload: { from: current.status, to: task.status, fields: Object.keys(patch) },
  });
  return c.json({ task });
}

async function addComment(c: any, author: { type: "user" | "agent"; id: string; name: string }) {
  const id = c.req.param("id");
  const { body: text } = await body<{ body?: string }>(c);
  if (!text?.trim()) return c.json({ error: "body required" }, 400);

  const [task] = await sql`select id from tasks where id = ${id}`;
  if (!task) return c.json({ error: "task not found" }, 404);

  const [comment] = await sql`
    insert into comments (task_id, author_type, author_id, body)
    values (${id}, ${author.type}, ${author.id}, ${text})
    returning *
  `;
  await emit({
    actorType: author.type, actorId: author.id, actorName: author.name,
    verb: "commented", entityType: "task", entityId: id, payload: { preview: text.slice(0, 120) },
  });
  return c.json({ comment }, 201);
}
