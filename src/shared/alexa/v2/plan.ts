import { z } from "zod";
import { agentSchemas, cabinetFinanceModes, conditionSchema, metricSchema } from "../agent";

/** What the planner model writes. It names reads over the audited gates; it never carries a record ID. */
const section = agentSchemas.get_patient_context.shape.section.unwrap();
export const planSchema = z.object({
  intent: z.enum(["patients", "patient", "consultations", "agenda", "documents", "finance", "app", "book", "action", "navigate", "general", "clarify"]),
  subject: z.object({
    ref: z.enum(["named", "page", "focus", "listItem", "list", "none"]),
    name: z.string().max(160).optional(),
    ordinal: z.number().int().min(-1).max(500).optional(),
  }).strict(),
  output: z.enum(["count", "list", "totals", "detail", "yesno", "group", "review", "metrics"]).optional(),
  section: section.optional(),
  view: agentSchemas.query_app.shape.view.optional(),
  finance: z.enum(cabinetFinanceModes).optional(),
  population: z.enum(["active", "archived", "all"]).optional(),
  filters: z.array(conditionSchema).max(8).optional(),
  anyOf: z.array(z.array(conditionSchema).min(1).max(4)).min(2).max(4).optional(),
  metrics: z.array(metricSchema).max(7).optional(),
  sort: z.enum(["name", "outstanding_desc", "age_asc", "age_desc"]).optional(),
  query: z.string().max(160).optional(),
  /** A phone number written in the question; the audited matcher returns cabinet candidates, never one answer. */
  phone: z.string().max(40).optional(),
  status: z.array(z.enum(["all", "open", "closed", "unsigned", "requested", "confirmed", "arrived", "in_session", "completed", "no_show", "cancelled", "pending", "collected", "issued", "voided", "draft"])).max(7).optional(),
  kind: agentSchemas.query_documents.shape.kind,
  dateAxis: z.enum(["started_at", "ended_at"]).optional(),
  unpriced: z.boolean().optional(),
  period: z.string().max(80).optional(),
  periodAxis: z.enum(["consultation", "created"]).optional(),
  compare: z.string().max(80).optional(),
  limit: z.number().int().min(1).max(20).optional(),
  book: z.object({ question_fr: z.string().max(500), terms_en: z.array(z.string().max(60)).max(8), /** The question adds an aspect to the topic already under discussion. */ follow_up: z.boolean().optional() }).strict().optional(),
  action: z.object({ name: agentSchemas.prepare_action.shape.action, slots: z.record(z.string().max(40), z.string().max(1000)).optional() }).strict().optional(),
  target: agentSchemas.navigate.shape.target.optional(),
  clarify: z.string().max(200).optional(),
}).strict();
export type Plan = z.infer<typeof planSchema>;

export const planJsonSchema = () => z.toJSONSchema(planSchema);

/** Where each gate spec key comes from: a plan field, or "executor" (cursors, resolved IDs). */
export const GATE_KEY_SOURCE = {
  search_patients: {
    mode: "output", query: "query", population: "population", filters: "filters", filterGroups: "anyOf", metrics: "metrics",
    consultationPeriod: "period", createdPeriod: "periodAxis", sort: "sort", limit: "limit",
    patientIds: "executor", offset: "executor", revision: "executor",
  },
  query_alexa_records: {
    mode: "output", from: "period", to: "period", status: "status", statuses: "status", state: "status",
    dateAxis: "dateAxis", consultationStatus: "unpriced", kind: "kind", query: "query",
    patientId: "subject", offset: "executor", revision: "executor", documentId: "executor", draftId: "executor",
    textOffset: "executor", consultationId: "executor",
  },
} as const;
