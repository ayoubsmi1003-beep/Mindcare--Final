import { describe, expect, it } from "vitest";
import { conditionSchema } from "@/shared/alexa/agent";
import { linkEntities } from "@/server/alexa/v2/entities";
import type { Plan } from "@/shared/alexa/v2/plan";

const signal = new AbortController().signal;
const db = (answer: unknown) => ({ rpc: async <T,>() => ({ ok: true as const, data: [answer] as T[] }) });
const base: Plan = { intent: "patients", subject: { ref: "none" }, output: "count", filters: [{ field: "sex", op: "eq", value: "F" }] };

describe("alexa v2 entity linking", () => {
  it("links the words to what the cabinet's data holds and adds one condition", async () => {
    const linked = await linkEntities(db({ diagnoses: [{ code: "F43.1", label: "Trouble de stress post-traumatique", patients: 14 }], medications: [] }), "etat stress post traumatique", "2026-12-03T09:00:00Z", signal);
    expect(linked?.labels).toEqual(["Trouble de stress post-traumatique"]);
    expect(linked?.plan(base)).toEqual({ filters: [{ field: "sex", op: "eq", value: "F" }, { field: "diagnosis", op: "eq", value: "Trouble de stress post-traumatique" }] });
  });
  it("any of several close readings of one kind, keeping the other conditions in each group", async () => {
    const linked = await linkEntities(db({ diagnoses: [{ code: "F32.0", label: "Épisode dépressif léger", patients: 5 }, { code: "F32.1", label: "Épisode dépressif moyen", patients: 9 }], medications: [] }), "depression", "2026-12-03T09:00:00Z", signal);
    expect(linked?.plan(base).anyOf).toHaveLength(2);
    expect(linked?.plan(base).anyOf?.[0]).toContainEqual({ field: "sex", op: "eq", value: "F" });
  });
  it("both a diagnosis and a drug: both must hold", async () => {
    const linked = await linkEntities(db({ diagnoses: [{ code: null, label: "Trouble anxieux", patients: 3 }], medications: [{ name: "sertraline", patients: 7 }] }), "anxiete sertraline", "2026-12-03T09:00:00Z", signal);
    expect(linked?.plan({ intent: "patients", subject: { ref: "none" } }).filters).toEqual([{ field: "diagnosis", op: "eq", value: "Trouble anxieux" }, { field: "medication", op: "eq", value: "sertraline" }]);
  });
  it("links nothing when the data knows nothing like it", async () => {
    expect(await linkEntities(db({ diagnoses: [], medications: [] }), "marie", "2026-12-03T09:00:00Z", signal)).toBeNull();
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
