import type { RouteLabel } from "@/i18n/alexa-routes";
import type { ProfileField } from "../profile-answer";
import { mentionsBookTopic } from "@/shared/alexa/book-topics";
import { mentionsMedication } from "@/shared/alexa/medications";
import { unknownNameRuns } from "@/shared/alexa/patient-question";
import { CLINICAL_STEMS } from "@/shared/alexa/request-contract";
import type { Plan } from "@/shared/alexa/v2/plan";
import { resolvePeriod } from "./period";

/** What the code reads from the words once the classifier has said what kind of question it is. */
export interface SlotState {
  readonly listSize: number; readonly pagePatient: boolean; readonly focusPatient: boolean;
  /** Words the records showed are nobody's name (« j'avais mis », « tenir décidée »): they are read as words. */
  readonly vocabulary?: ReadonlySet<string> | undefined;
  /** The screen the doctor is on (« patients », « agenda »…). */
  readonly page?: string | undefined;
}
export interface Slots { readonly plan: Plan; /** Words that may carry a condition nothing read: never answered silently. */ readonly unread: readonly string[] }

export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’']/gu, "'").replace(/\s+/gu, " ").trim();

/** Every administrative field of a record, in the order a complete answer reads them. */
const PROFILE_FIELDS: readonly ProfileField[] = [
  "phone", "phone_alt", "address", "birth_date", "age", "sex", "marital_status",
  "id_document_number", "id_document_issuer", "record_number", "emergency_contact", "notes_admin", "is_active", "name",
];

/**
 * The administrative fields the words themselves name, without asking a model.
 * « Tel … » is the phone, « son numéro » is the phone, « CNI » the identity card; a complete-identity or file request reads the record.
 */
export function profileFieldsIn(question: string): ProfileField[] {
  const t = fold(question), found: ProfileField[] = [];
  const add = (...fields: ProfileField[]) => { for (const field of fields) if (!found.includes(field)) found.push(field); };
  if (/\b(?:toutes les informations|(?:informations|infos?) (?:administratives?|generales?)|donnees (?:administratives?|generales?)|renseignements administrati\w*|dossier administratif|profil)\b/u.test(t)) return [...PROFILE_FIELDS];
  if (/\burgence|personne a (?:contacter|prevenir)\b/u.test(t)) add("emergency_contact");
  if (/\bnumero (?:de|du) dossier\b|\breference (?:de|du) dossier\b/u.test(t)) add("record_number");
  if (/\b(?:nom|prenom|nom complet|identite complete)\b/u.test(t)) add("name");
  if (/\b(?:cni|cin|carte (?:nationale )?d'identite|piece d'identite|identification nationale|numero national)\b/u.test(t)
    || /\bidentite\b(?! complete)/u.test(t)) add("id_document_number");
  if (/\b(?:delivre\w*|emetteur|autorite)\b/u.test(t)) add("id_document_issuer");
  if (/\badresses?\b|\bhabit\w*\b|\bdomicile\b|\bou (?:il|elle) (?:vit|reside)\b/u.test(t)) add("address");
  if (/\b(?:mariee?s?|celibataires?|divorcee?s?|veu(?:f|ve)s?|en couple)\b/u.test(t)) add("marital_status");
  if (/\bnaissance\b/u.test(t)) add("birth_date");
  if (/\bages?\b/u.test(t)) add("age");
  if (/\bsexes?\b/u.test(t)) add("sex");
  if (/\bsituation familiale|\betat civil\b/u.test(t)) add("marital_status");
  if (/\bnotes? administrati\w*\b/u.test(t)) add("notes_admin");
  if (/\b(?:actifs?|actives?|archive\w*)\b/u.test(t)) add("is_active");
  if (/\b(?:telephones?|tels?|mobiles?|portables?)\b/u.test(t)
    || /\b(?:numeros?|nums?)\b/u.test(t) && !/\bnum(?:ero)?\s+(?:de|du|d')\s*(?:sa|son|la|le|ma|mon)?\s*(?:dossier|reference|cni|cin|carte|piece|identite|compte)/u.test(t)) {
    if (/\b(?:secondaire|autre numero|deuxieme numero)\b/u.test(t)) add("phone_alt");
    if (/\btelephones\b/u.test(t) && !/\bsecondaires?\b/u.test(t)) add("phone_alt");
    add("phone");
  }
  if (/\bcoordonnees?\b/u.test(t)) add("phone", "phone_alt", "address");
  return found;
}

/**
 * A patient read that names an administrative field is a record read, whatever section the planner guessed.
 * The planner often files « Tel … » under the case summary; answering it there would read the clinical story instead of the phone.
 */
export function patientSection(plan: Plan, question: string): Plan {
  if (plan.intent !== "patient" || plan.section === "profile") return plan;
  if (plan.section !== undefined && plan.section !== "summary") return plan;
  return profileFieldsIn(question).length ? { ...plan, section: "profile" } : plan;
}

/** A written phone number: nine digits or more, separators allowed, never a date or a record number. */
const PHONE_RUN = /\+?\d(?:[ .-]*\d){8,}/u;export function phoneIn(question: string): string | undefined {
  const found = PHONE_RUN.exec(question)?.[0]?.replace(/\D/gu, "");
  return found && found.length >= 9 ? found : spokenPhone(question);
}

const UNITS: Readonly<Record<string, number>> = { zero: 0, un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16 };
const TENS: Readonly<Record<string, number>> = { vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 };
/** « zéro six soixante-sept quarante-cinq quatre-vingt-trois trente-quatre » → 0667458334, said as the doctor reads it in pairs. */
function spokenPhone(question: string): string | undefined {
  const words = fold(question).split(/[^a-z0-9]+/u).filter(Boolean);
  let run = "", best = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    let value: number | null = TENS[w] ?? null;
    if (w === "quatre" && /^vingts?$/u.test(words[i + 1] ?? "")) { value = 80; i++; }
    if (value !== null) {
      let j = i + 1;
      if (words[j] === "et") j++;
      const unit = UNITS[words[j] ?? ""];
      // 20–60 take 1–9; 60 and 80 also take 10–19 (« soixante-dix-sept », « quatre-vingt-onze »).
      if (unit !== undefined && unit >= 1 && (unit < 10 || value === 60 || value === 80)) {
        let add = unit;
        const after = UNITS[words[j + 1] ?? ""];
        if (unit === 10 && after !== undefined && after >= 7 && after <= 9) { add += after; j++; }
        value += add; i = j;
      }
      run += String(value);
    } else if (UNITS[w] !== undefined) {
      let v = UNITS[w]!;
      const after = UNITS[words[i + 1] ?? ""];
      if (v === 10 && after !== undefined && after >= 7 && after <= 9) { v += after; i++; }
      run += String(v);
    } else if (/^\d+$/u.test(w)) run += w;
    else { if (run.length > best.length) best = run; run = ""; }
  }
  if (run.length > best.length) best = run;
  return /^0\d{8,9}$/u.test(best) ? best : undefined;
}

/**
 * A number written without a name is a reverse lookup, not a record field and not the case story:
 * the audited matcher searches the cabinet's phones and returns candidates; the doctor picks the dossier.
 */
export function phoneLookupPlan(plan: Plan, question: string): Plan {
  const phone = phoneIn(question);
  if (!phone || plan.subject.ref === "named") return plan;
  if (plan.intent === "patients") return { ...plan, output: "list", phone };
  // « 05… , qui ? » is a lookup wherever it was filed, including an application screen.
  if (plan.intent === "patient" || plan.intent === "clarify" || plan.intent === "general" || plan.intent === "app") return { intent: "patients", subject: { ref: "none" }, output: "list", phone };
  return plan;
}

/** The note areas the words themselves name; « objectif » alone can mean a goal, so it needs a note word. */
export type NoteArea = "subjective" | "objective" | "assessment" | "plan" | "amendment";

