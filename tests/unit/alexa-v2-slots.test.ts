// What the code reads from a question once its kind is known: names, dates, states, filters, and what it leaves unread.
import { describe, expect, it } from "vitest";
import { correctTypos, nameIn, noteAreaIn, notesSection, patientSection, phoneIn, phoneLookupPlan, planFor, profileFieldsIn } from "@/server/alexa/v2/slots";

const ASOF = "2026-12-02T09:00:00+01:00";
const none = { listSize: 0, pagePatient: false, focusPatient: false };
const plan = (label: Parameters<typeof planFor>[0], question: string, state = none) => planFor(label, question, state, ASOF);

describe("alexa v2 slots", () => {
  it("reads sex, age and a missing phone as conditions", () => {
    const { plan: p, unread } = plan("patients", "combien de femmes de plus de soixante ans sans numéro de téléphone");
    expect(p).toMatchObject({ intent: "patients", output: "count" });
    expect(p.filters).toEqual([{ field: "sex", op: "eq", value: "F" }, { field: "age", op: "gt", value: 60 }, { field: "phone", op: "missing", value: null }]);
    expect(unread).toEqual([]);
  });
  it("reads a missing sex, charges by category and the next appointment", () => {
    for (const q of ["Combien de fiches avec un sexe non renseigné ?", "Fiches sans sexe, quel total ?"]) {
      const r = plan("patients", q);
      expect(r.plan.filters).toEqual([{ field: "sex", op: "missing", value: null }]);
      expect(r.plan).toMatchObject({ output: "count" });
      expect(r.unread).toEqual([]);
    }
    expect(plan("finance", "Répartition des charges par catégorie sur le mois.").plan).toMatchObject({ finance: "composition" });
    expect(plan("appointments", "qui est le prochain rendez vous").plan).toMatchObject({ intent: "agenda", output: "detail" });
  });
  it("does not take the capital that opens the sentence for a surname", () => {
    expect(plan("documents", "Délivrés cette année, lesquels voit-on ?").plan.subject).toEqual({ ref: "none" });
    expect(plan("documents", "Les ordonnances de Aicha Heddadj").plan.subject).toMatchObject({ ref: "named" });
  });
  it("reads the shape of the answer asked for: yes/no, one item, a count, a sum", () => {
    expect(plan("appointments", "y a-t-il des rendez-vous annulés demain").plan).toMatchObject({ output: "yesno" });
    expect(plan("appointments", "montre-moi les rendez-vous annulés demain").plan).toMatchObject({ output: "list" });
    expect(plan("appointments", "c'est quand le prochain rendez-vous").plan).toMatchObject({ output: "detail" });
    expect(plan("consultations", "la dernière consultation clôturée").plan).toMatchObject({ output: "detail" });
    expect(plan("appointments", "combien de rendez-vous demain").plan).toMatchObject({ output: "count" });
    expect(plan("finance", "quel est le montant total encaissé ce mois").plan).toMatchObject({ output: "totals" });
  });
  it("takes the fullest name of the sentence and not a title, an abbreviation or the capital that opens it", () => {
    expect(nameIn("Veuillez me donner le portable de Mme Samia Ouaret.")).toBe("Samia Ouaret");
    expect(nameIn("Tel Karim Haddad")).toBe("Karim Haddad");
  });
  it("does not drop a word no reader understood, on any list read", () => {
    expect(plan("consultations", "Combien de comptes rendus restent à parapher ?").unread).toEqual(expect.arrayContaining(["parapher"]));
    expect(plan("appointments", "combien de rendez-vous hier").unread).toEqual([]);
    expect(plan("patients", "Combien de femmes actives avons-nous").unread).toEqual([]);
  });
  it("does not take the capital that opens a sentence for a surname", () => {
    expect(nameIn("Vendredi matin, il me reste qui à voir ?")).toBeUndefined();
    expect(nameIn("Contrôles de traitement à prévoir.")).toBeUndefined();
    expect(nameIn("Les ordonnances de Samia Ouaret")).toBe("Samia Ouaret");
  });
  it("lists debtors, biggest first", () => {
    expect(plan("patients", "qui nous doit de l'argent").plan).toMatchObject({ sort: "outstanding_desc", filters: [{ field: "outstanding_balance", op: "gt", value: 0 }] });
  });
  it("reports a condition it cannot read instead of dropping it", () => {
    expect(plan("patients", "les patients sous clozapine").unread).toContain("clozapine");
  });
  it("reads a period and a state for the agenda", () => {
    expect(plan("appointments", "qui a annulé demain matin").plan).toMatchObject({ intent: "agenda", status: ["cancelled"], period: "demain" });
  });
  it("passes on a time word it cannot read, so the resolver asks", () => {
    expect(plan("appointments", "qui vient avant le week-end").plan.period).toBe("avant");
  });
  it("reads a document kind and a comparison of two months", () => {
    expect(plan("documents", "les ordonnances de novembre").plan).toMatchObject({ kind: "ordonnance", period: "novembre" });
    expect(plan("finance", "recettes de novembre par rapport à octobre").plan).toMatchObject({ period: "novembre", compare: "octobre" });
  });
  it("tells a pronoun from « il y a », and takes a list rank", () => {
    expect(plan("patient_treatments", "qu'est-ce qu'il prend").plan.subject).toEqual({ ref: "focus" });
    expect(plan("appointments", "est-ce qu'il y a du monde demain").plan.subject).toEqual({ ref: "none" });
    expect(plan("patient_profile", "son âge", { ...none, listSize: 5 }).plan.subject).toEqual({ ref: "focus" });
    expect(plan("patient_profile", "le troisième il a quel âge", { ...none, listSize: 5 }).plan.subject).toEqual({ ref: "listItem", ordinal: 3 });
  });
  it("does not take « la dernière consultation » for a list rank", () => {
    expect(plan("patient_history", "la dernière consultation", { ...none, listSize: 5 }).plan.subject.ref).not.toBe("listItem");
  });
});

