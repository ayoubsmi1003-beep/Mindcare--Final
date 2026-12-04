import { cabinetFinanceModes, agentSchemas } from "@/shared/alexa/agent";
import type { Plan } from "@/shared/alexa/v2/plan";

/**
 * What each v2 read really does, as written in execute.ts (WP-B2a). It records behaviour, not intention: `gap` names a request
 * the branch accepts and answers with something else. scripts/checkpoint-alexa-reads.sql compares the main reads with direct SQL (WP-B2c).
 */
export interface Capability {
  /** The first audited read of the branch; null when it reads nothing, or reads the books or the action path. */
  readonly gate: string | null;
  readonly answers: string;
  /** "no": a period is asked back. "optional": used when given. */
  readonly period: "no" | "optional";
  readonly subject: "practice" | "patient" | "either";
  readonly limits?: string;
  readonly gap?: string;
  /** The branch would answer another question: it is said instead (engine). A key of `alexaV2Copy.notReadable`. */
  readonly instead?: "timeline" | "aftercare";
}

type Section = NonNullable<Plan["section"]>;
type View = NonNullable<Plan["view"]>;

const one = (gate: string | null, answers: string, extra: Partial<Capability> = {}): Capability => ({ gate, answers, period: "no", subject: "patient", ...extra });
const context = "get_patient"; // buildClinicalContext reads the patient, then get_alexa_clinical_context

export const SECTIONS: Readonly<Record<Section, Capability>> = {
  summary: one(context, "case synthesis of one patient"),
  treatments: one(context, "treatments in the clinical context"),
  diagnoses: one(context, "diagnoses as documented"),
  scales: one(context, "scale results"),
  current: one(context, "the consultation in progress"),
  history: one(context, "past consultations", { period: "optional" }),
  notes: one("query_alexa_note_sections", "verbatim note text, area by area", { period: "optional", limits: "5 fields a page, 1200 characters a field" }),
  timeline: one(context, "past consultations", { gap: "only consultations are read (list_patient_timeline is not called)", instead: "timeline" }),
  profile: one("get_patient", "phone, identity and administrative fields"),
  medication_timeline: one("list_patient_medication_timeline", "medication timeline", { limits: "21 entries" }),
  case_summary_status: one("get_alexa_case_summary", "state of the saved case summary"),
  allergies: one("list_patient_allergies", "recorded allergies"),
  adverse_events: one("list_patient_adverse_events", "recorded adverse events", { limits: "100 entries" }),
  adherence: one("list_patient_adherence", "recorded adherence"),
  measurements: one("list_patient_measurements", "recorded measurements", { limits: "200 entries" }),
};

const practice = (gate: string | null, answers: string, extra: Partial<Capability> = {}): Capability => ({ gate, answers, period: "no", subject: "practice", ...extra });
const radar = (gap?: string) => practice("list_aftercare_radar", "who needs follow-up, 14 days", gap ? { gap, instead: "aftercare" } : {});

export const VIEWS: Readonly<Record<View, Capability>> = {
  cabinet: practice("get_my_cabinet", "cabinet details"),
  practitioner: practice("get_my_profile", "practitioner details"),
  notifications: practice("get_alexa_office_status", "notification settings"),
  system: practice("get_alexa_office_status", "application state"),
  message_draft: practice(null, "nothing: always answered unavailable", { gap: "message drafts are not available in v2" }),
  reception: practice("reception_board", "waiting room of one day", { period: "optional", limits: "first day of a given period" }),
  medication_catalog: practice("search_medications", "medicine catalogue search", { limits: "reads nothing without a search word" }),
  internal_messages: practice("list_internal_messages", "internal messages"),
  statistics: practice("get_analysis_overview", "practice statistics, with an optional comparison", { period: "optional", limits: "defaults to the current month up to today" }),
  medication_workload: practice("list_medication_workload", "treatments needing attention", { limits: "100 entries" }),
  aftercare_radar: radar(),
  aftercare_brief: radar("a brief is asked, the radar list is answered"),
  aftercare_briefing: radar("a briefing is asked, the radar list is answered"),
};

export const LISTS = {
  patients: practice("search_patients", "patient list, count or fixed metrics", { period: "optional", subject: "either", limits: "20 rows a page; « among them » up to 100 ids; no period with OR groups or metrics; a written number goes to the phone matcher" }),
  agenda: practice("query_alexa_records", "appointments", { period: "optional", subject: "either", limits: "window ≤ 366 days; today by default; next year for one patient, past year for « le dernier »; no filters" }),
  consultations: practice("query_alexa_records", "consultations", { period: "optional", subject: "either", limits: "one status" }),
  documents: practice("query_alexa_records", "issued and draft documents", { period: "optional", subject: "either", limits: "one status; kind and text filters; prescriptions are PRESCRIPTIONS" }),
  payments: practice("query_alexa_records", "payment rows and totals", { period: "optional", subject: "either", limits: "one status" }),
  finance: practice("get_finance_overview", "practice finance views", { period: "optional", limits: `views ${cabinetFinanceModes.join(", ")}; window ≤ 366 days; current month by default; « charges » answered by the overview composition (prorated)` }),
  book: practice(null, "three passages as written, with book and page", { subject: "practice" }),
  action: practice(null, "a proposal the doctor confirms", { subject: "either" }),
  navigate: practice(null, "opens a screen", { subject: "either" }),
  general: practice(null, "general wording by the local model, no record read"),
  clarify: practice(null, "asks to rephrase"),
} as const;

/** A written phone number: the cabinet's own matcher returns candidates, never one answer. */
export const PHONE_LOOKUP: Capability = practice("comm_matcher_patient", "cabinet dossiers whose phone matches a written number", {
  limits: "10 candidates at most; the number is never repeated and the doctor links the conversation",
});

export const PRESCRIPTIONS: Capability = practice("list_patient_medication_timeline", "one patient's prescriptions, with or without a printed document", {
  period: "optional", subject: "patient", limits: "the 50 latest medication events; no drug names or doses; asked for the whole practice: said unavailable",
});

export const SECTION_NAMES = agentSchemas.get_patient_context.shape.section.unwrap().options as readonly Section[];

/** The branch execute.ts will take for this plan. `patientResolved` is whether resolution found one patient. */
export function capabilityFor(plan: Plan, patientResolved: boolean): Capability {
  if (plan.intent === "patients" && plan.phone) return PHONE_LOOKUP;
  // execute.ts asksPrescriptions: an « ordonnance » question that does not ask for printed documents.
  if (plan.intent === "documents" && plan.kind === "ordonnance") return PRESCRIPTIONS;
  switch (plan.intent) {
    case "patient": return SECTIONS[plan.section ?? "summary"];
    case "app": return VIEWS[plan.view ?? "system"];
    case "finance": return plan.output === "list" || plan.status?.length || plan.unpriced || patientResolved ? LISTS.payments : LISTS.finance;
    default: return LISTS[plan.intent];
  }
}
