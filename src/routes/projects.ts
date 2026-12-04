import { Hono } from "hono";
import { sql } from "../db.ts";
import { emit } from "../events.ts";
import { body, requireUser } from "../middleware.ts";
import type { User } from "../auth.ts";

export const projectRoutes = new Hono();
projectRoutes.use("*", requireUser);

/** Doc keys a project may carry. Free-form is allowed; these get nice labels. */
export const DOC_KEYS = [
  "architecture", "conventions", "testing", "deployment", "security", "glossary",
] as const;

projectRoutes.get("/", async (c) => {
  const projects = await sql`
    select p.*,
           (select count(*)::int from tasks t where t.project_id = p.id) as task_count,
           (select count(*)::int from tasks t where t.project_id = p.id and t.status = 'done') as done_count,
           (select count(*)::int from skills s where s.project_id = p.id or s.project_id is null) as skill_count
    from projects p
    order by p.created_at
  `;
  return c.json({ projects, docKeys: DOC_KEYS });
});

projectRoutes.post("/", async (c) => {
  const user = c.get("user") as User;
  const { key, name, description, mission, out_of_scope, docs } = await body<{
    key?: string; name?: string; description?: string;
    mission?: string; out_of_scope?: string[]; docs?: Record<string, unknown>;
  }>(c);

  if (!key || !name) return c.json({ error: "key and name required" }, 400);
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) {
    return c.json({ error: "key must be 2-10 uppercase letters/digits" }, 400);
  }

  try {
    const [project] = await sql`
      insert into projects (key, name, description, mission, out_of_scope, docs)
      values (${key}, ${name}, ${description ?? ""}, ${mission ?? ""},
              ${out_of_scope ?? []}, ${sql.json((docs ?? {}) as any)})
      returning *
    `;
    await emit({
      actorType: "user", actorId: user.id, actorName: user.name,
      verb: "created project", entityType: "project", entityId: project.id,
      payload: { key, name },
    });
    return c.json({ project }, 201);
  } catch (err: any) {
    if (String(err?.code) === "23505") return c.json({ error: "project key already exists" }, 409);
    throw err;
  }
});

projectRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [project] = await sql`select * from projects where id = ${id}`;
  if (!project) return c.json({ error: "project not found" }, 404);

  const tasks = await sql`
    select t.*, a.name as agent_name from tasks t
    left join agents a on a.id = t.claimed_by_agent_id
    where t.project_id = ${id}
    order by t.priority asc, t.created_at desc
  `;
  const skills = await sql`
    select s.*, u.name as owner_name from skills s
    left join users u on u.id = s.owner_id
    where s.project_id = ${id} or s.project_id is null
    order by s.name, s.version
  `;
  return c.json({ project, tasks, skills, docKeys: DOC_KEYS });
});

projectRoutes.patch("/:id", async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  const patch = await body<{
    name?: string; description?: string; mission?: string;
    out_of_scope?: string[]; docs?: Record<string, unknown>;
  }>(c);

  const [current] = await sql`select * from projects where id = ${id}`;
  if (!current) return c.json({ error: "project not found" }, 404);

  const [project] = await sql`
    update projects set
      name         = ${patch.name ?? current.name},
      description  = ${patch.description ?? current.description},
      mission      = ${patch.mission ?? current.mission},
      out_of_scope = ${patch.out_of_scope ?? current.out_of_scope},
      docs         = ${patch.docs !== undefined ? sql.json(patch.docs as any) : sql.json(current.docs as any)}
    where id = ${id}
    returning *
  `;
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: "updated project docs", entityType: "project", entityId: id,
    payload: { key: project.key },
  });
  return c.json({ project });
});

projectRoutes.delete("/:id", async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id");
  const [project] = await sql`delete from projects where id = ${id} returning key, name`;
  if (!project) return c.json({ error: "project not found" }, 404);
  // Tasks, runs, comments and skills cascade, but events do not — clear the
  // rows the feed would otherwise point at.
  await sql`
    delete from events
    where (entity_type = 'project' and entity_id = ${id})
       or (entity_type = 'task' and entity_id not in (select id from tasks))
       or (entity_type = 'run' and entity_id not in (select id from runs))
       or (entity_type = 'skill' and entity_id not in (select id from skills))
  `;
  await emit({
    actorType: "user", actorId: user.id, actorName: user.name,
    verb: "deleted project", entityType: "system", entityId: null,
    payload: { key: project.key, name: project.name },
  });
  return c.json({ ok: true });
});
