// The engine switch picks the model file and its fingerprint together; v1 keeps MiniCPM.
import { afterEach, describe, expect, it, vi } from "vitest";

async function pin(engine: string) {
  vi.stubEnv("ALEXA_ENGINE", engine);
  vi.resetModules();
  const { LOCAL_MODEL_PIN } = await import("@/server/alexa/local-model");
  return [LOCAL_MODEL_PIN.model, LOCAL_MODEL_PIN.sha256.slice(0, 8)];
}
afterEach(() => vi.unstubAllEnvs());

describe("alexa model pin", () => {
  it("keeps MiniCPM for v1", async () => {
    expect(await pin("")).toEqual(["MiniCPM-V-4_7-1B-Q4_K_M.gguf", "588c6c94"]);
  });
  it("pins Qwen3.5 2B for v2", async () => {
    expect(await pin("v2")).toEqual(["Qwen3.5-2B-lms-Q4_K_M.gguf", "0bfe35af"]);
  });
});
