import { describe, expect, it } from "vitest";
import { validatePlan } from "@/server/alexa/v2/validate";
import type { Plan } from "@/shared/alexa/v2/plan";

const none = { pagePatient: false, focusPatient: false, listSize: 0 };
const check = (plan: Plan, q = "question", ctx = none) => validatePlan(plan, ctx, q);

describe("alexa v2 plan validator", () => {
  it("removes a patient from a practice-wide read", () => {
    const r = check({ intent: "finance", subject: { ref: "focus", name: "novembre" }, finance: "overview", output: "totals" }, "recette encaissée sur novembre", { ...none, focusPatient: true });
    expect(r).toMatchObject({ ok: true, plan: { subject: { ref: "none" } } });
  });
  it("never accepts a patient nobody mentioned", () => {
    expect(check({ intent: "patient", subject: { ref: "focus" }, section: "treatments" })).toEqual({ ok: false, reason: "no-patient" });
    expect(check({ intent: "patient", subject: { ref: "focus" }, section: "treatments" }, "q", { ...none, pagePatient: true }).ok).toBe(true);
  });
  it("refuses a name that was not said, and keeps one that was", () => {
    expect(check({ intent: "patient", subject: { ref: "named", name: "Nadir Belkacemi" }, section: "summary" }, "le point sur Nadir")).toEqual({ ok: false, reason: "invented-name" });
    expect(check({ intent: "patient", subject: { ref: "named", name: "Nadir Belkacemi" }, section: "summary" }, "le point sur nadir belkacemi").ok).toBe(true);
  });
  it("refuses an ordinal without a list or with a zero rank", () => {
    expect(check({ intent: "patient", subject: { ref: "listItem", ordinal: 2 }, section: "profile" })).toEqual({ ok: false, reason: "no-list" });
    expect(check({ intent: "patient", subject: { ref: "listItem", ordinal: 0 }, section: "profile" }, "q", { ...none, listSize: 5 })).toEqual({ ok: false, reason: "no-list" });
    expect(check({ intent: "patient", subject: { ref: "listItem", ordinal: 2 }, section: "profile" }, "q", { ...none, listSize: 5 }).ok).toBe(true);
  });
  it("drops a stray name or ordinal on a subject that takes none", () => {
    const r = check({ intent: "documents", subject: { ref: "none", name: "certificats", ordinal: 0 }, kind: "certificat_medical" });
    expect(r).toMatchObject({ ok: true, plan: { subject: { ref: "none" } } });
  });
});
