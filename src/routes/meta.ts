import { Hono } from "hono";
import { sql } from "../db.ts";

/**
 * Machine-readable description of the board.
 *
 * This is deliberately public and unauthenticated: an agent that finds this
 * server should be able to discover the workflow without a human explaining it.
 * It contains no secrets and no data — only the contract.
 */
export const metaRoutes = new Hono();

const STATUSES = [
  { name: "backlog", meaning: "Not yet ready to be worked." },
  { name: "ready", meaning: "Available for an agent to claim." },
  { name: "claimed", meaning: "An agent has taken it but not started." },
  { name: "in_progress", meaning: "An agent is actively working." },
  { name: "review", meaning: "Work is done and needs a human to look." },
  { name: "validated", meaning: "A human has checked the work." },
  { name: "done", meaning: "Closed." },
  { name: "blocked", meaning: "Waiting on something external." },
  { name: "failed", meaning: "The last attempt did not succeed; may be retried." },
  { name: "cancelled", meaning: "Abandoned." },
];

const TRANSITIONS = {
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

metaRoutes.get("/meta", (c) => c.json({
  name: "Factory Board",
  description: "A shared software-factory control plane. Humans plan and validate; agents claim work and report results.",
  version: 1,
  auth: {
    humans: "session cookie via POST /api/auth/login",
    agents: "Authorization: Bearer <token>, issued in the UI under Agents",
  },
  statuses: STATUSES,
  transitions: TRANSITIONS,
  agentWorkflow: [
    "GET  /api/tasks/next?project=KEY     → next ready task plus project context",
    "POST /api/tasks/:id/claim            → atomically claim it",
    "POST /api/agent/runs                 → start a run { task_id, model, harness, skills[] }",
    "POST /api/agent/runs/:id/artifacts   → attach proof { kind, url }",
    "POST /api/agent/runs/:id/finish      → { status, tokens_in, tokens_out, cost_usd, summary }",
  ],
  endpoints: {
    "GET /api/health": "liveness + db check",
    "GET /api/meta": "this document",
    "GET /api/tasks/next": "agent: next ready task with project context",
    "POST /api/tasks/:id/claim": "agent: claim a ready task",
    "POST /api/agent/runs": "agent: start a run",
    "POST /api/agent/runs/:id/finish": "agent: report outcome (passed|failed|needs_human|cancelled)",
    "POST /api/agent/runs/:id/artifacts": "agent: attach proof of work",
    "GET /api/skills": "list versioned skills",
    "GET /api/skills/drift": "skills with more than one version in use",
    "GET /api/tasks/:id/prompt": "a complete, copy-pasteable prompt for a task",
    "GET /api/stream": "server-sent events for live updates",
  },
  conventions: {
    runOutcomes: ["passed", "failed", "needs_human", "cancelled"],
    skillRefs: "name@version, e.g. implement@1.0.0",
    reportTruthfully: "Record real token counts and cost, or omit them.",
    askDontGuess: "If the spec is ambiguous, finish with needs_human and one crisp question.",
  },
  agentGuide: "/skill.md",
}));

/** Plain-text agent guide, served for any agent that can fetch a URL. */
metaRoutes.get("/skill.md", async (c) => {
  const file = Bun.file(new URL("../../skills/factory-board.md", import.meta.url));
  if (!(await file.exists())) return c.text("# Factory Board\n\nSee /api/meta.", 200);
  return new Response(await file.text(), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
});
