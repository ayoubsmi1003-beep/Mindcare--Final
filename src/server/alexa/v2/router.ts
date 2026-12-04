import { routeExamples, type RouteLabel } from "@/i18n/alexa-routes";
import type { Plan } from "@/shared/alexa/v2/plan";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import { isMedicationName } from "@/shared/alexa/medications";
import { readFamily } from "@/shared/alexa/patient-question";
import { asksForAChange, isClinicalKnowledgeQuestion } from "@/shared/alexa/request-contract";
import { fold, nameIn, planFor, unreadOf, asksAboutOurPatients, type SlotState } from "./slots";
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

const CUE_WEIGHT = 4;
const DOMAIN_CUES: readonly (readonly [RouteLabel, RegExp])[] = [
  ["appointments", /\b(?:rendez|rdv|agenda|planning|annul\w*|manqu\w*|absen\w*|lapin|vient|viennent|passe|passent)\b/u],
  ["payments", /\b(?:paie\w*|regl\w*|encaiss\w*|impaye\w*|dettes?|factur\w*|montants?)\b/u],
  ["documents", /\b(?:ordonnances?|certificats?|documents?|justificatifs?|attestations?|courriers?)\b/u],
  ["consultations", /\b(?:consultations?|seances?|notes?|signature|signe\w*|clotur\w*)\b/u],
  ["finance", /\b(?:chiffre d'affaires|recettes?|benefices?|charges?|bilan|tresorerie)\b/u],
  ["patient_profile", /\b(?:tel|telephone|portable|coordonnees|adresse|naissance)\b/u],
];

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
  // Details first: the plain nouns of a domain said in the sentence (a rendez-vous, an ordonnance, a paiement…) are facts about it, so the kinds of read they belong to
  // weigh more. A mild prior on the learned route, never a rule: a sentence that says none of them is routed by meaning alone.
  const said = fold(question);
  const boosted = DOMAIN_CUES.filter(([, cue]) => cue.test(said)).map(([label]) => label);
  if (boosted.length) {
    p = p.map((v, i) => (boosted.includes(LABELS[i]!) ? v * CUE_WEIGHT : v));
    const total = p.reduce((a, b) => a + b, 0) || 1;
    p = p.map((v) => v / total);
  }
  const lift = (label: RouteLabel, floor: number) => { const i = LABELS.indexOf(label); p = p.map((v, k) => (k === i ? Math.max(v, floor) : v * (1 - floor))); };
  // A question about our own patients is read from their records: the books and the chat model know none of them.
  const ours = asksAboutOurPatients(question);
  if (ours) {
    p = p.map((v, i) => (LABELS[i] === "book" || LABELS[i] === "general" ? 0 : v));
    const left = p.reduce((a, b) => a + b, 0) || 1;
    p = p.map((v) => v / left);
  }
  if (!ours && isClinicalKnowledgeQuestion(question)) lift("book", 0.85);
  else if (asksForAChange(question)) lift("action", 0.85);
  const best = p.indexOf(Math.max(...p));
  const second = p.map((v, i) => [v, i] as const).filter(([, i]) => i !== best && LABELS[i] !== "unclear" && LABELS[i] !== "general").sort((a, b) => b[0] - a[0])[0]![1];
  return { label: LABELS[best]!, p: p[best]!, alt: LABELS[second]! };
}

/** Above this the classifier is trusted; below it the local model is asked (owner, 2026-12-01). */
export const CONFIDENT = weights.confident;

/** The words that start a question of its own: a short sentence with one of them is not a follow-up. */
const OWN_QUESTION = /\b(?:rendez|rdv|agenda|planning|patients?|patientes?|dossiers?|fiches?|consultations?|seances?|documents?|ordonnances?|certificats?|paiements?|charges?|recettes?|statistiques?|livres?|ouvre|va sur|emmene)\b/u;
const CONNECTOR = /^(?:et|mais|puis|alors|pareil|meme chose|seulement|juste|uniquement|plutot|sinon|que|sans|avec|et si)\b/u;

/** « et demain ? », « seulement les femmes », « juste le nombre »: the previous question with only what is newly said. */
function followUp(question: string, state: SlotState, last: Plan, asOf: string): Plan | null {
  // French puts a space before « ? »: a lone mark is not a word.
  const t = fold(question), words = t.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  // In a book conversation, what does not start a subject of its own adds an aspect to the topic (« et chez l'adolescent, que préconise-t-il ? », « et on le garde combien de temps ? »):
  // a pronoun there refers to the topic, not to a patient. A new drug, a domain of the practice or a patient name starts something else.
  if (last.intent === "book") {
    const before = fold(last.book?.question_fr ?? "");
    const newDrug = (t.match(/[a-z]+/gu) ?? []).some((w) => isMedicationName(w) && !before.includes(w));
    const ownDomain = OWN_QUESTION.test(t.replace(/\blivres?\b/gu, " "));
    if (words > 16 || newDrug || ownDomain || nameIn(question) || asksAboutOurPatients(question)) return null;
    return { intent: "book", subject: { ref: "none" }, book: { question_fr: question.slice(0, 500), terms_en: [], follow_up: true } };
  }
  if (words > 9 || last.intent === "action" || last.intent === "clarify") return null;
  // A connector opens a follow-up; so does a short phrase that names no domain of its own.
  if (!CONNECTOR.test(t) && (words > 6 || OWN_QUESTION.test(t) || /^(?:combien|quel|quels|quelle|quelles|qui|liste|montre|donne|affiche)\b/u.test(t))) return null;
  const label: RouteLabel = last.intent === "agenda" ? "appointments" : last.intent === "patients" ? "patients" : last.intent === "consultations" ? "consultations"
    : last.intent === "documents" ? "documents" : last.intent === "finance" ? (last.finance ? "finance" : "payments") : "unclear";
  const said = label === "unclear" ? null : planFor(label, question, state, asOf);
  const name = nameIn(question);
  // The answer kind is a slot too: « combien ? », « la liste », « y en a-t-il ? ».
  const output = /\b(?:combien|le nombre|nombre)\b/u.test(t) ? "count" as const : /\by en a[- ]t[- ]il\b|\by a[- ]t[- ]il\b/u.test(t) ? "yesno" as const
    : /\b(?:la liste|lesquels|lesquelles|leurs noms|les noms)\b/u.test(t) ? "list" as const : undefined;
  if (!said) return name ? { ...last, subject: { ref: "named", name } } : null;
  const { plan } = said;
  const changed = plan.period || plan.status || plan.filters || plan.kind || plan.compare || plan.subject.ref !== "none" || output;
  if (!changed) return null;
  return {
    ...last,
    ...(plan.period ? { period: plan.period } : {}), ...(plan.compare ? { compare: plan.compare } : {}),
    ...(plan.status ? { status: plan.status } : {}), ...(plan.kind ? { kind: plan.kind } : {}),
    ...(plan.filters ? { filters: [...(last.filters ?? []).filter((f) => !plan.filters!.some((n) => n.field === f.field)), ...plan.filters] } : {}),
    ...(plan.subject.ref !== "none" ? { subject: plan.subject } : {}),
    ...(output ? { output } : {}),
  };
}

export interface Routed { readonly plan: Plan; readonly sure: boolean; readonly label?: RouteLabel; readonly alt?: RouteLabel; readonly p?: number; /** Words of the question no slot read: candidates for entity linking. */ readonly unread?: readonly string[] }
/** The plan for a question, or null when the classifier cannot run (no e5 model): the caller keeps the local model. */
export async function routePlan(question: string, state: SlotState & { readonly lastPlan: Plan | null }, asOf: string, embed?: Embed): Promise<Routed | null> {
  const again = state.lastPlan ? followUp(question, state, state.lastPlan, asOf) : null;
  if (again) return { plan: again, sure: true };
  const route = await classify(question, embed);
  if (!route) return null;
  const { plan, unread } = planFor(route.label, question, state, asOf);
  return { plan, sure: route.p >= CONFIDENT && !unread.length && route.label !== "unclear", label: route.label, alt: route.alt, p: route.p, unread: unread.length || route.p >= CONFIDENT ? unread : unreadOf(question, asOf) };
}
