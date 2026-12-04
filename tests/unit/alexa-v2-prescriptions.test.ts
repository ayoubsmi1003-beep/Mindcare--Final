import { describe, expect, it } from "vitest";

import { executePlan, type ExecuteContext } from "@/server/alexa/v2/execute";
import type { Plan } from "@/shared/alexa/v2/plan";

const patient = "00000000-0000-4000-8000-00000000000a";
const event = (at: string, kind: string, action: string, number: string | null = null, lines: number | null = null) =>
  ({ occurred_at: at, event_kind: kind, action, document_number: number, line_count: lines });
const timeline = [
  event("2026-11-20T09:00:00Z", "prescription", "prescription", null, 2),
  event("2026-11-02T09:00:00Z", "document", "document_voided", "ORD-2"),
  event("2026-11-01T09:00:00Z", "document", "document_issued", "ORD-2"),
  event("2026-10-05T09:00:00Z", "document", "document_issued", "ORD-1"),
  event("2026-10-01T09:00:00Z", "treatment", "started"),
];

async function ask(plan: Partial<Plan>, text: string, resolved: object = { patientId: patient }) {
  const calls: string[] = [];
  const db = { rpc: async (name: string) => { calls.push(name); return { ok: true, data: name === "list_patient_medication_timeline" ? timeline : [{ total: 0, rows: [], totals: {}, complete: true, offset: 0 }] }; } };
  const said = await executePlan({ intent: "documents", subject: { ref: "page" }, kind: "ordonnance", ...plan } as Plan, { db, asOf: "2026-12-04T09:00:00Z",
    signal: new AbortController().signal, memory: { listIds: [] }, input: { text }, resolved: { ok: true, ...resolved } } as unknown as ExecuteContext);
  return { said, calls };
}

describe("alexa v2 prescriptions", () => {
  it("counts prescriptions with or without a document, leaving voided ones out", async () => {
    const { said, calls } = await ask({ output: "count" }, "combien d'ordonnances pour ce patient");
    expect(calls).toEqual(["list_patient_medication_timeline"]);
    expect(said.lead).toBe("2 ordonnances, la plus récente le 20 novembre 2026.");
  });
  it("gives the latest one, and respects a period", async () => {
    expect((await ask({ output: "detail" }, "sa dernière ordonnance")).said.lead).toContain("20 novembre 2026");
    const october = { patientId: patient, period: { from: "2026-10-01T00:00:00+01:00", to: "2026-11-01T00:00:00+01:00" } };
    expect((await ask({ output: "count" }, "ses ordonnances d'octobre", october)).said.lead).toContain("1 ordonnance");
  });
  it("never answers a practice-wide prescription question with documents", async () => {
    const { said, calls } = await ask({ output: "count", subject: { ref: "none" } }, "nombre d'ordonnances rédigées", {});
    expect(calls).toEqual([]);
    expect(said.lead).toContain("ordonnances rédigées pour tout le cabinet");
  });
  it("still lists documents when the words ask for documents", async () => {
    const { calls } = await ask({ output: "list", subject: { ref: "none" } }, "les ordonnances émises", {});
    expect(calls).toEqual(["query_alexa_records"]);
  });
});
