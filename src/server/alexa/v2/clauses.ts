import { asksForAChange } from "@/shared/alexa/request-contract";

/** The opening of a question of its own. A joining word followed by one of them starts a new clause. */
const OPENING = "(?:combien|quels?|quelles?|qui|liste|montre|donne|affiche|dis|y a|est-ce|ai-je|j'ai|c'est|comment|quand|où|ou est)";
// Whole words only; \b does not end after « où ».
const JOIN = new RegExp(`\\s*[,;]?\\s+(?:et aussi|et puis|et|puis|ensuite)\\s+(?=${OPENING}(?!\\p{L}))`, "iu");
const MAX_CLAUSES = 3;
/** A part of one record, named as a noun: « son traitement », « la date de sa dernière séance », « dernière venue ». */
const RECORD_PART = /\b(?:traitements?|ordonnance|diagnostics?|allergies?|echelles?|scores?|poids|tension|telephone|adresse|age|observance|(?:derniere|prochaine?) (?:venue|seance|consultation|visite)|prochain rendez-vous|dernier rendez-vous)\b/u;
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** « Son traitement actuel et la date de sa prochaine consultation » : two parts of the same record, each asked on its own. */
function recordParts(sentence: string): string[] {
  // A group with two conditions (« les patients sans téléphone et sans adresse ») is one list, never two questions.
  if (/\b(?:patient(?:e)?s|dossiers|combien|qui|lesquel\w*|sans|parmi|ceux|celles|tous|toutes)\b/u.test(fold(sentence))) return [sentence];
  const halves = sentence.split(/\s+et\s+/iu);
  if (halves.length !== 2 || !halves.every((h) => RECORD_PART.test(fold(h)))) return [sentence];
  return halves;
}

/** « Ceux qui … et qui … » is one question about the same people: the second « qui » continues the relative clause. */
function questions(sentence: string): string[] {
  const parts: string[] = [];
  for (const part of sentence.split(JOIN)) {
    const open = parts.at(-1);
    if (open !== undefined && /^qui(?!\p{L})/iu.test(part) && /(?<!\p{L})qui(?!\p{L})/iu.test(open)) parts[parts.length - 1] = `${open} et ${part}`;
    else parts.push(part);
  }
  return parts;
}

/**
 * Several questions in one sentence, each to be answered on its own: « combien de rendez-vous demain et quels paiements sont en attente ? ».
 * Anything doubtful stays one question: more than three clauses, a clause too short to be a question, or any change request
 * (a change is never mixed with other requests; it is proposed and confirmed alone).
 */
export function splitClauses(text: string): string[] {
  const split = text.trim().split(/(?<=[?!.])\s+/u).flatMap(questions);
  // Only when the question words did not split it: two record parts joined by « et ».
  const parts = (split.length === 1 ? recordParts(split[0]!) : split).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_CLAUSES) return [text];
  // A one-word part is a question only when it names a record part (« … dernière venue et traitement »).
  if (parts.some((p) => p.split(/\s+/u).length < 2 && !RECORD_PART.test(fold(p))) || parts.some((p) => asksForAChange(p))) return [text];
  return parts;
}
