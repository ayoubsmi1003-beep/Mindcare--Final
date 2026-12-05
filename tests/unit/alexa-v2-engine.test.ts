import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compose } from "@/server/alexa/v2/answer";
import { runAlexaV2, type V2Dependencies } from "@/server/alexa/v2/engine";
import type { AlexaEvent, TurnInput } from "@/shared/alexa/turn";

const id = "11111111-1111-4111-8111-111111111111";
const input = (text: string): TurnInput => ({ text, conversationId: id, clientTurnId: id, appContext: { patientId: null, page: "/jarvis" } });

async function turn(text: string, stored: unknown, plan: string, data: unknown) {
  const events: AlexaEvent[] = [], planned: string[] = [];
  const deps: V2Dependencies = {
    actor: id,
    asOf: "2026-12-01T10:00:00Z",
    db: { rpc: async <T,>() => { const rows = [data] as T[]; return { ok: true, data: rows }; } },
    knowledge: { rpc: async <T,>() => ({ data: stored as T, error: null }) },
    infer: async () => { planned.push(plan); return plan; },
  };
  const memory = await runAlexaV2(input(text), deps, (event) => events.push(event), new AbortController().signal);
  return { events, memory, planned, said: events.flatMap((e) => (e.type === "sentence" ? [e.text] : [])) };
}

