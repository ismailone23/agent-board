/**
 * Apply pending database migrations.
 *
 *   bun run migrate          # apply everything outstanding
 *   bun run migrate status   # show what is applied and what is pending
 *
 * Migrations live in migrations/ as NNN_name.sql and run in filename order,
 * each in its own transaction, recorded in the schema_migrations table.
 */
import { sql } from "../src/db.ts";
import { loadMigrations, runMigrations } from "../src/migrations.ts";

const cmd = process.argv[2];

if (cmd === "status") {
  const [tableExists] = await sql<{ exists: boolean }[]>`
    select exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'schema_migrations'
    ) as exists
  `;

  const applied = tableExists.exists
    ? await sql<{ version: string; name: string; applied_at: string }[]>`
        select version, name, applied_at from schema_migrations order by version
      `
    : [];
  const appliedByVersion = new Map(applied.map((r) => [r.version, r]));
  const migrations = await loadMigrations();

  console.log("\n  version  status   migration");
  console.log("  -------  ------   ---------");
  for (const m of migrations) {
    const row = appliedByVersion.get(m.version);
    const state = row ? `\x1b[32mapplied\x1b[0m` : "\x1b[33mpending\x1b[0m";
    console.log(`  ${m.version}      ${state}  ${m.name}`);
  }

  const known = new Set(migrations.map((m) => m.version));
  const orphans = applied.filter((r) => !known.has(r.version));
  if (orphans.length) {
    console.log("\n  \x1b[33mApplied but missing from migrations/:\x1b[0m");
    for (const o of orphans) console.log(`  ${o.version}  ${o.name}`);
  }

  const pending = migrations.filter((m) => !appliedByVersion.has(m.version)).length;
  console.log(`\n  ${pending} pending, ${applied.length} applied\n`);
  await sql.end();
  process.exit(0);
}

const result = await runMigrations(sql, { log: (m) => console.log(`  \x1b[36m→\x1b[0m ${m}`) });

if (result.applied.length === 0) {
  console.log(`  \x1b[32m✓\x1b[0m up to date (${result.skipped} migration(s) already applied)`);
} else {
  console.log(`  \x1b[32m✓\x1b[0m applied ${result.applied.length} migration(s)`);
}

await sql.end();
