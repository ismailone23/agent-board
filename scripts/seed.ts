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
    insert into projects (key, name, description, mission, out_of_scope, docs)
    values (
      'DEMO',
      'Demo Workspace',
      'A sample project to explore Factory Board',
      'Keep payments correct, fast, and idempotent. Every refund and payout must be replayable without double-charging a customer.',
      ${[
        "Multi-currency payout routing",
        "Merchant self-serve onboarding",
        "Crypto settlement",
      ]},
      ${sql.json({
        architecture: "Bun services behind an API gateway; Postgres for state; Kafka for the ledger.",
        conventions: "Strict TypeScript, no `any`, Zod validation at every boundary, no barrel files.",
        testing: "Vitest. Unit coverage ≥ 80%. Every endpoint needs a request/response fixture.",
        deployment: "Staging on merge, production on manual approval. Rollback is a single revert.",
        security: "Secrets via environment only. Never log card data or full account numbers.",
      })}
    )
    returning id
  `;
  console.log("Created project: DEMO (with mission, non-goals, docs)");
} else {
  // Refresh the context docs on re-seed so the example stays current.
  await sql`
    update projects set
      mission = 'Keep payments correct, fast, and idempotent. Every refund and payout must be replayable without double-charging a customer.',
      out_of_scope = ${["Multi-currency payout routing", "Merchant self-serve onboarding", "Crypto settlement"]},
      docs = ${sql.json({
        architecture: "Bun services behind an API gateway; Postgres for state; Kafka for the ledger.",
        conventions: "Strict TypeScript, no `any`, Zod validation at every boundary, no barrel files.",
        testing: "Vitest. Unit coverage ≥ 80%. Every endpoint needs a request/response fixture.",
        deployment: "Staging on merge, production on manual approval. Rollback is a single revert.",
        security: "Secrets via environment only. Never log card data or full account numbers.",
      })}
    where id = ${project.id}
  `;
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

const ids: { id: string; status: string; title: string }[] = [];
for (const [title, spec, priority, status] of tasks as [string, string, number, string][]) {
  const [t] = await sql`
    insert into tasks (project_id, title, spec, priority, status, created_by)
    values (${project.id}, ${title}, ${spec}, ${priority}, ${status}, ${userId})
    returning id, status
  `;
  ids.push({ id: t.id, status: t.status, title });
}

// Skills: a small, realistic registry. Two versions of code-review on purpose,
// so the drift report has something to show.
const skills: [string, string, string, string, string][] = [
  ["plan-release", "1.0.0", "certified", "Turns a PRD into an ordered, dependency-aware backlog.", `# Plan a release

Read the PRD and the project mission. Produce an ordered list of 10–20 tickets.

Rules:
- Each ticket is independently shippable and has a testable acceptance criterion.
- Call out dependencies explicitly ("blocked by #N").
- Reject anything in the project's out-of-scope list. Say why in one line.
- The first ticket must leave the app runnable end to end.`],
  ["implement", "1.0.0", "certified", "The core build loop: plan, implement, test.", `# Implement a ticket

1. Re-read the ticket, the project mission, and its out-of-scope list.
2. Write a short plan before editing. If the ticket contradicts the mission, stop and
   post a comment instead of building it.
3. Implement the smallest change that satisfies the acceptance criterion.
4. Run the project's test command. Fix failures you caused.
5. Open a PR that names the ticket and summarises the risk.`],
  ["code-review", "1.0.0", "certified", "Reviews a PR for correctness and tests.", `# Code review

Review the diff, not the author's intent.

- Does every acceptance criterion have a test?
- Are error paths handled, or do they throw raw?
- Any secret, credential or PII in logs?
- Does it touch a protected path? If so, request a human.

Verdict: ready, or a list of blocking findings.`],
  ["code-review", "2.0.0", "draft", "Adds maintainability and blast-radius checks.", `# Code review v2

Everything in v1, plus:

- Blast radius: what else calls this? Grep for the symbol before approving.
- Naming: does the new function name describe the behaviour, or the implementation?
- Is a comment explaining *why*, or restating *what* the code already says?
- Could this be deleted instead of added?`],
  ["validate-runtime", "1.0.0", "certified", "Drives the running app like a user.", `# Runtime validation

Never trust unit tests alone for a user-facing change.