const NOTE_AREAS: readonly (readonly [NoteArea, RegExp])[] = [
  ["subjective", /\bsubjecti(?:f|fs|ve|ves)\b/u],
  ["plan", /\bconduite a tenir\b|\bce que j'avais prevu\b|\bplan (?:de (?:la |sa )?)?(?:consultation|seance|note)\b/u],
  // The word « plan » said right before the note or visit it belongs to, or with « la dernière fois ».
  ["plan", /\bplant? (?:de |d')?(?:la |sa |cette |ma )?(?:derniere |precedente )?(?:consultations?|seances?|notes?|fois)\b|\b(?:le|son|mon|du|au) plan\b.{0,30}\b(?:(?:derniere|precedente) (?:fois|seance|consultation|visite)|(?:seance|consultation|visite) (?:precedente|derniere))\b/u],
  ["amendment", /\bamendements?\b|\baddendums?\b|\bcorrections? de (?:la )?note\b/u],
  ["objective", /\bobjecti(?:f|fs|ve|ves)\b|\bobservations? cliniques?\b|\bexamen clinique\b/u],
  ["assessment", /\bevaluation\b|\bassessment\b|\bconclusion\b/u],
];

/** Which part of a note the question points at. `undefined` reads the whole note, page by page. */
export function noteAreaIn(question: string): NoteArea | undefined {
  const t = fold(question), noteWord = /\bnotes?\b|\bconsultations?\b|\bseances?\b|\bentretiens?\b|\bvisites?\b|\b(?:derniere|precedente) fois\b|\bj'ai (?:ecrit|note|mis)\b|\bavais-je (?:ecrit|note|mis|releve\w*)\b/u.test(t);
  for (const [area, test] of NOTE_AREAS) {
    if (!test.test(t)) continue;
    // « Quel est son objectif thérapeutique ? » is a goal, not the objective field.
    if ((area === "objective" || area === "assessment") && !noteWord) continue;
    return area;
  }
  return undefined;
}

/**
 * A patient read that asks for note content is answered from the audited note pages, not from a case summary.
 * The planner often files « la conduite à tenir » under history; reading it there would answer the whole story.
 */
export function notesSection(plan: Plan, question: string): Plan {
  if (plan.intent !== "patient" || plan.section === "notes") return plan;
  if (plan.section !== undefined && plan.section !== "summary" && plan.section !== "history" && plan.section !== "current") return plan;
  const area = noteAreaIn(question);
  if (!area) return plan;
  // A named part of the note (the noteAreaIn words already ask for a written note) is read from the notes.
  const strong = area === "subjective" || area === "plan" || area === "amendment" || area === "assessment" || area === "objective";
  const verbatim = /\bnotes?\b|\bmot pour mot\b|\btextuellement\b|\btexte integral\b|\bverbatim\b/u.test(fold(question));
  return strong || verbatim ? { ...plan, section: "notes" } : plan;
}

const PATIENT_LABELS: Partial<Record<RouteLabel, NonNullable<Plan["section"]>>> = {
  patient_summary: "summary", patient_treatments: "treatments", patient_medtimeline: "medication_timeline", patient_diagnoses: "diagnoses",
  patient_history: "history", patient_current: "current", patient_profile: "profile", patient_scales: "scales", patient_allergies: "allergies",
  patient_adverse: "adverse_events", patient_adherence: "adherence", patient_measurements: "measurements",
};
const APP_VIEWS: Partial<Record<RouteLabel, NonNullable<Plan["view"]>>> = {
  app_statistics: "statistics", app_reception: "reception", app_notifications: "notifications", app_messages: "internal_messages",
  app_medication: "medication_catalog", app_aftercare: "aftercare_radar", app_cabinet: "system",
};
/** Reads where one named patient, a pronoun or a list may be the subject. */
const TAKES_SUBJECT = new Set<RouteLabel>([...Object.keys(PATIENT_LABELS) as RouteLabel[], "appointments", "consultations", "documents", "payments", "action", "navigate"]);

const NUMBERS: Record<string, number> = { un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, dix_huit: 18, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, soixante_dix: 70, quatre_vingts: 80 };
const digits = (t: string) => t.replace(/\bsoixante[- ]dix\b/gu, "70").replace(/\bquatre[- ]vingts?\b/gu, "80").replace(/\bdix[- ]huit\b/gu, "18")
  .replace(/\b(deux|trois|quatre|cinq|six|sept|huit|neuf|dix|douze|quinze|vingt|trente|quarante|cinquante|soixante)\b/gu, (w) => String(NUMBERS[w]))
  // « 60 j » is days; « deux mois, enfin soixante jours »: the corrected span is the one meant.
  .replace(/\b(\d+) ?j\b/gu, "$1 jours")
  .replace(/\b(?:\d+|un|une) (?:jours?|semaines?|mois|ans?|annees?),? (?:enfin|non|pardon|plutot|je veux dire),? (\d+ (?:jours?|semaines?|mois|ans?|annees?))\b/gu, "$1");

/** The longest stretches of words the period reader understands, in the order they are said. */
export function findPeriods(text: string, asOf: string): string[] {
  const words = fold(text).replace(/[?!.,;:«»()]/gu, " ").replace(/\b(?:moi|mios|mois[sz]) (?=derniers?\b|passe\b|precedent\b|prochain\b|d'avant\b)/gu, "mois ")
    .replace(/\bce (?:matin|soir)\b|\bcet(?:te)? apres[- ]midi\b/gu, "aujourd'hui").replace(/\b(demain|hier) (?:matin|soir|apres[- ]midi)\b/gu, "$1")
    // « Du jour », « de la semaine », « du mois » with nothing after name the current one.
    .replace(/\b(?:au jour d'? ?hui|aujourd ?'? ?d?ui|au ?jourdhui)\b/gu, "aujourd'hui").replace(/\b(?:de la journee )?d'aujourd'hui\b/gu, "aujourd'hui")
    .replace(/(?<!\b(?:debut|fin|premier|1er|dernier|milieu|jour) )\b(?:du jour|de la journee)\b(?! (?:au|d'|de |du ))/gu, "aujourd'hui")
    .replace(/\bdepuis le debut de la semaine\b/gu, "cette semaine").replace(/\bdepuis le debut du mois\b/gu, "ce mois")
    .replace(/\bcet semaine\b/gu, "cette semaine").replace(/\bse (?=mois\b)/gu, "ce ").replace(/\bdepuis le (?:premier|1er) du mois\b/gu, "ce mois")
    .replace(/(?<!\b(?:debut|fin|premier|1er|dernier|milieu|jour|\d+) )\bdu mois\b(?! (?:dernier|passe|prochain|precedent|d'|de |en cours|\d))/gu, "ce mois")
    .replace(/(?<!\b(?:debut|fin|premier|1er|dernier|milieu|jour) )\bde la semaine\b(?! (?:derniere|passee|prochaine|precedente|du |de |d'|en cours|\d))/gu, "cette semaine")
    .split(" ").filter(Boolean);
  const found: string[] = [];
  for (let i = 0; i < words.length;) {
    let size = Math.min(8, words.length - i);
    while (size > 0 && !resolvePeriod(words.slice(i, i + size).join(" "), asOf)) size--;
    if (size) { found.push(words.slice(i, i + size).join(" ")); i += size; } else i++;
  }
  const said = words.join(" ");
  // « Pas revus depuis 60 jours » is a condition on the patient, read by the filters, not a window.
  let kept = NOT_SEEN.test(said) ? found.filter((p) => !p.startsWith("depuis ")) : found;
  // Beside another window « au total » asks for a sum, not for a window.
  if (kept.length > 1) kept = kept.filter((p) => p !== "au total");
  // « Depuis le début » (of the treatment, of the follow-up) is all the time there is: no window.
  kept = kept.filter((p) => p !== "depuis le debut");
  // « Jeudi … cette semaine », said apart, is one day.
  const day = kept.find((p) => /^(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/u.test(p));
  const week = kept.find((p) => /semaine/u.test(p));
  if (day && week && kept.length === 2) {
    const joined = `${day} de ${/en cours|courante/u.test(week) ? "cette semaine" : week}`;
    if (resolvePeriod(joined, asOf)) return [joined];
  }
  // A time expression read only in part would answer another window: it is handed on unread, so the doctor is asked.
  const rest = kept.reduce((text, period) => text.replace(period, "|"), said);
  if (!NOT_SEEN.test(said) && PARTLY_READ.test(rest)) return [UNREAD_PERIOD];
  if (kept.length > 1 && !COMPARES.test(said)) return [UNREAD_PERIOD];
  return kept;
}
export const UNREAD_PERIOD = "periode non comprise";
const NOT_SEEN = /\b(?:pas|plus|jamais|sans)\b.*\bdepuis\b|\bdepuis\b.*\b(?:pas|plus|jamais)\b/u;
const COMPARES = /\b(?:rapport|compar\w*|contre|versus|vs|qu'en|que)\b|\bou (?:en|le|la)\b/u;
const WHEN_WORD = "(?:\\||\\d+|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|semaines?|mois|jours?|annee)";
/** A limit word next to a time word (or to a window already read, « | ») that no reading took. */
const PARTLY_READ = new RegExp(`\\b(?:depuis|entre|jusqu'?a?u?|d'ici|a partir d[eu']?|sauf|hors|fin|debut|mi|avant|apres|semaine du|premiere? semaine de|derniere semaine de)[ -](?:(?:le |la |l'|les |de |d')?)${WHEN_WORD}|\\| en (?:huit|quinze)\\b|\\bdans \\d+ (?:jours?|semaines?|mois)`, "u");
/**
 * A time word left over means a period was said that nothing read. « Avant que je commence », « l'avant-dernière » and
 * « avant sa dernière visite » are not a window: the last two name one visit (visitAsked).
 */
const TIME_LEFT = /\bavant\b(?![- ](?:derni|que\b|qu'|de\b|d'|(?:sa|son|la|le) (?:derni|precedent)))|\b(?:entre|jusqu\w*|week[- ]?end|trimestre|semestre|quinzaine|fin|matinee|vacances|ramadan|aid)\b|\bdebut\b(?!\s*(?:[?!.,]|$))(?<!\bdepuis le debut)/u;

const ORDINALS = ["premier", "deuxieme", "troisieme", "quatrieme", "cinquieme", "sixieme", "septieme", "huitieme", "neuvieme", "dixieme"];
function ordinalOf(t: string): number | null {
  const found = /\b(?:le|la|du|au|numero) (premiere|premier|seconde|second|\w+ieme|derniere|dernier|\d{1,2} ?(?:e|eme|er))\b(?! (?:\w+ )?(?:consultation|seance|visite|semaine|mois|annee|ordonnance|certificat|rendez|fois|document|paiement|score|bilan|an\b|trimestre|jour|entretien|compte))/u.exec(t);
  if (!found) return null;
  const word = found[1]!;
  if (word.startsWith("dern")) return -1;
  if (word.startsWith("premi")) return 1;
  if (word.startsWith("second")) return 2;
  const index = ORDINALS.indexOf(word);
  return index >= 0 ? index + 1 : Number.parseInt(word, 10) || null;
}

const NOT_NAMES = /^(?:alexa|bonjour|salut|merci|monsieur|madame|mademoiselle|mme|mlle|mr|dr|docteur|patient|patiente|dossier|tel|tél|num|numero|numéro|portable|veuillez|jusqu'\p{L}+)$/iu;
/** The capital that opens a sentence on a participle or a noun (« Délivrés », « Prescription ») is the sentence's own, not a surname. */
const OPENING_WORD = /(?:é|ée|és|ées|ions?)$/iu;
/** The words that bring in a person: « le dossier de X », « sur X », « pour X ». */
const BEFORE_A_PERSON = /^(?:de|du|d|pour|chez|sur|a|avec|par|appelle|mme|mr|m|monsieur|madame)$/u;
/** « Ahmed Al Abbasi », « Mohamed Ben Ali »: a short particle inside a name joins its two halves. */
const PARTICLE = /^(?:al|el|ben|bel|bou|ait|ou|ould|ibn|abou|abd|bin)$/u;
function joinedRuns(question: string) {
  const runs = unknownNameRuns(question);
  const joined: typeof runs = [];
  const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  for (const run of runs) {
    const prev = joined.at(-1);
    // Joined only when the particle stands right between the two halves in the sentence.
    const between = prev && PARTICLE.test(run.before) ? new RegExp(`${escape(prev.words.at(-1)!)}\\s+(\\S+)\\s+${escape(run.words[0]!)}`, "u").exec(question)?.[1] : undefined;
    if (prev && between && PARTICLE.test(fold(between))) joined[joined.length - 1] = { ...prev, words: [...prev.words, between, ...run.words], upper: prev.upper || run.upper };
    else joined.push(run);
  }
  return joined;
}

export function nameIn(question: string, vocabulary?: ReadonlySet<string>): string | undefined {
  const first = question.trim().split(/[\s,;:?!.]+/u)[0];
  const runs = joinedRuns(question)
    .map((run) => ({ ...run, words: run.words.filter((w) => !NOT_NAMES.test(w) && !(w === first && OPENING_WORD.test(w)) && !vocabulary?.has(fold(w))) }))
    .filter((run) => run.words.length && (run.words.length >= 2 || run.upper));
  // A lone capital that opens a longer sentence (« Jeudi… », « Renouvellements… ») is the sentence's own capital, not a surname; a real surname is linked by the data (entities.ts).
  const lone = runs.length === 1 && runs[0]!.words.length === 1 && runs[0]!.words[0] === first && question.trim().split(/\s+/u).length >= 3;
  if (lone) return undefined;
  // The fullest name in the sentence, and among equals the one a person-word or a capital inside the sentence brings in (« Brief express sur … »: the opening capital proves nothing).
  const inner = (run: (typeof runs)[number]) => run.upper && run.words.some((w, i) => /^\p{Lu}/u.test(w) && !(i === 0 && w === first));
  const rank = (run: (typeof runs)[number]) => run.words.length * 2 + (BEFORE_A_PERSON.test(run.before) || inner(run) ? 1 : 0);
  return [...runs].sort((a, b) => rank(b) - rank(a))[0]?.words.join(" ");
}

/**
 * Words that point at one person already in view (the patient on screen, or the one just discussed), never at a book's patient:
 * « il prend », « à lui », « ma patiente », « son traitement ». A possessive next to a drug or a disorder (« sa demi-vie ») is the book's.
 */
const AT_THE_PERSON = /\b(?:il|elle) (?:prend|prenait|est sous|etait sous)\b|\b(?:a|chez|pour) (?:lui|elle)\b|\b(?:mon|ma) patiente?\b|\b(?:ce|cette) (?:patiente?|monsieur|dame)\b|\b(?:son|sa|ses) (?:antidepresseurs?|anxiolytiques?|antipsychotiques?|neuroleptiques?|traitements?|medicaments?|ordonnances?)\b/u;
// The participle alone: « a-t-elle » is rewritten by the typo reader before this test runs.
const TREATMENT_CHANGE = /\b(?:change|bouge|modifiee?s?|evolue|augmentee?|diminuee?|baissee?)\b|\bmodifications?\b|\bchangements?\b|\bhistorique\b|\bchronologie\b|\bretrace\w*/u;
const TREATMENT_WORD = /\b(?:traitements?|doses?|posologies?|prescriptions?|medicaments?|antidepresseur|anxiolytique|antipsychotique|neuroleptique|ordonnances?)\b/u;
const HIS_RECORD = /\b(?:il|elle) (?:a|avait|est|etait|habite|vient|consulte|tolere|supporte)\b|\b(?:son|sa|ses) (?:traitements?|doses?|posologies?|diagnostics?|allergies?|ordonnances?|medicaments?|poids|tension|dossier|observance|suivi|antidepresseur|anxiolytique|antipsychotique|neuroleptique|bilans?|notes?|consultations?|seances?|rendez-vous|rdv|prise en charge)\b/u;
export function asksAboutThePatient(question: string): boolean {
  const t = fold(question);
  return AT_THE_PERSON.test(t) || HIS_RECORD.test(t) && !mentionsMedication(t) && !mentionsBookTopic(question) && !CLINICAL_STEMS.test(t);
}

/** A short question right after a read of one patient, naming no drug and no disorder (« Et la posologie ? »), goes on about that patient. */
export function continuesThePatient(question: string): boolean {
  const t = fold(question);
  return t.split(" ").filter((w) => /[a-z0-9]/u.test(w)).length <= 5 && !mentionsMedication(t) && !mentionsBookTopic(question) && !CLINICAL_STEMS.test(t)
    && !/\b(?:livres?|references?|sources?|criteres?|definition|en general|habituellement|recommand\w*)\b/u.test(t);
}

/** The kind of document the words name, and no other: « certificats » or « documents » alone name none. */
export function documentKindIn(t: string) {
  return /ordonnances?|prescriptions?/u.test(t) ? "ordonnance" as const : /bonne sante/u.test(t) ? "bonne_sante_mentale" as const
    : /suivi medical/u.test(t) ? "suivi_medical" as const : /certificats? medic/u.test(t) ? "certificat_medical" as const : /justificat\w*/u.test(t) ? "justification" as const : undefined;
}

function subjectOf(t: string, question: string, label: RouteLabel, state: SlotState): Plan["subject"] {
  const ordinal = state.listSize ? ordinalOf(t) : null;
  if (ordinal !== null) return { ref: "listItem", ordinal };
  if (/\bparmi (?:eux|elles|ceux|celles|ces)\b|\bd'entre (?:eux|elles)\b|\bceux[- ]la\b|\bde (?:cette|la) liste\b|\bde ces (?:patient\w*|personnes?|filles?|garcons?|hommes?|femmes?|dames?)\b/u.test(t)) {
    // « Le Mohamed parmi eux, quel âge ? »: one record, picked from the list by the name said.
    const among = label in PATIENT_LABELS ? nameIn(question.replace(/\b(?:parmi|d'entre|de)\s+(?:eux|elles|ceux|celles|ces|cette|la)\b/giu, " "), state.vocabulary) : null;
    return among ? { ref: "list", name: among } : { ref: "list" };
  }
  if (!TAKES_SUBJECT.has(label)) return { ref: "none" };
  const name = nameIn(question, state.vocabulary);
  if (name) return { ref: "named", name };
  // On a patient's screen, one past or next event with no name is theirs, not the practice's.
  if (state.pagePatient && /\b(?:derniere?|precedente?|prochaine?|premiere?) (?:consultation|seance|visite|rendez[- ]vous|rdv)\b/u.test(t) && !/\b(?:patient(?:e)?s|cabinet|journee|aujourd'hui)\b/u.test(t)) return { ref: "page" };
  if (/\bce(?:tte)? (?:patiente?|dossier|monsieur|dame|personne|fiche)\b/u.test(t)) return { ref: "page" };
  // On a patient's screen, « combien de séances depuis janvier » counts theirs; the practice's are asked as such (« au cabinet », « en tout »).
  if (state.pagePatient && label === "consultations" && !/\b(?:cabinet|patient(?:e)?s|tous|toutes|en tout|journee|aujourd'hui|hier|demain|ouvertes?|en cours|non signe\w*|a signer|signees?)\b/u.test(t)) return { ref: "page" };
  // « Revenons à ma patiente », « retour à lui »: the patient on screen.
  if (state.pagePatient && /\b(?:mon|ma) patiente?\b|\b(?:revenons|retour|revenir) a (?:lui|elle|mon|ma)\b/u.test(t)) return { ref: "page" };
  // « y a-t-il », « est-il prévu », « il me manque » speak of nobody.
  const spoken = t.replace(/\bil y a\b|\by(?: en)? a[- ]t[- ]il\b|\best[- ]ce\b|\bs'il (?:te|vous) plait\b|\b(?:reste|faut)[- ]t?[- ]?il\b|\bil (?:me |nous |vous )?(?:manque|reste|faut)\b/gu, " ");
  if (/\b(?:il|elle|son|sa|ses|lui)\b|\ble patient\b|\bla patiente\b/u.test(spoken) && (state.focusPatient || state.pagePatient || label in PATIENT_LABELS)) return { ref: "focus" };
  // With nobody in view, « lui », « son rendez-vous », « il vient quand » still speak of one person: the validator asks who, never the whole agenda.
  if (/\b(?:lui|son|sa|ses)\b|\b(?:il|elle) (?:a|vient|viendra|revient|est venue?)\b/u.test(spoken)) return { ref: "focus" };
  return { ref: "none" };
}

type Condition = NonNullable<Plan["filters"]>[number];
const missing = (field: Condition["field"]): Condition => ({ field, op: "missing", value: null });
function patientFilters(t: string): { filters: Condition[]; rest: string; sort?: "outstanding_desc" | "age_asc" | "age_desc"; population?: "archived" | "all" } {
  let rest = digits(t);
  const filters: Condition[] = [];
  const take = (pattern: RegExp, make: (m: RegExpExecArray) => void) => {
    const m = pattern.exec(rest);
    if (m) { make(m); rest = rest.replace(m[0], " "); }
  };
  const women = /\b(?:femmes?|dames?|patientes|filles?)\b/u.test(rest), men = /\b(?:hommes?|messieurs|garcons?)\b/u.test(rest);
  if (women !== men) filters.push({ field: "sex", op: "eq", value: women ? "F" : "M" });
  rest = rest.replace(/\b(?:femmes?|dames?|patientes|hommes?|messieurs|filles?|garcons?)\b/gu, " ");
  const age = (op: Condition["op"], value: string) => filters.push({ field: "age", op, value: Number(value) });
  // Before any age: « pas vus depuis plus de 2 ans » is a time since the last visit, never an age over 2.
  take(/\b(?:(?:pas|plus)(?: ete)? (?:re)?(?:vus?|vues?|venus?|consultes?)|sans (?:aucune )?(?:consultation|seance|visite)s?) depuis (?:plus (?:de |d'))?(\d{1,3}|un) (mois|ans?|annees?|jours?)\b/u, (m) => {
    const n = m[1] === "un" ? 1 : Number(m[1]);
    if (m[2]!.startsWith("jour")) { filters.push({ field: "no_completed_days", op: "eq", value: n }); return; }
    filters.push({ field: "no_completed_months", op: "eq", value: m[2] === "mois" ? n : n * 12 });
  });
  take(/\bentre (\d{1,3}) et (\d{1,3}) ans\b/u, (m) => { age("gte", m[1]!); age("lte", m[2]!); });
  take(/\b(?:de )?plus de (\d{1,3}) ans\b|\bau[- ]dessus de (\d{1,3}) ans\b/u, (m) => age("gt", m[1] ?? m[2]!));
  take(/\b(?:de )?moins de (\d{1,3}) ans\b|\ben dessous de (\d{1,3}) ans\b/u, (m) => age("lt", m[1] ?? m[2]!));
  take(/\b(?:au moins|a partir de) (\d{1,3}) ans\b|\b(\d{1,3}) ans (?:ou|et) plus\b/u, (m) => age("gte", m[1] ?? m[2]!));
  take(/\b(?:enfants?|mineurs?)\b/u, () => age("lt", "18"));
  take(/\badultes?\b/u, () => age("gte", "18"));
  const without = "(?:sans|pas de|pas d'|aucune?|manque\\w*|depourvu\\w* d[e']|n'ont pas (?:de |d'|laisse (?:de )?)|n'a pas (?:de |d')|absence de|absence d'|faute de|faute d'|a defaut de|a defaut d')\\s*(?:\\w+ )?";
  take(new RegExp(`${without}(?:numero(?: de telephone)?|telephone|portable)\\b`, "u"), () => filters.push(missing("phone")));
  // « Qu'on ne peut pas appeler (faute de numéro) »: the same missing phone, said by its consequence.
  take(/\b(?:qu'on |que l'on |que je )?ne (?:peu[tx]|pouvons|pouvez) pas (?:les? |l'|la )?(?:appeler|joindre|contacter)(?: par telephone)?\b/u, () => { if (!filters.some((f) => f.field === "phone")) filters.push(missing("phone")); });
  take(new RegExp(`${without}(?:carte(?: nationale)?(?: d'identite)?|piece d'identite|cni)\\b`, "u"), () => filters.push(missing("identity_card")));
  take(new RegExp(`${without}(?:date de naissance|age (?:renseigne|connu))\\b|\\bage inconnu\\b`, "u"), () => filters.push(missing("birth_date")));
  take(new RegExp(`${without}sexe\\b|\\bsexe (?:n'est[- ](?:il |elle )?pas|non|pas|inconnu|manquant)\\w*(?: renseigne\\w*)?|\\b(?:n'a|n'ont) pas (?:le |de )?sexe(?: renseigne\\w*)?`, "u"), () => filters.push(missing("sex")));
  take(/\b(?:fiches?|dossiers?) (?:administrati\w+ )?incomplete?s?\b/u, () => filters.push({ field: "administrative_incomplete", op: "eq", value: true }));
  // Migration 243. « Allergique à la pénicilline » is an allergy, never a treatment: read before any drug is linked.
  take(/\ballergiques? (?:a|au|aux) (?:la |l'|le |les )?([a-z][a-z' -]{1,40}?)(?=\s*(?:\?|$|,|\bet\b|\bqui\b))/u, (m) => filters.push({ field: "allergy", op: "eq", value: m[1]!.trim() }));
  take(/\b(?:ont |a )?(?:une |des )?allergies?(?: (?:connues?|enregistrees?|notees?|renseignees?))?\b|\ballergiques?\b/u, () => filters.push({ field: "allergy", op: "present", value: null }));
  take(new RegExp(`${without}(?:contact d'urgence|personne a (?:prevenir|contacter))\\b|\\bil (?:me )?manque (?:un |le )?contact d'urgence\\b`, "u"), () => filters.push(missing("emergency_contact")));
  take(new RegExp(`${without}adresses?\\b|\\badresse (?:manquante|non renseignee|inconnue)\\b`, "u"), () => filters.push(missing("address")));
  take(new RegExp(`${without}situation (?:familiale|matrimoniale)\\b`, "u"), () => filters.push(missing("marital_status")));
  take(/\b(?:habit\w+|demeur\w+|resid\w+) (?:a|au|aux|en|sur) ([a-z][a-z' -]{1,40}?)(?=\s*(?:\?|$|,))/u, (m) => filters.push({ field: "address", op: "contains", value: m[1]!.trim() }));
  const marital: Record<string, string> = { marie: "marie", mariee: "marie", maries: "marie", mariees: "marie", celibataire: "celibataire", celibataires: "celibataire",
    divorce: "divorce", divorcee: "divorce", divorces: "divorce", divorcees: "divorce", veuf: "veuf", veuve: "veuf", veufs: "veuf", veuves: "veuf" };
  // « Marie » is also a first name: not a marital status in a search by name.
  if (!/\bs'appell|\bnomm|\bau nom de\b|\bdont le nom\b/u.test(rest)) take(/\b(mariee?s?|celibataires?|divorcee?s?|veu(?:f|ve)s?)\b/u, (m) => filters.push({ field: "marital_status", op: "eq", value: marital[m[1]!]! }));
  take(new RegExp(`(?:${without}|\\bsans (?:aucun )?)(?:traitements?|medicaments?)(?: (?:actifs?|en cours))?\\b`, "u"), () => filters.push(missing("medication")));
  // Migration 247. « Sous traitement », « qui ont un traitement en cours »: any active treatment — a named drug is linked instead.
  take(/\b(?:sous traitement|(?:qui )?(?:ont|a|avec) un traitement(?: actif| en cours)?|traites? actuellement|en cours de traitement)\b(?! (?:par|a base|au|a la|de|d'))/u, () => filters.push({ field: "medication", op: "present", value: null }));
  let sortAge: "age_asc" | "age_desc" | undefined;
  take(/\b(?:le|la|les) plus (?:jeunes?)\b/u, () => { sortAge = "age_asc"; });
  take(/\b(?:le|la|les) plus (?:ages?|agees?|vieux|vieilles?)\b/u, () => { sortAge = "age_desc"; });
  let sort: "outstanding_desc" | "age_asc" | "age_desc" | undefined = sortAge;
  take(/\b(?:nous )?(?:doivent|doit)(?: (?:encore )?de l'argent)?\b|\bimpayes?\b|\bdettes?\b|\bsoldes? (?:impaye|restant|du)\w*\b|\b(?:n'ont|n'a) pas (?:encore )?(?:paye|regle)\b/u, () => {
    filters.push({ field: "outstanding_balance", op: "gt", value: 0 }); sort = "outstanding_desc";
  });
  take(/\bjamais (?:\w+ )?(?:vus?|consultes?|venus?|revenus?)\b/u, () => filters.push({ field: "completed_consultations", op: "eq", value: 0 }));
  let population: "archived" | "all" | undefined;
  take(/\barchives?\b|\barchivees?\b/u, () => { population = "archived"; });
  return { filters, rest, ...(sort ? { sort } : {}), ...(population ? { population } : {}) };
}

/** Words a patient list may contain without adding a condition. */
const PLAIN = new Set(("pour a ai au aux avec avons avez as ce ces cet cette ceux celles c chez combien d dans de des donne donnez dis dit dites dossier dossiers du effectif elle elles en entre est et eux fais faire faut fiche fiches grand il ils j je l la le les leur leurs liste listes lister lesquels lesquelles lequel laquelle m mes moi mon montre montrez nombre nos notre nous on ont ou par parmi patient patients patiente patientele malade malades personne personnes gens peux peut pouvez affiche afficher sors sortir quel quelle quels quelles qu que qui s sa se ses si son sont suivi suivis suivie suivies sur t te toi total tous tout toute toutes un une vous voir veux voudrais y ans an age ages plus moins gros grands abord aussi encore actuellement maintenant cabinet alexa plait stp svp il-y-a vu vus vue venu venus consulte consultes recu recus nouveau nouveaux nouvelles nouvelle cree crees ajoute ajoutes inscrit inscrits depuis pendant durant ce-mois mois semaine annee jour jours aujourd'hui actifs actif enregistre enregistres numero telephone parmi d'abord merci bonjour je-voudrais savoir recherche cherche trouve retrouve donc alors fait faites").split(" "));

const KNOWN_EXTRA = new Set("ma quoi figure figurent vient viennent programme lui elle compteur creneau creneaux pris desistement desistements rendez vous rdv agenda planning calendrier consultation consultations seance seances visite visites document documents ordonnance ordonnances certificat certificats justificatif justificatifs attestation attestations paiement paiements encaissement encaissements encaisse encaisses regle regles paye payes impaye impayes charge charges depense depenses recette recettes chiffre affaires facture factures montant montants somme tarif prix brouillon brouillons emis emises delivre delivres delivree delivrees annule annules annulee annulees manque manques manquee absent absents absente presente presentes confirme confirmes confirmee arrive arrives demande demandes termine termines terminee honore honores ouverte ouvertes ouvert cours cloture clotures cloturee signe signes signee signature signatures note notes aujourd hui demain hier apres avant prochain prochaine prochains dernier derniere derniers premier premiere semaine semaines mois annee ans jour jours matin soir midi heure heures liste lister montre montrer donne donner dis dites affiche afficher voir quel quelle quels quelles quand comment ou ni car mais donc puis ensuite deja encore deux trois quatre cinq six sept huit neuf dix entre depuis jusqu pendant durant vers chez avec sans sous sur dans par pour selon tout tous toute toutes autre autres meme memes aussi seulement juste uniquement plutot sinon ca cela ceci celui celle ceux celles ici voila voici svp stp plait merci bonjour salut alexa docteur veuillez pouvez peux peut pourriez pourrais voudrais souhaite souhaiterais besoin savoir indiquer communiquer preciser trouver retrouver chercher recherche regarde regarder verifie verifier compte compter calcule calculer total totale nombre combien quantite active actives".split(" "));
const known = (w: string) => PLAIN.has(w) || KNOWN_EXTRA.has(w) || [w.replace(/(?:es|e|s|x)$/u, ""), w.replace(/(?:ees|ee|es|e|s)$/u, "")].some((stem) => stem.length > 2 && (PLAIN.has(stem) || KNOWN_EXTRA.has(stem)));
function unreadWords(rest: string, periods: readonly string[], name?: string): string[] {
  let left = ` ${rest} `;
  for (const period of periods) left = left.replace(period, " ");
  const spoken = new Set(fold(name ?? "").split(" "));
  return left.split(/[^a-z0-9']+/u).map((w) => w.replace(/^(?:l|d|j|qu|s|n|c|m|t)'/u, ""))
    .filter((w) => w.length > 1 && !known(w) && !spoken.has(w));
}

/** The practice's own words, which a typed question often misspells (« conbien de dosier san numéro »). */
const DOMAIN_WORDS = ["combien", "patient", "patients", "patiente", "patientes", "telephone", "numero", "traitement", "traitements", "actuel", "actuelle",
  "consultation", "consultations", "seance", "seances", "ordonnance", "diagnostic", "allergie", "allergies", "derniere", "prochaine", "dossier",
  "identite", "medicament", "medicaments", "rendez-vous"];
// Words read as they are, never « corrected » into a near practice word (« allergiques » is not « allergies »).
const DOMAIN = new Set([...DOMAIN_WORDS, "allergique", "allergiques", "allergiquement", "vus", "revus", "vues", "revues"]);
/** Edit distance with swapped neighbours counted once (« conslutation »), stopped early past `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}
/**
 * A misspelt practice word is read as the word: one letter off (two for long words). Capitalised words are left alone (a surname is
 * never corrected), and so is every word the readers already know. « San » before a noun is « sans ».
 */
/** A doctor's shorthand, said or typed, read as the word (data, not rules). */
const SHORTHAND: Readonly<Record<string, string>> = {
  ttt: "traitement", tt: "traitement", trt: "traitement", ttts: "traitements", diag: "diagnostic", diags: "diagnostics", dg: "diagnostic",
  consult: "consultation", consults: "consultations", cs: "consultation", atcd: "antécédents", atcds: "antécédents", nb: "nombre", qqch: "quelque chose",
  qqn: "quelqu'un", tél: "téléphone", ordo: "ordonnance", ordos: "ordonnances", péni: "pénicilline", peni: "pénicilline",
  rdvs: "rendez-vous", aujd: "aujourd'hui", auj: "aujourd'hui", dem: "demain", sem: "semaine", ados: "adolescents", ado: "adolescent",
};
const TITLE = /\b(mr|m\.|mme|mlle|monsieur|madame|mademoiselle)\s+(?!(?:le|la|les|de|du|des|qui|que|votre|son|sa)\b)([a-zà-ÿ][\p{L}'-]+)/giu;
export function correctTypos(question: string): string {
  const expanded = question
    .replace(/[\p{L}.]+/gu, (raw) => SHORTHAND[raw.toLowerCase()] ?? raw)
    // « la semaine pro », « le mois pro »: the next one.
    .replace(/\b(semaine|année|annee) pro\b/giu, "$1 prochaine").replace(/\b(mois|trimestre) pro\b/giu, "$1 prochain")
    // « mr larbi », « mme rachdi »: the word after a title is a name, written with its capital.
    .replace(TITLE, (_, title: string, name: string) => `${title} ${name.charAt(0).toUpperCase()}${name.slice(1)}`);
  return correctWords(expanded);
}
function correctWords(question: string): string {
  return question.replace(/[\p{L}-]+/gu, (raw) => {
    const w = fold(raw);
    if (/^\p{Lu}/u.test(raw) || w.length < 4 || DOMAIN.has(w) || known(w)) return raw;
    const max = w.length >= 8 ? 2 : 1;
    // A longer word built on the practice word (« allergique », « patienter ») is another word, not a typo.
    const best = DOMAIN_WORDS.filter((d) => !(w.length > d.length && w.startsWith(d.slice(0, -1))))
      .map((d) => [d, distance(w, d, max)] as const).filter(([, n]) => n <= max).sort((a, b) => a[1] - b[1]);
    return best.length && (best.length === 1 || best[0]![1] < best[1]![1]) ? best[0]![0] : raw;
  }).replace(/\bsan\b(?= (?:telephone|numero|carte|piece|traitement|rendez-vous|dossier)\b)/gu, "sans");
}

/** The words of a question that none of the readers understood, whatever the route. */
export const unreadOf = (question: string, asOf: string, vocabulary?: ReadonlySet<string>): string[] => unreadWords(fold(question), findPeriods(question, asOf), nameIn(question, vocabulary));

/** A question about the practice's people rather than one record. */
const GROUP_QUESTION = /\bcombien de (?:patient\w*|personnes?|dossiers?|gens|malades)\b|\b(?:qui|lesquel\w*) (?:est|sont|a|ont|n'a|n'ont|manque)\b|\bchez qui\b|\bquel(?:le)?s (?:patient\w*|dossiers?|personnes?)\b|\bla liste des\b/u;

/**
 * Which one visit the words name, counted from the most recent completed one (1 = the last), or « first » for the very first.
 * « La séance précédente », said during a consultation, is the last completed one. Null when no single visit is named.
 */
export function visitAsked(question: string): number | "first" | null {
  const t = digits(fold(question));
  const VISIT = "(?:consultations?|seances?|visites?|fois|entretiens?|venues?|passages?|rendez-vous honores?|notes?)";
  if (new RegExp(`\\b(?:toute )?premiere ${VISIT}|\\bpremiere fois\\b|\\bdebut du suivi\\b`, "u").test(t)) return "first";
  if (/\bavant[- ]derni\w+\b|\bavant (?:sa|son|la|le) (?:derniere?|plus recente?)\b|\bjuste avant\b.{0,20}\bderni\w+\b/u.test(t)) return 2;
  const back = new RegExp(`\\b(\\d{1,2}|deuxieme|troisieme|quatrieme|cinquieme)(?:e|eme)? ${VISIT}? ?(?:en (?:remontant|partant)|avant la derniere|depuis la (?:plus recente|derniere))`, "u").exec(t);
  if (back) { const n = /^\d+$/u.test(back[1]!) ? Number(back[1]) : ORDINALS.indexOf(back[1]!) + 1; return n >= 1 && n <= 50 ? n : null; }
  if (new RegExp(`\\b(?:derniere?|precedente?|plus recente?) ${VISIT}|\\b${VISIT} (?:precedente?|plus recente?)\\b|\\bderniere fois\\b|\\bdernier (?:entretien|passage|rendez-vous honore)\\b`, "u").test(t)) return 1;
  return null;
}

/** The money view the words ask for; « overview » when they name none. */
export const financeModeIn = (t: string) => /repartition|composition|categor/u.test(t) ? "composition" as const : /\bcharges?\b|\bdepenses?\b|\bloyer\b|\bfrais\b/u.test(t) ? "charges" as const
        : /evolution|tendance/u.test(t) ? "evolution" as const : /calendrier/u.test(t) ? "calendar" as const : /surveiller|attention/u.test(t) ? "attention" as const : "overview" as const;

/** A patient list with no condition at all, when words were not read, would answer « everyone » to a narrower question. */
export function unreadByFullList(plan: Plan, question: string, state: SlotState, asOf: string): readonly string[] {
  if (plan.intent !== "patients" || plan.subject.ref !== "none" || plan.filters?.length || plan.anyOf?.length || plan.query || plan.phone) return [];
  return planFor("patients", question, state, asOf).unread;
}

/** An order to change something (« décale-le ») said inside a sentence: no read may answer it. */
export const asksChangeIn = (question: string) =>
  /\b(?:decale[zr]?|deplace[zr]?|reporte[zr]?|annule[zr]?|marque[zr]?|note[zr]?)-(?:le|la|les|lui)\b|\bmets?(?:[ -](?:le|la))? absente?\b/u.test(fold(question));

/** Numbers said but carried by nothing that was linked: a condition nobody read. */
export const numbersLeftOut = (unread: readonly string[], labels: readonly string[]) =>
  unread.filter((w) => /\d/u.test(w) && !fold(labels.join(" ")).includes(w));

/** « C'est pour qui ? » after a record answer is about that record: the general chat model, which knows none of it, would invent. */
export const asksAboutTheLast = (plan: Plan, last: Plan | null | undefined, question: string) =>
  plan.intent === "general" && !!last && /^(?:patients|patient|agenda|consultations|documents|finance)$/u.test(last.intent)
  && fold(question).split(" ").length <= 8 && /\b(?:qui|quand|combien|lequel|laquelle|date|il|elle|ils|elles|eux|celui|celle)\b/u.test(fold(question));

/**
 * A question about the cabinet's own people, whatever medical words it holds: its answer is in their records, never in a book.
 * « Chez les patients âgés » and « chez un patient » are the book's patients, not ours.
 */
const OUR_PEOPLE = /\b(?:mes|nos) (?:episodes?|troubles?|stress|schizophren\w*|bipolaires?|depressi\w*|patient\w*)\b|\b(?:ma|notre) patientele\b|\bj'(?:en )?ai\b|\bon en a\b|\bchez quelqu'un\b|\bparmi\b|\bd'entre (?:eux|elles)\b|\blesquel(?:le)?s\b|\bpas (?:re)?vus?\b|\bsans consultation\b|\bretenu(?:e)? (?:pour|chez)\b|\bqui (?:trouve-t-on|est sous|sont sous|prend)\b|\btraitements? (?:actifs?|en cours)\b|\ben cours comme traitement\b|\bsans traitement actif\b|\baucun traitement en cours?\b|\bdans la base\b|\bsertraline active\b|\bbipolaires? (?:qui|sans)\b/u;
/** « Patients » counts as ours only in a sentence that asks for people (« combien de patients… », « quels patients… »); « retient-elle les patients » is the book's. */
const PATIENTS_WORD = /(?<!chez (?:le |la |les |un |une |des )?)\bpatient(?:e)?s\b(?! (?:ages?|agees?))/u;
const ASKS_FOR_PEOPLE = /\b(?:combien|quels|quelles|lesquel\w*|qui|liste\w*|nombre|montre\w*|affiche\w*|donne-moi|cite)\b/u;
export const asksAboutOurPatients = (question: string, context?: { readonly patient?: boolean; readonly lastWasPatient?: boolean; readonly vocabulary?: ReadonlySet<string> | undefined }) => {
  const t = fold(question);
  if (/\b(?:maudsley|stahl|dsm)\b/u.test(t)) return false;
  // With one patient in view, words pointing at that person are about their record, never a book (« il prend quoi comme traitement ? »).
  if (context?.patient && (asksAboutThePatient(question) || context.lastWasPatient && continuesThePatient(question))) return true;
  return OUR_PEOPLE.test(t) || PATIENTS_WORD.test(t) && ASKS_FOR_PEOPLE.test(t) || /\b(?:m\.|mr|mme|monsieur|madame)\s+\p{L}/u.test(t) || (nameIn(question, context?.vocabulary)?.split(" ").length ?? 0) >= 2;
};

export function planFor(label: RouteLabel, question: string, state: SlotState, asOf: string): Slots {
  const t = fold(question);
  const subject = subjectOf(t, question, label, state);
  const periods = findPeriods(question, asOf);
  // « Ça fait combien de jours… », « depuis combien de temps… » ask a duration, never a count of records.
  const count = /\b(?:combien|nombre|effectif|total)\b/u.test(t) && !/\bcombien de (?:jours|semaines|mois|ans|annees|temps|heures|minutes)\b|\bdepuis combien\b/u.test(t);
  const compare = /\bpar rapport\b|\bcompar\w*\b|\bcontre\b|\bversus\b|\bque (?:le|la|l')/u.test(t);
  const when: { period?: string; compare?: string } = {};
  if (periods[0]) when.period = periods[0];
  if (compare && periods[1]) when.compare = periods[1];
  // A time word nobody read is passed on, so the resolver asks instead of answering for all time.
  const left = TIME_LEFT.exec(periods.reduce((s, p) => s.replace(p, " "), t));
  if (!when.period && left) when.period = left[0];
  const base = { subject, ...when };
  // A word none of the readers understood (« en attente de signature ») must not vanish: the question goes to the model or is asked again.
  const done = (plan: Plan, unread?: readonly string[]): Slots => ({ plan, unread: unread ?? (["agenda", "consultations", "documents", "finance"].includes(plan.intent) ? unreadWords(t, periods, subject.name) : []) });

  // « Sans consultation depuis 60 jours », « pas revus depuis 3 mois »: people not seen, a patient list whatever screen the words evoke.
  if (label !== "patients" && subject.ref === "none" && !state.pagePatient && /\b(?:sans (?:aucune )?(?:consultation|seance|visite)s?|(?:pas|plus) (?:re)?vus?) depuis\b/u.test(t)) return planFor("patients", question, state, asOf);
  // « Les absents de la semaine », « ceux qui ont manqué leur rendez-vous »: an absence is a state of an appointment, never a
  // silent patient list (« pas venus depuis 3 mois » is the time since the last visit, read above).
  // « Il me manque un contact » is something missing, not a missed appointment: « manqué » counts only before an appointment word.
  if (label === "patients" && /\babsen\w*|\bmanque\w* (?:\w+ )?(?:rendez|rdv|consultation|seance|visite)|\blapins?\b|\bpas (?:\w+ )?venue?s?\b(?! depuis)/u.test(t) && !/\bdepuis\b/u.test(t)) return planFor("appointments", question, state, asOf);
  const section = PATIENT_LABELS[label];
  if (section) {
    // « Combien de personnes ont une allergie ? », « qui est allergique… ? »: the practice's people, not one record.
    // With nobody in view, « combien d'intolérants au gluten ? », « combien sont sous lithium ? » count the practice's people too.
    const countOfPeople = !state.pagePatient && !state.focusPatient && /\bcombien (?:sont|ont|d'(?!autres?\b)|de (?!fois\b|temps\b|jours?\b|semaines?\b|mois\b|ans?\b|consultations?\b|seances?\b|visites?\b|rendez|rdv\b))/u.test(t);
    if (subject.ref === "none" && (GROUP_QUESTION.test(t) || countOfPeople)) return planFor("patients", question, state, asOf);
    // « Combien de fois l'ai-je vu ? »: a count of this patient's completed consultations.
    if (section === "history" && count && (subject.ref !== "none" || state.pagePatient)) {
      return done({ ...base, subject: subject.ref === "none" ? { ref: "page" } : subject, intent: "consultations", output: "count", status: ["closed"] }, []);
    }
    // « Ses rendez-vous » are the agenda's, not the notes of past consultations.
    // « Elle revient en rendez-vous quand ? » after a read of her address: an appointment, whatever part of the record the classifier picked.
    const personInView = subject.ref !== "none" || state.pagePatient || state.focusPatient;
    if (section !== "notes" && personInView && /\b(?:rendez[- ]vous|rdv)\b/u.test(t) && /\bquand\b|\bprochain\w*\b|\bdernier\w*\b/u.test(t) && !/\b(?:consultations?|seances?|notes?)\b/u.test(t)) {
      const agenda = planFor("appointments", question, state, asOf);
      return { ...agenda, plan: { ...agenda.plan, subject: subject.ref === "none" ? { ref: state.pagePatient ? "page" : "focus" } : subject, output: "detail" } };
    }
    // « On avait écrit quoi la fois d'avant ? » with no consultation open: the notes of the last visit, not an empty current consultation.
    if (section === "current" && state.page !== undefined && !/consultation/u.test(state.page) && /\bnot\w*\b|\becrit\b|\bavait\b/u.test(t)) {
      return done({ ...base, subject: subject.ref === "none" ? { ref: state.pagePatient ? "page" : "focus" } : subject, intent: "patient", section: "notes" });
    }
    if ((section === "history" || section === "summary" || section === "current") && subject.ref !== "none" && /\b(?:rendez[- ]vous|rdv)\b/u.test(t) && !/\b(?:consultations?|seances?|notes?)\b/u.test(t)) {
      const agenda = planFor("appointments", question, state, asOf);
      return { ...agenda, plan: { ...agenda.plan, subject } };
    }
    // « Sa dose a-t-elle bougé ? », « l'historique de ses prescriptions »: what changed is the treatment timeline, not today's treatments.
    if ((section === "treatments" || section === "current" || section === "summary" || section === "history") && TREATMENT_CHANGE.test(t) && TREATMENT_WORD.test(t) && !/^(?:change|modifie|augmente|diminue|baisse)\b/u.test(t)) {
      return done({ ...base, intent: "patient", section: "medication_timeline" });
    }
    return done({ ...base, intent: "patient", section });
  }
  const view = APP_VIEWS[label];
  if (view) {
    const drug = view === "medication_catalog" ? unreadWords(t, periods).filter((w) => /(?:ine|ol|am|ate|ide|one|um|pram)$/u.test(w))[0] : undefined;
    return done({ ...base, intent: "app", view, ...(drug ? { query: drug } : {}) });
  }
  const status = (pairs: readonly (readonly [RegExp, NonNullable<Plan["status"]>[number]])[]) => pairs.filter(([p]) => p.test(t)).map(([, s]) => s);
  // What shape of answer the sentence asks for. A question that asks whether something exists is answered yes or no; one that asks for « le prochain / le dernier »
  // is answered with one item; a count is a number; a sum of money is a total.
  const asksList = /\bliste\w*|\bquels?\b|\bquelles?\b|\bmontre\w*|\bdonne\w*|\baffiche\w*|\bqui\b|\bles\b/u.test(t);
  const yesNo = !count && !asksList && /\by a[- ]?t[- ]?il\b|\bya til\b|\best[- ]ce (?:que|qu')|\bai[- ]je (?:des|un|une|encore|deja)\b|\bexiste[- ]t[- ]il\b|\bil y a (?:des|un|une)\b/u.test(t);
  const single = !count && !yesNo && /\b(?:le|la|mon|ma|son|sa|ton|ta|leur) (?:prochain|prochaine|dernier|derniere|precedente?|plus recent\w*)\b/u.test(t);
  const output = yesNo ? "yesno" as const : single ? "detail" as const : count ? "count" as const : "list" as const;
  switch (label) {
    case "appointments": {
      const found = status([[/\bannul\w*|\bdesist\w*/u, "cancelled"], [/\bmanqu\w*|\babsen\w*|pas (?:\w+ )?(?:venus?|presentee?s?)\b|\blapin\b/u, "no_show"],
        [/\bconfirme[es]?\b/u, "confirmed"], [/\barrivee?s?\b/u, "arrived"], [/\bdemande?s?\b|a confirmer|d'etre confirme/u, "requested"], [/\btermine[es]?\b|\bhonore[es]?\b/u, "completed"]]);
      // « Pas encore confirmés » is the opposite of « confirmés ».
      const unconfirmed = /a confirmer|d'etre confirme|\b(?:pas|non)(?:[- ](?:encore|ete))*[- ]confirme/u.test(t);
      // « Le premier rendez-vous » asks for one item too; only appointments can be asked from that end.
      const first = /\b(?:le|mon|son) (?:tout )?premier (?:rendez|rdv|patient)/u.test(t);
      // The words a state was read from (« ne s'est pas présenté », « pas encore confirmés ») are read: their « ne … pas » is no condition left over.
      const read = t.replace(/\b(?:ne |n')?(?:s'est |se sont |sont |est )?pas (?:encore |ete )?(?:\w+ )?(?:venus?|presentee?s?|confirmee?s?)\b/gu, " ");
      return done({ ...base, intent: "agenda", output: first && !count ? "detail" : output, ...(found.length ? { status: unconfirmed ? ["requested"] : found } : {}) },
        found.length ? unreadWords(read, periods, subject.name) : undefined);
    }
    case "consultations": {
      const found = status([[/non[- ]signe\w*|sans signature|pas (?:encore )?signe\w*|a signer/u, "unsigned"], [/\bouverte?s?\b|\ben cours\b|non clotur\w*|pas (?:encore )?(?:cloture|termine)\w*/u, "open"], [/\bcloture[es]?\b|\btermine[es]?\b/u, "closed"]]);
      return done({ ...base, intent: "consultations", output, ...(found.length ? { status: found.slice(0, 1) } : {}) });
    }
    case "documents": {
      const kind = documentKindIn(t);
      const found = status([[/\bbrouillons?\b/u, "draft"], [/\bannule[es]?\b/u, "voided"], [/\bemis(?:es)?\b|\bdelivre[es]?\b/u, "issued"]]);
      return done({ ...base, intent: "documents", output, ...(kind ? { kind } : {}), ...(found.length ? { status: found.slice(0, 1) } : {}) });
    }
    case "patients": {
      const found = patientFilters(t);
      const named = /(?:s'appellent?|au nom de|nommee?s?|dont le nom est)\s+([a-z'-]+)/u.exec(found.rest);
      const rest = named ? found.rest.replace(named[0], " ") : found.rest;
      const phone = subject.ref === "named" ? undefined : phoneIn(question);
      const created = /\bnouve\w+|\bcree?s?\b|\bajoute?s?\b|\binscrits?\b/u.test(t);
      return done({
        ...base, intent: "patients", output,
        ...(found.filters.length ? { filters: found.filters } : {}), ...(found.sort ? { sort: found.sort } : {}), ...(found.population ? { population: found.population } : {}),
        ...(named ? { query: named[1]! } : {}), ...(created ? { periodAxis: "created" as const } : {}),
        ...(phone ? { phone, output: "list" as const } : {}),
      }, unreadWords(phone ? rest.replace(PHONE_RUN, " ") : rest, periods, subject.name));
    }
    case "finance": {
      const mode = financeModeIn(t);
      const sum = /\btotal\b|\bmontants?\b|\bsomme\b|\bchiffre d'affaires\b|\brecettes?\b|\bencaisse\w*|\bcombien\b.*\b(?:gagne|rentre|touche|fait)\b/u.test(t);
      return done({ ...base, intent: "finance", finance: mode, ...(sum ? { output: "totals" as const } : {}) });
    }
    case "payments": {
      const found = status([[/en attente|pas (?:encore )?(?:regle|paye)\w*|n'a pas|non paye\w*|en suspens/u, "pending"], [/\bencaisse\w*|\bregles?\b|\bpayes?\b/u, "collected"], [/\bannule\w*/u, "voided"]]);
      const unpriced = /sans (?:tarif|prix|montant)/u.test(t);
      return done({ ...base, intent: "finance", output: count || /\btotal\b|montant/u.test(t) ? "totals" : "list", ...(found.length ? { status: found.slice(0, 1) } : {}), ...(unpriced ? { unpriced } : {}) });
    }
    case "book": return done({ intent: "book", subject: { ref: "none" }, book: { question_fr: question.slice(0, 500), terms_en: [] } });
    case "action": {
      const name = /\bcharges?\b|\bloyer\b/u.test(t) ? "create_charge" as const : /message/u.test(t) ? "send_internal_message" as const : "create_appointment" as const;
      return done({ intent: "action", subject, action: { name } });
    }
    case "navigate": {
      const target = /agenda|planning/u.test(t) ? "agenda" as const : /dossier|fiche/u.test(t) && subject.ref !== "none" ? "patient" as const
        : /patients?/u.test(t) ? "patients" as const : /documents?/u.test(t) ? "documents" as const : /financ|compta|caisse/u.test(t) ? "finances" as const
          : /parametre|reglage/u.test(t) ? "parametres" as const : /assistant|alexa/u.test(t) ? "jarvis" as const : /dossier|fiche/u.test(t) ? "patient" as const : "dashboard" as const;
      return done({ intent: "navigate", subject, target });
    }
    case "general": return done({ intent: "general", subject: { ref: "none" } });
    default: return done({ intent: "clarify", subject: { ref: "none" } });
  }
}
