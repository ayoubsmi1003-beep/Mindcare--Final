import { alexaV2Copy as copy } from "@/i18n/alexa-v2";
import type { Execution } from "./execute";

/** Lines said at once; the rest waits for « la suite ». */
const SHORT = 5;
const FIRST = 3;

/** A variant chosen by the turn, so the same phrasing does not come back twice in a row. */
export const variant = (list: readonly string[], seed: number) => list[Math.abs(seed) % list.length]!;

export function compose(execution: Execution, seed: number): { readonly sentences: readonly string[]; readonly rest: readonly string[] } {
  const lead = execution.proposal ? variant(copy.proposal, seed) : execution.lead;
  const { lines } = execution;
  // A single reading (one patient, a book answer) is told whole; long lists are cut.
  if (lines.length <= SHORT || execution.kind === "knowledge") return { sentences: [lead, ...lines].filter(Boolean), rest: [] };
  return { sentences: [lead, ...lines.slice(0, FIRST), variant(copy.more, seed)].filter(Boolean), rest: lines.slice(FIRST) };
}

const folded = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const WHY = /^(?:alexa )?(?:pourquoi (?:cette reponse|ce chiffre|ca)|d ou (?:vient|sort) (?:ca|ce chiffre|cette reponse)|comment (?:tu as|as tu) compris(?: ca)?|qu as tu compris)$/u;
export const asksWhy = (text: string) => WHY.test(folded(text));

/** The period as the doctor said it: the read-back adds no date or number of its own. */
export function saidAs(question: string, period: string): string {
  const words = question.replace(/[?!.,;:«»()]/gu, " ").split(/\s+/u).filter(Boolean), wanted = folded(period).split(" ");
  const keys = words.map(folded);
  for (let at = 0; at < words.length; at++) {
    let i = at, matched = 0;
    while (i < words.length && matched < wanted.length) {
      const part = keys[i]!.split(" ");
      if (part.join(" ") !== wanted.slice(matched, matched + part.length).join(" ")) break;
      matched += part.length; i++;
    }
    if (matched === wanted.length) return words.slice(at, i).join(" ");
  }
  return period;
}

const REPEAT = /^(?:alexa )?(?:peux tu )?(?:repete|repetez|redis|redites)(?: ca| le| moi ca| s il te plait| s il vous plait)*$/u;
const SHORTER = /^(?:alexa )?(?:fais |en )?(?:plus court|plus bref|en bref|resume)(?: s il te plait| s il vous plait| stp| svp)?$/u;
// Whole sentences only: « arrête la clozapine » is a request, « arrête » alone is stop.
const STOP = /^(?:alexa )?(?:stop|arrete|arretez|arrete toi|ca suffit|c est assez|tais toi|taisez vous|silence)(?: alexa| s il te plait| s il vous plait| stp| svp| merci)*$/u;
const RESET = /^(?:alexa )?(?:oublie(?: tout| ca)?|on (?:recommence|repart de zero|reprend a zero)|nouvelle conversation|recommence(?:ons)?|change(?:ons)? de sujet|on change de sujet)(?: s il te plait| s il vous plait| stp| svp)?$/u;
export const shortCommand = (text: string): "repeat" | "shorter" | "stop" | "reset" | null => {
  const t = folded(text);
  return REPEAT.test(t) ? "repeat" : SHORTER.test(t) ? "shorter" : STOP.test(t) ? "stop" : RESET.test(t) ? "reset" : null;
};

const NEXT = /^(?:alexa )?(?:et )?(?:la suite|suite|continue|detaille|detaillez|plus de details|la liste complete)$/u;
export const asksForTheRest = (text: string) => NEXT.test(text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}]+/gu, " ").trim());
