import { describe, expect, it } from "vitest";

import { resumeFidele } from "@/server/knowledge/resume-livres";

const passage = "Lithium levels should be checked every 3 months; the usual target range is 0.6 to 1.0 mmol/L. Do not combine with NSAIDs without monitoring.";

describe("contrôle du résumé français (phase 3.3)", () => {
  it("accepte un résumé dont chiffres, médicament et négation sont dans le passage", () => {
    expect(resumeFidele("La lithiémie se contrôle tous les 3 mois, cible 0,6 à 1,0 mmol/L. Ne pas associer aux AINS sans surveillance.", [passage])).toBe(true);
  });
  it("refuse un chiffre absent", () => {
    expect(resumeFidele("La lithiémie se contrôle tous les 6 mois.", [passage])).toBe(false);
  });
  it("refuse un médicament absent", () => {
    expect(resumeFidele("Le lithium peut remplacer la clozapine.", [passage])).toBe(false);
  });
  it("refuse une négation que le passage ne porte pas", () => {
    expect(resumeFidele("Il ne faut jamais doser le lithium.", ["Lithium levels are checked every 3 months."])).toBe(false);
  });
});
