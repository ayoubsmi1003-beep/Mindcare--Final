import { z } from "zod";
import { planJsonSchema, planSchema, type Plan } from "@/shared/alexa/v2/plan";
import { inferLocalText } from "../local-model";
import type { LocalMessage } from "../local-model-protocol";
import { planCatalogue } from "./catalogue";

/** What the planner may know of the conversation: shapes and counts, never a record ID. */
export interface PlannerState {
  readonly page: string;
  readonly pagePatient: boolean;
  readonly focusPatient: boolean;
  readonly listSize: number;
  readonly lastPlan: Plan | null;
  /** The last questions the doctor asked, oldest first, so a short follow-up can be read against them. Words only: no answer, no record. */
  readonly recent?: readonly string[];
}

// Examples written for this prompt. They must never come from a campaign (tests/unit/alexa-no-benchmark-sentences).
const EXAMPLES: readonly (readonly [string, Plan])[] = [
  ["il y a combien de femmes de plus de soixante ans chez nous", { intent: "patients", subject: { ref: "none" }, output: "count", filters: [{ field: "sex", op: "eq", value: "F" }, { field: "age", op: "gt", value: 60 }] }],
  ["sors ceux qui nous doivent de l'argent, les plus gros d'abord", { intent: "patients", subject: { ref: "none" }, output: "list", filters: [{ field: "outstanding_balance", op: "gt", value: 0 }], sort: "outstanding_desc" }],
  ["parmi ceux-là, lesquels n'ont pas laissé de numéro", { intent: "patients", subject: { ref: "list" }, output: "list", filters: [{ field: "phone", op: "missing", value: null }] }],
  ["qu'est-ce qu'il prend en ce moment", { intent: "patient", subject: { ref: "focus" }, section: "treatments" }],
  ["fais-moi le point sur Nadir Belkacemi", { intent: "patient", subject: { ref: "named", name: "Nadir Belkacemi" }, section: "summary" }],
  ["le troisième, il a quel âge", { intent: "patient", subject: { ref: "listItem", ordinal: 3 }, section: "profile" }],
  ["on a du monde jeudi prochain", { intent: "agenda", subject: { ref: "none" }, output: "list", period: "jeudi prochain" }],
  ["qui ne s'est pas présenté la semaine passée", { intent: "agenda", subject: { ref: "none" }, output: "list", status: ["no_show"], period: "la semaine passée" }],
  ["combien de séances terminées depuis janvier", { intent: "consultations", subject: { ref: "none" }, output: "count", status: ["closed"], period: "depuis janvier" }],
  ["ses ordonnances de cette année", { intent: "documents", subject: { ref: "focus" }, output: "list", kind: "ordonnance", period: "cette année" }],
  ["on a encaissé combien en mars, et par rapport à février", { intent: "finance", subject: { ref: "none" }, finance: "overview", period: "en mars", compare: "février" }],
  ["montre les paiements encore en attente", { intent: "finance", subject: { ref: "none" }, output: "list", status: ["pending"] }],
  ["d'après les livres, que surveiller sous clozapine", { intent: "book", subject: { ref: "none" }, book: { question_fr: "Quelle surveillance sous clozapine ?", terms_en: ["clozapine", "monitoring"] } }],
  ["décale son rendez-vous à lundi quinze heures", { intent: "action", subject: { ref: "focus" }, action: { name: "reschedule_appointment", slots: { when: "lundi quinze heures" } } }],
  ["emmène-moi sur l'agenda", { intent: "navigate", subject: { ref: "none" }, target: "agenda" }],
  ["et pour lui là", { intent: "clarify", subject: { ref: "focus" }, clarify: "Que voulez-vous savoir sur ce patient ?" }],
];

export function plannerSystemPrompt(): string {
  return [
    "Tu traduis la demande d'une psychiatre en un plan JSON. Tu ne réponds jamais à la question. Les fautes d'orthographe et de dictée sont normales.",
    "N'écris que ce que la demande dit. « et ... ? » reprend lastPlan en changeant seulement ce qui est dit ; recent donne les dernières questions.",
    "output : count = « combien » ; yesno = « y a-t-il / est-ce que » ; detail = un seul élément (« le prochain », « le dernier ») ; totals = une somme d'argent ; list sinon. pagePatient = la consultation ouverte ; focusPatient = le patient dont on parle : ne les confonds pas.",
    "Pas de « status » si aucun état n'est dit. Pas de « period » si aucun moment n'est dit ; sinon recopie ses mots exacts.",
    planCatalogue(),
    "Choisir intent : recettes, encaissements, loyer, charges = finance ; certificats, ordonnances = documents ; diagnostics, traitement, posologie d'un patient = patient ; séances = consultations ; ouvrir ou afficher une page = navigate.",
    "Exemples :",
    ...EXAMPLES.map(([q, plan]) => `Q: ${q}\nP: ${JSON.stringify(plan)}`),
  ].join("\n");
}
export const plannerExamples = EXAMPLES;

export type PlannerInfer = (messages: readonly LocalMessage[], signal: AbortSignal) => Promise<string>;
const nativeInfer: PlannerInfer = (messages, signal) =>
  inferLocalText(messages, { jsonSchema: planJsonSchema(), maxOutputTokens: 350, signal, timeoutMs: 1_200_000 }); // slow PCs: the longest wait the protocol allows

function read(raw: string): Plan | string {
  try { return planSchema.parse(JSON.parse(raw)); }
  catch (error) { return error instanceof z.ZodError ? error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.code}`).join("; ") : "JSON invalide"; }
}

/** One retry carrying the validation error, otherwise a clarification. Model failures (timeout, abort) propagate. */
export async function planQuestion(question: string, state: PlannerState, signal: AbortSignal, infer: PlannerInfer = nativeInfer): Promise<Plan> {
  const messages: LocalMessage[] = [
    { role: "system", content: plannerSystemPrompt() },
    { role: "user", content: JSON.stringify({ state, question: question.slice(0, 2000) }) },
  ];
  const first = await infer(messages, signal), parsed = read(first);
  if (typeof parsed !== "string") return parsed;
  const retry = read(await infer([...messages, { role: "assistant", content: first.slice(0, 4000) || "{}" }, { role: "user", content: `Plan refusé (${parsed}). Réécris uniquement le plan JSON corrigé.` }], signal));
  return typeof retry === "string" ? { intent: "clarify", subject: { ref: "none" } } : retry;
}

/** Warm the resident model with the byte-identical system prompt so llama-server keeps it cached. */
export async function warmPlanner(signal: AbortSignal): Promise<void> {
  await planQuestion("bonjour", { page: "/", pagePatient: false, focusPatient: false, listSize: 0, lastPlan: null }, signal);
}
