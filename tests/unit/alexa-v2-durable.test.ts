import { describe, expect, it } from "vitest";
import { BOOT_ID, startDurableTurn, withRetries } from "@/server/alexa/v2/durable";

const conv = "11111111-1111-4111-8111-111111111111";
const turnA = "22222222-2222-4222-8222-222222222222", turnB = "33333333-3333-4333-8333-333333333333", orphan = "44444444-4444-4444-8444-444444444444";
const noTimer = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => {}) as typeof clearInterval };

/** A fake of the 245–246 gates: FIFO queue per conversation, one running turn, attempt fencing. */
function gates(initialQueue: string[] = []) {
  const queue = [...initialQueue], calls: { name: string; args: Record<string, unknown> }[] = [];
  let running: string | null = null;
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "enqueue_alexa_turn") { if (!queue.includes(String(args["p_client_turn_id"]))) queue.push(String(args["p_client_turn_id"])); return { data: [{ seq: queue.length, state: "queued" }] }; }
    if (name === "lease_next_alexa_turn") { if (running || !queue.length) return { data: [null] }; running = queue.shift()!; return { data: [{ clientTurnId: running, attempt: 1 }] }; }
    if (name === "finish_alexa_turn") { const ok = running === args["p_client_turn_id"] && args["p_attempt"] === 1 && args["p_lease_owner"] === BOOT_ID; if (ok) running = null; return { data: [ok] }; }
    if (name === "cancel_alexa_turn") { const i = queue.indexOf(String(args["p_client_turn_id"])); if (i >= 0) queue.splice(i, 1); return { data: [i >= 0] }; }
    if (name === "append_alexa_turn_event") return { data: [running === args["p_client_turn_id"] && args["p_attempt"] === 1 ? 1 : null] };
    return { data: [true] };
  };
  return { rpc, calls };
}

describe("alexa v2 durable turn", () => {
  it("runs two turns of one conversation one after the other, every write fenced by owner and attempt", async () => {
    const { rpc, calls } = gates();
    const a = await startDurableTurn(rpc, conv, turnA, new AbortController().signal, noTimer);
    const waitingB = startDurableTurn(rpc, conv, turnB, new AbortController().signal, noTimer);
    a!.record("sentence", { text: "x" });
    await a!.finish("done");
    const b = await waitingB;
    expect(b?.attempt).toBe(1);
    await b!.finish("done");
    expect(calls.filter((c) => c.name === "finish_alexa_turn").map((c) => [c.args["p_client_turn_id"], c.args["p_attempt"], c.args["p_lease_owner"]])).toEqual([[turnA, 1, BOOT_ID], [turnB, 1, BOOT_ID]]);
    expect(a!.lost()).toBe(0);
  });
  it("ends a turn left queued by a previous run as failed, then leases its own", async () => {
    const { rpc, calls } = gates([orphan]);
    const turn = await startDurableTurn(rpc, conv, turnA, new AbortController().signal, noTimer);
    expect(turn).not.toBeNull();
    expect(calls.find((c) => c.name === "finish_alexa_turn")?.args).toMatchObject({ p_client_turn_id: orphan, p_state: "failed", p_failure_code: "orphan" });
    await turn!.finish("done");
  });
  it("cancels its own queued turn when the doctor leaves while it waits", async () => {
    const { rpc, calls } = gates();
    const a = await startDurableTurn(rpc, conv, turnA, new AbortController().signal, noTimer);
    const stop = new AbortController();
    const waiting = startDurableTurn(rpc, conv, turnB, stop.signal, noTimer);
    stop.abort();
    await a!.finish("done");
    expect(await waiting).toBeNull();
    expect(calls.some((c) => c.name === "cancel_alexa_turn" && c.args["p_client_turn_id"] === turnB)).toBe(true);
  });
  it("retries a write three times, then reports it unsaved", async () => {
    let n = 0;
    const failed = await withRetries(async () => { n++; return false; }, (v) => v, 3, async () => {});
    expect(failed.ok).toBe(false);
    expect(n).toBe(3);
    let m = 0;
    expect((await withRetries(async () => ++m >= 2, (v) => v, 3, async () => {})).ok).toBe(true);
  });
});
