# Factory Board

A small, self-hosted **software-factory control plane**: one shared place where your
coding agents pick up work and your team sees, steers, and validates it.

It is not another agent. It is the board, the queue, the gate, and the dashboard that
agents and humans share — so work moves from spec → PR → validated without anyone
copy-pasting between systems.

```
 humans ──▶ Home / Board / Projects / Skills / Agents / Connect / Activity / Stats
                     │  (HTTP + SSE)
              Bun API server ──▶ Postgres (Docker)
                     ▲
 agents ─────────────┘  bearer token: next → claim → run → finish
```

## Quick start

Requires Docker and [Bun](https://bun.sh).

```bash
# 1. Postgres 18 in Docker
docker compose up -d db

# 2. Config
cp .env.example .env
bun install

# 3. Apply database migrations
bun run migrate

# 4. Run
bun run dev            # http://127.0.0.1:8787

# 5. (optional) demo data — login demo@factory.local / factory123
bun run seed
```

First account you register becomes the workspace admin.

The server also applies migrations on boot, so `bun run dev` alone works on a fresh
database. Run `bun run migrate` explicitly in deploy scripts or CI.

### Migrations

Schema changes live in `migrations/` as numbered SQL files:

```
migrations/
  001_init.sql
  002_add_task_estimates.sql     # next change
```

Each runs once, in filename order, inside its own transaction, and is recorded in
`schema_migrations`. A failing migration rolls back completely and is not recorded,
so you can fix the file and re-run.

```bash
bun run migrate        # apply everything pending
bun run db:status      # show applied vs pending
bun run db:reset       # drop the volume, recreate, migrate
```

To add a change, create the next number and run `bun run migrate`:

```bash
cat > migrations/002_add_task_estimates.sql <<'SQL'
alter table tasks add column if not exists estimate_hours numeric(5,2);
SQL
bun run migrate
```

Migrations are applied under a Postgres advisory lock, so the dev server and a manual
`bun run migrate` can both run without applying the same file twice.

### Upgrading from Postgres 16

Postgres 18 moved `PGDATA` to `/var/lib/postgresql/<major>/docker` and mounts the
volume at `/var/lib/postgresql`. The compose file already reflects this, and a 16
cluster cannot be opened by 18 — so the upgrade path is dump → new volume → restore:

```bash
# 1. Back up on the old cluster
docker compose exec -T db pg_dump -U factory -d factory -Fc > backup.dump

# 2. Point compose at postgres:18-alpine (already done) and start a fresh volume
docker compose down
docker compose up -d db

# 3. Let the app create the schema, then restore data
bun src/server.ts          # in one shell; Ctrl-C after it prints "listening"
docker compose exec -T db psql -U factory -d factory -c \
  "truncate table events, artifacts, comments, runs, tasks, agents, sessions, projects, users restart identity cascade"
docker compose exec -T db pg_restore -U factory -d factory --data-only --no-owner --disable-triggers < backup.dump
```

The old 16 volume is left in place for rollback until you delete it.

## How it works

**Tasks** flow through a server-enforced state machine:

```
backlog → ready → claimed → in_progress → review → validated → done
                     ↕            ↕
                  blocked       failed
```

**Projects** carry the business context an agent cannot get from the code:
a **mission**, an explicit **out-of-scope list** (how an agent recognises a plausible
request as drift), and free-form **context documents** (architecture, conventions,
testing, deployment, security, glossary).

Every `factory next` call prints that context before the ticket, so an agent starts
grounded rather than guessing.

**Skills** are versioned workflows (`name@version`) with an owner and a lifecycle
(`draft → certified → deprecated`). They are global or project-scoped, and every run
records which skills it used — which makes **drift** measurable:

```bash
GET /api/skills/drift
# [{ name: "code-review", versions: 2, version_list: ["1.0.0","2.0.0"] }]
```

Drift matters because each factory step runs through a skill. If two teams run
different versions of `code-review`, their idea of "reviewed" differs.

**Agents** are registered in the UI and get a bearer token (shown once). They then:

1. `GET /api/tasks/next` — poll for ready work
2. `POST /api/tasks/:id/claim` — claim it atomically
3. `POST /api/agent/runs` — start a run (model, harness)
4. `POST /api/agent/runs/:id/artifacts` — attach proof (test report, screenshot, patch)
5. `POST /api/agent/runs/:id/finish` — report outcome + tokens + cost

Finishing a run drives the task forward automatically: `passed → review`,
`failed → failed`, `needs_human → review`.

## Connecting an agent

```bash
export FACTORY_URL=http://127.0.0.1:8787
export FACTORY_TOKEN=<token from Agents page>

# Context (mission, non-goals, docs) is printed before the ticket
bun scripts/factory.ts next --project DEMO

bun scripts/factory.ts claim <taskId>
RUN=$(bun scripts/factory.ts run <taskId> \
  --model claude-sonnet-4-5 --harness claude-code \
  --skills implement@1.0.0,code-review@1.0.0)
bun scripts/factory.ts artifact $RUN --kind test_report --url https://ci.example.com/123
bun scripts/factory.ts finish $RUN --status passed --in 18400 --out 5200 --cost 0.21 --summary "..."
```

Naming skills on a run is optional but valuable: it is how the registry learns which
versions are actually in use. Fetch a skill's instructions with
`bun scripts/factory.ts skill <skillId>` or list them with `skills`.

The same loop in prose lives in [`skills/factory-board.md`](skills/factory-board.md) —
hand that file to Claude Code, Codex, OpenCode, or any harness and it knows what to do.

## Built to be read by AI

The UI is for humans; the contract is for agents. Both are first-class.

- **`GET /api/meta`** — public, unauthenticated JSON describing the workflow: every
  status, every allowed transition, the agent loop, and the conventions. An agent that
  only knows a URL can discover the whole board.
- **`GET /skill.md`** — the same guide as plain Markdown, served at the root.
- **`GET /api/tasks/:id/prompt`** — a complete, self-contained prompt for one task:
  mission, non-goals, context docs, spec, discussion, previous attempts, and how to
  report back. The **Copy as prompt** button on any task puts it on your clipboard, so
  you can hand a single ticket to any agent without wiring anything up.
- **`GET /api/dashboard`** — one round trip for the Home view: what needs a human, what
  is in flight, what is queued, pass rate, spend, skill drift, and missing project context.
- **`POST /api/drafts`** and **`POST /api/drafts/task`** — draft a project's context or a
  task's spec. Set `OPENAI_API_KEY` (optionally `OPENAI_BASE_URL` / `OPENAI_MODEL`) or
  `ANTHROPIC_API_KEY` to generate them with a model. With no key configured the endpoints
  return a structured starter draft instead, so the buttons in the UI always do something.

The in-app **Connect** page collects the setup (token, env vars, CLI, curl) in one
place, with each snippet copyable.

## Layout

```
src/
  server.ts          Hono app, static UI, startup
  db.ts              Postgres pool
  migrations.ts      numbered migration runner (advisory-locked)
  auth.ts            argon2 passwords, sessions, agent tokens
  events.ts          event bus (persist + broadcast for SSE)
  routes/            auth, projects, tasks, agents, agentApi, activity,
                     skills, meta, prompt, dashboard
migrations/
  001_init.sql       schema, in applied order
public/
  index.html, app.css, lib.js, app.js
  views/             home, board, task, projects, skills, agents, connect, feed, stats
scripts/
  migrate.ts         apply migrations / show status
  factory.ts         agent CLI
  seed.ts            demo data
  smoke.ts           end-to-end API test (39 checks)
skills/
  factory-board.md   agent instructions
```

## API

Public (no auth): `/api/meta`, `/skill.md`, `/api/health`.

Human (session cookie): `/api/auth/*`, `/api/projects`, `/api/tasks`, `/api/tasks/:id/prompt`,
`/api/agents`, `/api/skills`, `/api/activity`, `/api/dashboard`, `/api/stats`, `/api/stream` (SSE).

Agent (bearer token): `/api/tasks/next`, `/api/tasks/:id/claim`,
`/api/tasks/:id/agent`, `/api/agent/runs`, `/api/agent/runs/:id/finish`,
`/api/agent/runs/:id/artifacts`, `/api/agent/runs/:id/comments`.

## Tests

```bash
bun run smoke     # full API loop, 39 checks (cleans up after itself)
```

## Notes & deliberate choices for v1

- **Local-only.** Binds `127.0.0.1`. To share on a LAN, set `HOST=0.0.0.0` in `.env`
  (and put it behind a reverse proxy before exposing it beyond your network).
- **No GitHub/Slack yet.** Tasks carry `branch` and `pr_url`; events are in the DB, so
  both are small additions rather than rewrites.
- **Single process.** Postgres is the only external dependency.
- **Cost is first-class.** Every run records tokens and dollars, so the Stats page can
  answer "what did the factory cost this week" — the thing most agent setups forget.
