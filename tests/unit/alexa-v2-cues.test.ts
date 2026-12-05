import { asksAboutOurPatients, asksAboutTheLast, asksChangeIn, numbersLeftOut, documentKindIn, financeModeIn, planFor, unreadByFullList } from "@/server/alexa/v2/slots";
import { describe, expect, it } from "vitest";
import { cuedPlan } from "@/server/alexa/v2/cues";

const none = { pagePatient: false }, page = { pagePatient: true };

describe("alexa v2 cues", () => {
  it("looks a written number up, however the question was filed", () => {
    expect(cuedPlan("un message du 0550 12 34 56, de qui est-ce", undefined, none)).toMatchObject({ intent: "patients", phone: "0550123456" });
  });
  it("reads the next appointment of the patient meant", () => {
    expect(cuedPlan("et son prochain rdv ?", undefined, page)).toEqual({ intent: "agenda", subject: { ref: "page" }, output: "detail" });
    expect(cuedPlan("il reviendra quand", undefined, none)).toMatchObject({ subject: { ref: "focus" } });
    expect(cuedPlan("le prochain rendez-vous", undefined, none)).toMatchObject({ subject: { ref: "none" } });
    const named = { intent: "patient", subject: { ref: "named", name: "Nadir" } } as const;
    expect(cuedPlan("prochain rendez-vous de Nadir", named, none)).toMatchObject({ subject: { ref: "named", name: "Nadir" } });
  });
  it("reads the last appointment of the person meant, kept ones when « honoré » is said, never the practice's", () => {
    const named = { intent: "patient", subject: { ref: "named", name: "Nadir" } } as const;
    expect(cuedPlan("le dernier rendez-vous de Nadir, c'était quand ?", named, none)).toEqual({ intent: "agenda", subject: { ref: "named", name: "Nadir" }, output: "detail" });
    expect(cuedPlan("à quand remonte son dernier rendez-vous honoré ?", undefined, page)).toEqual({ intent: "agenda", subject: { ref: "page" }, output: "detail", status: ["completed"] });
    expect(cuedPlan("le dernier rendez-vous de demain ?", undefined, none)).toBeNull();
    expect(cuedPlan("son avant-dernier rendez-vous ?", undefined, page)).toBeNull();
    expect(cuedPlan("affiche tous ses rendez-vous", undefined, page)).toEqual({ intent: "agenda", subject: { ref: "page" }, output: "list" });
    expect(cuedPlan("tous les rendez-vous de demain", undefined, none)).toBeNull();
  });
  it("hands a lowercase name after « rendez-vous de » to the resolver, never to the practice agenda", () => {
    expect(cuedPlan("le prochain rdv de zerbouti", undefined, none)).toEqual({ intent: "agenda", subject: { ref: "named", name: "zerbouti" }, output: "detail" });
    expect(cuedPlan("dernier rendez-vous pour karim zerbouti ?", undefined, none)).toMatchObject({ subject: { ref: "named", name: "karim zerbouti" } });
    expect(cuedPlan("le prochain rendez-vous de demain", undefined, none)).toMatchObject({ subject: { ref: "none" } });
    expect(cuedPlan("le prochain rendez-vous de la semaine", undefined, none)).toMatchObject({ subject: { ref: "none" } });
  });
  it("leaves changes and other questions alone", () => {
    expect(cuedPlan("déplace son prochain rendez-vous à jeudi", undefined, page)).toBeNull();
    expect(cuedPlan("qui vient demain", undefined, none)).toBeNull();
  });
});

describe("a kind of document is named by the words or not at all", () => {
  it("keeps every document when none is named", () => {
    expect(documentKindIn("tous les certificats et le reste des papiers")).toBeUndefined();
    expect(documentKindIn("les justificatifs remis")).toBe("justification");
  });
});

describe("alexa v2 money view", () => {
  it("is only what the words name", () => {
    expect(financeModeIn("quel montant au guichet")).toBe("overview");
    expect(financeModeIn("le loyer et les frais du guichet")).toBe("charges");
  });
});

describe("alexa v2 no full list for words nobody read", () => {
  const state = { pagePatient: false, focusPatient: false, listSize: 3, lastPlan: null } as never;
  const asOf = "2026-12-02T09:00:00+01:00";
  const all = { intent: "patients", subject: { ref: "none" }, output: "list" } as const;
  it("names the words it did not read", () => {
    expect(unreadByFullList(all, "les patients du groupe zorblax", state, asOf)).toContain("zorblax");
    expect(unreadByFullList(all, "la liste des patients", state, asOf)).toEqual([]);
    expect(unreadByFullList({ ...all, query: "zorblax" }, "les patients zorblax", state, asOf)).toEqual([]);
  });
  it("keeps « de ces femmes » inside the last list", () => {
    expect(planFor("patients", "de ces femmes, combien de mineures", state, asOf).plan.subject).toEqual({ ref: "list" });
  });
});