describe("alexa v2 note sections", () => {
  it("reads the part of the note the words name", () => {
    expect(noteAreaIn("Quelle conduite à tenir avais-je consignée dans la note la plus récente ?")).toBe("plan");
    expect(noteAreaIn("Qu'a-t-il dit dans le subjectif ?")).toBe("subjective");
    expect(noteAreaIn("Y a-t-il un amendement sur cette note ?")).toBe("amendment");
    expect(noteAreaIn("Quel objectif thérapeutique pour ce patient ?")).toBeUndefined();
    expect(noteAreaIn("Quelle est l'évaluation de la note ?")).toBe("assessment");
  });
  it("turns a note-content question filed under the summary into a note read", () => {
    const summary = { intent: "patient" as const, subject: { ref: "focus" as const }, section: "summary" as const };
    expect(notesSection(summary, "Quelle conduite à tenir dans la note la plus récente ?").section).toBe("notes");
    expect(notesSection(summary, "Quel est son objectif thérapeutique ?").section).toBe("summary");
    expect(notesSection({ intent: "patient", subject: { ref: "focus" }, section: "treatments" }, "la note, mot pour mot").section).toBe("treatments");
  });
});

describe("alexa v2 patient fields", () => {
  it("reads the administrative field the words name", () => {
    expect(profileFieldsIn("Tel Heddadj Aicha")).toEqual(["phone"]);
    expect(profileFieldsIn("Quel est son numéro ?")).toEqual(["phone"]);
    expect(profileFieldsIn("Quel est son numéro de dossier ?")).toEqual(["record_number"]);
    expect(profileFieldsIn("ses infos administratives, s'il te plaît").length).toBeGreaterThan(10);
    expect(profileFieldsIn("Quel est le numéro de sa CNI ?")).toEqual(["id_document_number"]);
    expect(profileFieldsIn("Quelle est sa date de naissance ?")).toEqual(["birth_date"]);
    expect(profileFieldsIn("Quel âge a-t-elle ?")).toEqual(["age"]);
    expect(profileFieldsIn("Donne-moi le téléphone secondaire")).toEqual(["phone_alt", "phone"]);
  });
  it("reads a complete administrative request as every field", () => {
    expect(profileFieldsIn("Donne-moi toutes les informations administratives")).toEqual(expect.arrayContaining(["phone", "birth_date", "id_document_number", "address"]));
  });
  it("keeps a summary that names no administrative field", () => {
    expect(profileFieldsIn("Où en est sa dépression ?")).toEqual([]);
  });
  it("turns a field question filed under the summary into a record read", () => {
    const plan = { intent: "patient" as const, subject: { ref: "named" as const, name: "Aicha Heddadj" }, section: "summary" as const };
    expect(patientSection(plan, "Tel Heddadj Aicha").section).toBe("profile");
    expect(patientSection({ intent: "patient", subject: { ref: "focus" }, section: "treatments" }, "Tel Heddadj Aicha").section).toBe("treatments");
    expect(patientSection({ intent: "patient", subject: { ref: "focus" } }, "son téléphone").section).toBe("profile");
    expect(patientSection(plan, "Où en est sa dépression ?").section).toBe("summary");
  });
});

