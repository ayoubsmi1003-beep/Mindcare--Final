// Trains the catalogue classifier (alexa/catalogue-classifier.ts) with the real e5 model.
//   MINDCARE_TRAIN_ROUTER=1 pnpm vitest run alexa-catalogue-train
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { INTENT_CATALOGUE } from "@/shared/alexa/intent-catalogue";
import { features, probabilities, routeText, SIZE } from "@/server/alexa/v2/router";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import { expand, nextRandom, NAMES, pick } from "../support/alexa-augment";

describe.runIf(process.env["MINDCARE_TRAIN_ROUTER"] === "1")("alexa catalogue classifier training", () => {
  it("trains on the catalogue and checks the held-out fifth", async () => {
    process.env["KNOWLEDGE_VECTOR_RECETTE"] = "e5-base";
    process.env["KNOWLEDGE_VECTOR"] = "1";
    const embed = async (text: string) => { const v = await vecteurRequeteSecondaireProduction(text); if (!v) throw new Error("e5 unavailable"); return v; };
    const L = INTENT_CATALOGUE.length, train: { x: Float32Array; y: number }[] = [], held: { text: string; y: number }[] = [];
    for (const [y, intent] of INTENT_CATALOGUE.entries()) {
      for (const [k, example] of intent.examples.entries()) {
        const named = example.replace("[X]", pick(NAMES));
        if (k % 5 === 4) { held.push({ text: routeText(named), y }); continue; }
        for (const text of expand(named.replace(/\{[a-z]+\}/gu, ""))) train.push({ x: features(text, await embed(text)), y });
      }
    }
    const w = new Float32Array(L * SIZE), m = new Float32Array(w.length), v = new Float32Array(w.length), g = new Float32Array(w.length);
    const counts = new Array<number>(L).fill(0);
    for (const row of train) counts[row.y]!++;
    const nonzero = train.map((r) => [...r.x.keys()].filter((i) => r.x[i]));
    const order = [...train.keys()];
    let step = 0;
    for (let epoch = 0; epoch < 14; epoch++) {
      for (let i = order.length - 1; i > 0; i--) { const j = nextRandom() % (i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
      for (let start = 0; start < order.length; start += 64) {
        const batch = order.slice(start, start + 64);
        g.fill(0);
        for (const n of batch) {
          const { x, y } = train[n]!, p = probabilities(x, w, L), weight = train.length / (L * counts[y]!) / batch.length;
          for (let l = 0; l < L; l++) { const d = (p[l]! - (l === y ? 1 : 0)) * weight; for (const i of nonzero[n]!) g[l * SIZE + i]! += d * x[i]!; }
        }
        step++;
        for (let k = 0; k < w.length; k++) {
          const gk = g[k]! + 0.0005 * w[k]!;
          m[k] = 0.9 * m[k]! + 0.1 * gk; v[k] = 0.999 * v[k]! + 0.001 * gk * gk;
          w[k]! -= 0.03 * (m[k]! / (1 - 0.9 ** step)) / (Math.sqrt(v[k]! / (1 - 0.999 ** step)) + 1e-8);
        }
      }
    }
    const scale = w.reduce((a, b) => Math.max(a, Math.abs(b)), 0) / 32767, packed = Int16Array.from(w, (n) => Math.round(n / scale)), q = Float32Array.from(packed, (n) => n * scale);
    const results: { right: boolean; p: number }[] = [];
    for (const h of held) { const p = probabilities(features(h.text, await embed(h.text)), q, L), b = p.indexOf(Math.max(...p)); results.push({ right: b === h.y, p: p[b]! }); }
    let confident = 0.95;
    for (let t = 0.2; t <= 0.95; t += 0.05) { const kept = results.filter((r) => r.p >= t); if (kept.length && kept.filter((r) => r.right).length / kept.length >= 0.95) { confident = Number(t.toFixed(2)); break; } }
    const kept = results.filter((r) => r.p >= confident);
    process.stdout.write(`catalogue held-out ${results.filter((r) => r.right).length}/${results.length}; trusted at ${confident}: ${kept.filter((r) => r.right).length}/${kept.length}; rows ${train.length}\n`);
    writeFileSync(path.resolve("src/server/alexa/catalogue-weights.json"), JSON.stringify({ labels: INTENT_CATALOGUE.map((i) => i.id), size: SIZE, scale, confident, data: Buffer.from(packed.buffer).toString("base64") }));
    expect(results.filter((r) => r.right).length / results.length).toBeGreaterThan(0.5);
  }, 3_600_000);
});
