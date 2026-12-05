import { z } from "zod";
import { conditionSchema } from "@/shared/alexa/agent";
import { planSchema } from "@/shared/alexa/v2/plan";
import type { Memory } from "./resolve";

export const LIST_LIMIT = 500;
const memorySchema = z.object({
  focusPatientId: z.uuid().optional(),
  focusPage: z.string().max(36).optional(),
  listIds: z.array(z.union([z.uuid(), z.literal("")])).max(LIST_LIMIT),
  listComplete: z.boolean().optional(),
  listSpec: z.object({
    population: z.enum(["active", "archived", "all"]), query: z.string().optional(),
    filters: z.array(conditionSchema).optional(), filterGroups: z.array(z.array(conditionSchema)).optional(),
    consultationPeriod: z.object({ from: z.string(), to: z.string(), axis: z.literal("started_at") }).optional(),
    createdPeriod: z.object({ from: z.string(), to: z.string() }).optional(),
  }).optional(),
  restPage: z.string().optional(),
  lastPlan: planSchema.nullable(),
  bookTopic: z.string().max(500).optional(),
  bookSources: z.array(z.string().max(300)).max(5).optional(),
  rest: z.array(z.string().max(4000)).max(100).optional(),
  said: z.array(z.string().max(4000)).max(10).optional(),
  pending: z.object({
    question: z.string().max(1000), labels: z.tuple([z.string(), z.string()]).optional(),
    candidates: z.array(z.object({ patientId: z.uuid(), label: z.string().max(200) })).max(3).optional(),
  }).optional(),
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
  readonly plan?: Memory["lastPlan"]; readonly bookTopic?: string | undefined; readonly bookSources?: readonly string[] | undefined;
  readonly listSpec?: Memory["listSpec"]; readonly listComplete?: boolean | undefined;
  readonly page?: string | undefined;
}): Memory {
  // A new list replaces its conditions with it.
  const list = turn.listIds ? { listSpec: turn.listSpec, listComplete: turn.listComplete } : previous;
  const bookTopic = turn.bookTopic ?? previous.bookTopic;
  // The book and page of the last passages read, for « sur quelle page ? ».
  const bookSources = turn.bookSources ?? previous.bookSources;
  const focusPatientId = turn.patientId ?? previous.focusPatientId;
  const focusPage = turn.patientId ? turn.page ?? "" : previous.focusPage;
  return {
    ...(focusPatientId ? { focusPatientId, ...(focusPage !== undefined ? { focusPage } : {}) } : {}),
    listIds: (turn.listIds ?? previous.listIds).slice(0, LIST_LIMIT),
    ...(list.listSpec ? { listSpec: list.listSpec } : {}),
    ...(list.listComplete !== undefined ? { listComplete: list.listComplete } : {}),
    // A clarification is not a question to build on.
    lastPlan: turn.plan && turn.plan.intent !== "clarify" ? turn.plan : previous.lastPlan,
    ...(bookTopic ? { bookTopic } : {}),
    ...(bookSources?.length ? { bookSources: [...bookSources] } : {}),
  };
}
