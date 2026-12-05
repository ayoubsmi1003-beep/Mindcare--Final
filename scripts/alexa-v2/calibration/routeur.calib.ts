// WP-D5 — how precise is « sure » at each router confidence? Gold intents come from intentions.dev.json (written from the
// SQL oracles, never from an answer). Only stand-alone turns (no conversation) with one gold intent are used; the doctor
// set and HC-1 are never used here. Writes counts only.
//   npx vitest run --config scripts/alexa-v2/calibration/vitest.config.mjs routeur
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { routePlan } from "@/server/alexa/v2/router";
import { planFor } from "@/server/alexa/v2/slots";

type Case = { id: string; family: string; conversation: string | null; turn: number; say: string; appContext: { patientId: string | null; page: string } };
const root = process.cwd();
const cases = JSON.parse(readFileSync(path.join(root, "tests/eval/alexa-v2-555/familles.dev.json"), "utf8")) as Case[];
const gold = JSON.parse(readFileSync(path.join(root, "tests/eval/alexa-v2-555/intentions.dev.json"), "utf8")) as Record<string, { intent?: string[] }>;

it("measures intent precision by router confidence", async () => {
  const rows: { p: number; ok: boolean; sure: boolean; covered: boolean; whole: boolean }[] = [];
  for (const c of cases) {
    if (c.conversation) continue;
    const intent = (gold[c.id] ?? gold[c.family])?.intent;
    if (!intent || intent.length !== 1) continue;
    const pagePatient = !!c.appContext.patientId;
    const routed = await routePlan(c.say, { listSize: 0, pagePatient, focusPatient: false, page: c.appContext.page, lastPlan: null }, "2026-12-05T09:00:00+01:00");
    if (!routed || routed.p === undefined) continue;
    // Coverage arbiter (candidate rule): in the uncertain band, the top reading is kept only when its slots read every word and
    // the runner-up's do not (or the runner-up reads the same intent).
    const state = { listSize: 0, pagePatient, focusPatient: false, page: c.appContext.page };
    const top = planFor(routed.label!, c.say, state, "2026-12-05T09:00:00+01:00"), alt = routed.alt ? planFor(routed.alt, c.say, state, "2026-12-05T09:00:00+01:00") : null;
    const covered = !top.unread?.length && (!alt || !!alt.unread?.length || alt.plan.intent === top.plan.intent);
    const whole = !routed.sure && !routed.unread?.length && routed.plan.intent !== "clarify" && routed.plan.intent !== "book" && !!(routed.plan.status?.length || routed.plan.filters?.length);
    rows.push({ p: routed.p, ok: routed.plan.intent === intent[0], sure: routed.sure, covered, whole });
  }
  const rule = (lo: number, hi: number) => { const kept = rows.filter((r) => r.p >= hi || (r.p >= lo && r.covered)); return { lo, hi, n: kept.length, precision: kept.length ? +(kept.filter((r) => r.ok).length / kept.length).toFixed(3) : null }; };
  const arbiter = [[0.2, 0.45], [0.25, 0.45], [0.25, 0.4], [0.3, 0.45], [0.15, 0.45]].map(([lo, hi]) => rule(lo!, hi!));
  const at = (t: number) => { const above = rows.filter((r) => r.p >= t); return { t, n: above.length, precision: above.length ? +(above.filter((r) => r.ok).length / above.length).toFixed(3) : null }; };
  const table = [0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7].map(at);
  const sure = rows.filter((r) => r.sure);
  const result = { cases: rows.length, correct: rows.filter((r) => r.ok).length, sureNow: { n: sure.length, precision: +(sure.filter((r) => r.ok).length / Math.max(1, sure.length)).toFixed(3) }, table, arbiter, readWhole: { n: rows.filter((r) => r.whole).length, precision: +(rows.filter((r) => r.whole && r.ok).length / Math.max(1, rows.filter((r) => r.whole).length)).toFixed(3) } };
  writeFileSync(path.join(root, ".eval-out", "calibration-routeur.json"), JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result));
  expect(rows.length).toBeGreaterThan(30);
});
