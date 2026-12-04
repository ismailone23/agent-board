import type { Context, Next } from "hono";
import { agentFromToken, bearerToken, readCookie, userFromToken } from "./auth.ts";
import type { Agent, User } from "./auth.ts";

declare module "hono" {
  interface ContextVariableMap {
    user: User;
    agent: Agent;
  }
}

/** Require a logged-in human. */
export async function requireUser(c: Context, next: Next) {
  const token = readCookie(c.req.header("cookie"), "fb_session");
  const user = await userFromToken(token);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  await next();
}

/** Require an agent bearer token. */
export async function requireAgent(c: Context, next: Next) {
  const token = bearerToken(c.req.header("authorization"));
  const agent = await agentFromToken(token);
  if (!agent) return c.json({ error: "invalid agent token" }, 401);
  c.set("agent", agent);
  await next();
}

/** Read the body as JSON, returning {} on empty/invalid rather than throwing. */
export async function body<T = Record<string, unknown>>(c: Context): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return {} as T;
  }
}

export function badRequest(c: Context, message: string) {
  return c.json({ error: message }, 400);
}
