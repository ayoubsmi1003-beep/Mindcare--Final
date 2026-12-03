// Evaluation harness only (ALEXA_TRACE=1): which gate was read with which spec. Ids, dates of a window and closed words stay; every other text is masked.
const CLOSED_WORDS = new Set(["mode", "view", "population", "field", "op", "sort", "status", "statuses", "state", "kind", "section", "dateAxis"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function gateSpec(value: unknown, key = ""): unknown {
  // A filter value (age, amount, name) and a vector are masked whatever their type.
  if (/^(?:p_)?(?:value|embedding_json)$/u.test(key) && typeof value !== "boolean") return "[text]";
  // The main gates receive their spec as a JSON string.
  if (key === "p_spec" && typeof value === "string") { try { return gateSpec(JSON.parse(value)); } catch { return "[text]"; } }
  if (Array.isArray(value)) return value.map((item) => gateSpec(item, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, gateSpec(v, k)]));
  if (typeof value !== "string") return value;
  if (UUID.test(value) || (/^(?:p_)?(?:from|to|as_of)$/u.test(key) && /^\d{4}-\d{2}-\d{2}/u.test(value))) return value;
  return CLOSED_WORDS.has(key.replace(/^p_/u, "")) && /^[a-z_]{1,40}$/u.test(value) ? value : "[text]";
}

export interface GateCall { readonly gate: string; readonly spec: unknown }

export function recordingGates<P extends object>(port: P, into: GateCall[]): P {
  const inner = port as unknown as { rpc: (name: string, args?: unknown) => unknown };
  return { ...port, rpc: (name: string, args?: unknown) => { into.push({ gate: name, spec: gateSpec(args ?? {}) }); return inner.rpc(name, args); } };
}
