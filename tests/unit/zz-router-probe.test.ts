import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { classify } from "@/server/alexa/v2/router";

const OK: Record<string, string[]> = {
  agenda: ["appointments"], consultations: ["consultations"], documents: ["documents"], finance: ["finance", "payments"], livres: ["book"],
  patients: ["patients"], application: ["app_statistics", "app_reception", "app_notifications", "app_messages", "app_medication", "app_aftercare", "app_cabinet"],
  action: ["action"], croise: ["patients", "appointments", "finance", "payments", "consultations", "documents"],
};
describe.runIf(process.env["PROBE"] === "1")("probe", () => {
  it("coarse accuracy by confidence", async () => {
    process.env["KNOWLEDGE_VECTOR_RECETTE"] = "e5-base";
    process.env["KNOWLEDGE_VECTOR"] = "1";
    const dev = (JSON.parse(readFileSync("tests/eval/alexa-v2-555/familles.dev.json", "utf8")) as { say: string; domain: string; categorie: string }[]).filter((t) => OK[t.domain] && t.categorie !== "limite");
    const buckets = new Map<number, [number, number]>();
    const bad: Record<string, number> = {};
    for (const t of dev) {
      const r = (await classify(t.say))!;
      const b = Math.min(0.9, Math.floor(r.p * 10) / 10), cell = buckets.get(b) ?? [0, 0];
      const ok = OK[t.domain]!.includes(r.label);
      buckets.set(b, [cell[0] + (ok ? 1 : 0), cell[1] + 1]);
      if (!ok) bad[`${t.domain}->${r.label}`] = (bad[`${t.domain}->${r.label}`] ?? 0) + 1;
    }
    process.stdout.write(`PROBE ${[...buckets].sort().map(([b, [a, n]]) => `p>=${b}: ${a}/${n}`).join(" | ")}\n`);
    process.stdout.write(`PROBE bad ${Object.entries(bad).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k}:${v}`).join(" ")}\n`);
  }, 900000);
});
