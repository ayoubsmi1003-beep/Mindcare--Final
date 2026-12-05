import { describe, expect, it } from "vitest";
import { asksLastVisit, executePlan, type ExecuteContext } from "@/server/alexa/v2/execute";
import { notesSection, patientSection, phoneLookupPlan } from "@/server/alexa/v2/slots";
import type { Plan } from "@/shared/alexa/v2/plan";

const mine = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const asOf = "2026-12-01T10:00:00Z";
const calls: { name: string; args: Record<string, unknown> }[] = [];
function context(data: unknown, resolved: ExecuteContext["resolved"] = { ok: true }, memory: ExecuteContext["memory"] = { listIds: [], lastPlan: null }, text = "q"): ExecuteContext {
  calls.length = 0;
  const db: ExecuteContext["db"] = { rpc: async <T,>(name: string, args?: Record<string, unknown>) => { calls.push({ name, args: args ?? {} }); const rows = [data] as T[]; return { ok: true, data: rows }; } };
  const knowledge: ExecuteContext["knowledge"] = { rpc: async () => { throw new Error("unused"); } };
  return { db, knowledge,input: { text, conversationId: "c", clientTurnId: mine, appContext: { patientId: null, page: "/" } }, resolved, memory, asOf, signal: new AbortController().signal };
}
const noPatients = { total: 0, rows: [], metrics: {}, unknownAge: 0, revision: "a".repeat(32), asOf, conditions: [], complete: true, offset: 0 };
const spec = () => JSON.parse(calls[0]!.args.p_spec as string) as Record<string, unknown>;

