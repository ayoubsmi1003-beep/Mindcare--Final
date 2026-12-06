import { z } from "zod";
import { agentCopy, patientListPageParagraph } from "@/i18n/alexa-agent";
import { alexaActions } from "@/i18n/alexa-actions";
import { applicationReadCopy } from "@/i18n/alexa-application";
import { alexaRecordCopy } from "@/i18n/alexa-records";
import { alexaV2Copy as copy } from "@/i18n/alexa-v2";
import { noteReadQuerySchema } from "@/shared/alexa/note-query";
import type { Plan } from "@/shared/alexa/v2/plan";
import type { AlexaNavigation, AlexaProposal, AlexaSource, TurnInput } from "@/shared/alexa/turn";
import type { DbPort, RpcArgs } from "@/services/db/port";
import { ajouterJours, aujourdHuiCabinet } from "@/services/finance-calendrier";
import type { ClientSql } from "@/server/jarvis/client-sql";
import { prepareActionProposal } from "../action-proposal";
import { readApplication, readFinanceView } from "../application-reads";
import { buildCaseSynthesis } from "../case-synthesis";
import { buildClinicalContext } from "../clinical-context";
import { readKnowledge } from "../knowledge-adapter";
import { knowledgeResponseEvents } from "../knowledge-response";
import { resumeurLivresLocal } from "../../knowledge/resume-livres";
import { localResponse } from "../local-response";
import { canAnswerGeneralAlexa, inferNativeGeneralAlexa } from "../model-gateway";
import { isPatientSafetySection, PATIENT_SAFETY_GATES, patientSafetyRead } from "../patient-safety-reads";
import { notePageResult } from "../note-pages";
import { aftercareRadarRead, caseSummaryStatusRead, medicationTimelineRead, medicationWorkloadRead, statisticsComparisonRead, statisticsRead } from "../practice-reads";
import { patientProfileSchema, profileAnswer } from "../profile-answer";
import { gateReader, patientResult, phoneCandidates, recordResult } from "../readers/gates";
import { assertScope } from "./grounding-v2";
import { findPeriods, fold, noteAreaIn, profileFieldsIn, visitAsked } from "./slots";
import type { Period } from "./period";
import type { ListSpec, Memory, Resolution } from "./resolve";

/** What a turn found. Every value in `lines` and `lead` comes from a gate result. */
export interface Execution {
  readonly status: "completed" | "needs_input" | "failed";
  /** Short answer first. */
  readonly lead: string;
  /** Details, one per line, said only if asked or when short. */
  readonly lines: readonly string[];
  readonly kind: "fact" | "inference" | "knowledge";
  readonly sources: readonly AlexaSource[];
  readonly empty?: boolean;
  readonly patientId?: string;
  /** One entry per line said, in order ("" when a line names no patient), so a rank means what was heard. */
  readonly listIds?: readonly string[];
  /** The exact conditions of the patient search, for « parmi eux ». */
  readonly listSpec?: ListSpec;
  readonly listComplete?: boolean;
  readonly bookTopic?: string;
  readonly proposal?: AlexaProposal;
  readonly navigation?: AlexaNavigation;
}
export interface ExecuteContext {
  readonly db: Pick<DbPort, "rpc">;
  readonly knowledge: ClientSql;
  readonly input: TurnInput;
  readonly resolved: Extract<Resolution, { ok: true }>;
  readonly memory: Memory;
  readonly asOf: string;
  readonly signal: AbortSignal;
}

const say = (lead: string, extra: Partial<Execution> = {}): Execution => ({ status: "completed", lead, lines: [], kind: "fact", sources: [], ...extra });
const ask = (lead: string): Execution => say(lead, { status: "needs_input" });
const cannot = (lead: string = copy.unavailable): Execution => say(lead, { status: "failed" });
const labels: Readonly<Record<string, string>> = alexaRecordCopy.fr.labels;
// The year is said when it is not this one: « dimanche 6 octobre » alone would mean this October.
const when = (at: string, asOf: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Algiers", weekday: "long", day: "numeric", month: "long", ...(civilDay(at).slice(0, 4) !== civilDay(asOf).slice(0, 4) ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" }).format(new Date(at));
const civilDay = (iso: string) => aujourdHuiCabinet(new Date(iso));
const lastDay = (period: Period) => civilDay(new Date(Date.parse(period.to) - 1).toISOString());
const patientSource = (id: string): AlexaSource => ({ id, type: "patient", label: "Dossier patient" });
const querySource = (gate: string): AlexaSource => ({ id: gate, type: "query", label: gate, provenance: { gate } });

