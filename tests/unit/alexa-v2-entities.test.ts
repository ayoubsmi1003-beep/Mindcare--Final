import { describe, expect, it } from "vitest";
import { conditionSchema } from "@/shared/alexa/agent";
import { describeCondition, groundedModelFilters, linkEntities } from "@/server/alexa/v2/entities";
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
    expect(linked?.surnameOnly).toBe("chergui");
    expect((await linkEntities(db({ diagnoses: [{ code: null, label: "Trouble anxieux", patients: 3 }], medications: [] }, people), "chergui anxiete", asOf, signal))?.surnameOnly).toBeUndefined();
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

describe("alexa v2 conditions written by the model", () => {
  const missingSex = { field: "sex", op: "missing", value: null } as const;
  it("keeps an administrative gap whatever the wording, and says it back", () => {
    expect(groundedModelFilters([missingSex], "combien de fiches où on a oublié de mettre homme ou femme")).toBe(true);
    expect(describeCondition(missingSex)).toBe("sexe non renseigné");
  });
  it("keeps a number only when the question says it", () => {
    const over = { field: "age", op: "gt", value: 60 } as const;
    expect(groundedModelFilters([over], "les patients de plus de soixante ans")).toBe(true);
    expect(groundedModelFilters([over], "les patients âgés")).toBe(false);
  });
  it("reads eighteen in « mineurs » and nothing else", () => {
    expect(groundedModelFilters([{ field: "age", op: "lt", value: 18 }], "mes mineurs zorblax")).toBe(true);
    expect(groundedModelFilters([{ field: "age", op: "lt", value: 25 }], "mes mineurs zorblax")).toBe(false);
  });
  it("refuses money and clinical conditions the question does not mention", () => {
    expect(groundedModelFilters([{ field: "outstanding_balance", op: "gt", value: 0 }], "la liste des patients de l'agenda")).toBe(false);
    expect(groundedModelFilters([{ field: "outstanding_balance", op: "gt", value: 0 }], "les patients qui ont un impayé")).toBe(true);
  });
});

describe("a sex the model adds must be said", () => {
  it("is refused when no word says it", () => {
    expect(groundedModelFilters([{ field: "sex", op: "eq", value: "M" }], "combien d'enfants suivons-nous ?")).toBe(false);
    expect(groundedModelFilters([{ field: "sex", op: "eq", value: "F" }], "combien de femmes suivons-nous ?")).toBe(true);
    expect(groundedModelFilters([{ field: "sex", op: "missing" }], "à qui manque homme ou femme ?")).toBe(true);
  });
});

describe("alexa v2 linking of what a psychiatrist abbreviates", () => {
  it("sends the spelt-out diagnosis of an acronym to the data, and nothing else of the sentence changes", async () => {
    const phrases: string[] = [];
    const db = { rpc: async <T,>(name: string, args?: Record<string, unknown>) => {
      if (name === "alexa_link_entities") phrases.push(String(args?.["p_phrase"]));
      return { ok: true, data: [name === "alexa_link_entities" ? { diagnoses: [{ code: "F42", label: "Trouble obsessionnel compulsif", patients: 3 }], medications: [] } : { total: 0, rows: [], metrics: {}, unknownAge: 0, revision: "a".repeat(32), asOf, conditions: [], complete: true, offset: 0 }] as T[] };
    } };
    const linked = await linkEntities(db, "mes patients avec un toc", asOf, signal);
    expect(phrases[0]).toContain("trouble obsessionnel compulsif");
    expect(linked?.labels).toEqual(["Trouble obsessionnel compulsif"]);
  });
});
