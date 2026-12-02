// Planner accuracy and speed on a real local model (T4.3). Skipped unless asked:
//   MINDCARE_LIVE_MODEL=1 [PLANNER_GGUF=<file.gguf>] pnpm vitest run alexa-v2-planner-live
// Without PLANNER_GGUF the application's own model and path are used.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { request as httpRequest } from "node:http";
import { freemem, totalmem } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { releaseLocalModel } from "@/server/alexa/local-model";
import { buildLocalRequest, parseLocalCompletion } from "@/server/alexa/local-model-protocol";
import { planQuestion, warmPlanner, type PlannerInfer, type PlannerState } from "@/server/alexa/v2/planner";
import { planJsonSchema } from "@/shared/alexa/v2/plan";
import { validatePlan } from "@/server/alexa/v2/validate";
import { agree, loadBlind } from "../support/alexa-blind";

// Fresh wordings with the intent each must give. Never taken from a campaign.
const CASES: readonly (readonly [string, string])[] = [
  ["planning d'après-demain, ça donne quoi", "agenda"],
  ["messieurs âgés de moins de trente ans : leur effectif", "patients"],
  ["diagnostics notés chez cette personne", "patient"],
  ["recette encaissée sur novembre", "finance"],
  ["ouvrages de référence : conduite du sevrage en benzodiazépines", "book"],
  ["bascule vers l'écran documents", "navigate"],
  ["supprime ce rdv fixé demain en matinée", "action"],
  ["certificats délivrés depuis dimanche", "documents"],
  ["fiches dépourvues de pièce d'identité", "patients"],
  ["posologie en vigueur chez cette personne", "patient"],
  ["séances de décembre restées sans signature", "consultations"],
  ["montant total des charges du cabinet", "finance"],
];
const state: PlannerState = { page: "/jarvis", pagePatient: false, focusPatient: true, listSize: 0, lastPlan: null };

/** Working set of the model server, in MB (Windows tasklist, last CSV field, digits only; any locale). */
function serverMemoryMb(): number {
  try {
    const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq llama-server.exe", "/FO", "CSV", "/NH"], { encoding: "latin1" });
    const last = out.trim().split('","').at(-1) ?? "";
    return Number(last.replace(/\D/gu, "")) / 1024;
  } catch { return 0; }
}

async function external(gguf: string): Promise<{ infer: PlannerInfer; server: ChildProcess }> {
  const runtime = path.resolve(".cache/alexa/minicpm/runtime-b11429"), port = 8391;
  const server = spawn(path.join(runtime, "llama-server.exe"), ["-m", gguf, "--host", "127.0.0.1", "--port", String(port), "-c", process.env["PLANNER_CTX"] ?? "4096", "-t", process.env["PLANNER_THREADS"] ?? "3",
    "--parallel", "1", "--gpu-layers", "0", "--jinja", "--log-disable", "--no-webui"], { cwd: runtime, stdio: "ignore", windowsHide: true });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 600; i++) {
    if (server.exitCode !== null) throw new Error("llama-server stopped");
    if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const infer: PlannerInfer = async (messages, signal) => {
    const body = JSON.stringify(buildLocalRequest(messages, { jsonSchema: planJsonSchema(), maxOutputTokens: 350 }));
    // A slow machine may think for many minutes: no client timeout (node's fetch gives up after five).
    const text = await new Promise<string>((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port, path: "/v1/chat/completions", method: "POST", headers: { "Content-Type": "application/json" }, timeout: 0 }, (res) => {
        const parts: Buffer[] = []; res.on("data", (c: Buffer) => parts.push(c)); res.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      });
      req.on("error", reject); signal.addEventListener("abort", () => req.destroy(), { once: true }); req.end(body);
    });
    try { const done = parseLocalCompletion(text); return done.kind === "answer" ? done.text : ""; } catch { return ""; }
  };
  return { infer, server };
}

