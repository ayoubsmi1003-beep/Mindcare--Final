import { alexa } from "@/i18n/alexa";
import type { AlexaAnswerBlock } from "./answer-links";
import type { AlexaSource } from "./turn";

const plier = (mot: string): string => mot.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

/** Une majuscule ailleurs qu'en tête de phrase peut être un nom que rien n'a signalé. */
function nomPossible(texte: string): boolean {
  // shortcut: sans provenance passent encore un mot seul en tête de phrase (« Qui ? Benali. ») et un nom tout en
  // minuscules ; T4.8 (réponses v2)
  // construit la version parlée à partir des résultats au lieu de relire la phrase.
  // L'arabe n'a pas de majuscules : rien ne permet d'y repérer un nom, donc il n'est pas lu.
  if (/\p{Script=Arabic}/u.test(texte)) return true;
  return texte.replaceAll(alexa.detailEcran, "").split(/(?<=[.!?…])\s+|\n+/u).some((phrase) =>
    [...phrase.trim().matchAll(/\p{L}+/gu)].some((m) => m.index > 0 && /^\p{Lu}/u.test(m[0]) && m[0] !== "Alexa"));
}

/**
 * Ce que la voix dit pendant une consultation : aucun nom de patient, pas même celui de la consultation (le navigateur
 * ne le connaît pas avec certitude). L'écran, lui, ne change pas. Les noms des lignes vérifiées (liens, sources de type
 * patient) deviennent « le patient » ; une longue liste ne dit que sa première ligne ; s'il reste ce qui peut être un
 * nom, ou si rien ne dit d'où vient le contenu, la voix renvoie à l'écran.
 */
export function paroleDiscrete(blocs: readonly AlexaAnswerBlock[], sources: readonly AlexaSource[], porteIdentite: boolean): string {
  if (!porteIdentite) return blocs.map((b) => b.text).join("\n");
  const liens = blocs.flatMap((b) => b.links ?? []).filter((l) => l.target.kind === "patient");
  if (!liens.length && !sources.length) return alexa.parolePrivee;
  const noms = new Set([...liens.map((l) => l.label), ...sources.filter((s) => s.type === "patient").map((s) => s.label)]
    .flatMap((label) => label.match(/\p{L}+/gu) ?? []).filter((mot) => mot.length > 2).map(plier));
  const taire = (texte: string) => texte
    .replace(/\p{L}+/gu, (mot) => noms.has(plier(mot)) ? "\u0000" : mot)
    .replace(/\u0000(?:[\s'’-]*\u0000)*/gu, alexa.unPatient);
  const dit = blocs.map((bloc) => {
    const lignes = bloc.text.split("\n").filter((l) => l.trim());
    const nommes = (bloc.links ?? []).filter((l) => l.target.kind === "patient").length;
    if (nommes > 3 || (lignes.length > 1 && !nommes)) return `${taire(lignes[0] ?? "")} ${alexa.detailEcran}`;
    return taire(bloc.text);
  }).join("\n");
  return nomPossible(dit) ? alexa.parolePrivee : dit;
}

/**
 * Faut-il dire « Je n'ai pas pu tout terminer » ? Une réponse tirée des livres est « partielle » parce qu'elle n'est pas
 * vérifiée, pas parce qu'elle est inachevée.
 */
export function reponseInachevee(
  status: string | undefined, parts: readonly { status: string }[] | undefined, sources: readonly AlexaSource[] | undefined,
): boolean {
  if (status !== "partial") return false;
  if (sources?.length && sources.every((s) => s.type === "knowledge")) return false;
  return !parts?.length || parts.some((p) => !["answered", "needs_input", "proposed"].includes(p.status));
}
