import { describe, expect, it } from "vitest";
import { executePlan, type ExecuteContext } from "@/server/alexa/v2/execute";
import type { Plan } from "@/shared/alexa/v2/plan";

const mine = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const asOf = "2026-12-01T10:00:00Z";
const calls: { name: string; args: Record<string, unknown> }[] = [];
function context(data: unknown, resolved: ExecuteContext["resolved"] = { ok: true }, lastPlan: Plan | null = null): ExecuteContext {
  calls.length = 0;
  const db: ExecuteContext["db"] = { rpc: async <T,>(name: string, args?: Record<string, unknown>) => { calls.push({ name, args: args ?? {} }); const rows = [data] as T[]; return { ok: true, data: rows }; } };
  const knowledge: ExecuteContext["knowledge"] = { rpc: async () => { throw new Error("unused"); } };
  return { db, knowledge,input: { text: "q", conversationId: "c", clientTurnId: mine, appContext: { patientId: null, page: "/" } }, resolved, lastPlan, asOf, signal: new AbortController().signal };
}
const noPatients = { total: 0, rows: [], metrics: {}, unknownAge: 0, revision: "a".repeat(32), asOf, conditions: [], complete: true, offset: 0 };
const spec = () => JSON.parse(calls[0]!.args.p_spec as string) as Record<string, unknown>;

describe("alexa v2 executor", () => {
  it("refuses a row that belongs to another patient than the resolved one", async () => {
    const row = { id: other, patientId: other, label: "x", at: asOf, status: "confirmed", amount: null };
    const plan: Plan = { intent: "agenda", subject: { ref: "focus" } };
    await expect(executePlan(plan, context({ total: 1, rows: [row], totals: {}, complete: true, offset: 0 }, { ok: true, patientId: mine }))).rejects.toThrow("malformed");
  });
  it("keeps the earlier conditions for « parmi eux »", async () => {
    const lastPlan: Plan = { intent: "patients", subject: { ref: "none" }, filters: [{ field: "sex", op: "eq", value: "F" }] };
    await executePlan({ intent: "patients", subject: { ref: "list" }, filters: [{ field: "age", op: "gt", value: 40 }] }, context(noPatients, { ok: true, patientIds: [mine] }, lastPlan));
    expect(spec().filters).toHaveLength(2);
    expect(spec().patientIds).toBeUndefined();
  });
  it("reads today's agenda when no period is said", async () => {
    const done = await executePlan({ intent: "agenda", subject: { ref: "none" } }, context({ total: 0, rows: [], totals: {}, complete: true, offset: 0 }));
    expect(spec()).toMatchObject({ from: "2026-12-01T00:00:00+01:00", to: "2026-12-02T00:00:00+01:00" });
    expect(done.empty).toBe(true);
  });
});
