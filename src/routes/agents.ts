import { Hono } from "hono";
import { sql } from "../db.ts";
import { emit } from "../events.ts";
import { randomToken, sha256 } from "../auth.ts";
import type { User } from "../auth.ts";
import { body, requireUser } from "../middleware.ts";

export const agentRoutes = new Hono();
agentRoutes.use("*", requireUser);

agentRoutes.get("/", async (c) => {
  const agents = await sql`
    select a.id, a.name, a.owner_id, a.token_prefix, a.enabled, a.last_seen_at, a.created_at,
           u.name as owner_name,
           (select count(*)::int from runs r where r.agent_id = a.id) as run_count,
           (select coalesce(sum(r.cost_usd), 0) from runs r where r.agent_id = a.id) as total_cost,
           (select count(*)::int from tasks t where t.claimed_by_agent_id = a.id and t.status not in ('done','cancelled')) as active_tasks
    from agents a left join users u on u.id = a.owner_id
    order by a.created_at
  `;
  return c.json({ agents });
});

/** Create an agent. The raw token is returned exactly once. */
agentRoutes.post("/", async (c) => {
  const user = c.get("user") as User;
  const { name } = await body<{ name?: string }>(c);
  if (!name?.trim()) return c.json({ error: "name required" }, 400);

  const token = randomToken();
  const [agent] = await sql`
    insert into agents (name, owner_id, token_hash, token_prefix)
    values (${name.trim()}, ${user.id}, ${sha256(token)}, ${token.slice(0, 8)})
    returning id, name, owner_id, token_prefix, enabled, last_seen_at, created_at
  `;
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: "registered agent", entityType: "agent", entityId: agent.id, payload: { name: agent.name },
  });
  return c.json({ agent, token }, 201);
});

agentRoutes.patch("/:id", async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  const { enabled } = await body<{ enabled?: boolean }>(c);
  if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
  const [agent] = await sql`
    update agents set enabled = ${enabled} where id = ${id}
    returning id, name, owner_id, token_prefix, enabled, last_seen_at, created_at
  `;
  if (!agent) return c.json({ error: "agent not found" }, 404);
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: enabled ? "enabled agent" : "disabled agent", entityType: "agent", entityId: id,
  });
  return c.json({ agent });
});

agentRoutes.delete("/:id", async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  const [agent] = await sql`delete from agents where id = ${id} returning id, name`;
  if (!agent) return c.json({ error: "agent not found" }, 404);
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: "revoked agent", entityType: "agent", entityId: id, payload: { name: agent.name },
  });
  return c.json({ ok: true });
});

