import { describe, expect, it } from "vitest";
import { StageClock } from "@/server/alexa/v2/stage-log";

describe("alexa v2 stage log (H6)", () => {
  it("records stage durations and codes, and never free text", () => {
    const clock = new StageClock();
    clock.mark("analysis");
    clock.mark("context");
    clock.mark("Karim Zerbouti prend de la sertraline"); // never a code: refused
    const record = clock.record("11111111-1111-4111-8111-111111111111", { outcome: "answered", status: "completed", persisted: true, lostEvents: 0, attempt: 1 });
    expect((record["stages"] as { s: string }[]).map((s) => s.s)).toEqual(["analysis", "context"]);
    const free = clock.record("x", { outcome: "a patient called Zerbouti", status: "completed", persisted: false, lostEvents: 2, attempt: null });
    expect(free["outcome"]).toBe("other");
    expect(JSON.stringify(free)).not.toMatch(/zerbouti|sertraline/iu);
  });
});
