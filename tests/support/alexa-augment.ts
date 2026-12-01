// Shared by the router training tests: each example said in the styles the doctor really uses.
import { routeText } from "@/server/alexa/v2/router";

export const NAMES = ["Karim Benali", "Sara Mebarki", "Yacine Cherif", "Mme Haddad", "benkhaled"];
const OPEN = ["", "", "", "dis-moi ", "peux-tu me dire ", "je voudrais ", "j'aimerais savoir ", "donne-moi ", "alors ", "est-ce que tu peux me sortir "];
let seed = 7;
export const nextRandom = () => (seed = (seed * 48271) % 2147483647);
export const pick = <T,>(list: readonly T[]): T => list[nextRandom() % list.length]!;

// Spoken and typed styles the doctor really uses: slips, bare keywords, a reordered sentence, dictation noise.
const typo = (text: string) => text.split(" ").map((w) => {
  if (w.length < 5 || pick([0, 1, 2]) !== 0) return w;
  const i = 1 + (pick([1, 2, 3, 4, 5, 6]) % (w.length - 2));
  return pick(["swap", "drop", "double", "plain"]) === "swap" ? w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)
    : pick(["a", "b"]) === "a" ? w.slice(0, i) + w.slice(i + 1) : w.slice(0, i) + w[i] + w.slice(i);
}).join(" ");
const FILLER = /\b(?:est-ce que|qu'est-ce que|peux-tu me|pouvez-vous me|je voudrais savoir|j'aimerais savoir|dis-moi|donne-moi|s'il te plaît|alors|maintenant|toi|me|moi)\b/gu;
const abrupt = (text: string) => text.replace(FILLER, " ").replace(/\b(?:le|la|les|l'|un|une|des|du|de la|d')\s?/gu, " ").replace(/\s+/gu, " ").trim();
const reorder = (text: string) => {
  const cut = /^(.{8,}?)\s+(pour|de|du|des|à|au|en|sur|cette|ce|demain|aujourd'hui|hier)\s+(.+)$/u.exec(text);
  return cut ? `${cut[2]} ${cut[3]}, ${cut[1]}` : text;
};
const dictated = (text: string) => `${pick(["euh", "alors", "bon", "voilà", "dis"])} ${text.replace(/[?,.]/gu, "")}`;

/** Each example said with a name, a pronoun or nothing, with and without an opening. */
export function expand(example: string): string[] {
  const fill = (name: string) => example
    .replace("{de}", pick([`de ${name}`, "de ce patient", "de la patiente", ""]))
    .replace("{p}", pick([name, "ce patient", "cette dame", "il"]))
    .replace("{lui}", pick(["il", "elle"]));
  const whole = fill(pick(NAMES));
  const variants = [whole, typo(whole), abrupt(whole), reorder(whole), dictated(whole), fill(pick(NAMES)), `${pick(OPEN)}${fill(pick(NAMES))}`, `${pick(OPEN)}${fill(pick(NAMES))}${pick(["", " s'il te plaît", " ?", " maintenant"])}`];
  return [...new Set(variants.map(routeText).filter(Boolean))];
}

