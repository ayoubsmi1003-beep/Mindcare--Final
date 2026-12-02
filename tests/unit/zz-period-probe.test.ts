import { describe, it } from "vitest";
import { findPeriods } from "@/server/alexa/v2/slots";
import { resolvePeriod } from "@/server/alexa/v2/period";

const ASOF = "2026-12-02T09:00:00+01:00";
describe.runIf(process.env["PROBE"] === "1")("period probe", () => {
  it("prints", () => {
    const rows = ["le mois d'avant", "à ce jour", "jusqu'ici", "depuis le début", "la semaine dernière", "ce mois-ci", "le mois précédent", "avant-hier", "en ce moment",
      "cette année", "après-demain", "lundi dernier", "lundi prochain", "la semaine prochaine", "depuis janvier", "ces trois derniers mois", "il y a deux semaines", "hier soir",
      "le mois dernier", "avant ce mois", "cette semaine", "ce matin", "demain", "fin décembre", "début novembre", "semaine passée", "le 15 novembre", "en novembre"];
    for (const q of rows) process.stdout.write(`PERIOD ${q} => found ${JSON.stringify(findPeriods(q, ASOF))} resolve ${JSON.stringify(resolvePeriod(q.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(), ASOF))}\n`);
  });
});
