import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planCatalogue } from "@/server/alexa/v2/catalogue";
import { queryPatientsSchema } from "@/shared/alexa/agent";
import { GATE_KEY_SOURCE, planJsonSchema, planSchema } from "@/shared/alexa/v2/plan";

/** Keys accepted by the latest definition of query_alexa_records, read from the migrations. */
function recordSpecKeys(): string[] {
  const dir = "supabase/migrations";
  const file = readdirSync(dir).sort().filter((f) => readFileSync(`${dir}/${f}`, "utf8").includes("FUNCTION app.query_alexa_records(")).at(-1)!;
  const arrays = [...readFileSync(`${dir}/${file}`, "utf8").matchAll(/(?:THEN|ELSE) ARRAY\[([^\]]+)\]/g)];
  return [...new Set(arrays.flatMap((m) => [...m[1]!.matchAll(/'(\w+)'/g)].map((k) => k[1]!)))];
}

describe("alexa v2 plan", () => {
  it("covers every gate spec key", () => {
    const fields = new Set([...Object.keys(planSchema.shape), "executor"]);
    const patientKeys = Object.keys(queryPatientsSchema.shape).filter((k) => !["partIds", "reusePrevious"].includes(k));
    const records = recordSpecKeys();
    expect(records.length).toBeGreaterThan(8);
    for (const [keys, map] of [[patientKeys, GATE_KEY_SOURCE.search_patients], [records, GATE_KEY_SOURCE.query_alexa_records]] as const) {
      for (const key of keys) expect(fields, key).toContain((map as Record<string, string>)[key]);
    }
  });
  it("has a stable JSON schema and catalogue", () => {
    expect(planJsonSchema()).toMatchSnapshot();
    expect(planCatalogue()).toMatchSnapshot();
  });
  it("refuses a record ID written by the model", () => {
    expect(planSchema.safeParse({ intent: "patient", subject: { ref: "focus", patientId: "x" } }).success).toBe(false);
  });
});