async function patients(plan: Plan, c: ExecuteContext): Promise<Execution> {
  const { rpc } = gateReader(c.db);
  // « Parmi eux » replays the exact conditions of the listed search and adds to them; it never drops one.
  const amongList = plan.subject.ref === "list";
  const previous = amongList ? c.memory.listSpec : undefined;
  const patientIds = previous ? undefined : c.resolved.patientIds ?? (c.resolved.patientId ? [c.resolved.patientId] : undefined);
  if (amongList && !previous && (!c.memory.listComplete || !patientIds?.length)) return ask(copy.narrowList);
  if (patientIds && patientIds.length > 100) return ask(copy.narrowList);
  const period = c.resolved.period;
  const filters = [...(previous?.filters ?? []), ...(plan.filters ?? [])];
  const metrics = plan.output === "metrics" || !!plan.metrics?.length && !filters.length;
  if (c.resolved.compare || metrics && (period || filters.length || plan.anyOf || plan.query || previous)) return ask(copy.cannotCombine);
  if (previous && (plan.anyOf && previous.filterGroups || period && (previous.consultationPeriod || previous.createdPeriod)
    || plan.query && previous.query && plan.query !== previous.query || plan.population && plan.population !== previous.population)) return ask(copy.cannotCombine);
  const query = plan.query ?? previous?.query;
  const groups = plan.anyOf ?? previous?.filterGroups;
  const scope: ListSpec = {
    population: plan.population ?? previous?.population ?? "active",
    ...(query ? { query } : {}),
    ...(groups ? { filterGroups: groups.map((group) => [...group, ...filters]) } : filters.length ? { filters } : {}),
    ...(previous?.consultationPeriod ? { consultationPeriod: previous.consultationPeriod } : {}),
    ...(previous?.createdPeriod ? { createdPeriod: previous.createdPeriod } : {}),
  };
  if (period) {
    if (plan.periodAxis === "created") scope.createdPeriod = period;
    else {
      if (scope.filterGroups) return ask(copy.cannotCombine);
      scope.consultationPeriod = { ...period, axis: "started_at" };
      if (!filters.some((f) => f.field === "completed_consultations")) scope.filters = [...filters, { field: "completed_consultations", op: "gte", value: 1 }];
    }
  }
  const spec: Record<string, unknown> = {
    ...scope,
    mode: metrics ? "metrics" : "list",
    ...(patientIds ? { patientIds } : {}),
    ...(metrics ? { metrics: plan.metrics?.length ? plan.metrics : ["active"] } : { sort: plan.sort ?? "name", limit: plan.limit ?? 20, offset: 0 }),
  };
  const found = patientResult.parse(await rpc("search_patients", { p_spec: JSON.stringify(spec), p_as_of: c.asOf }, c.signal));
  // A surname means the name word, not a fragment: « Chergui » is not « Benchergui ». The gate matches fragments; when all its rows are in hand they are narrowed to whole name words.
  // The name may come from the list « parmi eux » replays, not from this sentence.
  const word = query && !/\s/u.test(query) && found.total <= found.rows.length ? fold(query) : null;
  const narrowed = word ? found.rows.filter((r) => fold(`${r.first_name} ${r.last_name}`).split(/[^a-z0-9]+/u).includes(word)) : found.rows;
  const value = word && narrowed.length ? { ...found, rows: narrowed, total: narrowed.length } : found;
  if (patientIds) assertScope(value.rows.map((r) => ({ patientId: r.id })), patientIds);
  const sources = [querySource("search_patients"), ...value.rows.map((r) => ({ id: r.id, type: "patient" as const, label: `${r.first_name} ${r.last_name}` }))];
  if (metrics) {
    const names = agentCopy.fr.metrics as Readonly<Record<string, string>>;
    return say((plan.metrics ?? ["active"]).map((m) => `${names[m] ?? m} : ${value.metrics[m] ?? 0}`).join(". ") + ".", { sources });
  }
  const noun = `${value.total} patient${value.total > 1 ? "s" : ""}`;
  const lines = plan.output === "count" ? [] : value.rows.map((r) => `${r.first_name} ${r.last_name}${r.outstanding_balance ? ` — ${r.outstanding_balance} DZD` : ""}`);
  // « Lequel est le plus jeune ? »: the one patient at that end of the age order, not the list.
  if (plan.output === "detail" && (plan.sort === "age_asc" || plan.sort === "age_desc") && value.rows.length) {
    const first = value.rows[0]!;
    return say(`${plan.sort === "age_asc" ? copy.youngest : copy.oldest} ${first.first_name} ${first.last_name}.`, { sources, listIds: [first.id], listComplete: true, patientId: first.id });
  }
  if (lines.length && value.total > value.rows.length) lines.push(patientListPageParagraph(1, value.rows.length, value.total, true));
  return say(value.total ? `${noun}.` : copy.noMatch, { lines, sources, empty: !value.total, listIds: value.rows.map((r) => r.id),
    listComplete: value.rows.length === value.total, ...(patientIds ? {} : { listSpec: scope }) });
}

/** Which end « one appointment » is asked from. The words of a period (« la semaine dernière ») do not count. */
/** The whole utterance is a greeting, optionally with « Alexa » / « Docteur »: nothing to look up. */
export function estSalutation(question: string): boolean {
  return /^(?:(?:alexa|docteur)[\s,!.]+)?(?:bonjour|bonsoir|salut|coucou|hello)(?:[\s,!.]+(?:alexa|docteur))?[\s,!.]*$/iu.test(question.trim());
}

export function whichAppointment(question: string, asOf: string): "next" | "last" | "first" {
  let said = fold(question);
  for (const period of findPeriods(question, asOf)) said = said.replace(period, " ");
  if (/\b(?:dernier|derniere|precedente?)\b/u.test(said)) return "last";
  return /\bpremiere?\b(?! consultation)/u.test(said) ? "first" : "next";
}

