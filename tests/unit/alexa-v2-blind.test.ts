// Blind generalization check (classifier + slots). Only totals are read; items are never tuned against.
//   MINDCARE_BLIND=1 pnpm vitest run alexa-v2-blind
import { describe, expect, it } from "vitest";
import { routePlan } from "@/server/alexa/v2/router";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import { agree, loadBlind } from "../support/alexa-blind";

describe.runIf(process.env["MINDCARE_BLIND"] === "1")("alexa v2 blind plans", () => {
  it("reports agreement per group", async () => {
    process.env["KNOWLEDGE_VECTOR_RECETTE"] = "e5-base"; process.env["KNOWLEDGE_VECTOR"] = "1";
    const embed = async (t: string) => { const v = await vecteurRequeteSecondaireProduction(t); if (!v) throw new Error("e5"); return v; };
    const { good: items, skipped } = loadBlind();
    process.stdout.write(`blind items kept ${items.length}, skipped (gold outside the schema) ${skipped}\n`);
    const groups: Record<string, { n: number; ok: number; sure: number }> = {};
    const fields: Record<string, number> = {};
    for (const item of items) {
      const group = item.turns.length > 1 ? "follow-up" : item.id.startsWith("c") ? "combination" : "single";
      let last: unknown = null;
      for (const turn of item.turns) {
        const r = await routePlan(turn.q, { page: "home", pagePatient: false, focusPatient: false, listSize: 0, lastPlan: last } as never, "2026-12-02T09:00:00+01:00", embed);
        const g = (groups[group] ??= { n: 0, ok: 0, sure: 0 });
        g.n++;
        const a = agree(r.plan as unknown as Record<string, unknown>, turn.gold);
        if (a.ok) g.ok++;
        if (r.sure) g.sure++;
        for (const k of a.wrong) fields[k] = (fields[k] ?? 0) + 1;
        // Cause only, never the words: which label was chosen, how sure, and which slots differ.
        if (process.env["BLIND_DIAG"] === "1" && !a.ok) {
          const g = turn.gold as Record<string, unknown>, p = r.plan as unknown as Record<string, unknown>;
          process.stdout.write(`DIAG ${item.id} turn${item.turns.indexOf(turn)} label=${r.label}/${r.alt} sure=${r.sure} got=${p["intent"]}:${p["section"] ?? p["view"] ?? p["finance"] ?? ""}:${p["output"] ?? ""} gold=${g["intent"]}:${g["section"] ?? g["view"] ?? g["finance"] ?? ""}:${g["output"] ?? ""} wrong=${a.wrong.join(",")}\n`);
        }
        last = r.plan;
      }
    }
    process.stdout.write(`BLIND ${JSON.stringify(groups)} fieldMisses ${JSON.stringify(fields)}\n`);
    expect(Object.keys(groups).length).toBeGreaterThan(0);
  }, 1_800_000);
});
