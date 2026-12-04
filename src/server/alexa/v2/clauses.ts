import { asksForAChange } from "@/shared/alexa/request-contract";

/** The opening of a question of its own. A joining word followed by one of them starts a new clause. */
const OPENING = "(?:combien|quels?|quelles?|qui|liste|montre|donne|affiche|dis|y a|est-ce|ai-je|j'ai|c'est|comment|quand|où|ou est)";
// Whole words only; \b does not end after « où ».
const JOIN = new RegExp(`\\s*[,;]?\\s+(?:et aussi|et puis|et|puis|ensuite)\\s+(?=${OPENING}(?!\\p{L}))`, "iu");
const MAX_CLAUSES = 3;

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
  const parts = text.trim().split(/(?<=[?!.])\s+/u).flatMap(questions).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_CLAUSES) return [text];
  if (parts.some((p) => p.split(/\s+/u).length < 2) || parts.some((p) => asksForAChange(p))) return [text];
  return parts;
}
