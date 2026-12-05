import type { Plan } from "@/shared/alexa/v2/plan";
import { fold } from "./slots";

/** What the conversation really holds: the validator never lets a plan point at someone or something that is not there. */
export interface PlanContext { readonly pagePatient: boolean; readonly focusPatient: boolean; readonly listSize: number }
export type Checked = { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly reason: "no-patient" | "invented-name" | "no-list" };

/** Reads that are about the practice, never about one person. */
const practiceWide = (plan: Plan) => plan.intent === "app" || plan.intent === "book" || plan.intent === "general"
  || plan.intent === "navigate" && plan.target !== "patient" || plan.intent === "finance" && !!plan.finance;

/**
 * The deterministic gate between a reader (the classifier or a local model) and the audited reads.
 * It repairs only what cannot change the meaning (a person named on a read that has none, a stray ordinal) and refuses what could:
 * a patient nobody mentioned, a name that is not in the question, a list that does not exist.
 */
export function validatePlan(plan: Plan, ctx: PlanContext, question: string): Checked {
  let subject = plan.subject;
  // Every word of a name must have been said: a model may not invent or complete one.
  const saidName = (name: string | undefined) => {
    const said = new Set(fold(question).split(/[^a-z0-9]+/u));
    const words = fold(name ?? "").split(/[^a-z0-9]+/u).filter(Boolean);
    return words.length > 0 && words.every((w) => said.has(w));
  };
  if (practiceWide(plan)) subject = { ref: "none" };
  else if (subject.ref === "named") {
    if (!saidName(subject.name)) return { ok: false, reason: "invented-name" };
    subject = { ref: "named", name: subject.name! };
  } else if (subject.ref === "listItem") {
    if (!ctx.listSize || subject.ordinal === undefined || subject.ordinal === 0) return { ok: false, reason: "no-list" };
    subject = { ref: "listItem", ordinal: subject.ordinal };
  } else if (subject.ref === "list") {
    if (!ctx.listSize) return { ok: false, reason: "no-list" };
    subject = subject.name && saidName(subject.name) ? { ref: "list", name: subject.name } : { ref: "list" };
  } else if (subject.ref === "focus" || subject.ref === "page") {
    if (!ctx.pagePatient && !ctx.focusPatient) return { ok: false, reason: "no-patient" };
    subject = { ref: subject.ref };
  } else subject = { ref: "none" };
  return { ok: true, plan: { ...plan, subject } };
}
