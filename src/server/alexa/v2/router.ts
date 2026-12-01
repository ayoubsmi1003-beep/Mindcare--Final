import { routeExamples, type RouteLabel } from "@/i18n/alexa-routes";
import type { Plan } from "@/shared/alexa/v2/plan";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import { readFamily } from "@/shared/alexa/patient-question";
import { asksForAChange, isClinicalKnowledgeQuestion } from "@/shared/alexa/request-contract";
import { fold, nameIn, planFor, type SlotState } from "./slots";
import weights from "./router-weights.json";

/**
 * What a question asks for, whatever its wording: a linear classifier over the e5 vector of the question plus its word
 * and letter groups, trained on the example questions (alexa-routes). No generative model, about 0.2 s on the cabinet CPU.
 */
export const LABELS = Object.keys(routeExamples) as RouteLabel[];
export const LEXICAL = 2048, DENSE = 768;
export const SIZE = DENSE + LEXICAL + 1;
export type Embed = (text: string) => Promise<readonly number[] | null>;

/** Names, numbers and punctuation never shape the choice. */
export function routeText(question: string): string {
  const name = nameIn(question);
  return fold(name ? question.replace(name, "X") : question).replace(/\d+/gu, "0").replace(/[^a-z0-9' -]+/gu, " ").replace(/\balexa\b|\bs'il (?:te|vous) plait\b|\bstp\b|\bsvp\b/gu, " ").replace(/\s+/gu, " ").trim();
}

const slot = (token: string) => {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 16777619);
  return (h >>> 0) % LEXICAL;
};

/** Feature vector: [e5 (unit) | hashed words, word pairs, 4-letter groups (unit) | bias]. */
export function features(text: string, dense: readonly number[]): Float32Array {
  const x = new Float32Array(SIZE);
  const dn = Math.hypot(...dense) || 1;
  for (let i = 0; i < DENSE; i++) x[i] = (dense[i] ?? 0) / dn * 3;
  const words = text.split(/[ '-]+/u).filter(Boolean), bag = new Float32Array(LEXICAL);
  const add = (token: string, v = 1) => { bag[slot(token)]! += v; };
  words.forEach((w, i) => {
    add(`w:${w}`);
    add(`p:${words[i - 1] ?? "^"}_${w}`, 0.7);
    const padded = `<${w}>`;
    for (let k = 0; k + 4 <= padded.length; k++) add(`c:${padded.slice(k, k + 4)}`, 0.4);
  });
  const bn = Math.hypot(...bag) || 1;
  for (let i = 0; i < LEXICAL; i++) x[DENSE + i] = bag[i]! / bn * 2;
  x[SIZE - 1] = 1;
  return x;
}

export function probabilities(x: Float32Array, w: Float32Array, labels: number): number[] {
  const scores = new Array<number>(labels);
  for (let l = 0; l < labels; l++) {
    let s = 0;
    const offset = l * SIZE;
    for (let i = 0; i < SIZE; i++) if (x[i]) s += x[i]! * w[offset + i]!;
    scores[l] = s;
  }
  const max = Math.max(...scores), exp = scores.map((s) => Math.exp(s - max)), sum = exp.reduce((a, b) => a + b, 0);
  return exp.map((e) => e / sum);
}

let loaded: Float32Array | null = null;
function trained(): Float32Array | null {
  if (loaded) return loaded;
  if (weights.labels.join() !== LABELS.join() || weights.size !== SIZE) return null;
  const bytes = Buffer.from(weights.data, "base64");
  const values = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  loaded = Float32Array.from(values, (v) => v * weights.scale);
  return loaded;
}

export interface Route { readonly label: RouteLabel; readonly p: number; readonly alt: RouteLabel }
export async function classify(question: string, embed: Embed = vecteurRequeteSecondaireProduction): Promise<Route | null> {
  const w = trained(), text = routeText(question);
  if (!w || !text) return null;
  const dense = await embed(text);
  if (!dense) return null;
  let p = probabilities(features(text, dense), w, LABELS.length);
  // Word lists of v1 that read the family of a question (one person or the practice), a book question and a change.
  // They narrow the classifier; they never choose a route alone.
  const family = readFamily(question);
  p = p.map((v, i) => (family === "practice" && LABELS[i]!.startsWith("patient_") ? 0 : v));
  const sum = p.reduce((a, b) => a + b, 0) || 1;
  p = p.map((v) => v / sum);
  const lift = (label: RouteLabel, floor: number) => { const i = LABELS.indexOf(label); p = p.map((v, k) => (k === i ? Math.max(v, floor) : v * (1 - floor))); };
  if (isClinicalKnowledgeQuestion(question)) lift("book", 0.85);
  else if (asksForAChange(question)) lift("action", 0.85);
  const best = p.indexOf(Math.max(...p));
  const second = p.map((v, i) => [v, i] as const).filter(([, i]) => i !== best && LABELS[i] !== "unclear" && LABELS[i] !== "general").sort((a, b) => b[0] - a[0])[0]![1];
  return { label: LABELS[best]!, p: p[best]!, alt: LABELS[second]! };
}

/** Above this the classifier is trusted; below it the local model is asked (owner, 2026-12-01). */
export const CONFIDENT = weights.confident;

/** « et demain ? », « et pour les hommes ? »: the previous question with only what is newly said. */
function followUp(question: string, state: SlotState, last: Plan, asOf: string): Plan | null {
  const t = fold(question);
  if (!/^(?:et|mais|puis|pareil|meme chose)\b/u.test(t) || t.split(" ").length > 8 || last.intent === "action" || last.intent === "clarify") return null;
  const label: RouteLabel = last.intent === "agenda" ? "appointments" : last.intent === "patients" ? "patients" : last.intent === "consultations" ? "consultations"
    : last.intent === "documents" ? "documents" : last.intent === "finance" ? (last.finance ? "finance" : "payments") : "unclear";
  const said = label === "unclear" ? null : planFor(label, question, state, asOf);
  const name = nameIn(question);
  if (!said) return name ? { ...last, subject: { ref: "named", name } } : null;
  const { plan } = said;
  if (!plan.period && !plan.status && !plan.filters && !plan.kind && plan.subject.ref === "none") return null;
  return {
    ...last,
    ...(plan.period ? { period: plan.period } : {}), ...(plan.status ? { status: plan.status } : {}), ...(plan.kind ? { kind: plan.kind } : {}),
    ...(plan.filters ? { filters: [...(last.filters ?? []).filter((f) => !plan.filters!.some((n) => n.field === f.field)), ...plan.filters] } : {}),
    ...(plan.subject.ref !== "none" ? { subject: plan.subject } : {}),
  };
}

export interface Routed { readonly plan: Plan; readonly sure: boolean; readonly label?: RouteLabel; readonly alt?: RouteLabel }
/** The plan for a question, or null when the classifier cannot run (no e5 model): the caller keeps the local model. */
export async function routePlan(question: string, state: SlotState & { readonly lastPlan: Plan | null }, asOf: string, embed?: Embed): Promise<Routed | null> {
  const again = state.lastPlan ? followUp(question, state, state.lastPlan, asOf) : null;
  if (again) return { plan: again, sure: true };
  const route = await classify(question, embed);
  if (!route) return null;
  const { plan, unread } = planFor(route.label, question, state, asOf);
  return { plan, sure: route.p >= CONFIDENT && !unread.length && route.label !== "unclear", label: route.label, alt: route.alt };
}
