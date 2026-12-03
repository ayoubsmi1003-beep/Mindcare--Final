import { describe, expect, it } from "vitest";
import { conditionSchema } from "@/shared/alexa/agent";
import { linkEntities } from "@/server/alexa/v2/entities";
import type { Plan } from "@/shared/alexa/v2/plan";

const signal = new AbortController().signal;
const asOf = "2026-12-03T09:00:00Z";
const none = { diagnoses: [], medications: [] };
/** A fake gate pair: the entity linker, and the patient search used to link a surname. */
function db(link: unknown, patients: { first_name: string; last_name: string }[] = []) {
  return {
    rpc: async <T,>(name: string) => {
      if (name === "search_patients") {
        const rows = patients.map((p, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, ...p, missing: [], completed_consultations: null, outstanding_balance: null }));
        return { ok: true as const, data: [{ total: rows.length, rows, metrics: {}, unknownAge: 0, revision: "a".repeat(32), asOf, conditions: [], complete: true, offset: 0 }] as T[] };
      }
      return { ok: true as const, data: [link] as T[] };
    },
  };
}
const base: Plan = { intent: "patients", subject: { ref: "none" }, output: "count", filters: [{ field: "sex", op: "eq", value: "F" }] };

describe("alexa v2 entity linking", () => {
  it("links the words to a diagnosis the cabinet's data holds and adds one condition", async () => {
    const linked = await linkEntities(db({ diagnoses: [{ code: "F43.1", label: "Trouble de stress post-traumatique", patients: 14 }], medications: [] }), "etat stress post traumatique", asOf, signal);
    expect(linked?.labels).toEqual(["Trouble de stress post-traumatique"]);
    expect(linked?.plan(base)).toEqual({ filters: [{ field: "sex", op: "eq", value: "F" }, { field: "diagnosis", op: "eq", value: "Trouble de stress post-traumatique" }] });
  });
  it("any of several close readings of one kind, keeping the other conditions in each group", async () => {
    const linked = await linkEntities(db({ diagnoses: [{ code: "F32.0", label: "Épisode dépressif léger", patients: 5 }, { code: "F32.1", label: "Épisode dépressif moyen", patients: 9 }], medications: [] }), "depression", asOf, signal);
    expect(linked?.plan(base).anyOf).toHaveLength(2);
    expect(linked?.plan(base).anyOf?.[0]).toContainEqual({ field: "sex", op: "eq", value: "F" });
  });
  it("both a diagnosis and a drug: both must hold", async () => {
    const linked = await linkEntities(db({ diagnoses: [{ code: null, label: "Trouble anxieux", patients: 3 }], medications: [{ name: "sertraline", patients: 7 }] }), "anxiete sertraline", asOf, signal);
    expect(linked?.plan({ intent: "patients", subject: { ref: "none" } }).filters).toEqual([{ field: "diagnosis", op: "eq", value: "Trouble anxieux" }, { field: "medication", op: "eq", value: "sertraline" }]);
  });
  it("never links a drug or a diagnosis nobody has in a dossier (an ordinary word that merely looks like one)", async () => {
    expect(await linkEntities(db({ diagnoses: [], medications: [{ name: "ACTIVELLE", patients: 0 }] }), "actives", asOf, signal)).toBeNull();
  });
  it("links a surname only when it is a whole name word of a patient", async () => {
    const people = [{ first_name: "Karim", last_name: "Chergui" }, { first_name: "Aya", last_name: "Chergui" }];
    const linked = await linkEntities(db(none, people), "chergui", asOf, signal);
    expect(linked?.plan(base)).toEqual({ query: "chergui" });
    expect(await linkEntities(db(none, [{ first_name: "Marie", last_name: "Benali" }]), "mari", asOf, signal)).toBeNull();
  });
  it("links nothing when the data knows nothing like it", async () => {
    expect(await linkEntities(db(none), "marie", asOf, signal)).toBeNull();
  });
});

describe("alexa condition schema", () => {
  it("accepts diagnosis and medication as text with op eq, nothing else", () => {
    expect(conditionSchema.safeParse({ field: "diagnosis", op: "eq", value: "Trouble anxieux" }).success).toBe(true);
    expect(conditionSchema.safeParse({ field: "medication", op: "eq", value: "x" }).success).toBe(false);
    expect(conditionSchema.safeParse({ field: "diagnosis", op: "gt", value: "Trouble anxieux" }).success).toBe(false);
    expect(conditionSchema.safeParse({ field: "age", op: "gt", value: "abc" }).success).toBe(false);
    expect(conditionSchema.safeParse({ field: "sex", op: "eq", value: "F" }).success).toBe(true);
  });
});
