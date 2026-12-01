import { z } from "zod";
import { planSchema } from "@/shared/alexa/v2/plan";
import type { Memory } from "./resolve";

export const LIST_LIMIT = 500;
const memorySchema = z.object({
  focusPatientId: z.uuid().optional(),
  listIds: z.array(z.uuid()).max(LIST_LIMIT),
  lastPlan: planSchema.nullable(),
  bookTopic: z.string().max(500).optional(),
});
export const emptyMemory: Memory = { listIds: [], lastPlan: null };

/** Gate answers may arrive wrapped in a one-row array. Anything unreadable is an empty memory, never an error. */
export function readMemory(value: unknown): Memory {
  const parsed = memorySchema.safeParse(Array.isArray(value) && value.length === 1 ? value[0] : value);
  return parsed.success ? parsed.data : emptyMemory;
}

/** What this turn adds. A turn that listed nothing keeps the previous list, so « le deuxième » stays meaningful. */
export function nextMemory(previous: Memory, turn: {
  readonly patientId?: string | undefined; readonly listIds?: readonly string[] | undefined;
  readonly plan?: Memory["lastPlan"]; readonly bookTopic?: string | undefined;
}): Memory {
  const bookTopic = turn.bookTopic ?? previous.bookTopic;
  const focusPatientId = turn.patientId ?? previous.focusPatientId;
  return {
    ...(focusPatientId ? { focusPatientId } : {}),
    listIds: (turn.listIds ?? previous.listIds).slice(0, LIST_LIMIT),
    // A clarification is not a question to build on.
    lastPlan: turn.plan && turn.plan.intent !== "clarify" ? turn.plan : previous.lastPlan,
    ...(bookTopic ? { bookTopic } : {}),
  };
}
