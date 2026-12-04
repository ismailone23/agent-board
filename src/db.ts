import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env");
  process.exit(1);
}

export const sql = postgres(url, {
  max: 10,
  idle_timeout: 30,
  connect_timeout: 10,
  onnotice: () => {}, // migrations use IF NOT EXISTS; notices are noise
  transform: { undefined: null },
});

/**
 * Apply any pending migrations. Called on server boot, and by `bun run migrate`.
 */
export async function migrate(log?: (msg: string) => void) {
  const { runMigrations } = await import("./migrations.ts");
  return runMigrations(sql, { log });
}
