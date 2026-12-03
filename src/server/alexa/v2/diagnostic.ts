import { readFileSync } from "node:fs";
import { planSchema, type Plan } from "@/shared/alexa/v2/plan";

/**
 * DIAGNOSTIC EXPERIMENTS ONLY. A verified plan can be injected in place of the understanding stages, to find which layer a failure belongs to.
 * It needs BOTH ALEXA_TRACE=1 and ALEXA_DIAG=<file>; neither is in the variables the installed server receives, so it cannot run in a cabinet.
 * An injected turn is never a benchmark PASS: the results line is labelled by the run and the trace says « injected ».
 */
export function diagnosticPlan(text: string): Plan | null {
  const file = process.env["ALEXA_DIAG"];
  if (process.env["ALEXA_TRACE"] !== "1" || !file) return null;
  try {
    const raw = (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)[text];
    return raw ? planSchema.parse(raw) : null;
  } catch { return null; }
}
