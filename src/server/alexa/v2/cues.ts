import { asksForAChange } from "@/shared/alexa/request-contract";
import type { Plan } from "@/shared/alexa/v2/plan";
import { fold, phoneIn, phoneLookupPlan } from "./slots";

const NEXT_VISIT = /\bprochaine? (?:rendez[- ]?vous|rdv)\b|\brev(?:ient|iendra)\b.*\bquand\b|\bquand\b.*\brev(?:ient|iendra)\b/u;
const PRONOUN = /\b(?:son|sa|elle|il|lui|cette patiente|ce patient)\b/u;

/**
 * Questions whose words settle the read, whatever the router or the model hesitated about: a written phone number, and
 * « the next appointment ». Never for a request to change something. `routed` only supplies a name the router found.
 */
export function cuedPlan(question: string, routed: Plan | undefined, screen: { readonly pagePatient: boolean }): Plan | null {
  if (asksForAChange(question)) return null;
  const named = routed?.subject.ref === "named" ? routed.subject : null;
  if (!named && phoneIn(question)) return phoneLookupPlan({ intent: "patients", subject: { ref: "none" } }, question);
  const said = fold(question);
  if (!NEXT_VISIT.test(said)) return null;
  const subject: Plan["subject"] = named ?? (PRONOUN.test(said) ? { ref: screen.pagePatient ? "page" : "focus" } : { ref: "none" });
  return { intent: "agenda", subject, output: "detail" };
}