/** « Ordonnance » asks what was prescribed, unless the words ask for the printed documents. */
export function asksPrescriptions(plan: Plan, question: string): boolean {
  return plan.intent === "documents" && plan.kind === "ordonnance" && !/\b(?:documents?|emise?s?|imprim\w*|delivr\w*)\b/u.test(fold(question));
}

const timelineRow = z.object({ occurred_at: z.coerce.date(), event_kind: z.string(), action: z.string(), document_number: z.string().nullable(), line_count: z.coerce.number().int().nullable() }).passthrough();
const longDay = (at: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Algiers", dateStyle: "long" }).format(at);

/** The medication timeline holds prescriptions with and without a printed document; the document list holds only the latter. */
async function prescriptions(plan: Plan, c: ExecuteContext): Promise<Execution> {
  const patientId = c.resolved.patientId;
  if (!patientId) return say(copy.cannotRead(...copy.notReadable.practicePrescriptions));
  const { rpc } = gateReader(c.db);
  const events = z.array(timelineRow).parse((await rpc("list_patient_medication_timeline", { p_id: patientId, p_limit: 50 }, c.signal, true, true)) ?? []);
  const voided = new Set(events.filter((e) => e.action === "document_voided").map((e) => e.document_number));
  const window = c.resolved.period;
  const found = events.filter((e) => (e.event_kind === "prescription" || e.action === "document_issued" && !voided.has(e.document_number))
    && (!window || e.occurred_at.getTime() >= Date.parse(window.from) && e.occurred_at.getTime() < Date.parse(window.to)));
  const done = (lead: string, lines: readonly string[] = []) => say(lead, { patientId, lines, empty: !found.length, sources: [patientSource(patientId), querySource("list_patient_medication_timeline")] });
  if (!found.length) return done(copy.noPrescription);
  // Newest first, as the gate orders them. A full page may leave older ones unread.
  if (plan.output === "detail") return done(copy.lastPrescription(longDay(found[0]!.occurred_at)));
  return done(copy.prescriptions(found.length, events.length === 50, longDay(found[0]!.occurred_at)),
    plan.output === "count" ? [] : found.slice(0, 20).map((e) => copy.prescriptionLine(longDay(e.occurred_at), e.line_count, e.document_number)));
}

/** « Passés et à venir », « les anciens comme les prochains », « tous ses rendez-vous »: both sides of today. */
const bothWays = (text: string) => /\bpass\w*\b.{0,20}\b(?:a venir|futur\w*|prochain\w*)\b|\banciens?\b.{0,30}\bprochains?\b|\btous ses\b|\bl'ensemble de ses\b/u.test(fold(text));

async function records(plan: Plan, c: ExecuteContext): Promise<Execution> {
  if (asksPrescriptions(plan, c.input.text)) return prescriptions(plan, c);
  // « Consultations non payées » has two meanings: a payment waiting, or no amount recorded at all.
  if (plan.intent === "finance" && !plan.unpriced && /\bconsultations?\b.{0,30}\b(?:non|pas) (?:ete )?(?:payee?s?|reglee?s?)\b/u.test(fold(c.input.text))) return ask(copy.pendingOrUnpriced);
  const domain = plan.intent as "agenda" | "consultations" | "documents" | "finance";
  const patientId = c.resolved.patientId;
  let period = c.resolved.period;
  const status = plan.status?.filter((s) => s !== "all");
  // A condition this read cannot apply is asked about, never dropped.
  if (c.resolved.patientIds) return ask(copy.listNotHere);
  if (c.resolved.compare || plan.filters?.length || plan.anyOf || plan.query && domain !== "documents") return ask(copy.cannotCombine);
  if (domain !== "agenda" && (status?.length ?? 0) > 1) return ask(copy.oneStatus);
  const spec: Record<string, unknown> = { ...(patientId ? { patientId } : {}), offset: 0 };
  const which = domain === "agenda" && plan.output === "detail" ? whichAppointment(c.input.text, c.asOf) : "next";
  // The next appointment of a window already over would be « none »: ask for « le premier » or « le dernier » of it instead.
  if (domain === "agenda" && plan.output === "detail" && which === "next" && period && Date.parse(period.to) <= Date.parse(c.asOf)) return say(copy.cannotRead(...copy.notReadable.pastAppointment));
  // One patient's last appointment, or all of them: read a year at a time (the gate's limit), back ten years.
  const years = domain === "agenda" && !period && patientId ? (which === "last" ? "last" : plan.output !== "detail" && bothWays(c.input.text) ? "all" : null) : null;
  if (domain === "agenda") {
    if (period && Date.parse(period.to) - Date.parse(period.from) > 366 * 86400000) return ask(copy.windowTooLong);
    // The gate needs a window: today for the practice, the year ahead for one patient's next appointment.
    if (!period && which === "last" && !years) period = { from: new Date(Date.parse(c.asOf) - 364 * 86400000).toISOString(), to: c.asOf };
    else if (!period && !years) {
      const today = aujourdHuiCabinet(new Date(c.asOf));
      // « Les rendez-vous pas encore confirmés » with no period: the ones still to come, not only today's.
      period = patientId || plan.output === "detail" || status?.length === 1 && status[0] === "requested" ? { from: c.asOf, to: new Date(Date.parse(c.asOf) + 364 * 86400000).toISOString() } : { from: `${today}T00:00:00+01:00`, to: `${ajouterJours(today, 1)}T00:00:00+01:00` };
    }
    if (status?.length) spec.statuses = status;
  } else if (status?.length) {
    spec[domain === "finance" ? "state" : "status"] = status[0];
  }
  if (period) { spec.from = period.from; spec.to = period.to; }
  if (domain === "consultations") { spec.mode = plan.output === "count" ? "count" : "list"; if (plan.dateAxis) spec.dateAxis = plan.dateAxis; }
  if (domain === "finance") {
    spec.mode = plan.output === "totals" || plan.unpriced ? "totals" : "list";
    if (plan.unpriced) { spec.consultationStatus = "closed"; spec.state = "all"; }
  }
  if (domain === "documents" && plan.kind) spec.kind = plan.kind;
  if (domain === "documents" && plan.query) spec.query = plan.query;
  const { rpc } = gateReader(c.db);
  const readRows = async () => recordResult.parse(await rpc("query_alexa_records", { p_domain: domain, p_spec: JSON.stringify(spec), p_as_of: c.asOf }, c.signal));
  const readAll = async () => {
    const first = await readRows();
    // The agenda comes oldest first, 20 at a time: the latest one is on the last page.
    if (which !== "last" || first.total <= first.rows.length) return first;
    spec.offset = Math.min(10000, first.total - first.rows.length);
    return readRows();
  };
  let value: Awaited<ReturnType<typeof readRows>>;
  if (years) {
    const day = 86400000, now = Date.parse(c.asOf), parts: (typeof value)[] = [];
    const windowOf = async (from: number, to: number) => { spec.from = new Date(from).toISOString(); spec.to = new Date(to).toISOString(); spec.offset = 0; parts.push(await readAll()); };
    if (years === "all") await windowOf(now, now + 364 * day);
    for (let y = 0; y < 10; y++) {
      await windowOf(now - (y + 1) * 364 * day, now - y * 364 * day);
      if (years === "last" && parts.at(-1)!.total) break;
    }
    const rows = parts.flatMap((p) => p.rows).sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
    value = { ...parts[0]!, rows, total: parts.reduce((n, p) => n + p.total, 0), complete: true as const };
  } else value = await readAll();
  assertScope(value.rows, patientId ? [patientId] : undefined);
  // The state asked is said with the count: « aucun rendez-vous à confirmer demain », never « aucun rendez-vous demain ».
  const asked = domain === "agenda" && status?.length === 1 ? copy.appointmentState[status[0]!] : undefined;
  const stateSaid = (many: boolean) => (asked ? ` ${asked(many)}` : "");
  const noun = { agenda: "rendez-vous", consultations: "consultation", documents: "document", finance: "paiement" }[domain];
  const plural = value.total > 1 && domain !== "agenda" ? "s" : "";
  // « Le prochain / le dernier » : one item. An appointment is the earliest from now; anything else is the latest in the window.
  const shown = plan.output !== "detail" ? value.rows
    : domain === "agenda" ? (which === "last" ? value.rows.slice(-1) : which === "first" ? value.rows.slice(0, 1) : value.rows.filter((r) => !r.at || r.at >= c.asOf).slice(0, 1))
      : [...value.rows].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, 1);
  const lines = shown.map((r) => [r.label.trim(), r.at ? when(r.at, c.asOf) : null, labels[r.status] ?? null, r.amount !== null ? `${r.amount} DZD` : null].filter(Boolean).join(", "));
  const totals = domain === "finance" ? Object.entries(value.totals).map(([key, amount]) => `${labels[key] ?? key} : ${amount} DZD`).join(". ") : "";
  const total = shown === value.rows ? value.total : shown.length;
  // The window of a payment depends on its state: the date used is said.
  const state = domain === "finance" && period ? status?.[0] : undefined;
  const axis = state === "collected" || state === "pending" ? ` (${copy.axis[state]})` : "";
  // One appointment asked (« le premier de demain », « son prochain »): that appointment is the answer, not a count of one.
  const one = domain === "agenda" && plan.output === "detail" && lines.length === 1 ? `${copy.oneAppointment[which]} ${lines[0]}.` : null;
  return say((years === "all" ? `${copy.aroundToday} ` : "") + (one ?? (total ? `${total} ${noun}${plural}${stateSaid(total > 1)}${axis}.${totals ? ` ${totals}.` : ""}` : `Aucun ${noun}${stateSaid(false)} sur cette recherche${axis}.`)), {
    lines: plan.output === "count" || one ? [] : lines, empty: !total,
    sources: [querySource("query_alexa_records"), ...(patientId ? [patientSource(patientId)] : [])],
    ...(patientId ? { patientId } : { listIds: value.rows.map((r) => r.patientId ?? ""), listComplete: value.rows.length === value.total }),
  });
}

