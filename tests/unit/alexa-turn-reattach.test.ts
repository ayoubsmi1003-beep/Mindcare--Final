import { describe, expect, it, vi } from "vitest";

const controls = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/app/api/jarvis/_commun", () => ({ identite: async () => "synthetic-doctor", refusIaClinique: async () => null }));
vi.mock("@/server/jarvis/client-sql", () => ({ clientSql: () => ({ rpc: controls.rpc }) }));

import { POST } from "@/app/api/alexa/turn/reattach/route";

const turn = "33333333-3333-4333-8333-333333333333";
const post = (body: unknown, origin = "http://localhost:3000") => POST(new Request("http://localhost:3000/api/alexa/turn/reattach", {
  method: "POST", headers: { "Content-Type": "application/json", Host: "localhost:3000", Origin: origin }, body: JSON.stringify(body) }));

describe("alexa turn re-attach (H4)", () => {
  it("returns the turn state and the events after the last one heard", async () => {
    controls.rpc.mockResolvedValueOnce({ data: [{ state: "running", attempt: 1, events: [{ seq: 3, kind: "sentence", payload: { text: "x" } }] }], error: null });
    const res = await post({ clientTurnId: turn, after: 2 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "running", events: [{ seq: 3 }] });
    expect(controls.rpc).toHaveBeenCalledWith("read_alexa_turn_events", { p_client_turn_id: turn, p_after_seq: 2 });
  });
  it("answers absent and not-yours the same, refuses a malformed id and another origin", async () => {
    controls.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect((await post({ clientTurnId: turn })).status).toBe(404);
    expect((await post({ clientTurnId: "nope" })).status).toBe(400);
    expect((await post({ clientTurnId: turn }, "http://evil.example")).status).toBe(403);
  });
});
