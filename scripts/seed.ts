/**
 * Seed a demo workspace so the board is not empty on first run.
 *
 *   bun run seed
 *
 * Idempotent-ish: it creates a fresh demo user each run (suffixed email),
 * but only creates the demo project once per key.
 */
import { sql } from "../src/db.ts";
import { hashPassword } from "../src/auth.ts";

const email = "demo@factory.local";
const password = "factory123";

const [existing] = await sql`select id from users where email = ${email}`;
let userId: string;

if (existing) {
  userId = existing.id;
  console.log("Demo user already exists:", email);
} else {
  const [user] = await sql`
    insert into users (email, name, role, password_hash)
    values (${email}, ${"Demo Builder"}, ${"admin"}, ${await hashPassword(password)})
    returning id
  `;
  userId = user.id;
  console.log("Created demo user:", email);
}

let [project] = await sql`select id from projects where key = 'DEMO'`;
if (!project) {
  [project] = await sql`
    insert into projects (key, name, description)
    values ('DEMO', 'Demo Workspace', 'A sample project to explore Factory Board')
    returning id
  `;
  console.log("Created project: DEMO");
}

// Reset demo tasks so re-running seed gives a clean board.
await sql`delete from tasks where project_id = ${project.id}`;

const tasks = [
  ["Add idempotency keys to refunds API", "Accept an Idempotency-Key header and dedupe per (account, key) for 24h. Acceptance: replaying a refund returns the original result.", 1, "ready"],
  ["Fix flaky checkout e2e test", "Deflake by waiting on network idle before asserting. Acceptance: 20 consecutive green runs on CI.", 2, "ready"],
  ["Upgrade gRPC to 1.68 across services", "Bump in all modules; regenerate stubs. Acceptance: full build + contract tests pass.", 3, "backlog"],
  ["Deprecate legacy currency enum", "Remove after the FX migration lands. Note the rollback path in the spec.", 3, "backlog"],
  ["Remove dead code in coupon engine", "Delete unreferenced paths reported by coverage. Acceptance: coverage delta ≤ 0.1%.", 4, "backlog"],
  ["Add structured logging to billing", "Replace printf logging with the shared logger; include request ids.", 2, "in_progress"],
  ["Rate limit payout webhook", "Token bucket at 100 rps per client. Acceptance: load test shows graceful 429s.", 1, "review"],
  ["Harden CSV export against formula injection", "Escape leading =, +, -, @. Acceptance: adversarial fixtures produce inert cells.", 2, "done"],
];

const ids: { id: string; status: string }[] = [];
for (const [title, spec, priority, status] of tasks as [string, string, number, string][]) {
  const [t] = await sql`
    insert into tasks (project_id, title, spec, priority, status, created_by)
    values (${project.id}, ${title}, ${spec}, ${priority}, ${status}, ${userId})
    returning id, status
  `;
  ids.push({ id: t.id, status: t.status });
}

// A demo agent and a couple of finished runs so stats/agents are populated.
let [agent] = await sql`select id from agents where name = 'demo-agent'`;
if (!agent) {
  const { randomToken, sha256 } = await import("../src/auth.ts");
  const token = randomToken();
  [agent] = await sql`
    insert into agents (name, owner_id, token_hash, token_prefix)
    values ('demo-agent', ${userId}, ${sha256(token)}, ${token.slice(0, 8)})
    returning id
  `;
  console.log("\nDemo agent created. To run it yourself, register your own token in the UI.");
}

for (const t of ids.filter((x) => ["review", "done", "in_progress"].includes(x.status))) {
  const [run] = await sql`
    insert into runs (task_id, agent_id, model, harness, status, ended_at, tokens_in, tokens_out, cost_usd, summary)
    values (${t.id}, ${agent.id}, 'claude-sonnet-4-5', 'claude-code',
            ${t.status === "in_progress" ? "running" : "passed"},
            ${t.status === "in_progress" ? null : sql`now()`},
            18400, 5200, 0.2137, 'Implemented and validated; all tests green.')
    returning id
  `;
  if (t.status !== "in_progress") {
    await sql`
      insert into artifacts (run_id, kind, url, meta)
      values (${run.id}, 'test_report', ${"https://ci.example.com/reports/" + run.id.slice(0, 8)}, '{}')
    `;
  }
}

console.log(`\nSeeded ${tasks.length} tasks into DEMO.`);
console.log(`\n  Login:    ${email} / ${password}`);
console.log(`  Board:    http://127.0.0.1:8787\n`);
await sql.end();