async function phoneLookup(plan: Plan, c: ExecuteContext): Promise<Execution> {
  const { rpc } = gateReader(c.db), phone = plan.phone ?? "";
  // The audited matcher is cabinet-scoped and returns ten candidates at most; the phone number itself is never repeated.
  // The gate returns a jsonb list, which the adapter hands back as the rows themselves: none, one or several.
  const found = phoneCandidates.parse(await rpc("comm_matcher_patient", { p_telephone: phone }, c.signal, false, true));
  const source = querySource("comm_matcher_patient");
  if (!found.length) return say(copy.noPhoneMatch, { empty: true, sources: [source], listIds: [], listComplete: true });
  return say(copy.phoneMatches(found.length), {
    lines: found.map((candidate) => candidate.libelle),
    sources: [source, ...found.map((candidate) => ({ id: candidate.patientId, type: "patient" as const, label: candidate.libelle }))],
    listIds: found.map((candidate) => candidate.patientId),
    listComplete: found.length < 10,
  });
}

/**
 * Note content is read page by page from the audited note gate: the area the words name, the period, and the
 * consultation on screen when the question says « cette consultation ». The text is quoted, never rewritten.
 */
async function noteSections(patientId: string, c: ExecuteContext, query?: string): Promise<Execution> {
  const area = noteAreaIn(c.input.text), onScreen = c.input.appContext.consultationId;
  // « Le plan de la dernière fois », « la note de la première séance »: that one visit's note, not every note.
  const which = c.resolved.period ? null : visitAsked(c.input.text);
  // Not found or not readable: the note gate answers for the whole record, and says when nothing is written.
  const visit = which === null ? undefined : await oneVisit(patientId, which, c).catch((error: unknown) => { if (c.signal.aborted) throw error; return null; });
  const scoped = onScreen && /\bcette (?:consultation|note|seance)\b|\bla note en cours\b/u.test(fold(c.input.text)) ? onScreen : visit?.visit.id;
  const spec = noteReadQuerySchema.parse({
    patientId,
    ...(c.resolved.period ? { from: c.resolved.period.from, to: c.resolved.period.to } : {}),
    ...(area ? { area } : {}),
    ...(scoped ? { consultationId: scoped } : {}),
    ...(query ? { query: query.slice(0, 160) } : {}),
  });
  const raw = await gateReader(c.db).rpc("query_alexa_note_sections", { p_spec: JSON.stringify(spec), p_as_of: c.asOf }, c.signal);
  const page = notePageResult(raw, "query_alexa_note_sections", spec, c.asOf, c.input.text);
  return say(page.text, { patientId, empty: page.status === "empty", sources: [patientSource(patientId), ...page.evidence] });
}

