import { describe, expect, it } from "vitest";

import { executePlan, whichAppointment, type ExecuteContext } from "@/server/alexa/v2/execute";

const ASOF = "2026-12-02T09:00:00.000Z";
const row = (n: number, at: string) => ({ id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, patientId: "00000000-0000-4000-8000-00000000000a", label: `R${n}`, at, status: "confirmed", amount: null });

/** A fake agenda, oldest first, answering 20 rows from the offset like the gate. */
async function ask(question: string, dates: readonly string[], period?: { from: string; to: string }) {
  const specs: Record<string, unknown>[] = [];
  const rows = dates.map((at, i) => row(i, at));
  const db = { rpc: async (_: string, args: { p_spec: string }) => {
    const spec = JSON.parse(args.p_spec) as { offset: number; from: string; to: string };
    specs.push(spec);
    return { ok: true, data: [{ total: rows.length, rows: rows.slice(spec.offset, spec.offset + 20), totals: {}, complete: true, offset: spec.offset }] };
  } };
  const said = await executePlan({ intent: "agenda", subject: { ref: "none" }, output: "detail" }, { db, asOf: ASOF, signal: new AbortController().signal,
    memory: { listIds: [] }, input: { text: question }, resolved: { ok: true, ...(period ? { period } : {}) } } as unknown as ExecuteContext);
  // The one appointment asked is said in the lead (« Prochain rendez-vous : … »).
  return { said, specs, line: [said.lead, ...said.lines].join(" ") };
}

describe("alexa v2 one appointment", () => {
  it("reads which end is asked, ignoring the words of a period", () => {
    expect(whichAppointment("son dernier rendez-vous", ASOF)).toBe("last");
    expect(whichAppointment("le premier rendez-vous de la semaine dernière", ASOF)).toBe("first");
    expect(whichAppointment("le prochain rendez-vous", ASOF)).toBe("next");
    expect(whichAppointment("qui avait rendez-vous la semaine dernière", ASOF)).toBe("next");
  });
  it("gives the latest past appointment, even beyond the first page", async () => {
    const dates = Array.from({ length: 25 }, (_, i) => new Date(Date.parse("2026-06-01T08:00:00Z") + i * 86_400_000).toISOString());
    const { line, specs } = await ask("son dernier rendez-vous", dates);
    expect(line).toContain("R24");
    expect(specs).toHaveLength(2);
    expect(specs[0]).toMatchObject({ to: ASOF });
  });
  it("gives the first and the last of a past window", async () => {
    const week = { from: "2026-11-22T00:00:00+01:00", to: "2026-11-29T00:00:00+01:00" };
    const dates = ["2026-11-23T08:00:00Z", "2026-11-26T08:00:00Z"];
    expect((await ask("le premier de la semaine dernière", dates, week)).line).toContain("R0");
    expect((await ask("le dernier de la semaine dernière", dates, week)).line).toContain("R1");
  });
  it("gives the next appointment from now", async () => {
    const { said } = await ask("le prochain rendez-vous", ["2026-12-02T07:00:00Z", "2026-12-02T10:00:00Z"]);
    expect(said.lead).toMatch(/^Prochain rendez-vous : R1,/u);
    expect(said.lead).not.toContain("R0");
  });
});
