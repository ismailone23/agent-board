import { Hono } from "hono";
import { logger } from "hono/logger";
import { migrate, sql } from "./db.ts";
import { authRoutes } from "./routes/auth.ts";
import { projectRoutes } from "./routes/projects.ts";
import { taskRoutes } from "./routes/tasks.ts";
import { agentRoutes } from "./routes/agents.ts";
import { agentApi } from "./routes/agentApi.ts";
import { skillRoutes } from "./routes/skills.ts";
import { activityRoutes } from "./routes/activity.ts";
import { metaRoutes } from "./routes/meta.ts";
import { promptRoutes } from "./routes/prompt.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { draftRoutes } from "./routes/draft.ts";

const app = new Hono();
app.use("*", logger());

/**
 * Build stamp shown in the sidebar and returned on every static asset.
 * Bump-free: derived from the running process start, so "am I on the new
 * build?" is answerable from the page instead of guessing at the cache.
 */
const APP_VERSION = process.env.APP_VERSION
  ?? new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
  md: "text/markdown; charset=utf-8",
};
function contentType(path: string): string {
  return TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

app.get("/api/health", async (c) => {
  const [row] = await sql`select 1 as ok, now() as at`;
  return c.json({ ok: true, db: row.ok === 1, at: row.at, version: APP_VERSION });
});

app.route("/api/auth", authRoutes);
// Public discovery endpoints must be mounted before the authenticated /api group.
app.route("/api", metaRoutes);
app.route("/api/projects", projectRoutes);
app.route("/api/tasks", taskRoutes);
app.route("/api/tasks", promptRoutes);
app.route("/api/agents", agentRoutes);
app.route("/api/skills", skillRoutes);
app.route("/api/drafts", draftRoutes);
app.route("/api/agent", agentApi);
app.route("/api", activityRoutes);
app.route("/api", dashboardRoutes);

// Serve the agent guide at the root as well, so "read /skill.md" works plainly.
app.get("/skill.md", async (c) => {
  const file = Bun.file(new URL("../skills/factory-board.md", import.meta.url));
  if (!(await file.exists())) return c.text("# Factory Board", 404);
  return new Response(await file.text(), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
});

// Static UI. Anything that is not an API call falls back to index.html so
// hash-routing views deep-link cleanly.
const publicDir = new URL("../public/", import.meta.url);

/**
 * Static assets are served with `cache-control: no-cache` so the browser always
 * revalidates. Without it, Chrome applies heuristic caching to these module
 * files and keeps running old JS after a deploy — the app looks unchanged.
 */
const NO_CACHE = {
  "cache-control": "no-cache, must-revalidate",
  "x-factory-version": APP_VERSION,
};

app.get("/*", async (c) => {
  const path = c.req.path === "/" ? "index.html" : c.req.path.slice(1);
  const file = Bun.file(new URL(path, publicDir));
  if (await file.exists()) {
    return new Response(file, {
      headers: { ...NO_CACHE, "content-type": contentType(path) },
    });
  }
  return new Response(Bun.file(new URL("index.html", publicDir)), {
    headers: { ...NO_CACHE, "content-type": "text/html; charset=utf-8" },
  });
});

app.notFound((c) => c.json({ error: "not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal error" }, 500);
});

await migrate();
const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
console.log(`Factory Board API on http://${host}:${port}`);

export default { port, hostname: host, fetch: app.fetch };
