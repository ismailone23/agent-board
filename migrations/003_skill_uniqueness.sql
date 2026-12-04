-- 003_skill_uniqueness.sql — fix global-skill duplicates.
--
-- `unique (name, version, project_id)` does not constrain rows where
-- project_id is NULL, because SQL treats NULLs as distinct. That let a global
-- skill (project_id = null) be published twice. Postgres 15+ supports
-- NULLS NOT DISTINCT to make the constraint behave as intended.

-- Remove the accidental duplicates first, keeping the oldest per (name, version).
delete from skills s
using skills keep
where s.project_id is null
  and keep.project_id is null
  and s.name = keep.name
  and s.version = keep.version
  and s.created_at > keep.created_at;

alter table skills drop constraint if exists skills_name_version_project_id_key;

alter table skills
  add constraint skills_name_version_project_key
  unique nulls not distinct (name, version, project_id);
