import { Hono } from "hono";
import { sql } from "../db.ts";
import { requireUser } from "../middleware.ts";

/**
 * Produces a self-contained prompt for one task, including the project's
 * mission, non-goals and context docs. The point is that a human can copy one
 * block and paste it into any agent, and the agent has everything it needs.
 */
export const promptRoutes = new Hono();
promptRoutes.use("*", requireUser);

promptRoutes.get("/:id/prompt", async (c) => {
  const id = c.req.param("id");
  const [task] = await sql`
    select t.*, p.key as project_key, p.name as project_name, p.mission,
           p.out_of_scope, p.docs
    from tasks t join projects p on p.id = t.project_id
    where t.id = ${id}
  `;
  if (!task) return c.json({ error: "task not found" }, 404);

  const runs = await sql`select id, status, summary from runs where task_id = ${id} order by started_at desc limit 3`;
  const comments = await sql`select author_type, body from comments where task_id = ${id} order by created_at asc limit 10`;

  const lines: string[] = [];
  lines.push(`# Task: ${task.title}`);
  lines.push("");
  lines.push(`Project: ${task.project_key} — ${task.project_name}`);
  lines.push(`Priority: ${task.priority} (1=urgent … 4=low)`);
  lines.push(`Status: ${task.status}`);
  if (task.branch) lines.push(`Branch: ${task.branch}`);
  if (task.pr_url) lines.push(`Pull request: ${task.pr_url}`);
  lines.push("");

  if (task.mission?.trim()) {
    lines.push("## What this product is");
    lines.push(task.mission.trim());
    lines.push("");
  }

  if ((task.out_of_scope ?? []).length) {
    lines.push("## Out of scope — do not build these");
    for (const item of task.out_of_scope) lines.push(`- ${item}`);
    lines.push("");
    lines.push("If this task requires one of the above, stop and explain the conflict instead of building it.");
    lines.push("");
  }

  const docs = Object.entries(task.docs ?? {}).filter(([, v]) => String(v ?? "").trim());
  if (docs.length) {
    lines.push("## Project context");
    for (const [key, val] of docs) {
      lines.push(`### ${key[0].toUpperCase()}${key.slice(1)}`);
      lines.push(String(val).trim());
      lines.push("");
    }
  }

  lines.push("## The task");
  lines.push(task.spec?.trim() || "(No spec provided — ask for one before starting.)");
  lines.push("");

  if (comments.length) {
    lines.push("## Discussion so far");
    for (const cm of comments) lines.push(`- [${cm.author_type}] ${cm.body}`);
    lines.push("");
  }

  if (runs.length) {
    lines.push("## Previous attempts");
    for (const r of runs) lines.push(`- ${r.status}${r.summary ? `: ${r.summary}` : ""}`);
    lines.push("");
  }

  lines.push("## How to report back");
  lines.push("Use the Factory Board agent loop:");
  lines.push("1. `factory claim <taskId>`");
  lines.push("2. `factory run <taskId> --model <model> --harness <harness> --skills <name@version>`");
  lines.push("3. `factory artifact <runId> --kind test_report --url <evidence>`");
  lines.push("4. `factory finish <runId> --status passed|failed|needs_human --summary <one paragraph>`");
  lines.push("");
  lines.push(`Task ID: ${task.id}`);

  const prompt = lines.join("\n");
  return c.json({ prompt, task: { id: task.id, title: task.title } });
});
