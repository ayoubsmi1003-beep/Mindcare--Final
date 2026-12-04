import { describe, expect, it } from "vitest";
import { routePlan } from "@/server/alexa/v2/router";
import type { Plan } from "@/shared/alexa/v2/plan";

const asOf = "2026-12-02T09:00:00+01:00";
const embed = async () => { throw new Error("a follow-up never needs the embedding"); };
const state = (lastPlan: Plan) => ({ page: "home", pagePatient: false, focusPatient: false, listSize: 0, lastPlan });
const ask = (q: string, last: Plan) => routePlan(q, state(last), asOf, embed as never);

const agenda: Plan = { intent: "agenda", subject: { ref: "none" }, output: "list", period: "demain", status: ["cancelled"] };
const patients: Plan = { intent: "patients", subject: { ref: "none" }, output: "list", filters: [{ field: "sex", op: "eq", value: "F" }] };

describe("alexa v2 follow-ups", () => {
  it("changes only the period and keeps the rest", async () => {
    const r = await ask("et pour lundi ?", agenda);
    expect(r?.plan).toMatchObject({ intent: "agenda", status: ["cancelled"], period: expect.stringContaining("lundi"), output: "list" });
  });
  it("changes only the answer kind", async () => {
    expect((await ask("et combien ?", agenda))?.plan).toMatchObject({ intent: "agenda", period: "demain", status: ["cancelled"], output: "count" });
    expect((await ask("juste le nombre", patients))?.plan).toMatchObject({ intent: "patients", output: "count", filters: patients.filters });
  });
  it("adds a condition without dropping the earlier ones", async () => {
    const r = await ask("seulement ceux de plus de soixante ans", patients);
    expect(r?.plan.filters).toEqual(expect.arrayContaining([{ field: "sex", op: "eq", value: "F" }, { field: "age", op: "gt", value: 60 }]));
  });
  it("does not count a spaced question mark as a word", async () => {
    expect((await ask("et pour les guichets zorblax, plutôt les confirmés ?", agenda))?.plan).toMatchObject({ status: ["confirmed"] });
  });
  it("changes the status", async () => {
    expect((await ask("plutôt les confirmés", agenda))?.plan).toMatchObject({ status: ["confirmed"], period: "demain" });
  });
  it("adds an aspect to the book topic, and lets a new subject start its own question", async () => {
    const book: Plan = { intent: "book", subject: { ref: "none" }, book: { question_fr: "Conduite à tenir devant un sevrage en benzodiazépines", terms_en: [] } };
    expect((await ask("et chez la personne âgée ?", book))?.plan).toMatchObject({ intent: "book", book: { question_fr: "et chez la personne âgée ?", follow_up: true } });
    await expect(ask("les effets secondaires de la clozapine", book)).rejects.toThrow("embedding");
    // A pronoun in a book conversation refers to the topic, not to a patient.
    expect((await ask("Chez les adolescents, qu'est-ce qu'il préconise ?", book))?.plan).toMatchObject({ intent: "book", book: { follow_up: true } });
    expect((await ask("Et il faut le prendre combien de temps ?", book))?.plan).toMatchObject({ intent: "book", book: { follow_up: true } });
    // A practice question or a patient name leaves the book conversation.
    await expect(ask("combien de rendez-vous demain ?", book)).rejects.toThrow("embedding");
  });
  it("does not take a question of its own for a follow-up", async () => {
    // These name their own domain or ask afresh: the classifier decides (it throws here, so the call must reach it).
    await expect(ask("combien de rendez-vous demain", agenda)).rejects.toThrow("embedding");
    await expect(ask("quels patients ont une ordonnance", agenda)).rejects.toThrow("embedding");
  });
});
