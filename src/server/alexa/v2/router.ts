import { routeExamples, type RouteLabel } from "@/i18n/alexa-routes";
import type { Plan } from "@/shared/alexa/v2/plan";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import { isMedicationName } from "@/shared/alexa/medications";
import { mentionsBookTopic } from "@/shared/alexa/book-topics";
import { readFamily } from "@/shared/alexa/patient-question";
import { asksForAChange, CLINICAL_STEMS, isClinicalKnowledgeQuestion } from "@/shared/alexa/request-contract";
import { fold, findPeriods, nameIn, planFor, unreadOf, asksAboutOurPatients, continuesThePatient, type SlotState } from "./slots";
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
export function routeText(question: string, vocabulary?: ReadonlySet<string>): string {
  const name = nameIn(question, vocabulary);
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
  ["appointments", /\b(?:rendez|rdv|agenda|planning|annul\w*|desist\w*|manqu\w*|absen\w*|lapin|vient|viennent|passe|passent)\b/u],
  ["payments", /\b(?:paie\w*|regl\w*|encaiss\w*|impaye\w*|dettes?|factur\w*|montants?)\b/u],
  ["documents", /\b(?:ordonnances?|certificats?|documents?|justificatifs?|attestations?|courriers?)\b/u],
  ["consultations", /\b(?:consultations?|seances?|notes?|signature|signe\w*|clotur\w*)\b/u],
  ["finance", /\b(?:chiffre d'affaires|recettes?|benefices?|charges?|bilan|tresorerie)\b/u],
  ["patient_profile", /\b(?:tel|telephone|portable|coordonnees|adresse|naissance)\b/u],
  // « Les patients qui s'appellent Benali » looks for patients by name.
  ["patients", /\bs'appell?e(?:nt)?\b|\bau nom de\b|\bdont le nom\b/u],
];

/**
 * The part of one record a word names. Only the first that matches is weighed, and only in a question about one person:
 * « lesquels sont sans traitement » is a list, not a record.
 */
const SECTION_CUES: readonly (readonly [RouteLabel, RegExp])[] = [
  ["patient_allergies", /\ballergi\w*/u],
  ["patient_adverse", /\beffets? (?:indesirables?|secondaires?)\b|\bintolerance\b/u],
  ["patient_diagnoses", /\bdiagnostics?\b/u],
  ["patient_adherence", /\bobservance\b/u],
  ["patient_scales", /\bechelles?\b|\bscores?\b/u],
  ["patient_measurements", /\bpoids\b|\btaille\b|\btension\b|\bimc\b|\bpes(?:e|ent|ait)\b|\bmesure\w*\b|\bgrossi\w*|\bmaigri\w*/u],
  ["patient_treatments", /\btraitements?\b|\bmedicaments?\b|\bprend(?:-il|-elle)? (?:quoi|comme)\b|\bsous quoi\b|\bordonnance (?:en cours|actuelle)\b|\b(?:sur )?(?:son|sa) ordonnance\b|\bprescriptions?\b|\bposologie\b|\bdoses?\b|\bantidepresseur\b|\bneuroleptique\b|\bantipsychotique\b|\banxiolytique\b/u],
  ["patient_summary", /\bfai[st]?(?:-moi)? le point\b|\bou (?:on|en) en est\b|\bsynthese\b|\bprise en charge\b|\bce que je dois savoir\b|\bresume (?:du|de son|de sa) dossier\b/u],
];
/** Words naming a part of the record that the section cues do not hold. */
const RECORD_PART = /\b(?:ages?|ans|telephone|portable|mobile|numero|adresse|habite\w*|naissance|marie\w*|celibataire|situation|contact|urgence|identite|carte|rendez-vous|rdv|consultations?|seances?|visites?|notes?|plan|evaluation|resume\w*|dossier|paiements?|documents?|certificats?)\b/u;
const ABOUT_A_GROUP =/\bpatient(?:e)?s\b|\blesquel\w*\b|\bparmi\b|\bcombien de\b|\bqui sont\b|\bceux\b|\bcelles\b|\bqui (?:est|a|prend)\b|\bchez qui\b/u;

export interface Route { readonly label: RouteLabel; readonly p: number; readonly alt: RouteLabel }
/** What the turn knows of the people in view: a patient on screen or in focus, and whether the last read was about one patient. */
export interface RouteContext {
  readonly patient?: boolean; readonly lastWasPatient?: boolean; readonly vocabulary?: ReadonlySet<string> | undefined;
  /** The screen, and whether the last answer was a list of the practice's patients. */
  readonly page?: string | undefined; readonly lastWasList?: boolean;
}
/** « Et schizophrénie paranoïde ? » right after a count of patients, or « combien ? » on the patients screen: the practice's people, not a book. */
const oursByContext = (question: string, context: RouteContext) => {
  const t = fold(question), words = t.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (/\b(?:maudsley|stahl|dsm|livres?)\b/u.test(t)) return false;
  if (context.lastWasList && words <= 7 && /^(?:et|pas ca|non|plutot)\b/u.test(t)) return true;
  return context.page === "patients" && /\bcombien\b/u.test(t) && !/\bcombien de (?:temps|jours|semaines|mois|ans|annees|mg|milligrammes?|fois par)\b/u.test(t);
};
export async function classify(question: string, embed: Embed = vecteurRequeteSecondaireProduction, context: RouteContext = {}): Promise<Route | null> {
  const w = trained(), text = routeText(question, context.vocabulary);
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
  const section = family !== "practice" && !ABOUT_A_GROUP.test(said) ? SECTION_CUES.find(([, cue]) => cue.test(said))?.[0] : undefined;
  if (section) {
    p = p.map((v, i) => (LABELS[i] === section ? v * CUE_WEIGHT : v));
    // Between two parts of one record, the part the words name wins (« modifications de traitement » is not adverse effects).
    const top = Math.max(...p.filter((_, i) => LABELS[i]!.startsWith("patient_")));
    p = p.map((v, i) => (LABELS[i] === section ? Math.max(v, top * 1.05) : v));
    const total = p.reduce((a, b) => a + b, 0) || 1;
    p = p.map((v) => v / total);
  }
  const lift = (label: RouteLabel, floor: number) => { const i = LABELS.indexOf(label); p = p.map((v, k) => (k === i ? Math.max(v, floor) : v * (1 - floor))); };
  // A question about our own patients is read from their records: the books, the chat model and the drug catalogue know none of them.
  const ours = asksAboutOurPatients(question, context) || oursByContext(question, context);
  if (ours) {
    p = p.map((v, i) => (LABELS[i] === "book" || LABELS[i] === "general" || LABELS[i] === "app_medication" ? 0 : v));
    // About the patient in view, the part of the record the words name wins outright (« sa prise en charge »: the summary, not the practice's consultations).
    if (section && context.patient) { const top = Math.max(...p); p = p.map((v, i) => (LABELS[i] === section ? Math.max(v, top * 1.05) : v)); }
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
/** Above this the classifier alone decides (96 % precise on the gold dev turns). */
const SURE_ALONE = 0.45;

/** The words that start a question of its own: a short sentence with one of them is not a follow-up. */
const OWN_QUESTION = /\b(?:rendez|rdv|agenda|planning|patients?|patientes?|dossiers?|fiches?|consultations?|seances?|documents?|ordonnances?|certificats?|paiements?|charges?|recettes?|statistiques?|livres?|ouvre|va sur|emmene)\b/u;
const CONNECTOR = /^(?:et|mais|puis|alors|pareil|meme chose|seulement|juste|uniquement|plutot|sinon|que|sans|avec|et si|parmi (?:eux|elles|ceux|celles))\b/u;
/** « Non, je voulais dire X »: the same question about another patient. */
const CORRECTION = /^(?:non|pardon|plutot)\b|^(?:je (?:voulais|veux) dire|je parlais (?:de|d'))/u;

/** The week or month before or after the current one, when only « la suivante » / « le précédent » is said. Other periods: null. */
function nextOfSame(period: string, t: string): string | null {
  const dir = /^(?:et )?(?:la |le )?(?:suivante?|prochaine?|d'apres)\s*\??$/u.test(t) ? 1 : /^(?:et )?(?:la |le )?(?:precedente?|d'avant)\s*\??$/u.test(t) ? -1 : 0;
  const p = fold(period);
  if (!dir || !/\b(?:en cours|courante?|cette|ce|ci)\b/u.test(p)) return null;
  if (/\bsemaine\b/u.test(p)) return dir > 0 ? "la semaine prochaine" : "la semaine derniere";
  if (/\bmois\b/u.test(p)) return dir > 0 ? "le mois prochain" : "le mois dernier";
  return null;
}

/** « et demain ? », « seulement les femmes », « juste le nombre »: the previous question with only what is newly said. */
function followUp(question: string, state: SlotState, last: Plan, asOf: string): Plan | null {
  // French puts a space before « ? »: a lone mark is not a word.
  const t = fold(question), words = t.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const inView = { patient: state.pagePatient || state.focusPatient, lastWasPatient: last.intent === "patient", vocabulary: state.vocabulary };
  // In a book conversation, what does not start a subject of its own adds an aspect to the topic (« et chez l'adolescent, que préconise-t-il ? », « et on le garde combien de temps ? »):
  // a pronoun there refers to the topic, not to a patient. A new drug, a domain of the practice, a patient name or the patient in view starts something else.
  if (last.intent === "book") {
    const before = fold(last.book?.question_fr ?? "");
    const newDrug = (t.match(/[a-z]+/gu) ?? []).some((w) => isMedicationName(w) && !before.includes(w));
    const ownDomain = OWN_QUESTION.test(t.replace(/\blivres?\b/gu, " "));
    // A part of the record with a patient in view (« son adresse », « il pèse combien ») is that patient's, not the book's.
    const recordAsked = inView.patient && (RECORD_PART.test(t) || SECTION_CUES.some(([, cue]) => cue.test(t))) && /\b(?:son|sa|ses|il|elle|lui)\b/u.test(t);
    if (words > 16 || newDrug || ownDomain || recordAsked || nameIn(question, state.vocabulary) || asksAboutOurPatients(question, { ...inView, lastWasPatient: false })) return null;
    // « Et pour la catatonie ? » after the criteria of another disorder: the same aspect of a NEW disorder. The old topic would bring the first one back.
    const disorders = (s: string) => new Set((s.match(/[a-z-]+/gu) ?? []).filter((w) => w.length > 4 && (CLINICAL_STEMS.test(w) || mentionsBookTopic(w))));
    const said = disorders(t), was = disorders(before);
    const fresh = [...said].some((w) => !was.has(w));
    if (fresh && words <= 8) {
      const aspect = before.match(/\b(?:criteres?|symptomes?|duree|definition|traitement|posologie|effets? (?:indesirables|secondaires)|surveillance|bilan|evolution|prevalence|diagnostic differentiel)\b/u)?.[0];
      return { intent: "book", subject: { ref: "none" }, book: { question_fr: `${aspect ? `${aspect} ` : ""}${question}`.slice(0, 500), terms_en: [] } };
    }
    return { intent: "book", subject: { ref: "none" }, book: { question_fr: question.slice(0, 500), terms_en: [], follow_up: true } };
  }
  // « Non, je voulais dire X »: the last question, about X.
  const corrected = nameIn(question, state.vocabulary);
  // Only a short correction: « non, quel est le traitement de X ? » is a question of its own.
  if (corrected && words - corrected.split(" ").length <= 5 && CORRECTION.test(t) && last.intent !== "action" && last.intent !== "clarify") return { ...last, subject: { ref: "named", name: corrected } };
  // « Depuis quand ? » right after one patient's read: the same read again, whose answer holds it. A word naming another part of the record is a question of its own.
  if (last.intent === "patient" && inView.patient && !corrected && continuesThePatient(question) && /\?|\b(?:quand|combien|quel\w*|comment|depuis|lequel|laquelle|quoi)\b/u.test(t)
    && !/^(?:oui|non|merci|d'accord|ok|bien|parfait)\b/u.test(t) && !RECORD_PART.test(t) && !SECTION_CUES.some(([, cue]) => cue.test(t))
    // A period or a word of another domain (« et les annulations de lundi ? ») starts a question of its own.
    && !findPeriods(question, asOf).length && !DOMAIN_CUES.some(([, cue]) => cue.test(t))) return { ...last };
  if (words > 9 || last.intent === "action" || last.intent === "clarify") return null;
  // « Et la suivante ? » after « la semaine en cours »: the next one of the same unit.
  const shifted = last.period ? nextOfSame(last.period, t) : null;
  if (shifted) return { ...last, period: shifted };
  // A connector opens a follow-up; so does a short phrase that names no domain of its own.
  if (!CONNECTOR.test(t) && (words > 6 || OWN_QUESTION.test(t) || /^(?:combien|quel|quels|quelle|quelles|qui|liste|montre|donne|affiche)\b/u.test(t))) return null;
  const label: RouteLabel = last.intent === "agenda" ? "appointments" : last.intent === "patients" ? "patients" : last.intent === "consultations" ? "consultations"
    : last.intent === "documents" ? "documents" : last.intent === "finance" ? (last.finance ? "finance" : "payments") : "unclear";
  const said = label === "unclear" ? null : planFor(label, question, state, asOf);
  const name = nameIn(question, state.vocabulary);
  // The answer kind is a slot too: « combien ? », « la liste », « y en a-t-il ? ».
  const output = /\b(?:combien|le nombre|nombre)\b/u.test(t) ? "count" as const : /\by en a[- ]t[- ]il\b|\by a[- ]t[- ]il\b/u.test(t) ? "yesno" as const
    : /\b(?:lequel|laquelle)\b/u.test(t) ? "detail" as const
    : /\b(?:la liste|lesquels|lesquelles|leurs noms|les noms)\b/u.test(t) ? "list" as const : undefined;
  if (!said) return name ? { ...last, subject: { ref: "named", name } } : null;
  // A condition nobody read (« sous olanzapine », « sans traitement ») is not dropped: the question is read again on its own, where it is linked or refused.
  if (label === "patients" && said.unread.length) return null;
  const { plan } = said;
  const changed = plan.period || plan.status || plan.filters || plan.kind || plan.compare || plan.sort || plan.subject.ref !== "none" || output;
  if (!changed) return null;
  return {
    ...last,
    ...(plan.period ? { period: plan.period } : {}), ...(plan.compare ? { compare: plan.compare } : {}),
    ...(plan.status ? { status: plan.status } : {}), ...(plan.kind ? { kind: plan.kind } : {}), ...(plan.sort ? { sort: plan.sort } : {}),
    ...(plan.filters ? { filters: [...(last.filters ?? []).filter((f) => !plan.filters!.some((n) => n.field === f.field)), ...plan.filters] } : {}),
    // « Parmi eux, lesquels ne sont pas confirmés ? » after an agenda, consultations, documents or payments list: the same read, narrowed; only a patient list is replayed by ids.
    ...(plan.subject.ref !== "none" && !(plan.subject.ref === "list" && last.intent !== "patients") ? { subject: plan.subject } : {}),
    ...(output ? { output } : {}),
  };
}

export interface Routed { readonly plan: Plan; readonly sure: boolean; readonly label?: RouteLabel; readonly alt?: RouteLabel; readonly p?: number; /** Words of the question no slot read: candidates for entity linking. */ readonly unread?: readonly string[] }
/** The plan for a question, or null when the classifier cannot run (no e5 model): the caller keeps the local model. */
export async function routePlan(question: string, state: SlotState & { readonly lastPlan: Plan | null }, asOf: string, embed?: Embed): Promise<Routed | null> {
  const again = state.lastPlan ? followUp(question, state, state.lastPlan, asOf) : null;
  if (again) return { plan: again, sure: true };
  const route = await classify(question, embed, { patient: state.pagePatient || state.focusPatient, lastWasPatient: state.lastPlan?.intent === "patient", vocabulary: state.vocabulary,
    page: state.page, lastWasList: state.lastPlan?.intent === "patients" });
  if (!route) return null;
  const { plan, unread } = planFor(route.label, question, state, asOf);
  // A list whose every condition was read from the words (« combien ont une allergie connue ? ») needs no second opinion.
  const read = plan.intent === "patients" && plan.subject.ref === "none" && !!plan.filters?.length && !unread.length && route.label !== "unclear" && route.label !== "book";
  // D5 coverage arbiter: below SURE_ALONE the top reading is kept only if the runner-up does not read every word too (or reads the
  // same intent). Measured on 158 gold dev turns: « sure » 70 % → 89 % precise for about as many turns (routeur.calib.ts).
  const rival = route.p < SURE_ALONE && route.alt ? planFor(route.alt, question, state, asOf) : null;
  // A runner-up that reports no unread word by construction (a record section, an action) still opposes: measured, dropping
  // that rule falls back to 73 % precision (30 turns) against 82 % (22) — a slow right answer beats a fast wrong one.
  const unopposed = !rival || !!rival.unread.length || rival.plan.intent === plan.intent;
  return { plan, sure: read || route.p >= CONFIDENT && !unread.length && route.label !== "unclear" && unopposed, label: route.label, alt: route.alt, p: route.p, unread: unread.length || route.p >= CONFIDENT ? unread : unreadOf(question, asOf, state.vocabulary) };
}
