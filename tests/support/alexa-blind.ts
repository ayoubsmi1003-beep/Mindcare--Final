// Shared by the blind checks: tests/blind/plans.json was written without sight of the implementation and is never used to train or tune.
import { readFileSync } from "node:fs";
import path from "node:path";
import { planSchema } from "@/shared/alexa/v2/plan";
import { resolvePeriod } from "@/server/alexa/v2/period";

export interface BlindItem { id: string; turns: { q: string; gold: Record<string, unknown> }[] }
const KEYS = ["intent", "output", "status", "section", "view", "finance", "target", "kind", "period", "compare", "filters", "sort", "population", "limit"] as const;
const norm = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : Array.isArray(x) ? [...x].map((e) => JSON.stringify(e)).sort() : x));

/** The gold was written with guessed enum names; they are renamed to the schema's own, never to what the system answers. Gold the schema still rejects is skipped and counted. */
const RENAME: Record<string, Record<string, string>> = { finance: { revenue: "overview" }, kind: { prescription: "ordonnance", certificate: "certificat_medical" }, target: { settings: "parametres" } };
const fix = (o: unknown): unknown => Array.isArray(o) ? o.map(fix) : o && typeof o === "object"
  ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "value" && (v === "female" || v === "male") ? (v === "female" ? "F" : "M") : typeof v === "string" && RENAME[k]?.[v] ? RENAME[k]![v] : fix(v)])) : o;

export function loadBlind(): { good: BlindItem[]; skipped: number } {
  const items = JSON.parse(readFileSync(path.resolve("tests/blind/plans.json"), "utf8")) as BlindItem[];
  const kept = items.map((i) => ({ ...i, turns: i.turns.map((t) => ({ ...t, gold: fix(t.gold) as Record<string, unknown> })) }));
  const good = kept.filter((i) => i.turns.every((t) => planSchema.safeParse(t.gold).success));
  return { good, skipped: kept.length - good.length };
}

/** Same meaning = same structured request: every slot and the kind of subject must agree. */
const AS_OF = "2026-12-02T09:00:00+01:00";
const DEFAULTS: Record<string, unknown> = { population: "active", output: "list", subject: undefined };
/** A value is compared by meaning: a default equals nothing said, and a period by the window it resolves to. */
const meaning = (k: string, v: unknown): string => {
  if (v === undefined || v === null || v === DEFAULTS[k]) return "null";
  if ((k === "period" || k === "compare") && typeof v === "string") return JSON.stringify(resolvePeriod(v, AS_OF) ?? v);
  return norm(v);
};
export function agree(got: Record<string, unknown>, gold: Record<string, unknown>) {
  const wrong: string[] = KEYS.filter((k) => meaning(k, got[k]) !== meaning(k, gold[k]));
  const subject = (got["subject"] as { ref?: string } | undefined)?.ref === (gold["subject"] as { ref?: string } | undefined)?.ref;
  return { ok: !wrong.length && subject, wrong: subject ? wrong : [...wrong, "subject"] };
}