describe("alexa v2 engine", () => {
  it("answers a turn and keeps the question for the next one", async () => {
    const empty = { total: 0, rows: [], totals: {}, complete: true, offset: 0 };
    const result = await turn("qui vient demain", null, '{"intent":"agenda","subject":{"ref":"none"},"period":"demain"}', empty);
    expect(result.said.join(" ")).toMatch(/aucun rendez-vous/iu);
    expect(result.events.at(-1)).toMatchObject({ type: "done", status: "completed" });
    expect(result.memory.lastPlan?.period).toBe("demain");
  }, 180_000); // the first turn loads the e5 model: slow on a loaded PC
  it("emits a stage trace only for the evaluation harness, with plans reduced to their shape", async () => {
    const empty = { total: 0, rows: [], totals: {}, complete: true, offset: 0 };
    const plan = '{"intent":"patient","subject":{"ref":"named","name":"Nadir Belkacemi"},"section":"summary"}';
    const off = await turn("le point sur Nadir Belkacemi", null, plan, empty);
    expect(off.events.some((e) => e.type === "trace")).toBe(false);
    process.env["ALEXA_TRACE"] = "1";
    try {
      const on = await turn("qui vient demain", null, '{"intent":"agenda","subject":{"ref":"none"},"period":"demain"}', empty);
      const trace = on.events.find((e) => e.type === "trace");
      expect(trace).toBeDefined();
      expect(JSON.stringify(trace)).toContain("agenda");
      const named = await turn("le point sur Nadir Belkacemi", null, plan, empty);
      expect(JSON.stringify(named.events.find((e) => e.type === "trace"))).not.toContain("Belkacemi\"}");
      expect(JSON.stringify(named.events.filter((e) => e.type === "trace"))).not.toMatch(/"name":"Nadir/u);
    } finally { delete process.env["ALEXA_TRACE"]; }
  });
  it("answers several questions in one sentence, one read each, and ends the turn once", async () => {
    const empty = { total: 0, rows: [], totals: {}, complete: true, offset: 0 };
    const result = await turn("combien de rendez-vous demain et combien de consultations hier ?", null, '{"intent":"agenda","subject":{"ref":"none"},"period":"demain"}', empty);
    expect(result.said).toHaveLength(2);
    expect(result.events.filter((e) => e.type === "done")).toHaveLength(1);
    expect(result.events.at(-1)).toMatchObject({ type: "done", status: "completed" });
  });
  it("finishes the question it asked back from a short answer, without asking the model", async () => {
    const empty = { total: 0, rows: [], totals: {}, complete: true, offset: 0 };
    const stored = { listIds: [], lastPlan: null, pending: { question: "les annulés demain", labels: ["appointments", "payments"] } };
    const result = await turn("le premier", stored, "{}", empty);
    expect(result.planned).toHaveLength(0);
    expect(result.said.join(" ")).toMatch(/aucun rendez-vous/iu);
    expect(result.memory.pending).toBeUndefined();
  });
  it("answers the question it asked about once the name is confirmed", async () => {
    const empty = { total: 0, rows: [], totals: {}, complete: true, offset: 0 };
    const stored = { listIds: [], lastPlan: null, pending: { question: "les annulés demain", candidates: [{ patientId: id, label: "karim zorblax" }] } };
    // « Oui » is not planned on its own: the stored question is.
    const result = await turn("oui", stored, '{"intent":"agenda","subject":{"ref":"none"},"period":"demain","status":["cancelled"]}', empty);
    expect(result.said.join(" ")).toMatch(/rendez-vous/iu);
    expect(result.memory.pending).toBeUndefined();
  });
  it("does not say the same answer twice when two parts of one question read the same record", async () => {
    const result = await turn("sa tension et son poids ?", { listIds: [], lastPlan: null, focusPatientId: id }, "{}", []);
    expect(result.said.length).toBeGreaterThan(0);
    expect(new Set(result.said).size).toBe(result.said.length);
  });
  it("takes the one name offered when the next question speaks of « him »", async () => {
    const other = "33333333-3333-4333-8333-333333333333";
    const stored = { listIds: [], lastPlan: null, pending: { question: "combien de séances pour Zorblax", candidates: [{ patientId: other, label: "karim zorblax" }] } };
    const result = await turn("Et ses allergies ?", stored, "{}", []);
    expect(result.said.join(" ")).not.toMatch(/De quel patient/u);
    expect(result.memory.focusPatientId).toBe(other);
  });
  it("after « de quel patient ? », a name alone asks the waiting question for that name; a new question does not", async () => {
    process.env["ALEXA_TRACE"] = "1";
    try {
      const stored = { listIds: [], lastPlan: null, pending: { question: "donne-moi l'âge exact de ce monsieur" } };
      const named = await turn("Karim Zorblax.", stored, "{}", []);
      const trace = JSON.stringify(named.events.filter((e) => e.type === "trace"));
      expect(trace).toContain("name-for-pending");
      expect(trace).toContain("search_patients");
      const other = await turn("qui vient demain ?", stored, '{"intent":"agenda","subject":{"ref":"none"},"period":"demain"}', { total: 0, rows: [], totals: {}, complete: true, offset: 0 });
      expect(JSON.stringify(other.events)).not.toContain("name-for-pending");
    } finally { delete process.env["ALEXA_TRACE"]; }
  });
  it("gives the rest of a long answer without asking the model", async () => {
    const result = await turn("la suite", { listIds: [], lastPlan: null, rest: ["quatrième", "cinquième"], restPage: "" }, "{}", null);
    expect(result.said).toEqual(["quatrième", "cinquième"]);
    expect(result.planned).toHaveLength(0);
    expect(result.memory.rest).toEqual([]);
  });
  it("does not read the rest over another patient's page", async () => {
    const result = await turn("la suite", { listIds: [], lastPlan: null, rest: ["secret"], restPage: id }, "{}", null);
    expect(result.said).not.toContain("secret");
  });
  it("cuts a long list and keeps what is left", () => {
    const answer = compose({ status: "completed", lead: "8 patients.", lines: Array.from({ length: 8 }, (_, i) => `ligne ${i}`), kind: "fact", sources: [] }, 1);
    expect(answer.sentences).toHaveLength(5);
    expect(answer.rest).toHaveLength(5);
  });
  it("stays on v1 unless ALEXA_ENGINE is v2", () => {
    const route = readFileSync("src/app/api/alexa/turn/route.ts", "utf8");
    expect(route).toContain('process.env["ALEXA_ENGINE"]==="v2"');
    expect(route).toContain("runAlexa(resumeCursor?");
  });
});

describe("alexa v2 engine: no nearest read", () => {
  it("says a follow-up briefing is not available instead of reading the radar", async () => {
    const result = await turn("zorg plouf essai", null, '{"intent":"app","subject":{"ref":"none"},"view":"aftercare_briefing"}', null);
    expect(result.said).toHaveLength(1);
    expect(result.said[0]).toContain("liste des patients à suivre");
    expect(result.events.at(-1)).toMatchObject({ type: "done", status: "completed", outcome: "capability_unavailable" });
  });
});

describe("alexa v2 engine: scope and why", () => {
  const empty = { total: 4, rows: [], totals: {}, complete: true, offset: 0 };
  it("says a count with the period in the doctor's own words", async () => {
    const result = await turn("au total, nombre de rendez-vous la semaine passée", null, '{"intent":"agenda","subject":{"ref":"none"},"output":"count","period":"la semaine passee"}', empty);
    expect(result.said[0]).toMatch(/^La semaine passée : /u);
  });
  it("explains what it understood without reading anything", async () => {
    const stored = { listIds: [], lastPlan: { intent: "consultations", subject: { ref: "none" }, period: "le mois dernier", status: ["unsigned"] } };
    const result = await turn("Pourquoi cette réponse ?", stored, "{}", null);
    expect(result.planned).toHaveLength(0);
    expect(result.said[0]).toContain("les consultations, pour tout le cabinet, période « le mois dernier »");
    expect((await turn("qu'as-tu compris ?", null, "{}", null)).said[0]).toContain("pas encore répondu");
  });
});

describe("alexa v2 engine: short commands", () => {
  it("repeats or shortens the last answer, never over another patient's screen", async () => {
    const stored = { listIds: [], lastPlan: null, said: ["2 rendez-vous.", "Ligne une.", "Ligne deux."], restPage: "" };
    expect((await turn("répète", stored, "{}", null)).said).toEqual(stored.said);
    expect((await turn("plus court", stored, "{}", null)).said).toEqual(["2 rendez-vous."]);
    expect((await turn("redis ça", { ...stored, restPage: id }, "{}", null)).said).toEqual(["Je n'ai rien à répéter ici."]);
  });
  it("« stop » drops what waited for « la suite »; « on recommence » forgets the patient and the list; a request with « arrête » is not stop", async () => {
    const stored = { listIds: [id], lastPlan: null, focusPatientId: id, rest: ["encore"], restPage: "" };
    const stop = await turn("stop", stored, "{}", null);
    expect(stop.planned).toHaveLength(0);
    expect(stop.memory.rest).toEqual([]);
    expect(stop.memory.focusPatientId).toBe(id);
    const reset = await turn("On recommence.", stored, "{}", null);
    expect(reset.memory.focusPatientId).toBeUndefined();
    expect(reset.memory.listIds).toEqual([]);
    const other = "33333333-3333-4333-8333-333333333333";
    const chose = { listIds: [id, other], focusPatientId: id, lastPlan: { intent: "patient", subject: { ref: "focus" }, section: "allergies" } };
    process.env["ALEXA_TRACE"] = "1";
    try {
      const swap = await turn("Non, l'autre.", chose, "{}", []);
      expect(swap.planned).toHaveLength(0);
      const gates = JSON.stringify(swap.events.filter((e) => e.type === "trace"));
      expect(gates).toContain(other);
      expect(gates).not.toContain(`"p_id":"${id}"`);
    } finally { delete process.env["ALEXA_TRACE"]; }
    const page = await turn("Et c'est à quelle page ?", { listIds: [], lastPlan: null, bookSources: ["DSM-5, page 158"] }, "{}", null);
    expect(page.planned).toHaveLength(0);
    expect(page.said[0]).toContain("DSM-5, page 158");
    expect((await turn("quel livre ?", null, "{}", null)).said[0]).toContain("pas encore cité");
    const { shortCommand } = await import("@/server/alexa/v2/answer");
    expect(shortCommand("arrête la clozapine")).toBeNull();
    expect(shortCommand("Ça suffit, merci")).toBe("stop");
  });
});

describe("alexa v2 book source read back", () => {
  it("keeps the book title and the page of each passage, once", async () => {
    const { bookSourcesOf } = await import("@/server/alexa/v2/engine");
    const label = "DSM-5 — Manuel diagnostique et statistique des troubles mentaux · Section II — Critères diagnostiques et codes › Troubles bipolaires · 5e éd. · p. 158";
    expect(bookSourcesOf([{ type: "knowledge", label }, { type: "knowledge", label }, { type: "query", label: "x" }])).toEqual(["DSM-5, page 158"]);
    expect(bookSourcesOf([{ type: "knowledge", label: "The Maudsley Prescribing Guidelines · Chapter 4 › Cannabis" }])).toEqual(["The Maudsley Prescribing Guidelines"]);
  });
});

describe("alexa v2 books against records", () => {
  const traced = async (text: string, stored: unknown, page: string | null = null) => {
    process.env["ALEXA_TRACE"] = "1";
    try {
      const events: AlexaEvent[] = [];
      const deps: V2Dependencies = { actor: id, asOf: "2026-12-01T10:00:00Z",
        db: { rpc: async <T,>() => ({ ok: true, data: [] as T[] }) }, knowledge: { rpc: async <T,>() => ({ data: stored as T, error: null }) }, infer: async () => "{}" };
      await runAlexaV2({ text, conversationId: id, clientTurnId: id, appContext: { patientId: page, page: page ? "/patients/x" : "/jarvis" } }, deps, (e) => events.push(e), new AbortController().signal);
      return JSON.stringify(events.filter((e) => e.type === "trace"));
    } finally { delete process.env["ALEXA_TRACE"]; }
  };
  it("sends a drug question about nobody to the books, and a drug's standing on a patient page to that patient", async () => {
    expect(await traced("valproate, quelle dose pour un patient de 70 kg ?", null)).toContain('"intent":"book"');
    const other = "44444444-4444-4444-8444-444444444444";
    expect(await traced("et la clozapine, il la prend encore ?", null, other)).toContain('"section":"treatments"');
  });
  it("leaves a book conversation when a part of the record is asked about the patient in view", async () => {
    const book = { listIds: [], lastPlan: { intent: "book", subject: { ref: "none" }, book: { question_fr: "effets de la quétiapine", terms_en: [] } }, focusPatientId: id };
    expect(await traced("son portable, c'est lequel déjà ?", book)).not.toContain('"intent":"book"');
  });
});

describe("alexa v2 a name word found in the audited name list", () => {
  it("hands a lowercase word that is a patient's name to the resolver; a word nobody carries is not taken", async () => {
    const run = async (text: string) => {
      process.env["ALEXA_TRACE"] = "1";
      try {
        const events: AlexaEvent[] = [];
        const deps: V2Dependencies = { actor: id, asOf: "2026-12-01T10:00:00Z", infer: async () => "{}", knowledge: { rpc: async <T,>() => ({ data: null as T, error: null }) },
          db: { rpc: async <T,>(name: string) => ({ ok: true, data: (name === "alexa_name_lexicon" ? [{ patient_id: id, first_name: "Karim", last_name: "Zerbouti", archived: false }] : []) as T[] }) } };
        await runAlexaV2({ text, conversationId: id, clientTurnId: id, appContext: { patientId: null, page: "/jarvis" } }, deps, (e) => events.push(e), new AbortController().signal);
        return JSON.stringify(events.filter((e) => e.type === "trace"));
      } finally { delete process.env["ALEXA_TRACE"]; }
    };
    expect(await run("le numéro de téléphone de zerbouti")).toContain("nameFromData");
    expect(await run("le numéro de téléphone de lounici")).not.toContain("nameFromData");
  });
});
