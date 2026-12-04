import { Hono } from "hono";
import { sql } from "../db.ts";
import { body, requireUser } from "../middleware.ts";

export const projectRoutes = new Hono();

projectRoutes.use("*", requireUser);

projectRoutes.get("/", async (c) => {
  const projects = await sql`
    select p.*,
           (select count(*)::int from tasks t where t.project_id = p.id) as task_count,
           (select count(*)::int from tasks t where t.project_id = p.id and t.status = 'done') as done_count
    from projects p
    order by p.created_at
  `;
  return c.json({ projects });
});

projectRoutes.post("/", async (c) => {
  const { key, name, description } = await body<{ key?: string; name?: string; description?: string }>(c);
  if (!key || !name) return c.json({ error: "key and name required" }, 400);
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) return c.json({ error: "key must be 2-10 uppercase letters/digits" }, 400);
  try {
    const [project] = await sql`
      insert into projects (key, name, description)
      values (${key}, ${name}, ${description ?? ""})
      returning *
    `;
    return c.json({ project }, 201);
  } catch (err: any) {
    if (String(err?.code) === "23505") return c.json({ error: "project key already exists" }, 409);
    throw err;
  }
});
