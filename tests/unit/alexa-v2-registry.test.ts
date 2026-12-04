import { describe, expect, it } from "vitest";

import { executePlan, type ExecuteContext } from "@/server/alexa/v2/execute";
import { capabilityFor, SECTION_NAMES, SECTIONS, VIEWS } from "@/server/alexa/v2/registry";
import type { Plan } from "@/shared/alexa/v2/plan";

const patient = "00000000-0000-4000-8000-00000000000a";

/** The gate the executor really calls first: the registry must name the same one. */
async function firstGate(plan: Plan, patientResolved: boolean): Promise<string | null> {
  const calls: string[] = [];
  const db = { rpc: async (name: string) => { calls.push(name); return { data: null, error: { code: "XX000", message: "stop here" } }; } };
  const context = {
    db, knowledge: db, asOf: "2026-12-03T09:00:00.000Z", signal: new AbortController().signal,
    memory: { listIds: [] }, resolved: { ok: true, ...(patientResolved ? { patientId: patient } : {}) },
    input: { text: "essai", conversationId: patient, clientTurnId: patient, appContext: { patientId: null, page: "dashboard" } },
  } as unknown as ExecuteContext;
  await executePlan(plan, context).catch(() => undefined);
  return calls[0] ?? null;
}

describe("alexa v2 registry", () => {
  it("has one entry for every patient section", () => {
    expect([...SECTION_NAMES].sort()).toEqual(Object.keys(SECTIONS).sort());
  });
  it("marks only the reads that would answer another question", () => {
    const marked = [...Object.entries(SECTIONS), ...Object.entries(VIEWS)].filter(([, c]) => c.instead).map(([name]) => name);
    expect(marked).toEqual(["timeline", "aftercare_brief", "aftercare_briefing"]);
  });
  it("does not answer « none » for one appointment of a window already over", async () => {
    const calls: string[] = [];
    const db = { rpc: async (name: string) => { calls.push(name); return { data: null, error: null }; } };
    const said = await executePlan({ intent: "agenda", subject: { ref: "none" }, output: "detail" }, { db, asOf: "2026-12-03T09:00:00.000Z",
      signal: new AbortController().signal, memory: { listIds: [] }, input: { text: "q" }, resolved: { ok: true, period: { from: "2026-11-23T00:00:00+01:00", to: "2026-11-30T00:00:00+01:00" } } } as unknown as ExecuteContext);
    expect(said.lead).toContain("rendez-vous passé");
    expect(calls).toEqual([]);
  });
  it.each(Object.keys(SECTIONS))("section %s reads the gate the registry names", async (section) => {
    const plan = { intent: "patient", subject: { ref: "page" }, section } as Plan;
    expect(await firstGate(plan, true)).toBe(capabilityFor(plan, true).gate);
  });
  it.each(Object.keys(VIEWS))("view %s reads the gate the registry names", async (view) => {
    const plan = { intent: "app", subject: { ref: "none" }, view, query: "essai" } as Plan;
    expect(await firstGate(plan, false)).toBe(capabilityFor(plan, false).gate);
  });
  it.each<[Plan, boolean]>([
    [{ intent: "patients", subject: { ref: "none" } }, false],
    [{ intent: "patients", subject: { ref: "none" }, phone: "0555123456" }, false],
    [{ intent: "agenda", subject: { ref: "none" } }, false],
    [{ intent: "consultations", subject: { ref: "none" } }, false],
    [{ intent: "documents", subject: { ref: "none" } }, false],
    [{ intent: "finance", subject: { ref: "none" }, output: "list" }, false],
    [{ intent: "finance", subject: { ref: "page" } }, true],
    [{ intent: "finance", subject: { ref: "none" }, finance: "overview" }, false],
  ])("list read %j reads the gate the registry names", async (plan, resolved) => {
    expect(await firstGate(plan, resolved)).toBe(capabilityFor(plan, resolved).gate);
  });
});