/** « Quand l'ai-je vu pour la dernière fois ? » asks one date, not the history. */
export function asksLastVisit(question: string): boolean {
  const t = fold(question);
  return /\b(?:quand|quel jour|date|remonte)\b/u.test(t) && /\b(?:dernier\w*|plus recente?)\b/u.test(t)
    && !/\bnotes?\b|\bplan\b|conduite|ordonnance|traitement|paiement|rendez|\brdv\b|document|certificat/u.test(t);
}

/** A question about one visit that asks only when it was. */
const asksADate = (question: string) => /\b(?:quand|quel jour|quelle date|date|remonte)\b/u.test(fold(question))
  && !/\bnotes?\b|\bplan\b|conduite|\becrit\b|\bnote\b|\bdisait\b|\bresum\w*|\bdetails?\b/u.test(fold(question));

/** The completed consultation a visit word names (1 = the most recent), or null when the record has fewer. */
async function oneVisit(patientId: string, which: number | "first", c: ExecuteContext) {
  const context = await buildClinicalContext(c.db, { patientId }, which === "first" ? { count: 100, all: true } : { count: which }, c.signal);
  const visit = which === "first" ? context.consultations.at(-1) : context.consultations[which - 1];
  return visit ? { visit, context } : null;
}

async function patientRecord(plan: Plan, c: ExecuteContext): Promise<Execution> {
  const patientId = c.resolved.patientId;
  if (!patientId) return ask(copy.whichPatient);
  const { rpc } = gateReader(c.db), section = plan.section ?? "summary";
  if (c.resolved.compare || c.resolved.period && section !== "history" && section !== "notes") return ask(copy.periodNotHere);
  const read = (text: string, gate: string, empty = false) => say(text, { patientId, empty, sources: [patientSource(patientId), querySource(gate)] });
  if (section === "profile") return read(profileAnswer(patientProfileSchema.parse(await rpc("get_patient", { p_id: patientId }, c.signal)), c.input.text, c.asOf, profileFieldsIn(c.input.text)), "get_patient");
  if (section === "notes") return noteSections(patientId, c, plan.query);
  if (section === "medication_timeline") {
    const rows = await rpc("list_patient_medication_timeline", { p_id: patientId, p_limit: 21 }, c.signal, true, true);
    const found = medicationTimelineRead(rows);
    // « Sa dose a-t-elle changé ? » is answered in so many words when no change is recorded, before the events that are.
    const doseAsked = /\b(?:doses?|posologies?)\b/u.test(fold(c.input.text));
    const changed = Array.isArray(rows) && rows.some((r) => (r as { action?: unknown }).action === "dose_changed");
    return read(doseAsked && !changed ? `${copy.noDoseChange}${found.empty ? "" : `\n${found.text}`}` : found.text, "list_patient_medication_timeline", found.empty);
  }
  if (section === "case_summary_status") {
    const found = caseSummaryStatusRead(await rpc("get_alexa_case_summary", { p_patient_id: patientId }, c.signal, true));
    return read(found.text, "get_alexa_case_summary", found.empty);
  }
  if (isPatientSafetySection(section)) {
    const args: Record<string, RpcArgs> = {
      allergies: { p_id: patientId }, adverse_events: { p_id: patientId, p_limit: 100 },
      adherence: { p_id: patientId }, measurements: { p_id: patientId, p_kind: null, p_limit: 200 },
    };
    const gate = PATIENT_SAFETY_GATES[section];
    const found = patientSafetyRead(section, (await rpc(gate, args[section]!, c.signal, true, true)) ?? []);
    return read(found.text, gate, found.empty);
  }
  // « L'avant-dernière » holds « dernière »: the one-visit reading below decides which visit.
  if (section === "history" && asksLastVisit(c.input.text) && (visitAsked(c.input.text) ?? 1) === 1) {
    const latest = (await buildClinicalContext(c.db, { patientId }, { count: 1, ...(c.resolved.period ?? {}) }, c.signal)).consultations[0];
    if (!latest) return read(copy.noVisit, "get_alexa_clinical_context", true);
    return read(copy.lastVisit(longDay(new Date(latest.startedAt))), "get_alexa_clinical_context");
  }
  // « La toute première séance », « l'avant-dernière », « sa dernière consultation »: that one visit, its date and its note; not the whole history.
  const which = section === "history" && !c.resolved.period ? visitAsked(c.input.text) : null;
  if (which !== null) {
    const found = await oneVisit(patientId, which, c);
    if (!found) return read(which === "first" || which === 1 ? copy.noVisit : copy.fewerVisits((await buildClinicalContext(c.db, { patientId }, { count: 100, all: true }, c.signal)).consultations.length), "get_alexa_clinical_context", true);
    const date = longDay(new Date(found.visit.startedAt));
    if (asksADate(c.input.text)) return read(copy.visitDate(which, date), "get_alexa_clinical_context");
    const one = { ...found.context, consultations: [found.visit], coverage: { requested: 1, returned: 1, complete: true, hasMore: false } };
    // The count line, the date line and the excerpt heading of the history answer say nothing more than the lead.
    const sentences = localResponse(one, { intent: "history", count: 1, language: "fr" }, []).slice(3);
    return say(copy.visitLead(which, date), { patientId, lines: sentences.map((s) => s.text), sources: [patientSource(patientId), ...sentences.flatMap((s) => s.sources)] });
  }
  const context = await buildClinicalContext(c.db, { patientId }, { count: plan.limit ?? 100, all: section === "summary" && !plan.limit, ...(c.resolved.period ?? {}) }, c.signal);
  if (section === "summary") {
    const items = buildCaseSynthesis({ context, histories: [], definitions: [] }).paragraphes;
    if (!items.length) return read(copy.emptyRecord, "get_alexa_clinical_context", true);
    return say(items[0]!.texte, { patientId, lines: items.slice(1).map((i) => i.texte), sources: [patientSource(patientId), querySource("get_alexa_clinical_context")] });
  }
  const intent = section === "treatments" ? "treatments" : section === "diagnoses" ? "diagnoses" : section === "scales" ? "scales" : section === "current" ? "current_consultation" : "history";
  const sentences = localResponse(context, { intent, count: context.consultations.length || 1, language: "fr" }, []);
  // « Le matin ou le soir ? »: a time of intake nobody recorded is said, not left to be guessed from the list.
  const noTiming = section === "treatments" && /\b(?:matin|soir|midi|coucher|moment de (?:la )?prise|heure de (?:la )?prise)\b/u.test(fold(c.input.text))
    && context.treatments.current.length > 0 && context.treatments.current.every((t) => !t.timing?.length);
  if (noTiming) return say(copy.noTiming, { patientId, lines: sentences.map((s) => s.text), sources: [patientSource(patientId), ...sentences.flatMap((s) => s.sources)] });
  return say(sentences[0]?.text ?? copy.unavailable, { patientId, lines: sentences.slice(1).map((s) => s.text), sources: [patientSource(patientId), ...sentences.flatMap((s) => s.sources)] });
}

