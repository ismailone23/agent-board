import postgres from "postgres";

/** A single numbered migration. */
export type Migration = { version: string; name: string; sqlText: string };

const DIR = new URL("../migrations/", import.meta.url);
/** Arbitrary but stable: guards against two runners applying at once. */
const LOCK_KEY = 7_214_005;

export async function loadMigrations(): Promise<Migration[]> {
  const files = (await Array.fromAsync(new Bun.Glob("*.sql").scan({ cwd: DIR.pathname })))
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort();

  return Promise.all(
    files.map(async (file) => ({
      version: file.slice(0, 3),
      name: file.slice(4, -4),
      sqlText: await Bun.file(new URL(file, DIR)).text(),
    })),
  );
}

export type MigrateResult = {
  applied: string[];
  skipped: number;
};

/**
 * Apply pending migrations in order, each in its own transaction.
 *
 * Uses a Postgres advisory lock so the dev server and a manual `bun run migrate`
 * cannot apply the same migration twice.
 */
export async function runMigrations(
  sql: postgres.Sql,
  opts: { log?: (msg: string) => void; retries?: number } = {},
): Promise<MigrateResult> {
  const log = opts.log ?? (() => {});
  const retries = opts.retries ?? 30;

  // Wait for Postgres to accept connections (compose start, etc.).
  let lastErr: unknown;
  for (let i = 0; i < retries; i++) {
    try {
      await sql`select 1`;
      break;
    } catch (err) {
      lastErr = err;
      if (i === retries - 1) throw lastErr;
      await Bun.sleep(1000);
    }
  }

  const migrations = await loadMigrations();
  if (!migrations.length) return { applied: [], skipped: 0 };

  await sql`select pg_advisory_lock(${LOCK_KEY})`;
  try {
    await sql`
      create table if not exists schema_migrations (
        version    text primary key,
        name       text not null,
        applied_at timestamptz not null default now()
      )
    `;

    const done = new Set(
      (await sql<{ version: string }[]>`select version from schema_migrations`).map((r) => r.version),
    );

    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.version)) continue;
      log(`applying ${m.version}_${m.name}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(m.sqlText);
        await tx`
          insert into schema_migrations (version, name) values (${m.version}, ${m.name})
        `;
      });
      applied.push(`${m.version}_${m.name}`);
    }

    return { applied, skipped: migrations.length - applied.length };
  } finally {
    await sql`select pg_advisory_unlock(${LOCK_KEY})`;
  }
}