describe("alexa v2 executor", () => {
  it("reads the finance panels over whole civil days at midnight Algiers time, and refuses more than a year", async () => {
    const pulse = { revenu_periode: 100, charges_periode: 40, resultat_net_periode: 60, nb_seances_periode: 3, panier_moyen: 33, impayes_total: 0, impayes_count: 0, revenu_aujourdhui: 0, revenu_semaine: 0, revenu_mois: 100, nb_charges_recurrentes: 0 };
    const period = { from: "2026-11-01T00:00:00+01:00", to: "2026-12-01T00:00:00+01:00" };
    const ctx = context({ du: "2026-11-01", au: "2026-11-30", pulse }, { ok: true, period });
    const said = await executePlan({ intent: "finance", subject: { ref: "none" }, finance: "overview", output: "totals" }, ctx);
    expect(said.status).toBe("completed");
    expect(calls[0]!.args).toMatchObject({ p_period_start: "2026-11-01", p_period_end: "2026-11-30" });
    const wide = await executePlan({ intent: "finance", subject: { ref: "none" }, finance: "overview" }, context({}, { ok: true, period: { from: "2000-01-01T00:00:00+01:00", to: "2026-12-02T00:00:00+01:00" } }));
    expect(wide.status).toBe("needs_input");
    expect(calls).toHaveLength(0);
  });
  it("counts a surname as a whole name word, not as a fragment of another name", async () => {
    const row = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, missing: [], completed_consultations: null, outstanding_balance: null });
    const data = { ...noPatients, total: 2, rows: [row(mine, "Karim", "Dahmani"), row(other, "Fatiha", "Bendahmani")] };
    const said = await executePlan({ intent: "patients", subject: { ref: "none" }, output: "count", query: "dahmani" }, context(data));
    expect(said.lead).toBe("1 patient.");
  });
  it("refuses a row that belongs to another patient than the resolved one", async () => {
    const row = { id: other, patientId: other, label: "x", at: asOf, status: "confirmed", amount: null };
    const plan: Plan = { intent: "agenda", subject: { ref: "focus" } };
    await expect(executePlan(plan, context({ total: 1, rows: [row], totals: {}, complete: true, offset: 0 }, { ok: true, patientId: mine }))).rejects.toThrow("malformed");
  });
  it("answers oui or non with the gate's own count, and one item for « le dernier »", async () => {
    const row = (at: string) => ({ id: mine, patientId: mine, label: "Consultation", at, status: "closed", amount: null });
    const data = { total: 2, rows: [row("2026-11-02T09:00:00Z"), row("2026-11-20T09:00:00Z")], totals: {}, complete: true, offset: 0 };
    const yes = await executePlan({ intent: "consultations", subject: { ref: "none" }, output: "yesno" }, context(data));
    expect(yes.lead).toMatch(/^Oui\. 2 consultations/u);
    expect(yes.lines).toEqual([]);
    const none = await executePlan({ intent: "consultations", subject: { ref: "none" }, output: "yesno" }, context({ ...data, total: 0, rows: [] }));
    expect(none.lead).toMatch(/^Non\./u);
    const last = await executePlan({ intent: "consultations", subject: { ref: "none" }, output: "detail" }, context(data));
    expect(last.lead).toMatch(/^1 consultation/u);
    expect(last.lines).toHaveLength(1);
    expect(last.lines[0]).toContain("20 novembre");
  });
  it("keeps the earlier conditions for « parmi eux »", async () => {
    const memory: ExecuteContext["memory"] = { listIds: [mine], lastPlan: null, listSpec: { population: "active", query: "x", filters: [{ field: "sex", op: "eq", value: "F" }] } };
    await executePlan({ intent: "patients", subject: { ref: "list" }, filters: [{ field: "age", op: "gt", value: 40 }] }, context(noPatients, { ok: true, patientIds: [mine] }, memory));
    expect(spec().filters).toHaveLength(2);
    expect(spec().query).toBe("x");
    expect(spec().patientIds).toBeUndefined();
  });
  it("asks instead of dropping a scope or a condition", async () => {
    for (const [plan, resolved] of [
      [{ intent: "agenda", subject: { ref: "list" } }, { ok: true, patientIds: [mine] }],
      [{ intent: "consultations", subject: { ref: "none" }, status: ["open", "unsigned"] }, { ok: true }],
      [{ intent: "patient", subject: { ref: "focus" }, section: "allergies" }, { ok: true, patientId: mine, period: { from: asOf, to: asOf } }],
      [{ intent: "patients", subject: { ref: "list" } }, { ok: true, patientIds: [mine] }],
    ] satisfies [Plan, ExecuteContext["resolved"]][]) {
      expect((await executePlan(plan, context(null, resolved))).status).toBe("needs_input");
      expect(calls).toHaveLength(0);
    }
  });
  it("reads today's agenda when no period is said", async () => {
    const done = await executePlan({ intent: "agenda", subject: { ref: "none" } }, context({ total: 0, rows: [], totals: {}, complete: true, offset: 0 }));
    expect(spec()).toMatchObject({ from: "2026-12-01T00:00:00+01:00", to: "2026-12-02T00:00:00+01:00" });
    expect(done.empty).toBe(true);
  });
  it("answers a phone asked by name from the record, never from the case story", async () => {
    const profile = {
      id: mine, record_number: "D-1", first_name: "Aicha", last_name: "Heddadj", birth_date: "1980-05-04", phone: "0550 00 00 00", phone_alt: null,
      id_document_number: null, id_document_issuer: null, sex: "F", marital_status: null, address: null, emergency_contact: null, notes_admin: null, is_active: true,
    };
    const plan = patientSection({ intent: "patient", subject: { ref: "named", name: "Aicha Heddadj" }, section: "summary" }, "Tel Heddadj Aicha");
    const said = await executePlan(plan, context(profile, { ok: true, patientId: mine }, { listIds: [], lastPlan: null }, "Tel Heddadj Aicha"));
    expect(calls.map((call) => call.name)).toEqual(["get_patient"]);
    expect(said.lead).toContain("0550 00 00 00");
    const absent = await executePlan(patientSection({ intent: "patient", subject: { ref: "focus" }, section: "summary" }, "Quel est son numéro ?"),
      context({ ...profile, phone: null }, { ok: true, patientId: mine }, { listIds: [], lastPlan: null }, "Quel est son numéro ?"));
    expect(absent.lead).toContain("aucun numéro de téléphone");
  });
  it("reads the matcher's list as the adapter really returns it: none, one or several", async () => {
    // The database adapter hands a jsonb list back as the data itself, not wrapped in a row.
    const raw = (list: unknown[]): ExecuteContext => ({ ...context(null), db: { rpc: async <T,>() => ({ ok: true as const, data: list as T[] }) } });
    const plan = phoneLookupPlan({ intent: "app", subject: { ref: "none" }, view: "reception" }, "0550 12 34 56, qui ?");
    const one = { patientId: mine, libelle: "Aicha Heddadj" };
    expect((await executePlan(plan, raw([]))).empty).toBe(true);
    expect((await executePlan(plan, raw([one]))).lines).toEqual(["Aicha Heddadj"]);
    expect((await executePlan(plan, raw([one, { ...one, patientId: "00000000-0000-4000-8000-0000000000ee" }]))).lead).toBe("2 dossiers correspondent à ce numéro.");
  });
  it("tells a question about one visit date from a question about content", () => {
    expect(asksLastVisit("Quand est-il venu pour la dernière fois ?")).toBe(true);
    expect(asksLastVisit("date de sa consultation la plus récente")).toBe(true);
    expect(asksLastVisit("que dit la dernière note")).toBe(false);
    expect(asksLastVisit("son dernier traitement, c'était quand")).toBe(false);
  });
  it("finds the dossiers behind a written number through the cabinet's own matcher", async () => {
    const text = "Qui est au 0550 12 34 56 ?";
    const plan = phoneLookupPlan({ intent: "patients", subject: { ref: "none" } }, text);
    // The adapter hands the jsonb list back as the data itself.
    const matcher = (list: unknown[]): ExecuteContext => { const base = context(null, { ok: true }, { listIds: [], lastPlan: null }, text);
      return { ...base, db: { rpc: async <T,>(name: string, args?: Record<string, unknown>) => { calls.push({ name, args: args ?? {} }); return { ok: true as const, data: list as T[] }; } } }; };
    const said = await executePlan(plan, matcher([{ patientId: mine, libelle: "Aicha Heddadj" }]));
    expect(calls[0]).toMatchObject({ name: "comm_matcher_patient", args: { p_telephone: "0550123456" } });
    expect(said.lead).toBe("1 dossier correspond à ce numéro.");
    expect(said.lines).toEqual(["Aicha Heddadj"]);
    expect(said.listIds).toEqual([mine]);
    const none = await executePlan(plan, matcher([]));
    expect(none.lead).toBe("Aucun dossier du cabinet ne correspond à ce numéro.");
    expect(none.empty).toBe(true);
  });
  it("reads a note section from the audited note pages, not from the case summary", async () => {
    const text = "Quelle conduite à tenir avais-je consignée dans la note la plus récente ?";
    const plan = notesSection({ intent: "patient", subject: { ref: "focus" }, section: "summary" }, text);
    expect(plan.section).toBe("notes");
    const body = "Poursuivre la sertraline 50 mg, revoir dans un mois.";
    const page = {
      patientId: mine, total: 1, revision: "b".repeat(32), complete: true,
      rows: [{
        consultationId: other, startedAt: "2026-11-20T10:00:00+01:00", consultationStatus: "closed", sourceId: other,
        area: "plan", status: "signed", version: "v3", signedAt: "2026-11-20T11:00:00+01:00", aiDraft: false, reason: null,
        text: body, textLength: body.length, textOffset: 0,
      }],
    };
    const said = await executePlan(plan, context(page, { ok: true, patientId: mine }, { listIds: [], lastPlan: null }, text));
    expect(calls.map((call) => call.name)).toEqual(["query_alexa_note_sections"]);
    expect(JSON.parse(calls[0]!.args["p_spec"] as string)).toMatchObject({ patientId: mine, area: "plan" });
    expect(said.lead).toContain(body);
    expect(said.empty).toBe(false);
  });
  it("says a note has nothing recorded instead of borrowing another section", async () => {
    const text = "Qu'a-t-elle écrit dans le subjectif de la dernière consultation ?";
    const empty = { patientId: mine, total: 0, revision: "b".repeat(32), complete: true, rows: [] };
    const said = await executePlan({ intent: "patient", subject: { ref: "focus" }, section: "notes" },
      context(empty, { ok: true, patientId: mine }, { listIds: [], lastPlan: null }, text));
    expect(said.empty).toBe(true);
    expect(said.lead).toContain("Aucune note");
  });
  it("reads one patient's appointments a year at a time, the year ahead and ten back, when past and future are asked", async () => {
    const ctx = context({ total: 1, rows: [{ id: other, patientId: mine, label: "x", at: "2025-01-01T09:00:00Z", status: "completed", amount: null }], totals: {}, complete: true, offset: 0 }, { ok: true, patientId: mine }, undefined, "tous ses rendez-vous, passés et à venir");
    const said = await executePlan({ intent: "agenda", subject: { ref: "page" }, output: "list" }, ctx);
    const windows = calls.map((call) => JSON.parse(call.args.p_spec as string) as { from: string; to: string });
    expect(windows).toHaveLength(11);
    expect(windows.every((w) => Date.parse(w.to) - Date.parse(w.from) <= 366 * 86400000)).toBe(true);
    expect(Date.parse(windows[0]!.to)).toBeGreaterThan(Date.parse(asOf));
    expect(said.lead).toMatch(/^Sur les dix dernières années et l'année à venir : 11 rendez-vous/u);
  });
  it("says no dose change is recorded before the timeline events, and only when none is", async () => {
    const started = { occurred_at: "2025-03-01T10:00:00Z", action: "started", medication_name: "X", reason: null, document_number: null };
    const ctx = (rows: unknown[], text: string) => { const c = context(null, { ok: true, patientId: mine }, undefined, text); c.db.rpc = async <T,>() => ({ ok: true, data: rows as T[] }); return c; };
    const timeline = { intent: "patient", subject: { ref: "page" }, section: "medication_timeline" } as const;
    expect((await executePlan(timeline, ctx([started], "sa dose a-t-elle été modifiée ?"))).lead).toMatch(/^Aucun changement de dose[^\n]*\n.*événement/su);
    expect((await executePlan(timeline, ctx([{ ...started, action: "dose_changed" }], "sa dose a-t-elle été modifiée ?"))).lead).not.toContain("Aucun changement");
    expect((await executePlan(timeline, ctx([started], "la chronologie de ses ordonnances"))).lead).not.toContain("Aucun changement");
  });
  it("says the time of intake is not recorded when the doctor asks morning or evening and no treatment has one", async () => {
    const treatment = (timing: string[]) => ({ id: other, medication: "X 10 mg", version: 1, status: "active", dose: "10", doseUnit: "mg", frequency: "une prise par jour", timing, instructions: null, startDate: "2026-01-01", endDate: null });
    const payload = (timing: string[]) => ({ patientId: mine, consultations: [], treatments: { current: [treatment(timing)], history: [], historyComplete: true }, sourceRevision: "a".repeat(64),
      coverage: { requested: 1, returned: 0, complete: true, hasMore: false }, diagnoses: [], scales: [] });
    const ask = async (timing: string[]) => {
      const c = context(null, { ok: true, patientId: mine }, undefined, "il le prend plutôt le soir ?");
      c.db.rpc = async <T,>(name: string) => ({ ok: true, data: (name === "get_patient" ? [{ id: mine }] : [payload(timing)]) as T[] });
      return executePlan({ intent: "patient", subject: { ref: "page" }, section: "treatments" }, c);
    };
    expect((await ask([])).lead).toMatch(/^Le moment de la prise/u);
    expect((await ask(["soir"])).lead).not.toMatch(/^Le moment de la prise/u);
  });
  it("finds one patient's last appointment years back, stopping at the first year that has one", async () => {
    let n = 0;
    const ctx = context(null, { ok: true, patientId: mine }, undefined, "son dernier rendez-vous, c'était quand ?");
    ctx.db.rpc = async <T,>(name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args: args ?? {} });
      const found = ++n === 3;
      return { ok: true, data: [{ total: found ? 1 : 0, rows: found ? [{ id: other, patientId: mine, label: "x", at: "2024-10-06T10:30:00Z", status: "completed", amount: null }] : [], totals: {}, complete: true, offset: 0 }] as T[] };
    };
    const said = await executePlan({ intent: "agenda", subject: { ref: "page" }, output: "detail" }, ctx);
    expect(calls).toHaveLength(3);
    expect(said.lead).toContain("2024");
  });
});