1. Start the app from a clean state.
2. Walk the journey the ticket claims to change, as a user would.
3. Capture a screenshot or response for each step.
4. Attach the evidence to the run. State plainly what you observed.`],
];

await sql`delete from skills where project_id is null`;
for (const [name, version, status, description, body] of skills) {
  await sql`
    insert into skills (name, version, description, body, status, owner_id, project_id)
    values (${name}, ${version}, ${description}, ${body}, ${status}, ${userId}, null)
  `;
}
console.log(`Created ${skills.length} skills (including two code-review versions for the drift report).`);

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

// Mark the demo agent as recently seen so the dashboard isn't dead on first visit.
await sql`update agents set last_seen_at = now() - interval '4 minutes' where id = ${agent.id}`;

// Tasks in flight or awaiting review must name the agent that did the work,
// otherwise the board can't show who owns them.
await sql`
  update tasks set claimed_by_agent_id = ${agent.id}
  where project_id = ${project.id} and status in ('claimed', 'in_progress', 'review')
`;

const [implementSkill] = await sql`select id from skills where name = 'implement' and version = '1.0.0'`;
const [reviewSkill] = await sql`select id from skills where name = 'code-review' and version = '1.0.0'`;

for (const t of ids.filter((x) => ["review", "done", "in_progress"].includes(x.status))) {
  const [run] = await sql`
    insert into runs (task_id, agent_id, model, harness, status, ended_at, tokens_in, tokens_out, cost_usd, summary)
    values (${t.id}, ${agent.id}, 'claude-sonnet-4-5', 'claude-code',
            ${t.status === "in_progress" ? "running" : "passed"},
            ${t.status === "in_progress" ? null : sql`now()`},
            18400, 5200, 0.2137, 'Implemented and validated; all tests green.')
    returning id
  `;
  for (const skillId of [implementSkill?.id, reviewSkill?.id].filter(Boolean)) {
    await sql`insert into run_skills (run_id, skill_id) values (${run.id}, ${skillId}) on conflict do nothing`;
  }
  if (t.status !== "in_progress") {
    await sql`
      insert into artifacts (run_id, kind, url, meta)
      values (${run.id}, 'test_report', ${"https://ci.example.com/reports/" + run.id.slice(0, 8)}, '{}')
    `;
  }
}

// A readable activity trail, backdated so the feed looks like a real day of work
// instead of everything landing in the same second.
await sql`delete from events where actor_name in ('Demo Builder', 'demo-agent')`;

let minutesAgo = 60 * 26;
const event = async (
  actor: "user" | "agent" | "system",
  name: string | null,
  verb: string,
  entityType: string,
  entityId: string | null,
  payload: Record<string, unknown> = {},
) => {
  minutesAgo -= Math.floor(Math.random() * 22) + 3;
  await sql`
    insert into events (ts, actor_type, actor_id, actor_name, verb, entity_type, entity_id, payload)
    values (
      now() - (${minutesAgo} || ' minutes')::interval,
      ${actor}, ${actor === "user" ? userId : actor === "agent" ? agent.id : null}, ${name},
      ${verb}, ${entityType}, ${entityId}, ${sql.json(payload as any)}
    )
  `;
};

await event("user", "Demo Builder", "created project", "project", project.id, { key: "DEMO" });
await event("user", "Demo Builder", "updated project docs", "project", project.id);

for (const t of ids) {
  const title = t.title;
  await event("user", "Demo Builder", "created task", "task", t.id, { title });
  if (t.status === "backlog") continue;
  await event("user", "Demo Builder", `moved task to ready`, "task", t.id, { title, to: "ready" });

  if (["in_progress", "review", "done"].includes(t.status)) {
    await event("agent", "demo-agent", "claimed task", "task", t.id, { title });
    await event("agent", "demo-agent", "started run", "run", t.id, { title, model: "claude-sonnet-4-5" });
    await event("agent", "demo-agent", "finished run (passed)", "run", t.id, {
      title, tokens_in: 18400, tokens_out: 5200, cost_usd: 0.2137,
    });
    await event("agent", "demo-agent", "moved task to review", "task", t.id, { title, to: "review" });
  }
  if (t.status === "done") {
    await event("user", "Demo Builder", "moved task to validated", "task", t.id, { title, to: "validated" });
    await event("user", "Demo Builder", "moved task to done", "task", t.id, { title, to: "done" });
  }
}
await event("user", "Demo Builder", "published skill implement@1.0.0", "skill", implementSkill?.id ?? null, { name: "implement@1.0.0" });
await event("user", "Demo Builder", "published skill code-review@1.0.0", "skill", reviewSkill?.id ?? null, { name: "code-review@1.0.0" });

console.log(`\nSeeded ${tasks.length} tasks into DEMO with an activity trail.`);
console.log(`\n  Login:    ${email} / ${password}`);
console.log(`  Board:    http://127.0.0.1:8787\n`);
await sql.end();
