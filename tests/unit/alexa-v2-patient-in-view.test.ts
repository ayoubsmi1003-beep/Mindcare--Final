import { describe, expect, it } from "vitest";
import { unsupportedFor } from "@/server/alexa/v2/capabilities";
import { routePlan } from "@/server/alexa/v2/router";
import { asksAboutOurPatients, correctTypos, findPeriods, nameIn, noteAreaIn, planFor, visitAsked } from "@/server/alexa/v2/slots";
import type { Plan } from "@/shared/alexa/v2/plan";

// Sentences written for these tests (invented names), never the graded evaluation questions.
const asOf = "2026-12-05T09:00:00+01:00";
const onScreen = { listSize: 0, pagePatient: true, focusPatient: false };
const nobody = { listSize: 0, pagePatient: false, focusPatient: false };

describe("a patient in view is asked about, not a book", () => {
  it.each([
    "Et qu'est-ce qu'elle prend comme médicaments ?",
    "Est-ce qu'elle a une allergie notée au dossier ?",
    "Et son diagnostic, on l'a mis où ?",
    "La posologie à lui, on l'a modifiée ?",
  ])("%s is about the patient on screen", (q) => expect(asksAboutOurPatients(q, { patient: true })).toBe(true));
  it.each([
    "La quétiapine, sa demi-vie ?",
    "Le lithium, il a quels effets sur la thyroïde ?",
    "Critères de la dysthymie ?",
  ])("%s stays a book question even with a patient on screen", (q) => expect(asksAboutOurPatients(q, { patient: true })).toBe(false));
  it("without a patient in view, a pronoun proves nothing", () => {
    expect(asksAboutOurPatients("Est-ce qu'elle a une allergie notée au dossier ?")).toBe(false);
  });
  it("a short question right after one patient's read goes on about that patient", () => {
    expect(asksAboutOurPatients("Et la posologie ?", { patient: true, lastWasPatient: true })).toBe(true);
    expect(asksAboutOurPatients("Et la posologie de la quétiapine ?", { patient: true, lastWasPatient: true })).toBe(false);
  });
  it("« patients » is ours only when people are asked for", () => {
    expect(asksAboutOurPatients("Quels patients sont sous zorblax ?")).toBe(true);
    expect(asksAboutOurPatients("La méthadone garde-t-elle mieux les patients que la naltrexone ?")).toBe(false);
  });
});

describe("a name must be one", () => {
  it("prefers the words a person-word brings in over the opening capital", () => {
    expect(nameIn("Topo rapide sur samia kerrouche : dernière venue ?")).toBe("samia kerrouche");
  });
  it("leaves out words the records showed are nobody's", () => {
    expect(nameIn("pendant ce bilan zorblax quinto", new Set(["zorblax", "quinto"]))).toBeUndefined();
    expect(nameIn("pendant ce bilan zorblax quinto")).toBe("zorblax quinto");
    expect(nameIn("le plan zorblax quinto de la dernière fois", new Set(["zorblax", "quinto"]))).toBeUndefined();
  });
});

describe("misspelt practice words", () => {
  it("reads them as the words", () => {
    expect(correctTypos("conbien de dosier san numero")).toBe("combien de dossier sans numero");
    expect(correctTypos("le medicamnt de la patiante")).toBe("le medicament de la patiente");
  });
  it("leaves real words and names alone", () => {
    expect(correctTypos("Qui est allergique au latex ?")).toBe("Qui est allergique au latex ?");
    expect(correctTypos("Le dossier de Patiant Benali")).toBe("Le dossier de Patiant Benali");
  });
});

describe("one visit", () => {
  it.each([
    ["Sa toute première séance, c'était quand ?", "first"],
    ["Et l'avant-dernière consultation ?", 2],
    ["Je l'ai vu quand juste avant sa dernière visite ?", 2],
    ["La quatrième séance en remontant ?", 4],
    ["Le compte rendu de la dernière séance", 1],
    ["La note de la consultation précédente", 1],
  ] as const)("%s", (q, which) => expect(visitAsked(q)).toBe(which));
  it("several visits are not one", () => {
    expect(visitAsked("Les trois dernières consultations")).toBeNull();
  });
  it("« l'an passé » is last year", () => {
    expect(findPeriods("il est venu combien de fois l'an passé", asOf)).toEqual(["l'an passe"]);
  });
  it("« avant » in those words is no period", () => {
    expect(findPeriods("Fais le point avant que je le reçoive", asOf)).toEqual([]);
    expect(planFor("patient_history", "L'avant-dernière séance, quel jour ?", onScreen, asOf).plan.period).toBeUndefined();
  });
});

describe("parts of a note", () => {
  it.each([
    ["Et le plan noté la dernière fois ?", "plan"],
    ["Qu'avais-je mis dans le plan à la séance précédente ?", "plan"],
    ["Mon évaluation à la dernière séance ?", "assessment"],
    ["Les observations cliniques du dernier entretien ?", "objective"],
  ] as const)("%s", (q, area) => expect(noteAreaIn(q)).toBe(area));
});