describe("alexa v2 reverse phone lookup", () => {
  it("reads a written number, never a date or a record number", () => {
    expect(phoneIn("Qui est au 0550 12 34 56 ?")).toBe("0550123456");
    expect(phoneIn("+213 550 12 34 56")).toBe("213550123456");
    expect(phoneIn("les patients créés le 2026-12-01")).toBeUndefined();
    expect(phoneIn("le dossier 12345678")).toBeUndefined();
  });
  it("turns a number without a name into a patient search", () => {
    expect(plan("patients", "Qui est au 0550 12 34 56 ?").plan).toMatchObject({ intent: "patients", output: "list", phone: "0550123456" });
    expect(plan("patients", "Qui est au 0550 12 34 56 ?").unread).toEqual([]);
    expect(phoneLookupPlan({ intent: "patient", subject: { ref: "focus" }, section: "profile" }, "Qui est au 0550 12 34 56 ?"))
      .toMatchObject({ intent: "patients", subject: { ref: "none" }, phone: "0550123456" });
    expect(phoneLookupPlan({ intent: "general", subject: { ref: "none" } }, "J'ai un appel manqué du 0667 45 83 34, c'est qui ?"))
      .toMatchObject({ intent: "patients", phone: "0667458334" });
    expect(phoneLookupPlan({ intent: "patient", subject: { ref: "named", name: "Aicha Heddadj" } }, "le 0550 12 34 56 est à Aicha ?")).toMatchObject({ intent: "patient" });
  });
});

describe("note part named with « plan »", () => {
  it("reads « le plan de la note » as the plan field", () => {
    for (const q of ["le plan de sa note précédente", "quel plan de séance", "plan de la consultation"]) expect(noteAreaIn(q)).toBe("plan");
    expect(noteAreaIn("le plan de traitement")).toBeUndefined();
  });
});

describe("a phone number said in words", () => {
  it("reads the pairs as the doctor says them", () => {
    expect(phoneIn("à qui est le zéro cinq cinquante et un soixante-dix-sept quatre-vingt-douze treize ?")).toBe("0551779213");
    expect(phoneIn("le zéro sept quatre-vingt-onze vingt-deux trente trente, c'est qui ?")).toBe("0791223030");
    expect(phoneIn("j'ai vu deux patients et un seul rendez-vous")).toBeUndefined();
  });
});

describe("alexa v2 a change of treatment is the timeline", () => {
  const page = { ...none, pagePatient: true };
  it("reads the treatment timeline when a change or a history is asked, and today's treatments otherwise", () => {
    expect(plan("patient_treatments", "est-ce que sa posologie a été modifiée récemment ?", page).plan).toMatchObject({ intent: "patient", section: "medication_timeline" });
    expect(plan("patient_treatments", "son neuroleptique, on l'a augmenté ?", page).plan).toMatchObject({ section: "medication_timeline" });
    expect(plan("patient_summary", "donne-moi la chronologie de ses ordonnances", page).plan).toMatchObject({ section: "medication_timeline" });
    expect(plan("patient_treatments", "quel est son traitement en ce moment ?", page).plan).toMatchObject({ section: "treatments" });
    expect(plan("patient_treatments", "son anxiolytique, la dose a-t-elle évolué ?", page).plan).toMatchObject({ section: "medication_timeline" });
    expect(plan("patient_treatments", "change son traitement", page).plan).toMatchObject({ section: "treatments" });
  });
});

