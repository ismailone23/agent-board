import { sql } from "./db.ts";
import { createHash, randomBytes } from "node:crypto";

export type User = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  created_at: string;
};

export type Agent = {
  id: string;
  name: string;
  owner_id: string | null;
  token_prefix: string;
  enabled: boolean;
  last_seen_at: string | null;
  created_at: string;
};

const SESSION_TTL_DAYS = 14;

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("hex");
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id" });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return Bun.password.verify(password, hash);
}

/** Create a session and return the raw cookie token (only the hash is stored). */
export async function createSession(userId: string): Promise<string> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000);
  await sql`
    insert into sessions (id, user_id, expires_at)
    values (${sha256(token)}, ${userId}, ${expires})
  `;
  return token;
}

export async function destroySession(token: string): Promise<void> {
  await sql`delete from sessions where id = ${sha256(token)}`;
}

/** Resolve a cookie token to a user, or null if missing/expired. */
export async function userFromToken(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [row] = await sql<User[]>`
    select u.id, u.email, u.name, u.role, u.created_at
    from sessions s
    join users u on u.id = s.user_id
    where s.id = ${sha256(token)} and s.expires_at > now()
  `;
  return row ?? null;
}

/** Resolve a bearer token to an enabled agent, or null. Touches last_seen_at. */
export async function agentFromToken(token: string | undefined): Promise<Agent | null> {
  if (!token) return null;
  const [row] = await sql<Agent[]>`
    update agents set last_seen_at = now()
    where token_hash = ${sha256(token)} and enabled = true
    returning id, name, owner_id, token_prefix, enabled, last_seen_at, created_at
  `;
  return row ?? null;
}

export function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m?.[1];
}

export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export function sessionCookie(token: string): string {
  const maxAge = SESSION_TTL_DAYS * 86_400;
  return `fb_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export function clearSessionCookie(): string {
  return `fb_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}