async function application(plan: Plan, c: ExecuteContext): Promise<Execution> {
  const view = plan.view ?? "system", { rpc } = gateReader(c.db), today = aujourdHuiCabinet(new Date(c.asOf));
  if (c.resolved.patientId || c.resolved.patientIds) return ask(copy.listNotHere);
  if (c.resolved.period && view !== "statistics" && view !== "reception" || c.resolved.compare && view !== "statistics") return ask(copy.periodNotHere);
  const done = (text: string, gate: string, empty = false) => say(text, { empty, sources: [querySource(gate)] });
  if (view === "statistics") {
    const range = (period: Period | undefined) => {
      const from = period ? civilDay(period.from) : `${today.slice(0, 7)}-01`, end = period ? lastDay(period) : today;
      return { p_from: from, p_to: end > today ? today : end };
    };
    const raw = await rpc("get_analysis_overview", range(c.resolved.period), c.signal, true);
    const previous = c.resolved.compare ? await rpc("get_analysis_overview", range(c.resolved.compare), c.signal, true) : null;
    return done((previous ? statisticsComparisonRead(raw, previous) : statisticsRead(raw)).text, "get_analysis_overview");
  }
  if (view === "medication_workload") {
    const found = medicationWorkloadRead(await rpc("list_medication_workload", { p_query: "", p_limit: 100, p_offset: 0 }, c.signal, true), { attention: null, today });
    return done(found.text, "list_medication_workload", found.empty);
  }
  if (view.startsWith("aftercare")) {
    const found = aftercareRadarRead(await rpc("list_aftercare_radar", { p_days: 14 }, c.signal, false, true), { days: 14 });
    return done(found.text, "list_aftercare_radar", found.empty);
  }
  if (view === "message_draft") return ask(copy.unavailable);
  const result = await readApplication("v2", view, (name, args, signal) => rpc(name, args, signal, name === "list_internal_messages", name === "search_medications" || name === "list_internal_messages"), c.signal, {
    asOf: c.asOf,
    ...(view === "medication_catalog" && plan.query ? { query: plan.query } : {}),
    ...(view === "reception" ? { day: c.resolved.period ? civilDay(c.resolved.period.from) : today, queue: "all" } : {}),
  });
  return say(result.text, { empty: result.status === "empty", sources: result.evidence });
}

