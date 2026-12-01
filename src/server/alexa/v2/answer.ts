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

const NEXT = /^(?:alexa )?(?:et )?(?:la suite|suite|continue|detaille|detaillez|plus de details|la liste complete)$/u;
export const asksForTheRest = (text: string) => NEXT.test(text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}]+/gu, " ").trim());
