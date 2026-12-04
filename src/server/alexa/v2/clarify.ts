import { alexaV2Copy as copy } from "@/i18n/alexa-v2";
import type { RouteLabel } from "@/i18n/alexa-routes";
import { fold } from "./slots";

/** A question Alexa asked back (« A ou B ? »): the doctor's short answer finishes the original request. */
export interface Pending { readonly question: string; readonly labels: readonly [RouteLabel, RouteLabel] }

const FIRST = /\bpremi\w+|\b1\b|\bcelui[- ]ci\b|\bla premiere\b/u;
const SECOND = /\bsecond\w*|\bdeuxi\w+|\b2\b|\bl'autre\b|\bcelui[- ]la\b/u;
const SMALL = new Set("les des une aux pour dans avec sans leur leurs mon mes qui que quoi cette cet ces tout toute".split(" "));
const words = (text: string) => fold(text).split(/[^a-z0-9]+/u).filter((w) => w.length > 3 && !SMALL.has(w));

/** Which of the two readings the answer picks, or null when it is something else (a new question). */
export function chooseReading(reply: string, pending: Pending): RouteLabel | null {
  const t = fold(reply);
  if (t.split(" ").length > 8) return null;
  if (FIRST.test(t) && !SECOND.test(t)) return pending.labels[0];
  if (SECOND.test(t) && !FIRST.test(t)) return pending.labels[1];
  // The answer may simply repeat the words of one option (« les rendez-vous », « les paiements »).
  const said = new Set(words(reply));
  const score = (label: RouteLabel) => words(copy.routeName[label] ?? "").filter((w) => said.has(w)).length;
  const [a, b] = [score(pending.labels[0]), score(pending.labels[1])];
  return a > b ? pending.labels[0] : b > a ? pending.labels[1] : null;
}

const YES = /^(?:oui|ouais|exact\w*|c'est (?:bien )?(?:ca|elle|lui)|voila|d'accord|absolument|tout a fait)\b/u;
const RANK = [/\bpremi\w+|\b1\b/u, /\bdeuxi\w+|\bsecond\w*|\b2\b/u, /\btroisi\w+|\b3\b/u];

/**
 * The answer to « voulez-vous dire X (ou Y) ? »: the patient picked, "which" when « oui » does not say which of several,
 * or null when it is something else (a refusal, a new question).
 */
export function chooseCandidate(reply: string, candidates: readonly { readonly patientId: string; readonly label: string }[]): string | "which" | null {
  const t = fold(reply).replace(/[.!?,]+/gu, " ").trim();
  if (!t || t.split(/\s+/u).length > 8 || /^non\b/u.test(t)) return null;
  const rank = RANK.findIndex((r) => r.test(t));
  if (rank >= 0) return candidates[rank]?.patientId ?? "which";
  const said = new Set(t.split(/[^a-z0-9]+/u).filter((w) => w.length >= 3));
  const hits = candidates.map((c) => fold(c.label).split(/[^a-z0-9]+/u).filter((w) => said.has(w)).length);
  const best = Math.max(...hits);
  if (best > 0 && hits.filter((h) => h === best).length === 1) return candidates[hits.indexOf(best)]!.patientId;
  if (YES.test(t)) return candidates.length === 1 ? candidates[0]!.patientId : "which";
  return null;
}
