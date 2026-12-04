import { sql } from "./db.ts";

/** Shape of an activity event. Payload is free-form metadata. */
export type FactoryEvent = {
  id: number;
  ts: string;
  actor_type: "user" | "agent" | "system";
  actor_id: string | null;
  actor_name: string | null;
  verb: string;
  entity_type: string;
  entity_id: string | null;
  payload: Record<string, unknown>;
};

type Listener = (e: FactoryEvent) => void;
const listeners = new Set<Listener>();

/** Subscribe to the in-process event bus (used by SSE). */
export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Record an event: persists to the events table AND broadcasts it to live
 * subscribers. Every state change in the factory should go through here.
 */
export async function emit(input: {
  actorType?: "user" | "agent" | "system";
  actorId?: string | null;
  actorName?: string | null;
  verb: string;
  entityType: string;
  entityId?: string | null;
  payload?: Record<string, unknown>;
}): Promise<FactoryEvent> {
  const [row] = await sql<FactoryEvent[]>`
    insert into events (actor_type, actor_id, actor_name, verb, entity_type, entity_id, payload)
    values (${input.actorType ?? "system"}, ${input.actorId ?? null}, ${input.actorName ?? null},
            ${input.verb}, ${input.entityType}, ${input.entityId ?? null},
            ${sql.json((input.payload ?? {}) as any)})
    returning id, ts, actor_type, actor_id, actor_name, verb, entity_type, entity_id, payload
  `;
  for (const fn of listeners) {
    try { fn(row); } catch { /* a dead SSE client must not break the write */ }
  }
  return row;
}