describe.runIf(process.env["MINDCARE_LIVE_MODEL"] === "1")("alexa v2 planner on a local model", () => {
  it("reads fresh wordings", async () => {
    const signal = new AbortController().signal, gguf = process.env["PLANNER_GGUF"];
    const other = gguf ? await external(gguf) : null;
    let right = 0, start = Date.now();
    const times: number[] = [];
    try {
      if (other) await planQuestion("bonjour", state, signal, other.infer); else await warmPlanner(signal);
      process.stdout.write(`warm ${Date.now() - start} ms\n`);
      for (const [question, intent] of process.env["PLANNER_SKIP_FRESH"] === "1" ? [] : CASES) {
        start = Date.now();
        const plan = await planQuestion(question, state, signal, other?.infer);
        times.push(Date.now() - start);
        if (plan.intent === intent) right++;
        process.stdout.write(`${times.at(-1)} ms | ${plan.intent === intent ? "ok" : "NO"} | ${question} | ${JSON.stringify(plan)}\n`);
      }
      if (other && process.env["PLANNER_BLIND"] === "1") {
        // Single-turn blind questions: the plan the model gives must mean what the gold plan means.
        const { good } = loadBlind();
        const groups: Record<string, { n: number; ok: number; intent: number; output: number; failed: number; slowMax: number; okValidated: number; rejected: number; patientOnPracticeRead: number }> = {};
        let peakMb = 0, minFreeMb = Infinity;
        for (const item of good) {
          const group = item.turns.length > 1 ? "follow-up" : item.id.startsWith("c") ? "combination" : "single";
          let last: PlannerState["lastPlan"] = null; const asked: string[] = [];
          for (const turn of item.turns) {
            start = Date.now();
            let plan: PlannerState["lastPlan"] = null, failed = false;
            try { plan = await planQuestion(turn.q, { ...state, lastPlan: last, recent: asked.slice(-2) }, signal, other.infer); } catch { failed = true; }
            const ms = Date.now() - start, a = agree((plan ?? { intent: "clarify", subject: { ref: "none" } }) as unknown as Record<string, unknown>, turn.gold);
            const g = (groups[group] ??= { n: 0, ok: 0, intent: 0, output: 0, failed: 0, slowMax: 0, okValidated: 0, rejected: 0, patientOnPracticeRead: 0 });
            // The same plan after the deterministic validator: repaired, or refused (counted apart, never as a right answer).
            const v = plan ? validatePlan(plan, { pagePatient: false, focusPatient: state.focusPatient, listSize: item.turns.length > 1 ? 1 : 0 }, turn.q) : null;
            if (v && !v.ok) g.rejected++;
            else if (v && agree(v.plan as unknown as Record<string, unknown>, turn.gold).ok) g.okValidated++;
            if (plan && plan.subject.ref !== "none" && v?.ok && v.plan.subject.ref === "none") g.patientOnPracticeRead++;
            g.n++; if (a.ok) g.ok++; if (!a.wrong.includes("intent")) g.intent++; if (!a.wrong.includes("output")) g.output++; if (failed) g.failed++; g.slowMax = Math.max(g.slowMax, ms);
            peakMb = Math.max(peakMb, serverMemoryMb()); minFreeMb = Math.min(minFreeMb, freemem() / 1048576);
            process.stdout.write(`blind ${item.id} ${ms} ms ${a.ok ? "ok" : "NO " + a.wrong.join(",")}${failed ? " INVALID-OUTPUT" : ""}\n`);
            last = plan; asked.push(turn.q);
          }
        }
        process.stdout.write(`BLIND-MODEL ${JSON.stringify(groups)} peakServerRamMb ${Math.round(peakMb)} lowestFreeSystemRamMb ${Math.round(minFreeMb)} totalRamMb ${Math.round(totalmem() / 1048576)}\n`);
      }
    } finally {
      other?.server.kill();
      await releaseLocalModel();
    }
    times.sort((a, b) => a - b);
    process.stdout.write(`intent right ${right}/${CASES.length} p50 ${times[Math.floor(times.length / 2)]} ms\n`);
    expect(times).toHaveLength(CASES.length);
  }, 21_600_000);
});
