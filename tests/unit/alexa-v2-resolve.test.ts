import { describe, expect, it } from "vitest";
import { resolvePeriod } from "@/server/alexa/v2/period";
import { resolvePlan, type Memory } from "@/server/alexa/v2/resolve";
import type { DbPort } from "@/services/db/port";

const asOf = "2026-12-01T10:00:00Z"; // a Tuesday
const span = (words: string) => { const p = resolvePeriod(words, asOf); return p && [p.from.slice(0, 10), p.to.slice(0, 10)]; };
const noDb: Pick<DbPort, "rpc"> = { rpc: async () => { throw new Error("no read expected"); } };
const memory: Memory = { focusPatientId: "focus", listIds: ["a", "b", "c"], lastPlan: null };
const run = (plan: Parameters<typeof resolvePlan>[1], extra: Partial<Parameters<typeof resolvePlan>[2]> = {}) =>
  resolvePlan(noDb, plan, { question: "", memory, asOf, signal: new AbortController().signal, ...extra });

describe("alexa v2 periods", () => {
  it.each([
    ["aujourd'hui", "2026-12-01", "2026-12-02"],
    ["jeudi prochain", "2026-12-03", "2026-12-04"],
    ["lundi dernier", "2026-11-30", "2026-12-01"],
    ["la semaine passée", "2026-11-22", "2026-11-29"],
    ["le mois dernier", "2026-11-01", "2026-12-01"],
    ["en mars", "2026-03-01", "2026-04-01"],
    ["février 2025", "2025-02-01", "2025-03-01"],
    ["depuis janvier", "2026-01-01", "2026-12-02"],
    ["l'année dernière", "2025-01-01", "2026-01-01"],
    ["le 12 novembre", "2026-11-12", "2026-11-13"],
    ["ces trois derniers mois", "2026-09-03", "2026-12-02"],
  ])("%s", (words, from, to) => expect(span(words)).toEqual([from, to]));
  it("does not guess", () => {
    expect(span("un de ces jours")).toBeNull();
    expect(span("31/02/2026")).toBeNull();
  });
});

describe("alexa v2 resolution", () => {
  it("reads ranks and lists from memory", async () => {
    expect(await run({ intent: "patient", subject: { ref: "listItem", ordinal: -1 } })).toMatchObject({ ok: true, patientId: "c" });
    expect(await run({ intent: "patients", subject: { ref: "list" } })).toMatchObject({ ok: true, patientIds: ["a", "b", "c"] });
    expect(await run({ intent: "patient", subject: { ref: "listItem", ordinal: 9 } })).toMatchObject({ ok: false });
  });
  it("does not take part of a word for a name", async () => {
    expect(await run({ intent: "patient", subject: { ref: "named", name: "Ali" } }, { question: "le dossier d'Alice" })).toMatchObject({ ok: false });
  });
  it("asks when the page and the conversation disagree", async () => {
    expect(await run({ intent: "patient", subject: { ref: "focus" } }, { pagePatientId: "other" })).toMatchObject({ ok: false });
  });
  it("means the patient being seen on a consultation screen, and the confirmed one after « oui »", async () => {
    expect(await run({ intent: "patient", subject: { ref: "focus" } }, { pagePatientId: "seen", onConsultation: true })).toMatchObject({ ok: true, patientId: "seen" });
    expect(await run({ intent: "patient", subject: { ref: "named", name: "Zorblax" } }, { chosen: "picked" })).toMatchObject({ ok: true, patientId: "picked" });
  });
  it("never reads for a name the doctor did not say", async () => {
    expect(await run({ intent: "patient", subject: { ref: "named", name: "Amel Zerrouki" } }, { question: "son traitement" })).toMatchObject({ ok: false });
  });
  it("resolves a written name through the search gate, accents aside", async () => {
    const seen: string[] = [];
    const db: Pick<DbPort, "rpc"> = { rpc: async <T,>(name: string) => { seen.push(name); const rows: T[] = []; return { ok: true, data: rows }; } };
    const result = await resolvePlan(db, { intent: "patient", subject: { ref: "named", name: "Chérifa Aït Ouali" } },
      { question: "le dossier de cherifa ait ouali", memory, asOf, signal: new AbortController().signal });
    expect(result.ok).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
  });
  it("asks rather than drop a period it cannot read", async () => {
    expect(await run({ intent: "agenda", subject: { ref: "none" }, period: "bientôt" })).toMatchObject({ ok: false });
  });
});

describe("one name picked from the list in hand", () => {
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
  const row = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, missing: [], completed_consultations: null, outstanding_balance: null });
  const listMemory: Memory = { listIds: ids, lastPlan: null };
  const dbWith = (rows: ReturnType<typeof row>[], specs: unknown[]): Pick<DbPort, "rpc"> => ({
    rpc: async <T,>(_name: string, args: unknown) => {
      specs.push(JSON.parse((args as { p_spec: string }).p_spec));
      return { ok: true as const, data: [{ total: rows.length, rows, metrics: {}, unknownAge: 0, revision: "a".repeat(32), asOf, conditions: [], complete: true, offset: 0 }] as T[] };
    },
  });
  it("searches only the list, and takes the one who carries the name", async () => {
    const specs: unknown[] = [];
    const db = dbWith([row(ids[1]!, "Samia", "Haddad"), row("44444444-4444-4444-8444-444444444444", "Samia", "Kaci")], specs);
    const r = await resolvePlan(db, { intent: "patient", subject: { ref: "list", name: "Samia" }, section: "profile" }, { question: "la samia parmi elles", memory: listMemory, asOf, signal: new AbortController().signal });
    expect(r).toEqual({ ok: true, patientId: ids[1] });
    expect(specs[0]).toMatchObject({ query: "Samia", patientIds: ids });
  });
  it("asks when two of the list carry it", async () => {
    const db = dbWith([row(ids[0]!, "Samia", "Haddad"), row(ids[2]!, "Samia", "Kaci")], []);
    const r = await resolvePlan(db, { intent: "patient", subject: { ref: "list", name: "Samia" }, section: "profile" }, { question: "la samia parmi elles", memory: listMemory, asOf, signal: new AbortController().signal });
    expect(r).toMatchObject({ ok: false });
  });
});
