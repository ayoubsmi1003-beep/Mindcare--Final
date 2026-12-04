import { describe, expect, it } from "vitest";

import { nextMemory, emptyMemory } from "@/server/alexa/v2/memory";
import { resolvePlan, type Memory } from "@/server/alexa/v2/resolve";
import type { Plan } from "@/shared/alexa/v2/plan";

const A = "00000000-0000-4000-8000-00000000000a", B = "00000000-0000-4000-8000-00000000000b", C = "00000000-0000-4000-8000-00000000000c";
const db = { rpc: async () => ({ ok: true as const, data: [] }) };
const resolve = (plan: Partial<Plan>, memory: Memory, page?: string) => resolvePlan(db, { intent: "patient", ...plan } as Plan,
  { question: "q", pagePatientId: page, memory, asOf: "2026-12-04T09:00:00Z", signal: new AbortController().signal });

describe("conversation referents", () => {
  it("answers « son » about the patient asked about on this screen, and leaves the screen patient alone", async () => {
    // In A's consultation, a question about B was answered.
    const memory = nextMemory(emptyMemory, { patientId: B, page: A, plan: { intent: "patient", subject: { ref: "named", name: "b" } } });
    expect(await resolve({ subject: { ref: "focus" } }, memory, A)).toMatchObject({ ok: true, patientId: B });
    expect(await resolve({ subject: { ref: "page" } }, memory, A)).toMatchObject({ ok: true, patientId: A });
    // The doctor moved to C: « son » could be either, so it is asked.
    expect(await resolve({ subject: { ref: "focus" } }, memory, C)).toMatchObject({ ok: false });
  });

  // Random sequences of turns: the invariants of CONVERSATION_MEMORY §6.
  it("never reads a patient outside the screen, the conversation or the last list, whatever the sequence", async () => {
    let seed = 7;
    const pick = <T,>(list: readonly T[]) => list[(seed = (seed * 1103515245 + 12345) % 2147483648) % list.length]!;
    for (let run = 0; run < 200; run++) {
      let memory: Memory = emptyMemory;
      let page: string | undefined;
      for (let turn = 0; turn < 20; turn++) {
        page = pick([page, page, A, C, undefined]);
        const before = page;
        const ref = pick(["page", "focus", "listItem", "list", "none"] as const);
        const known = new Set([page, memory.focusPatientId, ...memory.listIds].filter(Boolean));
        const result = await resolve({ subject: { ref, ...(ref === "listItem" ? { ordinal: pick([1, 2, -1]) } : {}) } }, memory, page);
        if (result.ok) for (const id of [result.patientId, ...(result.patientIds ?? [])].filter(Boolean)) expect(known.has(id)).toBe(true);
        expect(page).toBe(before);
        const answered = pick([B, A, undefined]);
        memory = nextMemory(memory, { patientId: answered, page, listIds: pick([undefined, [A, B], [C]]), plan: { intent: "patient", subject: { ref: "none" } } });
      }
    }
  });
});
