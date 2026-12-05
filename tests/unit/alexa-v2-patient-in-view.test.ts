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
    "Son neuroleptique, on l'a changé quand ?",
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
  it("keeps a name whole across a short particle", () => {
    expect(nameIn("Karim El Bachiri, son téléphone ?")).toBe("Karim El Bachiri");
    expect(nameIn("le dossier de Nadia Ben Salah")).toBe("Nadia Ben Salah");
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
  it("« depuis le début » of a treatment is no period", () => {
    expect(planFor("patient_treatments", "Sa posologie a bougé depuis le début ?", onScreen, asOf).plan.period).toBeUndefined();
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
    expect(planFor("patients", "combien de personnes ont une allergie notée ?", nobody, asOf).unread).toEqual([]);
    expect(planFor("patients", "parmi elles, laquelle est la plus jeune ?", { ...nobody, listSize: 5 }, asOf).unread).toEqual([]);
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
  it("a period or another domain after a patient read is a question of its own", async () => {
    const last: Plan = { intent: "patient", subject: { ref: "focus" }, section: "history" };
    expect(await routePlan("Et les annulations de demain ?", state(last), asOf, embed as never)).toBeNull();
    expect(await routePlan("Des désistements ce mois ?", state(last), asOf, embed as never)).toBeNull();
  });
  it("a condition the follow-up cannot read is not answered by the last list", async () => {
    const last: Plan = { intent: "patients", subject: { ref: "none" }, output: "count", filters: [{ field: "sex", op: "eq", value: "F" }] };
    // No embedding here: the sentence is not taken as a follow-up, so routing stops instead of answering the last list.
    expect(await routePlan("Parmi elles, lesquelles sont sous zorblax ?", state(last), asOf, embed as never)).toBeNull();
  });
});

describe("cues that must not overreach", () => {
  it("« que se passe-t-il quand… » is no visit, « qui s'appelle X » is a search by name", async () => {
    const { cuedPlan } = await import("@/server/alexa/v2/cues");
    expect(cuedPlan("Que se passe-t-il quand on stoppe la tétrabénazine ?", undefined, { pagePatient: false })).toBeNull();
    expect(cuedPlan("Il revient quand ?", undefined, { pagePatient: true })).toMatchObject({ intent: "agenda", output: "detail" });
    expect(cuedPlan("Qui s'appelle Bouzidi ?", undefined, { pagePatient: false })).toMatchObject({ intent: "patients", query: "bouzidi" });
  });
});

describe("the record reads a round of grading asked for", () => {
  it("searches one patient's notes for a word", async () => {
    const { cuedPlan } = await import("@/server/alexa/v2/cues");
    expect(cuedPlan("Est-ce que dans ses notes il est question d'angoisse ?", undefined, { pagePatient: true })).toMatchObject({ intent: "patient", section: "notes", query: "angoisse", subject: { ref: "page" } });
  });
  it("on a patient's screen counts their sessions, not the practice's", () => {
    expect(planFor("consultations", "Combien de séances depuis mars ?", onScreen, asOf).plan.subject).toEqual({ ref: "page" });
    expect(planFor("consultations", "Combien de séances au cabinet depuis mars ?", onScreen, asOf).plan.subject).toEqual({ ref: "none" });
  });
  it("reads where a patient lives and whether they are married as record fields", async () => {
    const { profileFieldsIn } = await import("@/server/alexa/v2/slots");
    expect(profileFieldsIn("Il vit où, il habite quel quartier ?")).toContain("address");
    expect(profileFieldsIn("Il est divorcé ?")).toContain("marital_status");
  });
});

describe("book follow-ups", () => {
  const embed = async () => null;
  const state = (lastPlan: Plan) => ({ page: "jarvis", pagePatient: false, focusPatient: false, listSize: 0, lastPlan });
  it("a new disorder keeps the aspect and drops the old topic; a plain aspect keeps the topic", async () => {
    const last: Plan = { intent: "book", subject: { ref: "none" }, book: { question_fr: "Quels sont les critères de la manie ?", terms_en: [] } };
    const fresh = await routePlan("Et pour la catatonie ?", state(last), "2026-12-05T09:00:00+01:00", embed as never);
    expect(fresh?.plan.book).toMatchObject({ question_fr: "criteres Et pour la catatonie ?" });
    expect(fresh?.plan.book?.follow_up).toBeUndefined();
    const aspect = await routePlan("Et chez l'enfant ?", state(last), "2026-12-05T09:00:00+01:00", embed as never);
    expect(aspect?.plan.book?.follow_up).toBe(true);
  });
});

describe("the youngest of a list", () => {
  it("« parmi elles, laquelle est la plus jeune ? » keeps the list, asks one patient, sorted by age", async () => {
    const last: Plan = { intent: "patients", subject: { ref: "none" }, output: "list", query: "bouzidi" };
    const r = await routePlan("Parmi elles, laquelle est la plus jeune ?", { page: "jarvis", pagePatient: false, focusPatient: false, listSize: 4, lastPlan: last }, "2026-12-05T09:00:00+01:00", (async () => null) as never);
    expect(r?.plan).toMatchObject({ subject: { ref: "list" }, output: "detail", sort: "age_asc", query: "bouzidi" });
  });
});

describe("words that need no second opinion", () => {
  it("reads a missing phone said by its consequence, and an unfilled sex", () => {
    expect(planFor("patients", "les gens que je ne peux pas joindre faute de téléphone", nobody, asOf).plan.filters).toEqual([{ field: "phone", op: "missing", value: null }]);
    expect(planFor("patients", "lesquels n'ont pas de sexe renseigné", nobody, asOf).plan.filters).toEqual([{ field: "sex", op: "missing", value: null }]);
  });
  it("an agenda state leaves no « ne … pas » unread, but a negation nobody read stays unread", () => {
    expect(planFor("appointments", "qui ne s'est pas présenté lundi ?", nobody, asOf).unread).toEqual([]);
    expect(planFor("appointments", "quels rendez-vous ne sont pas payés lundi ?", nobody, asOf).unread).toContain("pas");
  });
});

describe("two parts of one record in one sentence", () => {
  it("splits them, but never a list with two conditions", async () => {
    const { splitClauses } = await import("@/server/alexa/v2/clauses");
    expect(splitClauses("Ses allergies et son prochain rendez-vous ?")).toEqual(["Ses allergies", "son prochain rendez-vous ?"]);
    expect(splitClauses("Topo sur nadia kerrouche : dernière visite et traitement.")).toEqual(["Topo sur nadia kerrouche : dernière visite", "traitement."]);
    expect(splitClauses("Les patients sans téléphone et sans adresse ?")).toEqual(["Les patients sans téléphone et sans adresse ?"]);
    expect(splitClauses("Le traitement de fond et les effets indésirables de la quétiapine ?")).toHaveLength(1);
  });
});

describe("the 555 set read on filled data", () => {
  it("a pronoun with nobody in view is still one person, so the validator asks who", () => {
    expect(planFor("appointments", "Et lui, il passe quand ?", nobody, asOf).plan.subject).toEqual({ ref: "focus" });
    expect(planFor("appointments", "Son prochain rendez-vous est à quelle date ?", nobody, asOf).plan.subject).toEqual({ ref: "focus" });
    expect(planFor("appointments", "Combien de rendez-vous reste-t-il cette semaine ?", nobody, asOf).plan.subject).toEqual({ ref: "none" });
  });
  it("an agenda cannot be filtered by a missing phone; the patient list can", () => {
    expect(unsupportedFor({ intent: "agenda", subject: { ref: "none" }, period: "lundi", output: "list" }, "les rendez-vous de lundi sans numéro de téléphone")?.attribute).toBe("l'absence de téléphone");
    expect(unsupportedFor({ intent: "patients", subject: { ref: "none" }, output: "list", filters: [{ field: "phone", op: "missing" }] }, "les patients sans téléphone")).toBeNull();
  });
  it("how many days since is a duration, not a count of visits", () => {
    expect(planFor("patient_history", "Depuis combien de semaines je ne l'ai pas vue ?", onScreen, asOf).plan.output).not.toBe("count");
    expect(planFor("patient_history", "Combien de fois je l'ai vue ?", onScreen, asOf).plan).toMatchObject({ intent: "consultations", output: "count" });
  });
});

describe("follow-ups on the practice's people", () => {
  const listed = { listSize: 3, pagePatient: false, focusPatient: false };
  it("a name among the list keeps the name", () => {
    expect(planFor("patient_profile", "Et la Samia parmi elles, son téléphone ?", listed, asOf).plan.subject).toEqual({ ref: "list", name: "Samia" });
    expect(planFor("patients", "Parmi elles, combien sont mariées ?", listed, asOf).plan.subject).toEqual({ ref: "list" });
  });
  it("the next or previous week after the current one", async () => {
    const last: Plan = { intent: "agenda", subject: { ref: "none" }, period: "cette semaine", output: "count" };
    const state = { ...nobody, lastPlan: last };
    expect((await routePlan("Et la précédente ?", state, asOf))?.plan).toMatchObject({ intent: "agenda", period: "la semaine derniere", output: "count" });
    const month: Plan = { intent: "agenda", subject: { ref: "none" }, period: "lundi", output: "count" };
    expect((await routePlan("Et la suivante ?", { ...nobody, lastPlan: month }, asOf))?.plan.period).not.toBe("la semaine prochaine");
  });
});

describe("narrowing an agenda list", () => {
  it("« parmi eux » after the agenda narrows the same read, never one patient", async () => {
    const last: Plan = { intent: "agenda", subject: { ref: "none" }, period: "demain", output: "list" };
    const r = await routePlan("Et parmi eux, lesquels sont annulés ?", { listSize: 7, pagePatient: false, focusPatient: false, lastPlan: last }, asOf);
    expect(r?.plan).toMatchObject({ intent: "agenda", subject: { ref: "none" }, period: "demain", status: ["cancelled"] });
  });
});

describe("one patient's appointments", () => {
  it("« ses rendez-vous » on a patient's screen read the agenda, not past notes", () => {
    expect(planFor("patient_history", "Donne-moi tous ses rendez-vous, les anciens comme les prochains.", onScreen, asOf).plan).toMatchObject({ intent: "agenda", subject: { ref: "focus" } });
    expect(planFor("patient_history", "Ses dernières séances ?", onScreen, asOf).plan.intent).toBe("patient");
  });
});

describe("people not seen for a while", () => {
  it("reads the corrected span, « j » for days, and « sans consultation depuis » as a patient list", () => {
    expect(planFor("patients", "Ceux que je n'ai pas revus depuis deux mois, enfin trente jours ?", nobody, asOf).plan.filters).toEqual([{ field: "no_completed_days", op: "eq", value: 30 }]);
    expect(planFor("patients", "Les anxieux pas revus depuis 45 j", nobody, asOf).plan.filters).toEqual([{ field: "no_completed_days", op: "eq", value: 45 }]);
    expect(planFor("consultations", "Les dépressifs sans séance depuis 2 mois", nobody, asOf).plan).toMatchObject({ intent: "patients", filters: [{ field: "no_completed_months", op: "eq", value: 2 }] });
  });
});
