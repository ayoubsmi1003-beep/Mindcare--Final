// The engine switch picks the model file and its fingerprint together; v1 keeps MiniCPM.
import { afterEach, describe, expect, it, vi } from "vitest";

async function pin(engine: string, modelId = "") {
  vi.stubEnv("ALEXA_ENGINE", engine);
  vi.stubEnv("ALEXA_V2_MODEL_ID", modelId);
  vi.resetModules();
  const { LOCAL_MODEL_PIN } = await import("@/server/alexa/local-model");
  return [LOCAL_MODEL_PIN.model, LOCAL_MODEL_PIN.sha256.slice(0, 8)];
}
afterEach(() => vi.unstubAllEnvs());

describe("alexa model pin", () => {
  it("keeps MiniCPM for v1", async () => {
    expect(await pin("")).toEqual(["MiniCPM-V-4_7-1B-Q4_K_M.gguf", "588c6c94"]);
  });
  it("pins Qwen3 4B for v2", async () => {
    expect(await pin("v2")).toEqual(["Qwen3-4B-Q4_K_M.gguf", "7485fe6f"]);
  });
  it("selects MedGemma 2 only on the explicit candidate id (M1, ADR-057)", async () => {
    expect(await pin("v2", "medgemma-2-e4b-it-q4km")).toEqual(["medgemma-2-E4B-it-Q4_K_M.gguf", "dd1faa93"]);
    expect(await pin("v2", "inconnu")).toEqual(["Qwen3-4B-Q4_K_M.gguf", "7485fe6f"]);
    expect(await pin("", "medgemma-2-e4b-it-q4km")).toEqual(["MiniCPM-V-4_7-1B-Q4_K_M.gguf", "588c6c94"]);
  });
});
