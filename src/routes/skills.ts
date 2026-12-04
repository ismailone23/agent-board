import { Hono } from "hono";
import { sql } from "../db.ts";
import { emit } from "../events.ts";
import { body, requireUser } from "../middleware.ts";
import type { User } from "../auth.ts";

export const skillRoutes = new Hono();
skillRoutes.use("*", requireUser);

const STATUSES = ["draft", "certified", "deprecated"];

/** List skills, optionally scoped to a project. Includes drift counts. */
skillRoutes.get("/", async (c) => {
  const projectId = c.req.query("project");
  const status = c.req.query("status");
  const q = c.req.query("q");

  const skills = await sql`
    select s.*, u.name as owner_name, p.key as project_key,
           (select count(*)::int from run_skills rs where rs.skill_id = s.id) as usage_count,
           (select count(*)::int from skills s2 where s2.name = s.name
              and (s2.project_id is not distinct from s.project_id)) as version_count
    from skills s
    left join users u on u.id = s.owner_id
    left join projects p on p.id = s.project_id
    where true
      ${projectId ? sql`and (s.project_id = ${projectId} or s.project_id is null)` : sql``}
      ${status ? sql`and s.status = ${status}` : sql``}
      ${q ? sql`and (s.name ilike ${"%" + q + "%"} or s.description ilike ${"%" + q + "%"})` : sql``}
    order by s.name, s.created_at desc
  `;
  return c.json({ skills });
});

/** Skills with more than one version — the drift report. */
skillRoutes.get("/drift", async (c) => {
  const drift = await sql`
    select name,
           count(*)::int as versions,
           array_agg(version order by created_at) as version_list,
           array_agg(distinct status) as statuses
    from skills
    group by name
    having count(*) > 1
    order by count(*) desc
  `;
  return c.json({ drift });
});

skillRoutes.get("/:id", async (c) => {
  const [skill] = await sql`
    select s.*, u.name as owner_name, p.key as project_key
    from skills s
    left join users u on u.id = s.owner_id
    left join projects p on p.id = s.project_id
    where s.id = ${c.req.param("id")}
  `;
  if (!skill) return c.json({ error: "skill not found" }, 404);

  const usage = await sql`
    select r.id, r.status, r.model, r.harness, r.started_at, t.id as task_id, t.title
    from run_skills rs
    join runs r on r.id = rs.run_id
    join tasks t on t.id = r.task_id
    where rs.skill_id = ${skill.id}
    order by r.started_at desc limit 20
  `;
  return c.json({ skill, usage });
});

skillRoutes.post("/", async (c) => {
  const user = c.get("user") as User;
  const { name, version, description, body: text, status, project_id, tags } = await body<{
    name?: string; version?: string; description?: string; body?: string;
    status?: string; project_id?: string | null; tags?: string[];
  }>(c);

  if (!name?.trim()) return c.json({ error: "name required" }, 400);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    return c.json({ error: "name must be lowercase letters, digits and dashes" }, 400);
  }
  if (status && !STATUSES.includes(status)) {
    return c.json({ error: `status must be one of ${STATUSES.join(", ")}` }, 400);
  }

  try {
    const [skill] = await sql`
      insert into skills (name, version, description, body, status, owner_id, project_id, tags)
      values (${name}, ${version ?? "1.0.0"}, ${description ?? ""}, ${text ?? ""},
              ${status ?? "draft"}, ${user.id}, ${project_id ?? null}, ${tags ?? []})
      returning *
    `;
    await emit({
      actorType: "user", actorId: user.id, actorName: user.name,
      verb: `published skill ${skill.name}@${skill.version}`, entityType: "skill", entityId: skill.id,
    });
    return c.json({ skill }, 201);
  } catch (err: any) {
    if (String(err?.code) === "23505") {
      return c.json({ error: `skill ${name}@${version ?? "1.0.0"} already exists` }, 409);
    }
    throw err;
  }
});

skillRoutes.patch("/:id", async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  const patch = await body<{
    description?: string; body?: string; status?: string; tags?: string[]; version?: string;
  }>(c);

  if (patch.status && !STATUSES.includes(patch.status)) {
    return c.json({ error: `status must be one of ${STATUSES.join(", ")}` }, 400);
  }

  const [current] = await sql`select * from skills where id = ${id}`;
  if (!current) return c.json({ error: "skill not found" }, 404);

  const [skill] = await sql`
    update skills set
      description = ${patch.description ?? current.description},
      body        = ${patch.body ?? current.body},
      status      = ${patch.status ?? current.status},
      tags        = ${patch.tags ?? current.tags},
      version     = ${patch.version ?? current.version},
      updated_at  = now()
    where id = ${id}
    returning *
  `;

  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: patch.status && patch.status !== current.status
      ? `set ${skill.name}@${skill.version} to ${patch.status}`
      : `updated skill ${skill.name}@${skill.version}`,
    entityType: "skill", entityId: id,
  });
  return c.json({ skill });
});

skillRoutes.delete("/:id", async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  const [skill] = await sql`delete from skills where id = ${id} returning name, version`;
  if (!skill) return c.json({ error: "skill not found" }, 404);
  await sql`delete from events where entity_type = 'skill' and entity_id = ${id}`;
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: "deleted skill", entityType: "system", entityId: null,
    payload: { name: skill.name, version: skill.version },
  });
  return c.json({ ok: true });
});
