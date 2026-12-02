import { z } from "zod";
import type { DbPort } from "@/services/db/port";
import type { Plan } from "@/shared/alexa/v2/plan";
import { gateReader } from "../readers/gates";

/**
 * Entity linking against the cabinet's own records: the words no slot could read are put to a read-only gate (app.alexa_link_entities, migration 239),
 * which answers with the diagnoses and drugs that exist in the active dossiers and look like them. No list of expressions lives in the code:
 * a new diagnosis in the data is linkable the day it is entered. The gate returns labels and counts, never a patient.
 */
const linkResult = z.object({
  diagnoses: z.array(z.object({ code: z.string().nullable(), label: z.string().min(2).max(300), patients: z.number().int().nonnegative() })).max(3),
  medications: z.array(z.object({ name: z.string().min(2).max(300), patients: z.number().int().nonnegative() })).max(3),
}).strict();

type Condition = NonNullable<Plan["filters"]>[number];
export interface Linked { readonly labels: readonly string[]; /** The plan fields to add to the plan that was read. */ readonly plan: (base: Plan) => Pick<Plan, "filters" | "anyOf"> }

const clip = (text: string) => text.trim().slice(0, 80);

export async function linkEntities(db: Pick<DbPort, "rpc">, phrase: string, asOf: string, signal: AbortSignal): Promise<Linked | null> {
  const text = phrase.trim().slice(0, 120);
  if (text.length < 3) return null;
  const found = linkResult.parse(await gateReader(db).rpc("alexa_link_entities", { p_phrase: text, p_as_of: asOf }, signal));
  if (!found.diagnoses.length && !found.medications.length) return null;
  const mk = (field: "diagnosis" | "medication", value: string): Condition => ({ field, op: "eq", value: clip(value) });
  const diagnoses = found.diagnoses.map((d) => mk("diagnosis", d.label)), medications = found.medications.map((m) => mk("medication", m.name));
  // Both a diagnosis and a drug were named: both must hold. Several close readings of one kind: any of them.
  const both = diagnoses.length > 0 && medications.length > 0;
  const pickedDiagnoses = both ? diagnoses.slice(0, 1) : diagnoses, pickedMedications = both ? medications.slice(0, 1) : medications;
  const all = [...pickedDiagnoses, ...pickedMedications];
  const labels = all.map((c) => String(c.value));
  return {
    labels,
    plan: (base) => {
      const shared = base.filters ?? [];
      if (all.length === 1 || both) return { filters: [...shared, ...all] };
      // Several readings of one kind: any of them (groups of at most 4 conditions, up to 4 groups).
      return { anyOf: all.slice(0, 4).map((c) => [c, ...shared]) };
    },
  };
}
