import { alexaV2Copy as copy } from "@/i18n/alexa-v2";
import type { Plan } from "@/shared/alexa/v2/plan";
import type { DbPort } from "@/services/db/port";
import { resolvePatient } from "../patient-resolver";
import { resolvePeriod, type Period } from "./period";

/** Conversation memory: IDs stay here, on the server, and never reach the model. */
export interface Memory {
  readonly focusPatientId?: string | undefined;
  readonly listIds: readonly string[];
  readonly lastPlan: Plan | null;
  readonly bookTopic?: string | undefined;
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
}): Promise<Resolution> {
  const { memory, pagePatientId, asOf, signal } = context;
  let patientId: string | undefined, patientIds: readonly string[] | undefined;
  const { ref, name, ordinal } = plan.subject;
  if (ref === "named") {
    if (!name || !fold(context.question).includes(fold(name))) return { ok: false, ask: copy.nameNotHeard };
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
    if (pagePatientId && memory.focusPatientId && pagePatientId !== memory.focusPatientId) {
      return { ok: false, ask: copy.pageOrFocus };
    }
    patientId = memory.focusPatientId ?? pagePatientId;
    if (!patientId) return { ok: false, ask: copy.whichPatient };
  } else if (ref === "listItem") {
    if (!memory.listIds.length) return { ok: false, ask: copy.noList };
    patientId = ordinal === -1 ? memory.listIds.at(-1) : memory.listIds[(ordinal ?? 0) - 1];
    if (!patientId) return { ok: false, ask: copy.noSuchRank(memory.listIds.length) };
  } else if (ref === "list") {
    if (!memory.listIds.length) return { ok: false, ask: copy.noList };
    patientIds = memory.listIds;
  } else if (needsPatient(plan)) {
    patientId = pagePatientId ?? memory.focusPatientId;
    if (!patientId) return { ok: false, ask: copy.whichPatient };
  }
  let period: Period | undefined, compare: Period | undefined;
  // A dropped period would silently answer for all time: ask instead.
  for (const [words, set] of [[plan.period, (p: Period) => { period = p; }], [plan.compare, (p: Period) => { compare = p; }]] as const) {
    if (!words || plan.intent === "action" || plan.intent === "book") continue;
    const found = resolvePeriod(words, asOf);
    if (!found) return { ok: false, ask: copy.whichPeriod };
    set(found);
  }
  return { ok: true, ...(patientId ? { patientId } : {}), ...(patientIds ? { patientIds } : {}), ...(period ? { period } : {}), ...(compare ? { compare } : {}) };
}
