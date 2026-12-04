import { describe, expect, it } from "vitest";
import { naturalLead } from "@/server/alexa/v2/phrase";
import type { Plan } from "@/shared/alexa/v2/plan";

const plan: Plan = { intent: "agenda", subject: { ref: "none" }, output: "count", period: "demain" };

describe("alexa v2 natural wording", () => {
  it("keeps every figure and says it in varied words", () => {
    const seen = new Set<string>();
    for (const seed of ["a", "bb", "ccc", "dddd", "eeeee", "ffffff"]) {
      const said = naturalLead(plan, "7 rendez-vous.", seed);
      expect(said).toContain("7 rendez-vous");
      expect(said).toContain("demain");
      seen.add(said);
    }
    expect(seen.size).toBeGreaterThan(1);
  });
  it("says none and yes/no naturally", () => {
    expect(naturalLead(plan, "Aucun rendez-vous sur cette recherche.", "x")).toMatch(/aucun rendez-vous demain/iu);
    expect(naturalLead({ ...plan, output: "yesno" }, "Oui. 2 rendez-vous.", "x")).toMatch(/^Oui/u);
    expect(naturalLead({ ...plan, output: "yesno" }, "Non. Aucun rendez-vous sur cette recherche.", "x")).toMatch(/^Non/u);
  });
  it("keeps what follows the count (totals) untouched", () => {
    expect(naturalLead({ ...plan, period: undefined }, "3 paiements. Encaissé : 4500 DZD.", "x")).toMatch(/3 paiements.*Encaissé : 4500 DZD\.$/u);
  });
  it("falls back to the gate's words when a figure could change", () => {
    const withDate: Plan = { ...plan, period: "depuis le 3 novembre" };
    expect(naturalLead(withDate, "7 rendez-vous.", "x")).toBe("7 rendez-vous.");
  });
  it("says a period of the calendar with its article", () => {
    expect(naturalLead({ ...plan, period: "mois precedent" }, "123 consultations.", "x")).toContain("sur le mois precedent");
    expect(naturalLead({ ...plan, period: "semaine derniere" }, "5 rendez-vous.", "x")).toContain("sur la semaine derniere");
  });
  it("adds no « pour » before « à »", () => {
    expect(naturalLead({ ...plan, period: "à ce jour" }, "5 rendez-vous.", "x")).toContain("rendez-vous à ce jour");
  });
  it("leaves any other sentence alone", () => {
    expect(naturalLead(plan, "Actifs : 12.", "x")).toBe("Actifs : 12.");
  });
});
