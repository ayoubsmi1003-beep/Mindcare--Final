import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { diagnosticPlan } from "@/server/alexa/v2/diagnostic";

afterEach(() => vi.unstubAllEnvs());
const file = () => {
  const f = path.join(mkdtempSync(path.join(tmpdir(), "diag-")), "plans.json");
  writeFileSync(f, JSON.stringify({ "une question": { intent: "agenda", subject: { ref: "none" }, output: "count" }, "plan invalide": { intent: "inconnu" } }));
  return f;
};

describe("alexa v2 diagnostic injection", () => {
  it("is off unless BOTH the trace flag and the diagnostic file are set (never in a cabinet)", () => {
    const f = file();
    expect(diagnosticPlan("une question")).toBeNull();
    vi.stubEnv("ALEXA_DIAG", f);
    expect(diagnosticPlan("une question")).toBeNull();
    vi.unstubAllEnvs(); vi.stubEnv("ALEXA_TRACE", "1");
    expect(diagnosticPlan("une question")).toBeNull();
  });
  it("returns the plan written for that exact text, and nothing for another text or an invalid plan", () => {
    vi.stubEnv("ALEXA_TRACE", "1"); vi.stubEnv("ALEXA_DIAG", file());
    expect(diagnosticPlan("une question")).toMatchObject({ intent: "agenda", output: "count" });
    expect(diagnosticPlan("une autre")).toBeNull();
    expect(diagnosticPlan("plan invalide")).toBeNull();
  });
});
