import { describe, expect, it } from "vitest";
import { planQuestion, warmPlanner, type PlannerState } from "@/server/alexa/v2/planner";
import { releaseLocalModel } from "@/server/alexa/local-model";

// Fresh wordings with the intent each must give. Never taken from a campaign.
const CASES: readonly (readonly [string, string])[] = [
  ["on voit qui après-demain", "agenda"],
  ["nombre d'hommes de moins de trente ans", "patients"],
  ["rappelle-moi ses diagnostics", "patient"],
  ["la recette du mois dernier", "finance"],
  ["que disent les livres sur le sevrage des benzodiazépines", "book"],
  ["ouvre la page des documents", "navigate"],
  ["annule le rendez-vous de demain matin", "action"],
  ["les certificats faits cette semaine", "documents"],
];

describe.runIf(process.env["MINDCARE_LIVE_MODEL"] === "1")("alexa v2 planner on the local model", () => {
  it("reads fresh wordings", async () => {
    const state: PlannerState = { page: "/jarvis", pagePatient: false, focusPatient: true, listSize: 0, lastPlan: null };
    const signal = new AbortController().signal;
    let start = Date.now();
    await warmPlanner(signal);
    process.stdout.write(`warm ${Date.now() - start} ms\n`);
    let right = 0;
    try {
      for (const [question, intent] of CASES) {
        start = Date.now();
        const plan = await planQuestion(question, state, signal);
        if (plan.intent === intent) right++;
        process.stdout.write(`${Date.now() - start} ms | ${question} | ${JSON.stringify(plan)}\n`);
      }
    } finally { await releaseLocalModel(); }
    process.stdout.write(`intent right ${right}/${CASES.length}\n`);
    expect(right).toBeGreaterThan(0);
  }, 900000);
});
