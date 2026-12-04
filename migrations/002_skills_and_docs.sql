-- 002_skills_and_docs.sql — skill registry + project context documents.
--
-- Two ideas from the software-factory literature:
--   1. Skills are versioned artifacts with an owner and a lifecycle. Teams drift
--      when every factory has its own slightly different copy.
--   2. A project needs business context (mission, non-goals, architecture) that
--      the codebase alone cannot supply.

-- ------------------------------------------------------------------ projects
-- Context documents that ground every agent working in this project.
alter table projects add column if not exists mission      text not null default '';
alter table projects add column if not exists out_of_scope text[] not null default '{}';
alter table projects add column if not exists docs         jsonb not null default '{}'::jsonb;
-- docs shape: { "architecture": "…", "conventions": "…", "testing": "…", "links": [...] }
-- Free-form keys so a project can add a doc type without a migration.

-- -------------------------------------------------------------------- skills
create table if not exists skills (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  version     text not null default '1.0.0',
  description text not null default '',
  body        text not null default '',
  status      text not null default 'draft'
                check (status in ('draft','certified','deprecated')),
  owner_id    uuid references users(id) on delete set null,
  project_id  uuid references projects(id) on delete cascade,
  tags        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- One row per (name, version, project scope). A global skill has null project.
  unique (name, version, project_id)
);
create index if not exists skills_name_idx on skills(name);
create index if not exists skills_project_idx on skills(project_id);
create index if not exists skills_status_idx on skills(status);

-- Which skills a run used. This is what makes drift measurable: if six runs
-- used three different versions of "code-review", the registry is not doing
-- its job.
create table if not exists run_skills (
  run_id     uuid not null references runs(id) on delete cascade,
  skill_id   uuid not null references skills(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (run_id, skill_id)
);
create index if not exists run_skills_skill_idx on run_skills(skill_id);
