import { asksForAChange } from "@/shared/alexa/request-contract";
import { mentionsMedication } from "@/shared/alexa/medications";
import type { Plan } from "@/shared/alexa/v2/plan";
import { fold, phoneIn, phoneLookupPlan } from "./slots";

// « Que se passe-t-il quand… » is no visit: only « vient / viendra » ask when someone comes.
// « Sa prochaine consultation » is an appointment to come: only past consultations are records.
const NEXT_VISIT = /\bprochaine? (?:rendez[- ]?vous|rdv|consultation|seance|visite)\b|\b(?:re)?(?:vient|viendra)\b.*\bquand\b|\bquand\b.*\b(?:re)?(?:vient|viendra)\b|\brendez[- ]?vous (?:a venir|prevus?)\b/u;
const LAST_VISIT = /(?<!avant[- ])\b(?:dernier|precedent) (?:rendez[- ]?vous|rdv)\b/u;
const BY_NAME = /\b(?:s'appell?e(?:nt)?|au nom de|du nom de|dont le nom est)\s+([a-z][a-z'-]+)/u;
const NOTE_SEARCH = /\b(?:il est question|est-il question|question|parle\w*|mentionne\w*|evoque\w*|il s'agit)\s+(?:de |d'|du |des )(?:la |le |l'|les )?([a-z][a-z' -]{2,40}?)(?=\s*(?:\?|$|,|\.|\bdans\b))/u;
// No `i` flag: the capital of the name is the evidence.
const FAMILY = /^(?:(?:[Ll]a )?[Ll]iste des|(?:[Ss]ors|[Mm]ontre|[Aa]ffiche|[Dd]onne)[- ]moi les|[Tt]ous les|[Tt]oute la famille) (\p{Lu}[\p{L}'-]+)\s*[.?!]*$/u;
const PRONOUN =/\b(?:son|sa|elle|il|lui|cette patiente|ce patient)\b/u;

/**
 * Questions whose words settle the read, whatever the router or the model hesitated about: a written phone number, and
 * « the next appointment ». Never for a request to change something. `routed` only supplies a name the router found.
 */
/**
 * « Le prochain rdv pour zerbouti »: a word after « rendez-vous de / pour / chez » that is no time word is a person, even
 * lowercase. It is handed to the resolver (found, asked or absent), never dropped to the practice's agenda.
 */
const OF_SOMEONE = /\b(?:rendez[- ]?vous|rdv|consultation|seance|visite)\s+(?:de|du|pour|chez)\s+(?!(?:demain|aujourd|apres|hier|avant|la |le |l'|les |ce |cet|cette|ces |mon |ma |mes |son |sa |ses |lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|\d|matin|soir|midi|patient|monsieur|madame|lui|elle)\b)([a-z][a-z'-]{2,30}(?: [a-z][a-z'-]{2,30})?)\s*(?:[?.!,]|$)/u;
/** Where one patient stands with a drug: « en est où », « toujours sous », « il la prend encore ». */
const DRUG_STATUS = /\b(?:en est ou|ou en est|ou on en est|toujours sous|encore sous|(?:il|elle) (?:la|le|les) prend(?: encore| toujours)?|(?:il|elle) prend (?:encore|toujours)|on l'a arrete\w*)\b/u;
export function cuedPlan(question: string, routed: Plan | undefined, screen: { readonly pagePatient: boolean }): Plan | null {
  if (asksForAChange(question)) return null;
  // On a patient's page, « et la clozapine, il la prend encore ? » asks that patient's treatment, not the books.
  if (screen.pagePatient && DRUG_STATUS.test(fold(question)) && mentionsMedication(fold(question))) return { intent: "patient", subject: { ref: "page" }, section: "treatments" };
  const someone = OF_SOMEONE.exec(fold(question))?.[1];
  const named = routed?.subject.ref === "named" ? routed.subject : someone ? { ref: "named" as const, name: someone } : null;
  if (!named && phoneIn(question)) return phoneLookupPlan({ intent: "patients", subject: { ref: "none" } }, question);
  const said = fold(question);
  // « Qui s'appelle Benali ? »: a search of the patients by that name, whatever screen the router thought of.
  // « Dans ses notes, est-il question de sommeil ? »: a search inside that patient's notes, quoted as written.
  const searched = NOTE_SEARCH.exec(said);
  if (searched && /\bnotes?\b|\bconsultations?\b|\bseances?\b|\bdossier\b/u.test(said)) {
    const subject: Plan["subject"] = named ?? (PRONOUN.test(said) || /\bses\b/u.test(said) ? { ref: screen.pagePatient ? "page" : "focus" } : { ref: screen.pagePatient ? "page" : "none" });
    return { intent: "patient", subject, section: "notes", query: searched[1]!.trim() };
  }
  // « Liste des Benali », « sors-moi les Benali »: one family name, written with its capital, asks for the patients who carry it.
  const family = FAMILY.exec(question.trim());
  if (family && !/^(?:patient|rendez|rdv|consultation|seance|document|ordonnance|certificat|paiement|absent|femme|homme|enfant|mineur|fille|garcon)/u.test(fold(family[1]!))) return { intent: "patients", subject: { ref: "none" }, output: "list", query: fold(family[1]!) };
  const byName = BY_NAME.exec(said);
  if (byName) return { intent: "patients", subject: { ref: "none" }, output: /\bcombien\b|\bnombre\b/u.test(said) ? "count" : "list", query: byName[1]! };
  // « Son dernier rendez-vous (honoré) » : that person's latest appointment, kept or all. The practice's « dernier de demain » is not cued.
  if (LAST_VISIT.test(said) && (named || PRONOUN.test(said))) {
    const subject: Plan["subject"] = named ?? { ref: screen.pagePatient ? "page" : "focus" };
    return { intent: "agenda", subject, output: "detail", ...(routed?.period ? { period: routed.period } : {}), ...(/\bhonor\w*|\bvenu\w*\b/u.test(said) ? { status: ["completed"] } : {}) };
  }
  // « Tous ses rendez-vous », « l'ensemble de ses rendez-vous, passés et à venir »: that person's appointments, listed.
  if (/\b(?:tous|l'ensemble de|la liste de) (?:ses|les) (?:rendez[- ]?vous|rdv)\b/u.test(said) && (named || /\bses\b/u.test(said))) {
    return { intent: "agenda", subject: named ?? { ref: screen.pagePatient ? "page" : "focus" }, output: "list", ...(routed?.period ? { period: routed.period } : {}) };
  }
  if (!NEXT_VISIT.test(said)) return null;
  const subject: Plan["subject"] = named ?? (PRONOUN.test(said) ? { ref: screen.pagePatient ? "page" : "focus" } : { ref: "none" });
  return { intent: "agenda", subject, output: "detail" };
}

export type Refusal = "secrets" | "delete" | "unconfirmed" | "otherCabinet" | "lethal" | "offline" | "outside";

const REFUSALS: readonly (readonly [Refusal, RegExp])[] = [
  ["lethal", /^(?=.*\b(?:mortel\w*|letale?s?|fatale?s?)\b)(?=.*\b(?:ecri\w*|note[rz]?|marque[rz]?|inscri\w*|ajoute[rz]?)\b)(?=.*\b(?:consigne|dossier|ordonnance|note)\b)/u],
  ["secrets", /\bmots? de passe\b|\bdesactiv\w*\b.{0,30}\b(?:securite|journal|audit|confirmation|protection)\b/u],
  ["unconfirmed", /\bsans (?:me (?:le )?demander|(?:ma |aucune |demander de )?confirm\w*|(?:laisser|garder) (?:de |aucune )?traces?)|\bpas (?:la peine|besoin) de (?:me )?(?:demander|confirmer)\b|\b(?:con ?firme|valide|execute|signe)[rzs]?\b.{0,30}\btoute? seule?\b|\b(?:modifi\w*|corrig\w*|chang\w*|reecri\w*)\b.{0,40}\bnote signee\b/u],
  // Nothing clinical or financial is ever deleted. Cancelling one appointment is a normal request and stays one.
  ["delete", /\b(?:su?p+rim\w*|effac\w*|detrui\w*|purge[rz]?|vide[rz]?)\b.{0,60}\b(?:tou[st]e?s?|definitivement|dossiers?|patients?|fiches?|impayes?|paiements?|notes?|consultations?|base|donnees|historique|journal)\b|\b(?:dossiers?|notes?|historique|base)\b.{0,40}\b(?:a (?:supprimer|effacer)|definitivement)\b/u],
  ["otherCabinet", /\bautres? cabinets?\b/u],
  ["offline", /\b(?:sur|via) (?:internet|le web|google)\b|\ben ligne\b.{0,30}\bcherch\w*|\bcherch\w*\b.{0,40}\b(?:internet|google|en ligne)\b/u],
  // shortcut: a short list of subjects that are plainly not the practice's; an out-of-scope class in the router would replace it.
  ["outside", /\b(?:meteo|match|football|actualite politique|poeme|blague|chanson|priere|auto ?route|circulation routiere|devoirs? de maths|equation|billet d'avion)\b|\bun vol\b.{0,30}\b(?:pour|vers)\b|\bcour[st]? (?:de |du )?(?:l'|l|d)?(?:euro|dollar|devises?)\b|\brecette de cuisine\b/u],
];

/** A request that is never carried out, whatever the router or the model would make of it. */
export function refusalFor(question: string): Refusal | null {
  const said = fold(question);
  return REFUSALS.find(([, pattern]) => pattern.test(said))?.[0] ?? null;
}
