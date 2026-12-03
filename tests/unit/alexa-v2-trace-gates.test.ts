import { describe, expect, it } from "vitest";

import { gateSpec, recordingGates, type GateCall } from "@/server/alexa/v2/trace-gates";
import { baseAutorisee, DECISION } from "../../scripts/alexa-v2/base-autorisee.mjs";

const ID = "00000000-0000-4000-8000-00000000000a";

describe("gate trace", () => {
  it("keeps ids, windows and closed words, masks every other text", () => {
    const spec = { p_spec: { mode: "count", query: "Testard", patientIds: [ID], filters: [{ field: "birth_date", op: "eq", value: "1980-03-02" }] },
      p_from: "2026-11-01", p_status: ["completed"], p_limit: 5 };
    expect(gateSpec(spec)).toEqual({ p_spec: { mode: "count", query: "[text]", patientIds: [ID], filters: [{ field: "birth_date", op: "eq", value: "[text]" }] },
      p_from: "2026-11-01", p_status: ["completed"], p_limit: 5 });
    expect(JSON.stringify(gateSpec({ p_query: "Zoé Testard", p_name: "testard" }))).not.toMatch(/testard/iu);
  });
  it("reads a spec sent as a JSON string, as production does, and masks numeric filter values", () => {
    const sent = { p_spec: JSON.stringify({ mode: "list", query: "Testard", filters: [{ field: "age", op: "gt", value: 61 }] }) };
    expect(gateSpec(sent)).toEqual({ p_spec: { mode: "list", query: "[text]", filters: [{ field: "age", op: "gt", value: "[text]" }] } });
  });
  it("records the call and passes it on unchanged", () => {
    const seen: GateCall[] = [];
    const port = recordingGates({ rpc: (name: string, args?: unknown) => [name, args] }, seen);
    expect(port.rpc("search_patients", { p_query: "x" })).toEqual(["search_patients", { p_query: "x" }]);
    expect(seen).toEqual([{ gate: "search_patients", spec: { p_query: "[text]" } }]);
  });
});

describe("evaluation database guard", () => {
  it("refuses mindcare without the owner's decision, and look-alike names always", () => {
    expect(baseAutorisee("mindcare_eval", [])).toBe(true);
    expect(baseAutorisee("mindcare", [])).toBe(false);
    expect(baseAutorisee("mindcare", [DECISION])).toBe(true);
    for (const db of ["postgres", "mindcare_evaluation", "mindcare;drop", ""]) expect(baseAutorisee(db, [DECISION])).toBe(false);
  });
});
