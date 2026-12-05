// WP-H6 — what happened to one Alexa turn, from the codes-only turn log (no question, no answer, no name).
//   node scripts/alexa-v2/diagnostic-tour.mjs <clientTurnId> [log dir, default $MINDCARE_LOG_DIR]
// Prints the stage chain with durations, the slowest stage, the outcome, and whether memory and events were saved.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const [id, dir = process.env.MINDCARE_LOG_DIR] = process.argv.slice(2);
if (!id || !/^[0-9a-f-]{36}$/iu.test(id) || !dir) { console.error("usage: diagnostic-tour.mjs <clientTurnId> [log dir]"); process.exit(2); }
const files = ["alexa-tours.jsonl", ...[1, 2, 3, 4].map((n) => `alexa-tours.jsonl.${n}`)].map((f) => path.join(dir, f)).filter(existsSync);
const line = files.flatMap((f) => readFileSync(f, "utf8").split("\n")).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .find((r) => r?.turn === id);
if (!line) { console.log(`no record for ${id} in ${dir} (the turn did not reach its end on this server, or the log rotated past it)`); process.exit(1); }
const slowest = [...line.stages].sort((a, b) => b.ms - a.ms)[0];
console.log(`turn ${id} — ${line.status} / ${line.outcome}, ${line.ms} ms, attempt ${line.attempt ?? "-"}`);
for (const s of line.stages) console.log(`  ${s.s.padEnd(24)} ${String(s.ms).padStart(7)} ms`);
console.log(`slowest stage: ${slowest ? `${slowest.s} (${slowest.ms} ms)` : "none recorded"}`);
console.log(`memory saved: ${line.persisted ? "yes" : "NO"}; event writes lost: ${line.lostEvents}`);
