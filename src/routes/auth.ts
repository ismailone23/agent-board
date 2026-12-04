import { Hono } from "hono";
import { sql } from "../db.ts";
import { emit } from "../events.ts";
import {
  clearSessionCookie,
  createSession,
  destroySession,
  hashPassword,
  readCookie,
  sessionCookie,
  userFromToken,
  verifyPassword,
} from "../auth.ts";
import type { User } from "../auth.ts";
import { body, requireUser } from "../middleware.ts";

export const authRoutes = new Hono();

authRoutes.post("/register", async (c) => {
  const { email, name, password } = await body<{ email?: string; name?: string; password?: string }>(c);
  if (!email || !name || !password) return c.json({ error: "email, name, password required" }, 400);
  if (password.length < 8) return c.json({ error: "password must be at least 8 characters" }, 400);

  const [{ count }] = await sql<{ count: string }[]>`select count(*)::text as count from users`;
  const role = Number(count) === 0 ? "admin" : "member"; // first user is admin

  try {
    const [user] = await sql<User[]>`
      insert into users (email, name, role, password_hash)
      values (${email.toLowerCase()}, ${name}, ${role}, ${await hashPassword(password)})
      returning id, email, name, role, created_at
    `;
    const token = await createSession(user.id);
    await emit({ actorType: "user", actorId: user.id, actorName: user.name, verb: "registered", entityType: "user", entityId: user.id });
    c.header("set-cookie", sessionCookie(token));
    return c.json({ user }, 201);
  } catch (err: any) {
    if (String(err?.code) === "23505") return c.json({ error: "email already registered" }, 409);
    throw err;
  }
});

authRoutes.post("/login", async (c) => {
  const { email, password } = await body<{ email?: string; password?: string }>(c);
  if (!email || !password) return c.json({ error: "email and password required" }, 400);

  const [row] = await sql<(User & { password_hash: string })[]>`
    select id, email, name, role, created_at, password_hash from users where email = ${email.toLowerCase()}
  `;
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return c.json({ error: "invalid credentials" }, 401);
  }
  const token = await createSession(row.id);
  const { password_hash, ...user } = row;
  c.header("set-cookie", sessionCookie(token));
  return c.json({ user });
});

authRoutes.post("/logout", async (c) => {
  const token = readCookie(c.req.header("cookie"), "fb_session");
  if (token) await destroySession(token);
  c.header("set-cookie", clearSessionCookie());
  return c.json({ ok: true });
});

authRoutes.get("/me", async (c) => {
  // Not an error when logged out; return null so the client boots cleanly.
  const user = await userFromToken(readCookie(c.req.header("cookie"), "fb_session"));
  return c.json({ user: user ?? null });
});

authRoutes.get("/users", requireUser, async (c) => {
  const users = await sql<User[]>`select id, email, name, role, created_at from users order by name`;
  return c.json({ users });
});
