// WP-C3 — calibrate τ (identity floor to resolve) and μ (margin over the next) on a written-name suite built from the
// caller-visible roster of the EVAL database, read only. Names never leave this process; only counts are written.
//   npx vitest run --config scripts/alexa-v2/calibration/vitest.config.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { decide, scoreAll, type LexiconRow } from "@/server/alexa/name-index";

const docker = path.join(process.env["LOCALAPPDATA"] ?? "", "Programs", "DockerDesktop", "resources", "bin", "docker.exe");
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();

function roster(): LexiconRow[] {
  const out = execFileSync(docker, ["exec", "mc-p3", "psql", "-U", "postgres", "-d", "mindcare_eval_1204", "-At", "-F", "\t", "-c",
    "select id, coalesce(first_name,''), coalesce(last_name,''), not is_active from app.patients where coalesce(first_name,'')<>'' and coalesce(last_name,'')<>''"], { encoding: "utf8", maxBuffer: 32 * 2 ** 20 });
  return out.split("\n").filter(Boolean).map((l) => { const [id, f, n, a] = l.split("\t"); return { patient_id: id!, first_name: f!, last_name: n!, archived: a === "t" }; });
}

// Deterministic generator: the suite is the same at every run.
let seed = 20261205;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;

/** Realistic mis-writings of a heard name. Each returns null when it does not apply. */
const MISTAKES: Record<string, (s: string) => string | null> = {
  exact: (s) => s,
  reversed: (s) => s.split(" ").reverse().join(" "),
  dropVowel: (s) => { const at = [...s.matchAll(/[aeiou](?=[a-z])/gu)].map((m) => m.index!).filter((i) => i > 0); return at.length ? (() => { const i = pick(at); return s.slice(0, i) + s.slice(i + 1); })() : null; },
  chSh: (s) => (s.includes("ch") ? s.replace("ch", "sh") : s.includes("sh") ? s.replace("sh", "ch") : null),
  kQ: (s) => (/k/u.test(s) ? s.replace("k", "q") : /c(?=[aou])/u.test(s) ? s.replace(/c(?=[aou])/u, "k") : null),
  doubled: (s) => { const m = /([bcdfglmnprst])\1/u.exec(s); if (m) return s.replace(m[0], m[1]!); const n = /[aeiou]([lmnrst])[aeiou]/u.exec(s); return n ? s.replace(n[0], n[0][0]! + n[1]! + n[1]! + n[0][2]!) : null; },
  finalT: (s) => (/t\b/u.test(s) ? s.replace(/t\b/u, "d") : /e\b/u.test(s) ? s.replace(/e\b/u, "") : null),
  ouU: (s) => (s.includes("ou") ? s.replace("ou", "u") : null),
  translit: (s) => { const v: Record<string, string> = { mohamed: "mouhamed", youcef: "youssef", mustapha: "mostefa", yacine: "yassine", fatima: "fatma", mehdi: "mahdi", belkacem: "belkassem", abdelkader: "abdelkadir", walid: "oualid", hocine: "houcine" }; const w = s.split(" ").find((x) => v[x]); return w ? s.replace(w, v[w]!) : null; },
};

it("calibrates τ and μ with no wrong patient picked", () => {
  const rows = roster().filter((r) => !r.archived);
  const fullOf = (r: LexiconRow) => fold(`${r.first_name} ${r.last_name}`);
  const byFull = new Map<string, string[]>();
  for (const r of rows) byFull.set(fullOf(r), [...(byFull.get(fullOf(r)) ?? []), r.patient_id]);
  const cases: { heard: string; truth: string | null; kind: string }[] = [];
  const sample = [...rows].sort(() => rand() - 0.5).slice(0, 300);
  for (const r of sample) for (const [kind, f] of Object.entries(MISTAKES)) {
    const heard = f(fullOf(r));
    if (!heard) continue;
    const owners = byFull.get(fold(heard));
    // A mis-writing that is another patient's real name is not a mis-writing of this one.
    if (owners && !owners.includes(r.patient_id)) continue;
    cases.push({ heard, truth: (byFull.get(fullOf(r))?.length ?? 0) > 1 ? null : r.patient_id, kind });
  }
  // Names nobody carries: a real first name with a real surname never paired.
  const firsts = [...new Set(rows.map((r) => fold(r.first_name)))], lasts = [...new Set(rows.map((r) => fold(r.last_name)))];
  for (let i = 0; cases.filter((c) => c.kind === "absent").length < 300 && i < 5000; i++) {
    const heard = `${pick(firsts)} ${pick(lasts)}`;
    if (!byFull.has(heard)) cases.push({ heard, truth: null, kind: "absent" });
  }
  const scored = cases.map((c) => ({ ...c, scored: scoreAll(rows, c.heard) }));
  const grid: { tau: number; margin: number; wrong: number; resolved: number; asked: number; absent: number }[] = [];
  for (let tau = 0.8; tau <= 1.0001; tau += 0.02) for (let margin = 0.04; margin <= 0.2001; margin += 0.04) {
    let wrong = 0, resolved = 0, asked = 0, absent = 0;
    for (const c of scored) {
      const d = decide(c.scored, { tau, margin });
      if (d.kind === "resolved") { if (d.patientId === c.truth) resolved++; else wrong++; } else if (d.kind === "ask") asked++; else absent++;
    }
    grid.push({ tau: +tau.toFixed(2), margin: +margin.toFixed(2), wrong, resolved, asked, absent });
  }
  const safe = grid.filter((g) => g.wrong === 0).sort((a, b) => b.resolved - a.resolved || b.margin - a.margin || b.tau - a.tau);
  const chosen = safe[0] ?? null;
  const perKind = Object.fromEntries([...new Set(cases.map((c) => c.kind))].map((k) => {
    const of = scored.filter((c) => c.kind === k);
    const d = chosen ? of.map((c) => decide(c.scored, chosen)) : [];
    return [k, { n: of.length, resolvedRight: d.filter((x, i) => x.kind === "resolved" && x.patientId === of[i]!.truth).length, asked: d.filter((x) => x.kind === "ask").length,
      askedWithTruth: d.filter((x, i) => x.kind === "ask" && x.candidates.some((s) => s.patientId === of[i]!.truth)).length, absent: d.filter((x) => x.kind === "absent").length }];
  }));
  const result = { suite: { cases: cases.length, roster: rows.length, seed: 20261205 }, chosen, perKind, grid };
  const frozen = { ...result, hash: createHash("sha256").update(JSON.stringify(result)).digest("hex").slice(0, 16) };
  writeFileSync(path.join(process.cwd(), "src", "server", "alexa", "name-thresholds.json"), `${JSON.stringify({ tau: chosen?.tau, margin: chosen?.margin, hash: frozen.hash, suite: result.suite }, null, 1)}\n`);
  writeFileSync(path.join(process.cwd(), ".eval-out", "calibration-noms.json"), JSON.stringify(frozen, null, 1));
  console.log(JSON.stringify({ suite: result.suite, chosen, perKind }, null, 1));
  expect(chosen).not.toBeNull();
});