async function finance(plan: Plan, c: ExecuteContext): Promise<Execution> {
  if (c.resolved.patientIds) return ask(copy.listNotHere);
  const { rpc } = gateReader(c.db), today = aujourdHuiCabinet(new Date(c.asOf));
  // The finance reader takes whole civil days as instants at midnight Algiers time, and at most a year (E4 trace: bare dates made every finance read fail as « malformed »).
  // The whole month when none is said: charges are monthly, and nothing is collected in the days to come.
  const nextMonth = ajouterJours(`${today.slice(0, 7)}-28`, 4).slice(0, 7);
  const month: Period = { from: `${today.slice(0, 7)}-01T00:00:00+01:00`, to: `${nextMonth}-01T00:00:00+01:00` };
  const windows = [c.resolved.period ?? month, ...(c.resolved.compare ? [c.resolved.compare] : [])];
  if (windows.some((w) => Date.parse(w.to) - Date.parse(w.from) > 366 * 86400000)) return ask(copy.windowTooLong);
  // One charge rule everywhere (WP-B3e): the finance overview prorates recurring charges, the charge list does not.
  const mode = plan.finance === "charges" ? "composition" : plan.finance ?? "overview";
  const read = (period: Period) => readFinanceView("v2", mode, period.from, period.to, 0, (name, args, signal) => rpc(name, args, signal), c.signal);
  const main = await read(windows[0]!), other = windows[1] ? await read(windows[1]) : null;
  const said = fold(c.input.text);
  const [lead = main.text, ...lines] = money(mode, main, said);
  return say(lead, { lines: other ? [...lines, ...money(mode, other, said)] : lines, sources: [...main.evidence, ...(other?.evidence ?? [])] });
}

type MoneyData = { du: string; au: string; pulse?: Record<string, number>; total_charges?: number; composition?: { charges_par_categorie: { libelle: string; montant: number; part_pct: number }[] } };

/** The figures the question asks for, from the gate's own result; other finance views keep their full text. */
function money(mode: string, read: { readonly text: string; readonly data?: unknown }, said: string): string[] {
  const data = read.data as MoneyData;
  if (mode === "composition" && data.composition) {
    return [copy.money.charges(data.total_charges!), ...data.composition.charges_par_categorie.map((r) => copy.money.category(r.libelle.replace(/^./u, (c) => c.toUpperCase()), r.montant, r.part_pct)), applicationReadCopy.period(data.du, data.au)];
  }
  const p = data.pulse;
  if (mode !== "overview" || !p) return [read.text];
  const taken = p["revenu_periode"]!, count = p["nb_seances_periode"]!, charges = p["charges_periode"]!, net = p["resultat_net_periode"]!;
  const unpaid = copy.money.unpaid(p["impayes_total"]!, p["impayes_count"]!);
  const days = applicationReadCopy.period(data.du, data.au);
  if (/\b(?:impayes?|doi(?:t|vent))\b/u.test(said)) return [unpaid];
  if (/\b(?:reste|net|benefice|resultat|marge)\b/u.test(said)) return [copy.money.net(net, taken, charges), days];
  if (/\b(?:charges?|depenses?|frais)\b/u.test(said)) return [copy.money.charges(charges), days];
  if (/\b(?:combien|nombre)\b[^.?]{0,30}\b(?:paiements?|reglements?|encaissements?|payements?)\b/u.test(said)) return [copy.money.takenCount(taken, count), days];
  if (/\b(?:recettes?|encaiss\w*|caisse|rentre\w*|revenus?|gagne\w*|percu\w*|reglements?)\b/u.test(said)) return [copy.money.taken(taken, count), days];
  return [copy.money.taken(taken, count), copy.money.charges(charges), copy.money.net(net, taken, charges), unpaid, days];
}

