import { randomUUID } from "node:crypto";

/**
 * WP-H3 — one durable Alexa turn (migrations 245–246, RELIABILITY_AND_RECOVERY §3–4). The turn is queued, leased in its
 * conversation's order, keeps a heartbeat with its stage every 10 s, writes each event to the turn log, and ends done or
 * failed. Every write carries the lease owner AND the attempt: a stalled worker of an older attempt is refused by the gates.
 * In this process, turns of one conversation run one after another (a follow-up waits for the turn it depends on).
 */
export const BOOT_ID = `boot-${randomUUID()}`;
export const HEARTBEAT_MS = 10_000;

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ readonly data?: unknown; readonly error?: unknown }>;
export interface DurableTurn {
  readonly attempt: number;
  /** Events are written in order; a failed write is counted, never thrown into the answer. */
  record(kind: "stage" | "sentence" | "proposal" | "done" | "progress", payload: unknown): void;
  stage(name: string): void;
  finish(state: "done" | "failed", code?: string): Promise<void>;
  readonly lost: () => number;
}

const chains = new Map<string, Promise<void>>();
const one = (value: unknown): unknown => (Array.isArray(value) && value.length === 1 ? value[0] : value);

/** Waits its turn in this conversation, then leases it. Null when the gates are unavailable (the caller runs as before). */
export async function startDurableTurn(rpc: Rpc, conversationId: string, clientTurnId: string, signal: AbortSignal, timer: { setInterval: typeof setInterval; clearInterval: typeof clearInterval } = globalThis): Promise<DurableTurn | null> {
  const queued = await rpc("enqueue_alexa_turn", { p_client_turn_id: clientTurnId, p_conversation_id: conversationId }).catch(() => ({ error: true }));
  if (queued.error) return null;
  // In-process order: the previous turn of this conversation finishes (or fails) before this one leases.
  const before = chains.get(conversationId) ?? Promise.resolve();
  let release: () => void = () => {};
  const mine = new Promise<void>((resolve) => { release = resolve; });
  chains.set(conversationId, before.then(() => mine));
  await before;
  const leave = () => { release(); if (chains.get(conversationId) === mine) chains.delete(conversationId); };
  if (signal.aborted) { await rpc("cancel_alexa_turn", { p_client_turn_id: clientTurnId, p_reason: "stop" }).catch(() => null); leave(); return null; }
  // A queued turn left by a previous run of the server holds the head: it is leased and ended as failed, then ours is leased.
  let leased: { clientTurnId: string; attempt: number } | null = null;
  for (let tries = 0; tries < 5 && !leased; tries++) {
    const got: { data?: unknown; error?: unknown } = await rpc("lease_next_alexa_turn", { p_conversation_id: conversationId, p_lease_owner: BOOT_ID }).catch(() => ({ error: true }));
    const head = one(got.data) as { clientTurnId?: string; attempt?: number } | null | undefined;
    if (got.error || !head?.clientTurnId || typeof head.attempt !== "number") break;
    if (head.clientTurnId === clientTurnId) leased = { clientTurnId, attempt: head.attempt };
    else await rpc("finish_alexa_turn", { p_client_turn_id: head.clientTurnId, p_lease_owner: BOOT_ID, p_attempt: head.attempt, p_state: "failed", p_failure_code: "orphan" }).catch(() => null);
  }
  if (!leased) { leave(); return null; }
  const attempt = leased.attempt, base = { p_client_turn_id: clientTurnId, p_lease_owner: BOOT_ID, p_attempt: attempt };
  let current = "analysis", lost = 0, writes = Promise.resolve();
  const beat = timer.setInterval(() => { void rpc("heartbeat_alexa_turn", { ...base, p_stage: current }).catch(() => null); }, HEARTBEAT_MS);
  const write = (kind: string, payload: unknown) => {
    writes = writes.then(() => rpc("append_alexa_turn_event", { ...base, p_kind: kind, p_payload: JSON.stringify(payload).length <= 15000 ? payload : { truncated: true } })
      .then((r) => { if (r.error || one(r.data) === null) lost++; }, () => { lost++; }));
  };
  return {
    attempt,
    record: write,
    stage(name) { current = name.slice(0, 40); void rpc("heartbeat_alexa_turn", { ...base, p_stage: current }).catch(() => null); },
    async finish(state, code) {
      timer.clearInterval(beat);
      await writes;
      await rpc("finish_alexa_turn", { ...base, p_state: state, p_failure_code: code ?? null }).catch(() => null);
      leave();
    },
    lost: () => lost,
  };
}

/** The memory write of a finished turn, retried three times before the turn is reported as unsaved (spec §3). */
export async function withRetries<T>(write: () => Promise<T>, ok: (value: T) => boolean, tries = 3, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<{ value: T | null; ok: boolean }> {
  let last: T | null = null;
  for (let i = 0; i < tries; i++) {
    last = await write().catch(() => null);
    if (last !== null && ok(last)) return { value: last, ok: true };
    if (i < tries - 1) await wait(250 * 2 ** i);
  }
  return { value: last, ok: false };
}
