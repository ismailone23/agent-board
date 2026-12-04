/**
 * End-to-end smoke test for the Factory Board API.
 * Exercises the full loop: human creates work -> agent picks it up and reports.
 *
 *   bun scripts/smoke.ts            # expects API on localhost:8787
 */
export {}; // module scope: top-level await + no global collisions

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";

let cookie = "";
let failures = 0;

function ok(label: string, cond: boolean, detail?: unknown) {
  if (cond) {
    console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  } else {
    failures++;
    console.log(`  \x1b[31m✗\x1b[0m ${label}`, detail ?? "");
  }
}

async function call(method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json };
}

const rand = Math.random().toString(36).slice(2, 8);

console.log("\nFactory Board smoke test\n");

// 1. Health
const health = await call("GET", "/api/health");
ok("health returns ok", health.json?.ok === true, health.json);

// 2. Register a human
const reg = await call("POST", "/api/auth/register", {
  email: `smoke-${rand}@example.com`,
  name: "Smoke Tester",
  password: "password123",
});
ok("register human", reg.status === 201 && !!reg.json?.user, reg.json);
const user = reg.json?.user;

// 3. Project
const proj = await call("POST", "/api/projects", {
  key: `SM${rand.slice(0, 3).toUpperCase()}`,
  name: "Smoke Project",
});
ok("create project", proj.status === 201, proj.json);
const project = proj.json?.project;

// 4. Task
const task = await call("POST", "/api/tasks", {
  project_id: project.id,
  title: "Add retry to payment client",
  spec: "Wrap the calls in exponential backoff.",
  priority: 2,
});
ok("create task", task.status === 201 && task.json?.task?.status === "backlog", task.json);
const t = task.json?.task;

// 5. Move backlog -> ready (human)
const ready = await call("PATCH", `/api/tasks/${t.id}`, { status: "ready" });
ok("human moves task to ready", ready.status === 200 && ready.json?.task?.status === "ready", ready.json);

// 6. Illegal transition is rejected
const illegal = await call("PATCH", `/api/tasks/${t.id}`, { status: "done" });
ok("illegal transition rejected", illegal.status === 409, illegal.json);

// 7. Register an agent (token shown once)
const ag = await call("POST", "/api/agents", { name: "claude-code-smoke" });
ok("register agent returns token", ag.status === 201 && typeof ag.json?.token === "string", ag.json?.agent);
const agentToken = ag.json?.token;

// 8. Agent identity
const who = await call("GET", "/api/agent/whoami", undefined, agentToken);
ok("agent whoami", who.json?.agent?.name === "claude-code-smoke", who.json);

// 9. Agent polls + claims
const next = await call("GET", `/api/tasks/next?project=${project.key}`, undefined, agentToken);
ok("agent sees next ready task", next.json?.task?.id === t.id, next.json?.task?.title);

const claim = await call("POST", `/api/tasks/${t.id}/claim`, undefined, agentToken);
ok("agent claims task", claim.status === 200 && claim.json?.task?.status === "claimed", claim.json);

// 10. Double-claim fails
const claim2 = await call("POST", `/api/tasks/${t.id}/claim`, undefined, agentToken);
ok("double claim rejected", claim2.status === 409, claim2.json);

// 11. Agent starts a run
const run = await call("POST", "/api/agent/runs", {
  task_id: t.id, model: "claude-sonnet-4-5", harness: "claude-code",
}, agentToken);
ok("agent starts run", run.status === 201 && run.json?.run?.status === "running", run.json);
const runId = run.json?.run?.id;

// 12. Task auto-moved to in_progress
const afterRun = await call("GET", `/api/tasks/${t.id}`);
ok("run moves task to in_progress", afterRun.json?.task?.status === "in_progress", afterRun.json?.task?.status);

// 13. Artifact
const art = await call("POST", `/api/agent/runs/${runId}/artifacts`, {
  kind: "test_report", url: "https://ci.example.com/123", meta: { passed: 42 },
}, agentToken);
ok("agent attaches artifact", art.status === 201, art.json);

// 14. Finish run
const fin = await call("POST", `/api/agent/runs/${runId}/finish`, {
  status: "passed", tokens_in: 12000, tokens_out: 3400, cost_usd: 0.1842,
  summary: "Added exponential backoff with jitter; 42 tests pass.",
}, agentToken);
ok("agent finishes run", fin.status === 200 && fin.json?.run?.status === "passed", fin.json);
ok("cost recorded", Number(fin.json?.run?.cost_usd) === 0.1842, fin.json?.run?.cost_usd);

// 15. Task advanced to review
const review = await call("GET", `/api/tasks/${t.id}`);
ok("passed run moves task to review", review.json?.task?.status === "review", review.json?.task?.status);
ok("run appears in task detail", review.json?.runs?.length >= 1, review.json?.runs?.length);
ok("artifact appears in task detail", review.json?.artifacts?.length >= 1, review.json?.artifacts?.length);

