import { alexaV2Copy as copy } from "@/i18n/alexa-v2";
import type { Plan } from "@/shared/alexa/v2/plan";
import type { DbPort } from "@/services/db/port";
import { resolvePatient } from "../patient-resolver";
import { gateReader, patientResult } from "../readers/gates";
import { resolvePeriod, type Period } from "./period";

export interface ListSpec {
  population: "active" | "archived" | "all";
  query?: string | undefined;
  filters?: NonNullable<Plan["filters"]> | undefined;
  filterGroups?: NonNullable<Plan["anyOf"]> | undefined;
  consultationPeriod?: { from: string; to: string; axis: "started_at" } | undefined;
  createdPeriod?: { from: string; to: string } | undefined;
}
/** Conversation memory: IDs stay here, on the server, and never reach the model. */
export interface Memory {
  readonly focusPatientId?: string | undefined;
  /** The patient on screen when the focus was set ("" for none): a pronoun means the focus only on that same screen. */
  readonly focusPage?: string | undefined;
  readonly listIds: readonly string[];
  readonly lastPlan: Plan | null;
  readonly listSpec?: ListSpec | undefined;
  readonly listComplete?: boolean | undefined;
  /** The patient on screen when `rest` was cut: it is not read out over another one. */
  readonly restPage?: string | undefined;
  readonly bookTopic?: string | undefined;
  /** « Livre · p. N » of the passages last read, for « sur quelle page ? ». */
  readonly bookSources?: readonly string[] | undefined;
  /** Lines not said yet, for « la suite ». */
  readonly rest?: readonly string[] | undefined;
  /** What was just said, for « répète » and « plus court »; tied to the screen like `rest`. */
  readonly said?: readonly string[] | undefined;
  /** The question asked back (« A ou B ? », « voulez-vous dire X ? »), so the doctor's short answer finishes it. */
  readonly pending?: { readonly question: string; readonly labels?: readonly [string, string] | undefined; readonly candidates?: readonly Choice[] | undefined } | undefined;
}
export interface Choice { readonly patientId: string; readonly label: string }
export type Resolution =
  | { readonly ok: true; readonly patientId?: string; readonly patientIds?: readonly string[]; readonly period?: Period; readonly compare?: Period }
  | { readonly ok: false; readonly ask: string; readonly candidates?: readonly Choice[] };

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Intents that cannot be answered without one patient. */
const needsPatient = (plan: Plan) => plan.intent === "patient"
  || (plan.intent === "action" && !/charge|internal_message/u.test(plan.action?.name ?? ""));

/**
 * Turns the plan's words into verified references. Every patient ID returned comes from the page, the memory,
 * or a name written in the question and resolved by the audited search gate.
 */
export async function resolvePlan(db: Pick<DbPort, "rpc">, plan: Plan, context: {
  readonly question: string; readonly pagePatientId?: string | undefined; readonly memory: Memory; readonly asOf: string; readonly signal: AbortSignal;
  /** The patient the doctor just confirmed (« oui ») for this question. */
  readonly chosen?: string | undefined;
  /** A consultation is open on screen. */
  readonly onConsultation?: boolean | undefined;
}): Promise<Resolution> {
  const { memory, pagePatientId, asOf, signal } = context;
  let patientId: string | undefined, patientIds: readonly string[] | undefined;
  const { ref, name, ordinal } = plan.subject;
  if (context.chosen && ref !== "list" && ref !== "listItem") {
    patientId = context.chosen;
  } else if (ref === "named") {
    if (!name || !` ${fold(context.question)} `.includes(` ${fold(name)} `)) return { ok: false, ask: copy.nameNotHeard };
    const found = await resolvePatient(db, { name }, signal, asOf);
    if (found.status === "resolved") patientId = found.patientId;
    else if (found.status === "ambiguous") {
      const candidates = found.candidates.slice(0, 3);
      return { ok: false, ask: copy.didYouMean(candidates.map((c) => c.label)), candidates };
    } else return { ok: false, ask: found.status === "absent" ? copy.noSuchPatient : copy.unavailable };
  } else if (ref === "page") {
    patientId = pagePatientId ?? memory.focusPatientId;
    if (!patientId) return { ok: false, ask: copy.whichPatient };
  } else if (ref === "focus") {
    // On a consultation screen « il », « son » is the patient being seen; another patient is asked about by name (owner, 2026-12-04).
    // Elsewhere, asked about B while A is on screen: « son » is B; after moving to another screen it could be either: ask.
    const moved = pagePatientId && memory.focusPatientId && pagePatientId !== memory.focusPatientId && memory.focusPage !== pagePatientId;
    if (moved && !context.onConsultation) return { ok: false, ask: copy.pageOrFocus };
    patientId = context.onConsultation && pagePatientId ? pagePatientId : moved ? pagePatientId : memory.focusPatientId ?? pagePatientId;
    if (!patientId) return { ok: false, ask: copy.whichPatient };
  } else if (ref === "listItem") {
    if (!memory.listIds.length) return { ok: false, ask: copy.noList };
    const entry = ordinal === -1 ? memory.listIds.at(-1) : memory.listIds[(ordinal ?? 0) - 1];
    if (entry === undefined) return { ok: false, ask: copy.noSuchRank(memory.listIds.length) };
    if (!entry) return { ok: false, ask: copy.whichPatient };
    patientId = entry;
  } else if (ref === "list") {
    if (!memory.listIds.length) return { ok: false, ask: copy.noList };
    patientIds = [...new Set(memory.listIds.filter(Boolean))];
    if (name) {
      // « Le Mohamed parmi eux »: the audited search, limited to the list (the gate takes at most 100 ids), by that name word.
      if (patientIds.length > 100) return { ok: false, ask: copy.narrowList };
      const spec = { mode: "list", population: "all", query: name, patientIds, sort: "name", limit: 5, offset: 0 };
      const found = patientResult.parse(await gateReader(db).rpc("search_patients", { p_spec: JSON.stringify(spec), p_as_of: asOf }, signal));
      const words = fold(name).split(" ");
      const rows = found.rows.filter((r) => { const tokens = fold(`${r.first_name} ${r.last_name}`).split(" "); return words.every((w) => tokens.includes(w)) && patientIds!.includes(r.id); });
      if (rows.length !== 1) return { ok: false, ask: rows.length ? copy.didYouMean(rows.slice(0, 3).map((r) => `${r.first_name} ${r.last_name}`)) : copy.noSuchPatient };
      patientId = rows[0]!.id; patientIds = undefined;
    }
  } else if (needsPatient(plan)) {
    patientId = pagePatientId ?? memory.focusPatientId;
    if (!patientId) return { ok: false, ask: copy.whichPatient };
  }
  let period: Period | undefined, compare: Period | undefined;
  // A dropped period would silently answer for all time: ask instead.
  for (const [words, set] of [[plan.period, (p: Period) => { period = p; }], [plan.compare, (p: Period) => { compare = p; }]] as const) {
    if (!words || plan.intent === "action" || plan.intent === "book") continue;
    // « Le prochain », « à venir » say a direction, not a window: the agenda reads from now on.
    if (plan.intent === "agenda" && /^(?:le |la )?(?:prochaine?|suivante?|à venir|a venir)$/iu.test(words.trim())) continue;
    const found = resolvePeriod(words, asOf);
    if (!found) return { ok: false, ask: copy.whichPeriod };
    set(found);
  }
  return { ok: true, ...(patientId ? { patientId } : {}), ...(patientIds ? { patientIds } : {}), ...(period ? { period } : {}), ...(compare ? { compare } : {}) };
}
