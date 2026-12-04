-- 001_init.sql — initial schema.
-- Idempotent so it can also be applied to a database created before migrations
-- existed (the tables are already there; IF NOT EXISTS makes that a no-op).

create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  name          text not null,
  role          text not null default 'member' check (role in ('admin','member')),
  password_hash text not null,
  created_at    timestamptz not null default now()
);

create table if not exists sessions (
  id         text primary key,              -- sha256 of cookie token
  user_id    uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions(user_id);

create table if not exists projects (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,
  name        text not null,
  description text not null default '',
  created_at  timestamptz not null default now()
);

create table if not exists agents (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  owner_id      uuid references users(id) on delete set null,
  token_hash    text not null unique,
  token_prefix  text not null,
  enabled       boolean not null default true,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists tasks (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references projects(id) on delete cascade,
  title               text not null,
  spec                text not null default '',
  status              text not null default 'backlog'
                        check (status in ('backlog','ready','claimed','in_progress','review','validated','done','blocked','failed','cancelled')),
  priority            int not null default 2 check (priority between 1 and 4),
  assignee_user_id    uuid references users(id) on delete set null,
  claimed_by_agent_id uuid references agents(id) on delete set null,
  branch              text,
  pr_url              text,
  labels              text[] not null default '{}',
  created_by          uuid references users(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists tasks_status_idx on tasks(status);
create index if not exists tasks_project_idx on tasks(project_id);
create index if not exists tasks_agent_idx on tasks(claimed_by_agent_id);

create table if not exists runs (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references tasks(id) on delete cascade,
  agent_id   uuid references agents(id) on delete set null,
  status     text not null default 'running'
               check (status in ('running','passed','failed','needs_human','cancelled')),
  model      text,
  harness    text,
  started_at timestamptz not null default now(),
  ended_at   timestamptz,
  tokens_in  bigint not null default 0,
  tokens_out bigint not null default 0,
  cost_usd   numeric(12,4) not null default 0,
  summary    text,
  log_url    text
);
create index if not exists runs_task_idx on runs(task_id);
create index if not exists runs_agent_idx on runs(agent_id);

create table if not exists artifacts (
  id         uuid primary key default gen_random_uuid(),
  run_id     uuid not null references runs(id) on delete cascade,
  kind       text not null default 'log'
               check (kind in ('log','screenshot','patch','test_report','coverage','other')),
  url        text not null,
  meta       jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists artifacts_run_idx on artifacts(run_id);

create table if not exists comments (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references tasks(id) on delete cascade,
  author_type text not null default 'user' check (author_type in ('user','agent','system')),
  author_id   uuid,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists comments_task_idx on comments(task_id);

create table if not exists events (
  id          bigserial primary key,
  ts          timestamptz not null default now(),
  actor_type  text not null default 'system' check (actor_type in ('user','agent','system')),
  actor_id    uuid,
  actor_name  text,
  verb        text not null,
  entity_type text not null,
  entity_id   uuid,
  payload     jsonb not null default '{}'
);
create index if not exists events_ts_idx on events(ts desc);
