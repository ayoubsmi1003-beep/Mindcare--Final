import { describe, expect, it } from "vitest";
import { planQuestion, plannerExamples, plannerSystemPrompt, type PlannerState } from "@/server/alexa/v2/planner";
import { buildLocalRequest } from "@/server/alexa/local-model-protocol";
import { planJsonSchema, planSchema } from "@/shared/alexa/v2/plan";

const state: PlannerState = { page: "/jarvis", pagePatient: false, focusPatient: true, listSize: 0, lastPlan: null };
const signal = new AbortController().signal;
const good = JSON.stringify({ intent: "agenda", subject: { ref: "none" }, period: "demain" });

describe("alexa v2 planner", () => {
  it("keeps every example valid and the system prompt identical", () => {
    for (const [, plan] of plannerExamples) expect(planSchema.safeParse(plan).success).toBe(true);
    expect(plannerSystemPrompt()).toBe(plannerSystemPrompt());
    expect(() => buildLocalRequest([{ role: "system", content: plannerSystemPrompt() }, { role: "user", content: "x" }], { jsonSchema: planJsonSchema() })).not.toThrow();
  });
  it("returns the recorded plan", async () => {
    expect((await planQuestion("q", state, signal, async () => good)).period).toBe("demain");
  });
  it("retries once with the validation error", async () => {
    const seen: number[] = [];
    const plan = await planQuestion("q", state, signal, async (messages) => { seen.push(messages.length); return seen.length === 1 ? '{"intent":"nope"}' : good; });
    expect(seen).toEqual([2, 4]);
    expect(plan.intent).toBe("agenda");
  });
  it("asks for clarification after two bad outputs", async () => {
    expect((await planQuestion("q", state, signal, async () => "not json")).intent).toBe("clarify");
  });
});