// 16. Human validates + closes
const val = await call("PATCH", `/api/tasks/${t.id}`, { status: "validated" });
ok("human validates", val.status === 200 && val.json?.task?.status === "validated", val.json);
const done = await call("PATCH", `/api/tasks/${t.id}`, { status: "done" });
ok("human closes task", done.status === 200 && done.json?.task?.status === "done", done.json);

// 17. Activity + stats
const act = await call("GET", "/api/activity?limit=100");
ok("activity feed has events", Array.isArray(act.json?.events) && act.json.events.length > 0, act.json?.events?.length);

// 18. Skill registry: create, version, drift, attribution on a run
const skill1 = await call("POST", "/api/skills", {
  name: `smoke-skill-${rand}`, version: "1.0.0", status: "certified",
  body: "Do the thing carefully.", description: "smoke",
});
ok("create skill", skill1.status === 201 && skill1.json?.skill?.status === "certified", skill1.json);

const skill2 = await call("POST", "/api/skills", {
  name: `smoke-skill-${rand}`, version: "2.0.0", status: "draft",
});
ok("create second version", skill2.status === 201, skill2.json);

const dupe = await call("POST", "/api/skills", { name: `smoke-skill-${rand}`, version: "1.0.0" });
ok("duplicate skill version rejected", dupe.status === 409, dupe.json);

const drift = await call("GET", "/api/skills/drift");
ok("drift report sees both versions",
  (drift.json?.drift ?? []).some((d: any) => d.name === `smoke-skill-${rand}` && d.versions === 2),
  drift.json?.drift);

const patchSkill = await call("PATCH", `/api/skills/${skill2.json.skill.id}`, { status: "certified" });
ok("certify a skill", patchSkill.json?.skill?.status === "certified", patchSkill.json);

const badStatus = await call("PATCH", `/api/skills/${skill2.json.skill.id}`, { status: "nonsense" });
ok("invalid skill status rejected", badStatus.status === 400, badStatus.json);

// Attribution: start a run that names a skill, then check usage_count.
// Needs its own task — the first one was closed earlier in this test.
const skillTask = await call("POST", "/api/tasks", {
  project_id: project.id, title: "Skill attribution task", priority: 3,
});
await call("PATCH", `/api/tasks/${skillTask.json.task.id}`, { status: "ready" });
await call("POST", `/api/tasks/${skillTask.json.task.id}/claim`, undefined, agentToken);

const run2 = await call("POST", "/api/agent/runs", {
  task_id: skillTask.json.task.id, model: "m", harness: "h",
  skills: [`smoke-skill-${rand}@1.0.0`, "does-not-exist@9.9.9"],
}, agentToken);
ok("run accepts skill refs", run2.status === 201, run2.json);

const listed = await call("GET", `/api/skills?q=smoke-skill-${rand}`);
const v1 = (listed.json?.skills ?? []).find((s: any) => s.version === "1.0.0");
ok("skill usage attributed to run", v1?.usage_count >= 1, v1?.usage_count);

const unknownDropped = run2.json?.skills?.length === 1;
ok("unknown skill refs are ignored", unknownDropped, run2.json?.skills);

// 19. Project context documents
const ctxProj = await call("POST", "/api/projects", {
  key: `C${rand.slice(0, 2).toUpperCase()}`,
  name: "Context Project",
  mission: "Never lose a payment.",
  out_of_scope: ["crypto", "merchant onboarding"],
  docs: { architecture: "Postgres + Kafka", conventions: "strict TS" },
});
ok("project accepts mission/non-goals/docs", ctxProj.status === 201 &&
  ctxProj.json.project.mission === "Never lose a payment." &&
  ctxProj.json.project.out_of_scope.length === 2 &&
  ctxProj.json.project.docs.architecture === "Postgres + Kafka", ctxProj.json?.project);

const patchedProj = await call("PATCH", `/api/projects/${ctxProj.json.project.id}`, {
  mission: "Never lose a payment. Ever.",
  out_of_scope: ["crypto"],
  docs: { architecture: "Postgres + Kafka", testing: "vitest" },
});
ok("project docs are editable", patchedProj.json?.project?.docs?.testing === "vitest" &&
  patchedProj.json?.project?.out_of_scope?.length === 1, patchedProj.json?.project);

// 20. Deletes: task, skill and project, and no orphaned events left behind.
const delTask = await call("POST", "/api/tasks", {
  project_id: ctxProj.json.project.id, title: "Delete me", priority: 3,
});
ok("temp task created", delTask.status === 201, delTask.json);
const delRes = await call("DELETE", `/api/tasks/${delTask.json.task.id}`);
ok("task deleted", delRes.status === 200 && delRes.json?.ok === true, delRes.json);
const goneTask = await call("GET", `/api/tasks/${delTask.json.task.id}`);
ok("deleted task is gone", goneTask.status === 404, goneTask.status);

