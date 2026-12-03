import { describe, expect, it } from "vitest";
import { resolvePeriod } from "@/server/alexa/v2/period";
import { findPeriods } from "@/server/alexa/v2/slots";

// Wednesday 2 December 2026, Algiers. Weeks start on Sunday.
const ASOF = "2026-12-02T09:00:00+01:00";
const day = (d: string, e = d) => ({ from: `${d}T00:00:00+01:00`, to: new Date(Date.parse(`${e}T12:00:00Z`) + 86400000).toISOString().slice(0, 10) + "T00:00:00+01:00" });

describe("alexa v2 time grammar", () => {
  const cases: readonly (readonly [string, { from: string; to: string }])[] = [
    ["le mois d'avant", day("2026-11-01", "2026-11-30")],
    ["le mois dernier", day("2026-11-01", "2026-11-30")],
    ["la semaine d'avant", day("2026-11-22", "2026-11-28")],
    ["l'annee d'avant", day("2025-01-01", "2025-12-31")],
    ["a ce jour", day("2000-01-01", "2026-12-02")],
    ["jusqu'ici", day("2000-01-01", "2026-12-02")],
    ["depuis le debut", day("2000-01-01", "2026-12-02")],
    ["avant ce mois", day("2000-01-01", "2026-11-30")],
    ["avant le 15 novembre", day("2000-01-01", "2026-11-14")],
    ["apres le 15 novembre", day("2026-11-16", "2026-12-02")],
    ["il y a deux semaines", day("2026-11-15", "2026-11-21")],
    ["il y a 3 jours", day("2026-11-29")],
    ["il y a deux mois", day("2026-10-01", "2026-10-31")],
    ["demain", day("2026-12-03")],
    ["en novembre", day("2026-11-01", "2026-11-30")],
    ["le 15 novembre", day("2026-11-15")],
  ];
  it.each(cases)("%s", (phrase, expected) => { expect(resolvePeriod(phrase, ASOF)).toEqual(expected); });

  it("reads a typo of the unit mois before dernier, passé, précédent", () => {
    expect(findPeriods("Les paiements du moi passé", ASOF)).toEqual(["mois passe"]);
  });
  it("never turns a leftover word into a period", () => {
    for (const phrase of ["mois", "semaine", "ce jour", "jour", "fin decembre", "en ce moment", "bientot"]) expect(resolvePeriod(phrase, ASOF)).toBeNull();
    // « le mois d'avant » is read whole, never as the word « mois ».
    expect(findPeriods("Combien de séances a-t-on faites le mois d'avant ?", ASOF)).toEqual(["le mois d'avant"]);
    expect(findPeriods("Liste les attestations remises à ce jour", ASOF)).toEqual(["a ce jour"]);
  });
});
