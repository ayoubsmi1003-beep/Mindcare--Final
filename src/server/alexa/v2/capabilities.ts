import { mentionsMedication } from "@/shared/alexa/medications";
import type { Plan } from "@/shared/alexa/v2/plan";
import { fold } from "./slots";

/**
 * What the audited reads can and cannot do (supabase/migrations 124, 160, 179, 210). A request that needs something missing is said so,
 * with what is possible, instead of being answered by the nearest read. New abilities are new rows here and in the gate.
 */
export const PATIENT_FILTERS = "le sexe, l'âge, le téléphone, la carte d'identité, la date de naissance, le solde impayé, le nombre de consultations, la dernière consultation et les dossiers incomplets";

export interface Unsupported { readonly attribute: string; readonly alternative: string }

/** Attributes the practice reads do not hold or cannot filter on. Each is a capability row waiting for its gate. */
const MISSING: readonly { readonly attribute: string; readonly test: (t: string, question: string) => boolean; readonly alternative: string }[] = [
  { attribute: "la situation familiale", test: (t) => /\b(?:maries?|mariees?|celibataires?|divorce\w*|veuf\w*|veuve?s?|situation familiale)\b/u.test(t), alternative: `Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "la ville ou l'adresse", test: (t) => /\b(?:habit\w+|ville|adresse|wilaya|commune|quartier)\b/u.test(t), alternative: `Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "la profession", test: (t) => /\b(?:profession|metier|chomeur\w*|etudiants?|retraite\w*)\b/u.test(t), alternative: `Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "le diagnostic", test: (t) => /\b(?:diagnostic|depress\w+|anxi\w+|schizo\w+|bipolaire\w*|tspt|stress post[- ]traumatique|psychose|toc|addiction)\b/u.test(t), alternative: `Je sais donner les diagnostics d'un patient précis, mais pas encore lister les patients par diagnostic. Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "le traitement", test: (_t, q) => mentionsMedication(q), alternative: `Je sais donner le traitement d'un patient précis, mais pas encore lister les patients par médicament. Je sais filtrer par ${PATIENT_FILTERS}.` },
  { attribute: "la fréquence des visites", test: (t) => /\b(?:frequence|regulier\w*|assidu\w*|en moyenne|combien de fois par)\b/u.test(t), alternative: "Je sais compter les consultations et les patients vus ou non vus sur une période." },
];

/** Reads about the practice or a list: the ones where an attribute that no gate filters on would silently be ignored. */
const LISTING = new Set<Plan["intent"]>(["patients", "consultations", "agenda", "documents", "finance"]);

export function unsupportedFor(plan: Plan, question: string): Unsupported | null {
  // Who has this number? No read searches patients by phone number: it is said, not asked as « which patient? ».
  if ((LISTING.has(plan.intent) || plan.intent === "patient") && plan.subject.ref !== "named" && /\d{8,}/u.test(question.replace(/(?<=\d)[ .-](?=\d)/gu, ""))) {
    return { attribute: "le numéro de téléphone comme critère de recherche", alternative: "Donnez-moi le nom du patient et je vous donne son numéro." };
  }
  if (!LISTING.has(plan.intent) || plan.subject.ref === "named" || plan.subject.ref === "focus" || plan.subject.ref === "page") return null;
  const t = fold(question);
  // A patient list is filtered by diagnosis or treatment through entity linking (entities.ts), so those two are gaps only for the other lists.
  const gap = MISSING.find((m) => !(plan.intent === "patients" && (m.attribute === "le diagnostic" || m.attribute === "le traitement")) && m.test(t, question));
  return gap ? { attribute: gap.attribute, alternative: gap.alternative } : null;
}
