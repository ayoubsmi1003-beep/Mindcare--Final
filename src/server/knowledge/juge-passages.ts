/**
 * Phase 3.2 (owner Q7/Q8): the local model reads the best book candidates and says which ones answer the question.
 * One call for up to 10 passages; its order leads, the heuristic ranking breaks ties and keeps the rest.
 * Passages and the question never leave the PC (local llama-server).
 */
import { inferLocalText } from "../alexa/local-model";

export type JugePassages = (question: string, passages: readonly { section: string | null; texte: string }[], signal?: AbortSignal) => Promise<number[] | null>;

export const JUGE_CANDIDATS = 10;
const EXTRAIT = 700;

/** The text the judge reads: page markers and runs of spaces removed, cut at a word boundary. */
export function extraitJuge(texte: string): string {
  const net = texte.replace(/\[[a-z0-9-]+ p\.\d+[^\]]*\]/gu, " ").replace(/\s+/gu, " ").trim();
  if (net.length <= EXTRAIT) return net;
  const coupe = net.slice(0, EXTRAIT);
  return `${coupe.slice(0, Math.max(coupe.lastIndexOf(" "), EXTRAIT - 80))} …`;
}

export function promptJuge(question: string, passages: readonly { section: string | null; texte: string }[]): string {
  return [
    "A psychiatrist asked (in French): " + question,
    "Below are numbered passages from psychiatry reference books (English).",
    "Return the numbers of the passages that directly answer the question, best first. A passage that only mentions the words without answering does not count. Return an empty list if none answers.",
    ...passages.map((p, i) => `[${i + 1}] ${p.section ? `(${p.section.slice(0, 120)}) ` : ""}${extraitJuge(p.texte)}`),
  ].join("\n\n");
}

/** Validates the model's list: in range, no duplicate, at most 5. */
export function lireVerdict(brut: string, n: number): number[] | null {
  try {
    const valeur = JSON.parse(brut) as { answering?: unknown };
    if (!Array.isArray(valeur.answering)) return null;
    const vus = new Set<number>();
    for (const x of valeur.answering) if (Number.isInteger(x) && x >= 1 && x <= n && !vus.has(x as number) && vus.size < 5) vus.add(x as number);
    return [...vus].map((x) => x - 1);
  } catch { return null; }
}

export const jugePassagesLocal: JugePassages = async (question, passages, signal) => {
  if (passages.length === 0) return [];
  const schema = { type: "object", properties: { answering: { type: "array", items: { type: "integer", minimum: 1, maximum: passages.length }, maxItems: 5 } }, required: ["answering"], additionalProperties: false };
  try {
    const brut = await inferLocalText([
      { role: "system", content: "You are a careful medical librarian. You only judge whether passages answer the question. JSON only." },
      { role: "user", content: promptJuge(question, passages) },
    ], { jsonSchema: schema, maxOutputTokens: 60, signal, timeoutMs: 1_200_000 });
    return lireVerdict(brut, passages.length);
  } catch { return null; }
};

/** Judge-chosen first (in its order), then the others in their heuristic order. A failed or empty verdict changes nothing. */
export function reordonnerParJuge<T>(entrees: readonly T[], verdict: readonly number[] | null): T[] {
  if (!verdict || verdict.length === 0) return [...entrees];
  const choisis = verdict.map((i) => entrees[i]).filter((x): x is T => x !== undefined);
  return [...choisis, ...entrees.filter((x) => !choisis.includes(x))];
}