// Deleting a skill drops its usage attribution without breaking the run.
const delSkill = await call("POST", "/api/skills", {
  name: `smoke-del-${rand}`, version: "1.0.0", status: "draft",
});
const delSkillRes = await call("DELETE", `/api/skills/${delSkill.json.skill.id}`);
ok("skill deleted", delSkillRes.status === 200, delSkillRes.json);
const goneSkill = await call("GET", `/api/skills/${delSkill.json.skill.id}`);
ok("deleted skill is gone", goneSkill.status === 404, goneSkill.status);

// Deleting a project cascades tasks but must not leave events pointing at nothing.
const delProj = await call("POST", "/api/projects", { key: `X${rand.slice(0, 2).toUpperCase()}`, name: "Doomed" });
await call("POST", "/api/tasks", { project_id: delProj.json.project.id, title: "Doomed task" });
const delProjRes = await call("DELETE", `/api/projects/${delProj.json.project.id}`);
ok("project deleted", delProjRes.status === 200, delProjRes.json);
const goneProj = await call("GET", `/api/projects/${delProj.json.project.id}`);
ok("deleted project is gone", goneProj.status === 404, goneProj.status);

const actAfter = await call("GET", "/api/activity?limit=200");
const dangling = (actAfter.json?.events ?? []).filter((e: any) =>
  e.entity_type === "project" && e.entity_id === delProj.json.project.id);
ok("no events left pointing at the deleted project", dangling.length === 0, dangling.length);

// 21. AI drafts: project context and task spec
const draftMeta = await call("GET", "/api/drafts/meta");
ok("draft meta reports a provider field", "provider" in (draftMeta.json ?? {}), draftMeta.json);

const projDraft = await call("POST", "/api/drafts", {
  name: "Smoke Payments", description: "Move money safely",
});
ok("project draft returns mission, non-goals and docs",
  projDraft.status === 200 &&
  typeof projDraft.json?.draft?.mission === "string" &&
  projDraft.json.draft.out_of_scope.length > 0 &&
  Object.keys(projDraft.json.draft.docs ?? {}).length >= 5,
  projDraft.json?.source);

const taskDraft = await call("POST", "/api/drafts/task", {
  project_id: project.id, title: "Make refunds idempotent",
});
ok("task draft returns a spec grounded in the project",
  taskDraft.status === 200 && String(taskDraft.json?.draft?.spec ?? "").length > 20,
  taskDraft.json?.source);

const noName = await call("POST", "/api/drafts", { description: "no name" });
ok("project draft requires a name", noName.status === 400, noName.status);

// 22. Unauthorized access blocked (drop the session cookie first)
const savedCookie = cookie;
cookie = "";
const noAuth = await call("GET", "/api/tasks");
cookie = savedCookie;
ok("anonymous cannot list tasks", noAuth.status === 401, noAuth.status);

// 21. Stats (after all the work above)
const stats = await call("GET", "/api/stats");
ok("stats has task counts", stats.json?.tasks?.total >= 1, stats.json?.tasks);
ok("stats counts the runs", stats.json?.runs?.total >= 2, stats.json?.runs);

// 22. Bad agent token blocked
const badTok = await call("GET", "/api/agent/whoami", undefined, "nope");
ok("bad agent token rejected", badTok.status === 401, badTok.status);

console.log(
  failures === 0
    ? "\n\x1b[32mAll checks passed.\x1b[0m\n"
    : `\n\x1b[31m${failures} check(s) failed.\x1b[0m\n`,
);

// Tidy up unless told otherwise: the test leaves a user/project/agent behind.
if (process.env.CLEANUP !== "0") {
  try {
    process.env.DATABASE_URL ??= "postgres://factory:factory@localhost:5432/factory";
    const { sql } = await import("../src/db.ts");
    // Events reference entities by id with no FK, so remove them explicitly —
    // otherwise the activity feed fills with smoke-test noise.
    await sql`
      delete from events
      where actor_id = ${user.id}
         or actor_id in (select id from agents where owner_id = ${user.id})
         or entity_id in (${project.id}, ${ctxProj.json.project.id})
         or entity_id in (select id from skills where name like ${"smoke-skill-" + rand + "%"})
    `;
    await sql`delete from projects where id = ${project.id}`;
    await sql`delete from projects where id = ${ctxProj.json.project.id}`;
    await sql`delete from skills where name like ${"smoke-skill-" + rand + "%"}`;
    await sql`delete from agents where owner_id = ${user.id}`;
    await sql`delete from users where id = ${user.id}`;
    await sql.end();
  } catch (err) {
    console.log("(cleanup skipped:", String(err), ")");
  }
}

process.exit(failures === 0 ? 0 : 1);