describe("alexa v2 page follow-ups read the part asked", () => {
  const onPatient = { ...none, pagePatient: true, page: "/patients/x" };
  it("an appointment asked about the person in view is the agenda, whatever record part was picked", () => {
    expect(plan("patient_profile", "et il revient en rdv quand ?", onPatient).plan).toMatchObject({ intent: "agenda", output: "detail" });
    expect(plan("patient_profile", "son prochain rendez-vous ?", { ...none, focusPatient: true }).plan).toMatchObject({ intent: "agenda", subject: { ref: "focus" } });
  });
  it("notes asked with no consultation open are the last visit's notes", () => {
    expect(plan("patient_current", "on avait écrit quoi la dernière fois ?", onPatient).plan).toMatchObject({ intent: "patient", section: "notes" });
    expect(plan("patient_current", "on avait écrit quoi la dernière fois ?", { ...onPatient, page: "/consultations/x" }).plan).toMatchObject({ section: "current" });
  });
});

describe("alexa v2 patient conditions read whole", () => {
  const filtersOf = (q: string) => plan("patients", correctTypos(q)).plan.filters;
  it("reads a time since the last visit before any age, and an allergy to a substance as such", () => {
    expect(filtersOf("ceux qu'on n'a pas vus depuis plus de trois ans")).toEqual([{ field: "no_completed_months", op: "eq", value: 36 }]);
    expect(filtersOf("les dossiers pas revus depuis plus d'un an")).toEqual([{ field: "no_completed_months", op: "eq", value: 12 }]);
    expect(filtersOf("qui est allergique au latex ?")).toEqual([{ field: "allergy", op: "eq", value: "latex" }]);
    expect(filtersOf("les patients de plus de 80 ans")).toEqual([{ field: "age", op: "gt", value: 80 }]);
  });
});

describe("alexa v2 « sous traitement » (migration 247)", () => {
  it("reads any active treatment, its absence, and leaves a named drug to the linker", () => {
    const filtersOf = (q: string) => plan("patients", correctTypos(q)).plan.filters;
    expect(filtersOf("combien de mes patients sont sous traitement ?")).toEqual([{ field: "medication", op: "present", value: null }]);
    expect(filtersOf("les patients sans aucun traitement actif")).toEqual([{ field: "medication", op: "missing", value: null }]);
    expect(filtersOf("les patients sous traitement par lithium") ?? []).not.toContainEqual({ field: "medication", op: "present", value: null });
  });
});

describe("alexa v2 a doctor's shorthand and titles", () => {
  it("reads clinical shorthand as the word, a lone « pro » as the next one, and the word after a title as a name", () => {
    expect(correctTypos("le ttt et le diag de ce monsieur")).toBe("le traitement et le diagnostic de ce monsieur");
    expect(correctTypos("le mois pro, combien de consults")).toBe("le mois prochain, combien de consultations");
    expect(correctTypos("mme zerbouti, son atcd")).toBe("mme Zerbouti, son antécédents");
    expect(correctTypos("un tel cas")).toBe("un tel cas");
  });
  it("counts the practice's people when a count names no patient and nobody is in view", () => {
    expect(plan("patient_allergies", correctTypos("combien d'allergiques aux sulfamides")).plan).toMatchObject({ intent: "patients", output: "count" });
    expect(plan("patient_history", "combien de consultations le mois passé", { ...none, pagePatient: true }).plan).not.toMatchObject({ intent: "patients" });
  });
});

describe("alexa v2 an absence is an appointment state", () => {
  it("reads absents as missed appointments, and « pas venus depuis » as the time since the last visit", () => {
    expect(plan("patients", "les absents de la semaine passée").plan).toMatchObject({ intent: "agenda", status: ["no_show"] });
    expect(plan("patients", "les patients pas venus depuis 3 mois").plan).toMatchObject({ intent: "patients", filters: [{ field: "no_completed_months", value: 3 }] });
  });
});

describe("alexa v2 something missing is not a missed appointment", () => {
  it("keeps « il me manque … » a patient condition and « ont manqué leur rendez-vous » an absence", () => {
    expect(plan("patients", "chez qui me manque-t-il une personne à prévenir ?").plan.intent).toBe("patients");
    expect(plan("patients", "ceux qui ont manqué leur rendez-vous la semaine passée").plan).toMatchObject({ intent: "agenda", status: ["no_show"] });
  });
});
