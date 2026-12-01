import { AgentReadError } from "@/shared/alexa/agent";

/**
 * The plan cannot carry a record ID (strict schema) and resolution only takes IDs from the page, the memory or a
 * resolved name. This is the second half of the guard: a read scoped to patients may only return those patients.
 */
export function assertScope(rows: readonly { readonly patientId: string | null }[], allowed: readonly string[] | undefined): void {
  if (!allowed) return;
  const set = new Set(allowed);
  if (rows.some((row) => !row.patientId || !set.has(row.patientId))) throw new AgentReadError("malformed");
}
