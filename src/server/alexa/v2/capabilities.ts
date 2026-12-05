import { mentionsMedication } from "@/shared/alexa/medications";
import type { Plan } from "@/shared/alexa/v2/plan";
import { fold } from "./slots";

/**
 * What the audited reads can and cannot do (supabase/migrations 124, 160, 179, 210). A request that needs something missing is said so,
 * with what is possible, instead of being answered by the nearest read. New abilities are new rows here and in the gate.
 */
export const PATIENT_FILTERS = "le sexe, l'âge, le téléphone, la carte d'identité, la date de naissance, l'adresse, la situation familiale, le contact d'urgence, les allergies, le diagnostic, le médicament, le solde impayé, le nombre de consultations, la dernière consultation et les dossiers incomplets";

export interface Unsupported { readonly attribute: string; readonly alternative: string }

/** Attributes the practice reads do not hold or cannot filter on. Each is a capability row waiting for its gate. */
const MISSING: readonly { readonly attribute: string; readonly test: (t: string, question: string) => boolean; readonly alternative: string }[] = [
  // First: « allergique à la pénicilline » must never be read as « sous pénicilline ».
  { attribute: "les allergies", test: (t) => /\ballergi\w*/u.test(t), alternative: `Je sais donner les allergies d'un patient précis. Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "le contact d'urgence", test: (t) => /\bcontacts? d'urgence\b|\bpersonnes? a (?:prevenir|contacter)\b/u.test(t), alternative: `Je sais donner le contact d'urgence d'un patient précis. Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "l'absence de traitement", test: (t) => /\bsans (?:aucun )?(?:traitement|medicament)\w*|\baucun (?:traitement|medicament)\w*|\bpas (?:de|sous) (?:traitement|medicament)\w*/u.test(t), alternative: `Je sais filtrer par médicament pris, et par ${PATIENT_FILTERS}.` },
  { attribute: "l'ordre par âge", test: (t) => /\b(?:le|la) plus (?:jeune|age|agee|vieux|vieille)\b|\bpar (?:ordre d')?age\b/u.test(t), alternative: `Je sais filtrer par tranche d'âge, et par ${PATIENT_FILTERS}.` },
  { attribute: "la situation familiale", test: (t) => /\b(?:maries?|mariees?|celibataires?|divorce\w*|veuf\w*|veuve?s?|situation familiale)\b/u.test(t), alternative: `Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "la ville ou l'adresse", test: (t) => /\b(?:habit\w+|ville|adresse|wilaya|commune|quartier)\b/u.test(t), alternative: `Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "la profession", test: (t) => /\b(?:profession|metier|chomeur\w*|etudiants?|retraite\w*)\b/u.test(t), alternative: `Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "le diagnostic", test: (t) => /\b(?:diagnostic|depress\w+|anxi\w+|schizo\w+|bipolaire\w*|tspt|stress post[- ]traumatique|psychose|toc|addiction)\b/u.test(t), alternative: `Je sais lister et compter les patients par diagnostic, mais pas filtrer les rendez-vous, les consultations ou les paiements par diagnostic.` },
  { attribute: "le traitement", test: (_t, q) => mentionsMedication(q), alternative: `Je sais lister et compter les patients par médicament, mais pas filtrer les rendez-vous, les consultations ou les paiements par médicament.` },
  // The agenda, consultations and payments cannot be filtered by a missing phone; only the patient list can.
  { attribute: "l'absence de téléphone", test: (t) => /\b(?:sans|pas de|aucun) (?:telephone|numero|tel)\b/u.test(t), alternative: "Je sais lister les patients sans téléphone, et les rendez-vous de la période sans ce filtre." },
  { attribute: "la fréquence des visites", test: (t) => /\b(?:frequence|regulier\w*|assidu\w*|en moyenne|combien de fois par)\b/u.test(t), alternative: "Je sais compter les consultations et les patients vus ou non vus sur une période." },
];

/** Reads about the practice or a list: the ones where an attribute that no gate filters on would silently be ignored. */
const LISTING = new Set<Plan["intent"]>(["patients", "consultations", "agenda", "documents", "finance"]);

/** Migration 243: a patient list holds these once the words were read into its conditions; words not read stay a gap. */
const has = (plan: Plan, field: string, op?: string) => [...(plan.filters ?? []), ...(plan.anyOf ?? []).flat()].some((c) => c.field === field && (!op || c.op === op));
const PATIENT_LIST_HOLDS: Readonly<Record<string, (plan: Plan) => boolean>> = {
  "les allergies": (p) => has(p, "allergy"), "le contact d'urgence": (p) => has(p, "emergency_contact"),
  "l'absence de traitement": (p) => has(p, "medication", "missing"), "l'ordre par âge": (p) => p.sort === "age_asc" || p.sort === "age_desc",
  "l'absence de téléphone": (p) => has(p, "phone"), "la situation familiale": (p) => has(p, "marital_status"), "la ville ou l'adresse": (p) => has(p, "address"),
  // Filtered through entity linking (entities.ts).
  "le diagnostic": () => true, "le traitement": () => true,
};

/** Conditions the entity linker turns into a patient list: never declared missing before linking has had its say. */
export const LINKED_ATTRIBUTES: ReadonlySet<string> = new Set(["le diagnostic", "le traitement"]);
export function unsupportedFor(plan: Plan, question: string): Unsupported | null {
  if (!LISTING.has(plan.intent) || plan.subject.ref === "named" || plan.subject.ref === "focus" || plan.subject.ref === "page") return null;
  const t = fold(question);
  const gap = MISSING.find((m) => !(plan.intent === "patients" && PATIENT_LIST_HOLDS[m.attribute]?.(plan)) && m.test(t, question));
  return gap ? { attribute: gap.attribute, alternative: gap.alternative } : null;
}