async function book(plan: Plan, c: ExecuteContext): Promise<Execution> {
  // A follow-up adds its aspect to the topic remembered from the first question, so retrieval is asked for the whole subject, not the bare phrase.
  const topic = plan.book?.follow_up ? c.memory.bookTopic : undefined;
  const asked = plan.book?.question_fr || c.input.text;
  const question = topic ? `${topic.slice(0, 300)} ${asked}`.slice(0, 500) : asked;
  const found = await readKnowledge(c.knowledge, question, c.signal, undefined, { traceOrigin: "agent_tool" });
  // The right passages as written, with their book and page; no model rewrites them (owner, 2026-12-01).
  const sentences = knowledgeResponseEvents(found, "fr", false, [], question).slice(0, 3);
  if (!sentences.length) return cannot();
  const sources = sentences.flatMap((s) => s.sources);
  // Phase 3.2: the judge read the candidates and none answers: say so, name the closest sections, keep them on screen.
  if ("jugeAucun" in found && found.jugeAucun) {
    const sections = [...new Set(found.preuves.map((p) => p.section).filter((s): s is string => !!s))].slice(0, 3).join(" ; ");
    if (sections) return say(copy.bookNoAnswer(sections), { kind: "knowledge", bookTopic: topic ?? question, empty: true, sources });
  }
  // Phase 3.3 (owner Q7): a French summary from the passages only, checked against them; the exact passages stay on screen.
  if (process.env["KNOWLEDGE_RESUME"] === "1" && found.etat === "ok") {
    const resume = await resumeurLivresLocal(question, found.preuves.slice(0, 3).map((p) => p.extrait), c.signal);
    if (resume) return say(resume, { kind: "knowledge", bookTopic: topic ?? question, sources });
  }
  return say(sentences[0]!.text, { kind: "knowledge", lines: sentences.slice(1).map((s) => s.text), bookTopic: topic ?? question, empty: found.etat === "sans-preuve", sources: sentences.flatMap((s) => s.sources) });
}

async function action(c: ExecuteContext): Promise<Execution> {
  if (c.resolved.patientIds) return ask(copy.whichPatient);
  // The patient resolved from the conversation replaces the one on screen, with the screen's records.
  const target = c.resolved.patientId;
  const input: TurnInput = target && target !== c.input.appContext.patientId ? { ...c.input, appContext: { patientId: target, page: c.input.appContext.page } } : c.input;
  // The sentence itself is read by the unchanged v1 admission and proposal code; nothing runs without confirmation.
  const prepared = await prepareActionProposal(input, c.db, c.knowledge, c.signal);
  // A proposal or a print for anyone else than the resolved patient is not shown.
  if (target && (prepared.state === "ready" || prepared.state === "print") && prepared.patientId && prepared.patientId !== target) return ask(copy.whichPatient);
  if (prepared.state === "ready") {
    return say("", { proposal: { ...prepared.proposal, actionId: c.input.clientTurnId }, ...(prepared.patientId ? { patientId: prepared.patientId } : {}) });
  }
  if (prepared.state === "print") {
    return say(alexaActions.printOpening(prepared.label), { patientId: prepared.patientId, navigation: { target: "document", patientId: prepared.patientId, documentId: prepared.documentId, print: true } });
  }
  if (prepared.state === "unavailable") return cannot();
  return ask(prepared.message ?? agentCopy.fr.missing);
}

/** « Y a-t-il… » : the read is made as usual and answered oui / non with its own count; the lines are not read out. */
export async function executePlan(plan: Plan, c: ExecuteContext): Promise<Execution> {
  const done = await executeRead(plan, c);
  if (plan.output !== "yesno" || done.status !== "completed" || done.proposal || done.navigation) return done;
  return { ...done, lead: `${done.empty ? "Non" : "Oui"}. ${done.lead}`, lines: [] };
}

async function executeRead(plan: Plan, c: ExecuteContext): Promise<Execution> {
  c.signal.throwIfAborted();
  switch (plan.intent) {
    case "patients": return plan.phone ? phoneLookup(plan, c) : patients(plan, c);
    case "patient": return patientRecord(plan, c);
    case "agenda": case "consultations": case "documents": return records(plan, c);
    case "finance": return plan.output === "list" || plan.status?.length || plan.unpriced || c.resolved.patientId ? records(plan, c) : finance(plan, c);
    case "app": return application(plan, c);
    case "book": return book(plan, c);
    case "action": return action(c);
    case "navigate": {
      const target = plan.target ?? "dashboard", patientId = c.resolved.patientId;
      if (target === "patient") return patientId ? say(agentCopy.fr.navigationReady, { patientId, navigation: { target, patientId } }) : ask(copy.whichPatient);
      return say(agentCopy.fr.navigationReady, { navigation: { target } });
    }
    case "general": {
      // A bare greeting needs no model (a cold first turn once took 12 min for « Bonjour » and failed).
      if (estSalutation(c.input.text)) return say(copy.greeting);
      if (!canAnswerGeneralAlexa(c.input.text)) return cannot(agentCopy.fr.generalRestricted);
      const answer = await inferNativeGeneralAlexa(c.input.text, c.signal);
      return answer.ok ? say(answer.text, { kind: "inference" }) : cannot(agentCopy.fr.modelUnavailable);
    }
    case "clarify": return ask(copy.rephrase);
  }
}