describe("questions about the practice's people", () => {
  it("a record part asked of a group is a patient list", () => {
    expect(planFor("patient_allergies", "Combien de personnes ont une allergie au latex ?", nobody, asOf).plan.intent).toBe("patients");
  });
  it("lists refuse what no gate filters on, before any linking", () => {
    for (const q of ["Qui est allergique à l'aspirine ?", "Chez qui manque-t-il la personne à prévenir ?", "Lesquels n'ont aucun traitement ?", "Parmi eux, lequel est le plus âgé ?"]) {
      const plan: Plan = { intent: "patients", subject: { ref: "none" }, output: "list" };
      expect(unsupportedFor(plan, q), q).not.toBeNull();
    }
  });
  it("reads the list conditions of migration 243, and a held condition is no longer refused", () => {
    const read = (q: string) => planFor("patients", q, nobody, asOf).plan;
    expect(read("les patients allergiques à l'aspirine").filters).toEqual([{ field: "allergy", op: "eq", value: "aspirine" }]);
    expect(read("combien ont une allergie connue").filters).toEqual([{ field: "allergy", op: "present", value: null }]);
    expect(read("les dossiers sans contact d'urgence").filters).toEqual([{ field: "emergency_contact", op: "missing", value: null }]);
    expect(read("les patients sans adresse").filters).toEqual([{ field: "address", op: "missing", value: null }]);
    expect(read("combien de patients divorcés").filters).toEqual([{ field: "marital_status", op: "eq", value: "divorce" }]);
    expect(read("les patients qui habitent à bordj el kiffan").filters).toEqual([{ field: "address", op: "contains", value: "bordj el kiffan" }]);
    expect(read("ceux sans aucun traitement actif").filters).toEqual([{ field: "medication", op: "missing", value: null }]);
    expect(read("les patients qui s'appellent marie").filters).toBeUndefined();
    const oldest = read("le plus âgé des patients");
    expect(oldest.sort).toBe("age_desc");
    expect(unsupportedFor(read("les patients allergiques à l'aspirine"), "les patients allergiques à l'aspirine")).toBeNull();
    expect(unsupportedFor(oldest, "le plus âgé des patients")).toBeNull();
  });
  it("« combien de fois » about one patient counts their consultations", () => {
    expect(planFor("patient_history", "Il est venu combien de fois cette année ?", onScreen, asOf).plan).toMatchObject({ intent: "consultations", output: "count", subject: { ref: "focus" } });
  });
  it("reads girls, boys and « pas revus »", () => {
    expect(planFor("patients", "combien de garçons", nobody, asOf).plan.filters).toEqual([{ field: "sex", op: "eq", value: "M" }]);
    expect(planFor("patients", "les patients pas revus depuis deux mois", nobody, asOf).plan.filters).toEqual([{ field: "no_completed_months", op: "eq", value: 2 }]);
  });
});

describe("follow-ups that must not drop words", () => {
  const embed = async () => null;
  const state = (lastPlan: Plan) => ({ page: "jarvis", pagePatient: false, focusPatient: true, listSize: 3, lastPlan });
  it("« non, je voulais dire X » asks the last question about X", async () => {
    const last: Plan = { intent: "patient", subject: { ref: "named", name: "samia kerrouche" }, section: "treatments" };
    expect((await routePlan("Non, je voulais dire nadia kerrouche.", state(last), asOf, embed as never))?.plan).toMatchObject({ section: "treatments", subject: { ref: "named", name: "nadia kerrouche" } });
    // A question of its own that happens to open on « non » or « c'est » is not a correction.
    expect(await routePlan("Non, quel est le diagnostic posé chez nadia kerrouche ?", state(last), asOf, embed as never)).toBeNull();
    expect(await routePlan("C'est quoi le diagnostic de nadia kerrouche ?", state(last), asOf, embed as never)).toBeNull();
  });
  it("« depuis quand ? » after one patient's read reads it again; another part of the record or « merci » does not", async () => {
    const last: Plan = { intent: "patient", subject: { ref: "focus" }, section: "treatments" };
    expect((await routePlan("Et depuis quand ?", state(last), asOf, embed as never))?.plan).toMatchObject({ section: "treatments" });
    expect(await routePlan("Et son adresse ?", state(last), asOf, embed as never)).toBeNull();
    expect(await routePlan("Merci.", state(last), asOf, embed as never)).toBeNull();
  });
  it("a condition the follow-up cannot read is not answered by the last list", async () => {
    const last: Plan = { intent: "patients", subject: { ref: "none" }, output: "count", filters: [{ field: "sex", op: "eq", value: "F" }] };
    // No embedding here: the sentence is not taken as a follow-up, so routing stops instead of answering the last list.
    expect(await routePlan("Parmi elles, lesquelles sont sous zorblax ?", state(last), asOf, embed as never)).toBeNull();
  });
});
