// The audited gates cap a patient page at twenty: a longer name list is read page by page, never sent whole.
import { describe, expect, it } from "vitest";
import { gateReader } from "@/server/alexa/readers/gates";

const asOf = "2026-12-01T10:00:00Z";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function fakeDb(ids: readonly string[], unnamed: readonly string[] = []) {
  const limits: number[] = [];
  const db = {
    rpc: async <T,>(name: string, args?: Record<string, unknown>) => {
      expect(name).toBe("search_patients");
      const spec = JSON.parse(args!.p_spec as string) as { patientIds: string[]; limit: number };
      limits.push(spec.limit);
      // The database gate itself refuses a page above twenty: a whole-list call cannot pass silently.
      if (spec.limit < 1 || spec.limit > 20) return { ok: false as const, error: { technical: "22023" } };
      const page = spec.patientIds.map((id, index) => ({
        id, first_name: unnamed.includes(id) ? "" : "Prenom", last_name: `Nom${index}`, missing: [], completed_consultations: null, outstanding_balance: null,
      }));
      const result = { total: page.length, rows: page, metrics: {}, unknownAge: 0, revision: "a".repeat(32), asOf, conditions: [], complete: true, offset: 0 };
      return { ok: true as const, data: [result] as T[] };
    },
  };
  return { db, limits };
}

describe("alexa v2 audited gate reads", () => {
  it("pages a name list above twenty in the gate's own page size", async () => {
    const ids = Array.from({ length: 25 }, (_, index) => uuid(index));
    const { db, limits } = fakeDb(ids);
    const found = await gateReader(db).readPatientNames(ids, asOf, new AbortController().signal);
    expect(limits).toEqual([20, 5]);
    expect(found.complete).toBe(true);
    expect(found.names.size).toBe(25);
    expect(found.names.get(ids[24]!)).toBe("Prenom Nom4");
  });
  it("reads a short list in one page and keeps the order-independent names", async () => {
    const ids = [uuid(1), uuid(2)];
    const { db, limits } = fakeDb(ids);
    const found = await gateReader(db).readPatientNames([...ids, ids[0]!], asOf, new AbortController().signal);
    expect(limits).toEqual([2]);
    expect([...found.names.keys()]).toEqual(ids);
    expect(found.complete).toBe(true);
  });
  it("does not call a page complete when a patient has no readable name", async () => {
    const ids = Array.from({ length: 3 }, (_, index) => uuid(index));
    const { db } = fakeDb(ids, [ids[1]!]);
    const found = await gateReader(db).readPatientNames(ids, asOf, new AbortController().signal);
    expect(found.names.size).toBe(2);
    expect(found.complete).toBe(false);
  });
});
