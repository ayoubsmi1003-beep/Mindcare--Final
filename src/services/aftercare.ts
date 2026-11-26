import { z } from "zod";
import { fr } from "@/i18n/fr";
import { db } from "./db";
import { toAppError } from "./errors";
import { err, ok, type Result } from "./result";
import {
  AftercareBindingSchema, AftercareEventSchema, AftercareObjectSchema, AftercarePublicationSchema,
  type AftercareBinding, type AftercareEvent, type AftercareObject, type AftercarePublication,
} from "./aftercare-contracts";

function invalid<T>(): Result<T> {
  return err({ code: "regle-metier", message: fr.patients.reponseIncoherente, technical: "schema", context: "aftercare" });
}
async function checked<T>(run: () => Promise<Result<readonly unknown[]>>, schema: z.ZodType<T>, one = false): Promise<Result<T[]>> {
  try {
    const result = await run();
    if (!result.ok) return result;
    const parsed = z.array(schema).safeParse(result.data);
    return parsed.success && (!one || parsed.data.length === 1) ? ok(parsed.data) : invalid();
  } catch (cause) { return err(toAppError(cause, "aftercare")); }
}
const uuid = z.string().uuid();
const BindingInput = z.object({ bindingId: uuid, patientId: uuid, portalPatientId: uuid, relationship: z.enum(["self", "guardian"]), evidence: z.string().trim().min(1).max(2000), consentVersion: z.number().int().positive().max(2147483647), confirmed: z.literal(true) }).strict();
export type VerifyAftercareBindingInput = z.infer<typeof BindingInput>;

export async function verifyAftercareBinding(input: VerifyAftercareBindingInput): Promise<Result<AftercareBinding[]>> {
  const p = BindingInput.safeParse(input);
  if (!p.success) return invalid();
  return checked(() => db().rpc("verify_aftercare_binding", { p_binding: p.data.bindingId, p_patient: p.data.patientId, p_portal_patient: p.data.portalPatientId, p_relationship: p.data.relationship, p_evidence: p.data.evidence, p_consent_version: p.data.consentVersion, p_confirmed: p.data.confirmed }), AftercareBindingSchema, true);
}
export async function listAftercareBindings(patientId: string): Promise<Result<AftercareBinding[]>> {
  if (!uuid.safeParse(patientId).success) return invalid();
  return checked(() => db().rpc("list_aftercare_bindings", { p_patient: patientId }), AftercareBindingSchema);
}
export async function listAftercareObjects(patientId: string, limit = 25, offset = 0): Promise<Result<AftercareObject[]>> {
  if (!uuid.safeParse(patientId).success || !z.number().int().min(1).max(50).safeParse(limit).success || !z.number().int().nonnegative().safeParse(offset).success) return invalid();
  return checked(() => db().rpc("list_aftercare_objects", { p_patient: patientId, p_limit: limit, p_offset: offset }), AftercareObjectSchema);
}
export async function publishAftercareObject(input: { bindingId: string; objectId: string; expectedVersion: number; requestId: string; confirmed: true; publication: AftercarePublication }): Promise<Result<AftercareEvent[]>> {
  const p = z.object({ bindingId: uuid, objectId: uuid, expectedVersion: z.number().int().nonnegative().max(2147483646), requestId: uuid, confirmed: z.literal(true), publication: AftercarePublicationSchema }).strict().safeParse(input);
  if (!p.success) return invalid();
  return checked(() => db().rpc("publish_aftercare_object", { p_binding: p.data.bindingId, p_object: p.data.objectId, p_expected_version: p.data.expectedVersion, p_kind: p.data.publication.kind, p_body: JSON.stringify(p.data.publication.body), p_request: p.data.requestId, p_confirmed: p.data.confirmed }), AftercareEventSchema, true);
}
export async function readAftercareObject(bindingId: string, objectId: string, version: number): Promise<Result<AftercareObject[]>> {
  if (!uuid.safeParse(bindingId).success || !uuid.safeParse(objectId).success || !z.number().int().positive().safeParse(version).success) return invalid();
  return checked(() => db().rpc("read_aftercare_object", { p_binding: bindingId, p_object: objectId, p_version: version }), AftercareObjectSchema, true);
}
export async function revokeAftercareBinding(bindingId: string, confirmed: true): Promise<Result<void>> {
  if (!uuid.safeParse(bindingId).success || confirmed !== true) return invalid();
  try {
    const result = await db().rpc("revoke_aftercare_binding", { p_binding: bindingId, p_confirmed: confirmed });
    return result.ok ? ok(undefined) : result;
  } catch (cause) { return err(toAppError(cause, "aftercare")); }
}

