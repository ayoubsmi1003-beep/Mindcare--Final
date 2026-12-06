/**
 * Phase 3.3 (owner Q7): a French summary of 1–3 sentences written ONLY from the chosen passages, then checked
 * against them. Any number, drug-like name or negation the passages do not carry rejects the summary: the caller
 * then says where the passage is (book, page) and shows it as written. Nothing leaves the PC.
 */
import { inferLocalText } from "../alexa/local-model";
import { extraitJuge } from "./juge-passages";

export type ResumeurLivres = (question: string, passages: readonly string[], signal?: AbortSignal) => Promise<string | null>;

const plier = (t: string): string => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
// Drug-like words (INN endings shared by French and English) the summary may only use if the passages hold them.
const MEDICAMENT = /\b[a-z]{4,}(?:ine|ines|ol|am|ams|one|ide|ate|ium|pine|pam|lam|zole|mab|tine|xetine|done)\b/gu;
const NEGATION_FR = /\b(?:ne|n'|pas|jamais|aucun\w*|sans|contre-indiqu\w*|eviter|déconseill\w*|deconseill\w*|interdit\w*)\b/u;
const NEGATION_EN = /\b(?:not|no|never|none|without|avoid\w*|contraindicat\w*|should not|must not|do not)\b/u;

/** Every number, drug-like name and negation of the summary must be backed by the passages. */
export function resumeFidele(resume: string, passages: readonly string[]): boolean {
  // Whole numbers, thousands separators removed, decimal comma = point: « 6 » is not backed by « 0.6 ».
  const nombres = (t: string): string[] => (t.replace(/(\d)[\s ,.](?=\d{3}\b)/gu, "$1").match(/\d+(?:[.,]\d+)?/gu) ?? []).map((n) => n.replace(",", "."));
  const source = plier(passages.join(" "));
  const texte = plier(resume);
  const connus = new Set(nombres(source));
  for (const nombre of nombres(texte)) if (!connus.has(nombre)) return false;
  for (const nom of texte.match(MEDICAMENT) ?? []) if (!source.includes(nom)) return false;
  if (NEGATION_FR.test(texte.replace(/\bn'est-ce\b/gu, "")) && !NEGATION_EN.test(source) && !NEGATION_FR.test(source)) return false;
  return true;
}

export function promptResume(question: string, passages: readonly string[]): string {
  return [
    "Question d'une psychiatre : " + question,
    "Passages exacts de manuels de référence (en anglais) :",
    ...passages.map((p, i) => `[${i + 1}] ${extraitJuge(p)}`),
    "Écris en français 1 à 3 phrases courtes qui répondent à la question en utilisant UNIQUEMENT ces passages. N'ajoute aucun chiffre, médicament, dose ou condition absent des passages. Garde les négations. Si les passages ne répondent pas, réponds une chaîne vide.",
  ].join("\n\n");
}

export const resumeurLivresLocal: ResumeurLivres = async (question, passages, signal) => {
  if (!passages.length) return null;
  const schema = { type: "object", properties: { resume: { type: "string", maxLength: 600 } }, required: ["resume"], additionalProperties: false };
  try {
    const brut = await inferLocalText([
      { role: "system", content: "Tu résumes fidèlement des extraits de manuels médicaux pour une psychiatre. Jamais d'invention. JSON uniquement." },
      { role: "user", content: promptResume(question, passages) },
    ], { jsonSchema: schema, maxOutputTokens: 220, signal, timeoutMs: 1_200_000 });
    const resume = String((JSON.parse(brut) as { resume?: unknown }).resume ?? "").trim();
    return resume && resumeFidele(resume, passages) ? resume : null;
  } catch { return null; }
};
