import { describe, expect, it } from "vitest";
import { emptyMemory, nextMemory, readMemory } from "@/server/alexa/v2/memory";

const id = "11111111-1111-4111-8111-111111111111";

describe("alexa v2 memory", () => {
  it("survives a restart through the stored JSON", () => {
    const memory = nextMemory(emptyMemory, { patientId: id, listIds: [id], plan: { intent: "agenda", subject: { ref: "none" } } });
    expect(readMemory([JSON.parse(JSON.stringify(memory))])).toEqual(memory);
  });
  it("keeps the list and last question across a turn that adds none", () => {
    const first = nextMemory(emptyMemory, { listIds: [id], plan: { intent: "agenda", subject: { ref: "none" } } });
    const second = nextMemory(first, { plan: { intent: "clarify", subject: { ref: "none" } } });
    expect(second.listIds).toEqual([id]);
    expect(second.lastPlan?.intent).toBe("agenda");
  });
  it("ignores anything unreadable", () => {
    for (const value of [null, [], { listIds: ["x"] }, "{}"]) expect(readMemory(value)).toEqual(emptyMemory);
  });
});
