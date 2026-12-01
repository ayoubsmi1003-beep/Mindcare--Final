// Planner accuracy and speed on a real local model (T4.3). Skipped unless asked:
//   MINDCARE_LIVE_MODEL=1 [PLANNER_GGUF=<file.gguf>] pnpm vitest run alexa-v2-planner-live
// Without PLANNER_GGUF the application's own model and path are used.
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { releaseLocalModel } from "@/server/alexa/local-model";
import { buildLocalRequest, parseLocalCompletion } from "@/server/alexa/local-model-protocol";
import { planQuestion, warmPlanner, type PlannerInfer, type PlannerState } from "@/server/alexa/v2/planner";
import { planJsonSchema } from "@/shared/alexa/v2/plan";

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

async function external(gguf: string): Promise<{ infer: PlannerInfer; server: ChildProcess }> {
  const runtime = path.resolve(".cache/alexa/minicpm/runtime-b11429"), port = 8391;
  const server = spawn(path.join(runtime, "llama-server.exe"), ["-m", gguf, "--host", "127.0.0.1", "--port", String(port), "-c", "8192", "-t", "4",
    "--parallel", "1", "--gpu-layers", "0", "--jinja", "--log-disable", "--no-webui"], { cwd: runtime, stdio: "ignore", windowsHide: true });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 600; i++) {
    if (server.exitCode !== null) throw new Error("llama-server stopped");
    if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const infer: PlannerInfer = async (messages, signal) => {
    const body = JSON.stringify(buildLocalRequest(messages, { jsonSchema: planJsonSchema(), maxOutputTokens: 350 }));
    const response = await fetch(`${url}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal });
    try { const done = parseLocalCompletion(await response.text()); return done.kind === "answer" ? done.text : ""; } catch { return ""; }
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
      for (const [question, intent] of CASES) {
        start = Date.now();
        const plan = await planQuestion(question, state, signal, other?.infer);
        times.push(Date.now() - start);
        if (plan.intent === intent) right++;
        process.stdout.write(`${times.at(-1)} ms | ${plan.intent === intent ? "ok" : "NO"} | ${question} | ${JSON.stringify(plan)}\n`);
      }
    } finally {
      other?.server.kill();
      await releaseLocalModel();
    }
    times.sort((a, b) => a - b);
    process.stdout.write(`intent right ${right}/${CASES.length} p50 ${times[Math.floor(times.length / 2)]} ms\n`);
    expect(times).toHaveLength(CASES.length);
  }, 1800000);
});
