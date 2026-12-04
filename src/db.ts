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
  onnotice: () => {}, // schema.sql uses IF NOT EXISTS; notices are noise
  transform: { undefined: null },
});

/** Run the idempotent schema. Retries while Postgres comes up. */
export async function migrate() {
  const schema = await Bun.file(new URL("./schema.sql", import.meta.url)).text();
  let lastErr: unknown;
  for (let i = 0; i < 30; i++) {
    try {
      await sql.unsafe(schema);
      return;
    } catch (err) {
      lastErr = err;
      await Bun.sleep(1000);
    }
  }
  throw lastErr;
}