describe("alexa v2 unconfirmed appointments", () => {
  const state = { pagePatient: false, focusPatient: false, listSize: 0, lastPlan: null } as never;
  const status = (q: string) => planFor("appointments", q, state, "2026-12-02T09:00:00+01:00").plan.status;
  it.each(["agenda guichet : pas encore confirmés", "agenda guichet non-confirmé", "agenda guichet pas été confirmés"])("%s", (q) => { expect(status(q)).toEqual(["requested"]); });
  it("keeps the confirmed ones", () => { expect(status("agenda guichet confirmés")).toEqual(["confirmed"]); });
});

describe("alexa v2 what a data match must not swallow", () => {
  it.each(["le guichet ferme, décale-le à plus tard", "ce dossier guichet, marque-la pour demain", "guichet vide, mets absent"])("%s is an order to change", (q) => { expect(asksChangeIn(q)).toBe(true); });
  it.each(["qui a annulé le guichet", "les absents du guichet", "le guichet reporté de la semaine"])("%s is a question", (q) => { expect(asksChangeIn(q)).toBe(false); });
  it("keeps a number nobody read", () => {
    expect(numbersLeftOut(["dessus", "20", "000"], ["solde impayé"])).toEqual(["20", "000"]);
    expect(numbersLeftOut(["zorblax", "60"], ["pas vus depuis 60 jours"])).toEqual([]);
  });
});

describe("alexa v2 the general model never answers about the last record", () => {
  const general = { intent: "general", subject: { ref: "none" } } as const;
  const documents = { intent: "documents", subject: { ref: "none" } } as const;
  it("holds back a short pointing question after a record answer", () => {
    expect(asksAboutTheLast(general, documents, "ce guichet, c'est pour qui ?")).toBe(true);
    expect(asksAboutTheLast(general, null, "ce guichet, c'est pour qui ?")).toBe(false);
    expect(asksAboutTheLast(general, documents, "merci guichet")).toBe(false);
  });
});

describe("alexa v2 questions about our own patients", () => {
  it.each(["quels patients zorblax sont sous guichet", "mes bipolaires du guichet", "parmi eux, qui", "dans la base, des zorblax", "le guichet retenu pour M. Zorblax"])("%s is ours", (q) => { expect(asksAboutOurPatients(q)).toBe(true); });
  it.each(["quelle dose chez les patients âgés", "que surveiller chez un patient sous zorblax", "critères du trouble zorblax"])("%s is not", (q) => { expect(asksAboutOurPatients(q)).toBe(false); });
});

describe("a family name asked as a list", () => {
  it("« liste des X » with a capital is a search of that name", () => {
    expect(cuedPlan("Liste des Hamidi", undefined, { pagePatient: false })).toMatchObject({ intent: "patients", query: "hamidi", output: "list" });
    expect(cuedPlan("montre-moi les Kaci ?", undefined, { pagePatient: false })).toMatchObject({ intent: "patients", query: "kaci" });
  });
  it("never a list of things, nor a lower-case word", () => {
    expect(cuedPlan("Liste des Rendez-vous", undefined, { pagePatient: false })).toBeNull();
    expect(cuedPlan("liste des absents", undefined, { pagePatient: false })).toBeNull();
  });
});

describe("a consultation to come", () => {
  it("« sa prochaine séance » is the next appointment, not past records", () => {
    expect(cuedPlan("Sa prochaine séance, c'est quand ?", undefined, { pagePatient: true })).toMatchObject({ intent: "agenda", output: "detail", subject: { ref: "page" } });
  });
});

describe("alexa v2 a diagnosis or a drug is linked before it is called missing", () => {
  it("names what is really unsupported, and leaves diagnosis and drug conditions to the linker", async () => {
    const { unsupportedFor, LINKED_ATTRIBUTES } = await import("@/server/alexa/v2/capabilities");
    const gap = unsupportedFor({ intent: "agenda", subject: { ref: "none" } }, "les rendez-vous des patients schizophrènes demain");
    expect(gap?.attribute).toBe("le diagnostic");
    expect(gap?.alternative).toContain("pas filtrer les rendez-vous");
    expect(LINKED_ATTRIBUTES.has("le diagnostic") && LINKED_ATTRIBUTES.has("le traitement")).toBe(true);
  });
});
