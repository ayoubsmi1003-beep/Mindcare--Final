import { normaliserModeleGratuit, type ModeleGratuit } from "@/server/egress/modeles-gratuits";

/**
 * Free-only policy requested on 2026-10-04. Catalogue prices, real synthetic
 * qualification and the immutable zero-price transport ceiling all apply.
 * Gemini is restricted to a confirmed unpaid project and synthetic deployment.
 */
/** Current delivery pins. All active Alexa transports import these values. */
// One resident model per process: ALEXA_ENGINE=v2 runs on the planner model the owner chose (T4.3, 2026-12-01),
// so every recorded provenance carries the model that really answered.
export const ALEXA_CONVERSATION_MODEL = "MiniCPM-V-4_7-1B-Q4_K_M.gguf"; // read by scripts/prepare-alexa-model.mjs: keep this exact form
// Owner decision 2026-12-03: Qwen3-4B (official Qwen Q4_K_M, Apache-2.0) is the main engine: 81 % of blind intents against 30 % for Qwen3.5-2B. Packaged since 2026-12-05 (v2 default); read by scripts/lib/alexa-package-integrity.mjs: keep this exact form.
export const ALEXA_V2_MODEL = "Qwen3-4B-Q4_K_M.gguf";
// M1 candidate (ADR-057, owner 2026-12-20): MedGemma 2 E4B-it Q4_K_M (ggml-org), selected only by explicit env id; Qwen stays the default and the rollback.
export const ALEXA_V2_CANDIDATE_MODEL = "medgemma-2-E4B-it-Q4_K_M.gguf"; // read by scripts/lib/alexa-package-integrity.mjs: keep this exact form
export const ALEXA_V2_MODEL_ID = process.env["ALEXA_V2_MODEL_ID"] === "medgemma-2-e4b-it-q4km" ? ALEXA_V2_CANDIDATE_MODEL : ALEXA_V2_MODEL;
export const ACTIVE_CONVERSATION_MODEL = process.env["ALEXA_ENGINE"] === "v2" ? ALEXA_V2_MODEL_ID : ALEXA_CONVERSATION_MODEL;
// Retained provider pin for dormant cloud qualification; conversation uses local MiniCPM.
export const ALEXA_DIRECT_MODEL = "gemini-3.5-flash";
// Delivery speech is local only. These identifiers are the ones the native
// worker reports; no provider key or network transport exists on the voice path.
export const ALEXA_STT_MODEL = "faster-whisper-small-int8";
export const ALEXA_TTS_MODEL = "piper-siwis-medium";
export const ALEXA_TTS_VOICE = "siwis";
export const ALEXA_LIVE_MODEL = "gemini-3.8-live";

// Legacy free-pool qualification policy; not Alexa's delivery transport.
export const ALEXA_PRIMARY_MODEL = "qwen/qwen3.8-27b:free";
export const ALEXA_GEMINI_FREE_MODEL = "gemini-3.5-flash-lite";
// Smallest general text model listed in Groq's Free Plan limits (2026-10-04).
export const ALEXA_GROQ_FREE_MODEL = "openai/gpt-oss-20b";
export const ALEXA_PROVIDER_POLICY = Object.freeze({
  data_collection: "deny" as const, zdr: true, require_parameters: true,
  max_price: Object.freeze({ prompt: 0, completion: 0 }), sort: "latency" as const,
});

/** Preference only; selection must still pass catalogue and qualification. */
export function isAlexaPrimaryModelId(id: unknown): id is string {
  return id === ALEXA_PRIMARY_MODEL;
}

export function isFreeAlexaModelId(id: unknown): id is string {
  return typeof id === "string" && id.length <= 160
    && /^[a-z0-9][a-z0-9._-]{0,79}\/[a-z0-9][a-z0-9._-]{1,140}:free$/.test(id);
}

/** Metadata is necessary, never sufficient: a real privacy-compatible probe must also pass. */
export function normaliseAlexaModel(value: unknown): ModeleGratuit | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as { id?: unknown; pricing?: unknown };
  if (!isFreeAlexaModelId(raw.id) || typeof raw.pricing !== "object" || raw.pricing === null) return null;
  const prices = Object.values(raw.pricing);
  if (prices.some((price) => price !== 0 && !(typeof price === "string" && /^0(?:\.0+)?$/.test(price)))) return null;
  return normaliserModeleGratuit(value);
}