const ClinicalSource = z.object({ id: uuid, kind: z.enum(["treatment", "appointment"]), sourceVersion: z.string().min(1), publicationVersion: z.number().int().nonnegative(), body: z.record(z.string(), z.unknown()) }).strict();
export type AftercareClinicalSource = z.infer<typeof ClinicalSource>;
export async function listAftercareClinicalSources(patientId: string): Promise<Result<AftercareClinicalSource[]>> {
  if (!uuid.safeParse(patientId).success) return invalid();
  // DbPort unwraps one scalar row; SETOF jsonb with several rows keeps the SQL column.
  const response = z.union([ClinicalSource, z.object({ list_aftercare_clinical_sources: ClinicalSource }).transform(row => row.list_aftercare_clinical_sources)]);
  return checked(() => db().rpc("list_aftercare_clinical_sources", { p_patient: patientId }), response);
}
export async function publishAftercareClinicalSnapshot(input: { bindingId: string; kind: "treatment" | "appointment"; sourceId: string; sourceVersion: string; expectedVersion: number; schedule: string[]; asNeeded: boolean; requestId: string; confirmed: true }): Promise<Result<AftercareEvent[]>> {
  const parsed = z.object({ bindingId: uuid, kind: z.enum(["treatment", "appointment"]), sourceId: uuid, sourceVersion: z.string().min(1).max(80), expectedVersion: z.number().int().nonnegative(), schedule: z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)).max(24), asNeeded: z.boolean(), requestId: uuid, confirmed: z.literal(true) }).strict().safeParse(input);
  if (!parsed.success) return invalid();
  const p = parsed.data;
  return checked(() => db().rpc("publish_aftercare_clinical_snapshot", { p_binding: p.bindingId, p_kind: p.kind, p_source: p.sourceId, p_source_version: p.sourceVersion, p_expected_version: p.expectedVersion, p_schedule: JSON.stringify(p.schedule), p_as_needed: p.asNeeded, p_request: p.requestId, p_confirmed: p.confirmed }), AftercareEventSchema, true);
}

// ── V2 (forward 237): radar and series. Read-only, audited in SQL; ordering only, never a diagnosis. ──
const num = z.union([z.number(), z.string()]).transform(Number).pipe(z.number().finite());
const when = z.union([z.string(), z.date()]).transform(v => (v instanceof Date ? v.toISOString() : v));
export const RADAR_REASONS = ["mood_drop", "difficult_days", "sleep_drop", "missed_doses", "effects", "silence", "unread", "improving"] as const;
const RadarRow = z.object({
  patient_id: uuid, first_name: z.string(), last_name: z.string(), binding_id: uuid, last_signal_at: when.nullable(),
  checkins_recent: num, checkins_baseline: num, mood_recent: num.nullable(), mood_baseline: num.nullable(), sleep_recent: num.nullable(), sleep_baseline: num.nullable(),
  difficult_recent: num, doses_recorded: num, doses_missed: num, effects_recent: num, unread: num, days_silent: num.nullable(),
  mood_trend: z.array(z.number().int().min(1).max(3).nullable()).nullable(), reasons: z.array(z.enum(RADAR_REASONS)), attention: num,
}).passthrough();
export type AftercareRadarRow = z.infer<typeof RadarRow>;
/** Ranked by attention, then by the freshest signal. */
export async function listAftercareRadar(days = 14): Promise<Result<AftercareRadarRow[]>> {
  if (!z.number().int().min(7).max(30).safeParse(days).success) return invalid();
  const rows = await checked(() => db().rpc("list_aftercare_radar", { p_days: days }), RadarRow);
  return rows.ok ? ok([...rows.data].sort((a, b) => b.attention - a.attention || (b.last_signal_at ?? "").localeCompare(a.last_signal_at ?? ""))) : rows;
}
const SeriesDay = z.object({ day: z.string(), mood: z.number().int().min(1).max(3).nullable(), emotion: z.string().nullable(), sleep: num.nullable(), taken: num, missed: num });
const Series = z.object({
  patientId: uuid, bindingId: uuid, from: z.string(), to: z.string(), days: z.array(SeriesDay),
  treatments: z.array(z.object({ objectId: uuid, name: z.string().nullable(), dose: z.string().nullable(), status: z.string().nullable(), version: z.number().int(), at: z.string() })),
  effects: z.array(z.object({ at: when, text: z.string().nullable(), treatmentId: z.string().nullable() })),
});
export type AftercareSeries = z.infer<typeof Series>;
export async function getAftercareSeries(patientId: string, days = 90): Promise<Result<AftercareSeries>> {
  if (!uuid.safeParse(patientId).success || !z.number().int().min(14).max(180).safeParse(days).success) return invalid();
  // A scalar jsonb gate comes back as the object itself (http adapter) or wrapped in its column (pg adapter).
  const rows = await checked(() => db().rpc("get_aftercare_series", { p_patient: patientId, p_days: days }), z.union([Series, z.object({ get_aftercare_series: Series }).transform(v => v.get_aftercare_series)]), true);
  return rows.ok ? ok(rows.data[0]!) : rows;
}
