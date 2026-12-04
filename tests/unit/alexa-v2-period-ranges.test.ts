import { describe, expect, it } from "vitest";
import { resolvePeriod } from "@/server/alexa/v2/period";
import { findPeriods, UNREAD_PERIOD } from "@/server/alexa/v2/slots";

// Wednesday 2 December 2026, Algiers. Weeks start on Sunday; the week-end is Friday and Saturday.
const ASOF = "2026-12-02T09:00:00+01:00";
const read = (sentence: string) => findPeriods(sentence, ASOF).map((p) => {
  const w = resolvePeriod(p, ASOF);
  return w ? `${w.from.slice(0, 10)}>${w.to.slice(0, 10)}` : "ask";
}).join(",");

describe("alexa v2 ranges and limits", () => {
  it.each([
    ["depuis lundi", "2026-11-30>2026-12-03"], ["à partir de lundi", "2026-11-30>2026-12-03"],
    ["depuis deux semaines", "2026-11-19>2026-12-03"], ["depuis 3 mois", "2026-09-04>2026-12-03"],
    ["entre lundi et vendredi", "2026-11-30>2026-12-05"], ["de lundi à jeudi", "2026-11-30>2026-12-04"],
    ["du 3 au 10 novembre", "2026-11-03>2026-11-11"], ["entre le 1er et le 15 novembre", "2026-11-01>2026-11-16"],
    ["jusqu'à vendredi", "2026-12-02>2026-12-05"], ["d'ici vendredi", "2026-12-02>2026-12-05"],
    ["jeudi de la semaine prochaine", "2026-12-10>2026-12-11"], ["dans 3 jours", "2026-12-05>2026-12-06"],
    ["dans deux semaines", "2026-12-13>2026-12-20"], ["ce week-end", "2026-12-04>2026-12-06"],
    ["le week-end prochain", "2026-12-11>2026-12-13"], ["ce trimestre", "2026-10-01>2027-01-01"],
    ["le trimestre dernier", "2026-07-01>2026-10-01"], ["ce semestre", "2026-07-01>2027-01-01"],
    ["demain après-midi", "2026-12-03>2026-12-04"],
  ])("reads « %s » whole", (phrase, window) => { expect(read(`les rendez-vous ${phrase}`)).toBe(window); });

  it.each(["fin novembre", "début novembre", "mi-novembre", "la première semaine de novembre", "lundi en huit", "sauf hier", "avant le week-end"])(
    "asks instead of keeping part of « %s »", (phrase) => { expect(findPeriods(`les rendez-vous ${phrase}`, ASOF).join(",")).not.toMatch(/^(?:novembre|lundi|hier)$/u); expect(read(`les rendez-vous ${phrase}`)).not.toMatch(/\d{4}/u); });

  it("keeps two windows only for a comparison", () => {
    expect(findPeriods("les recettes de novembre par rapport à octobre", ASOF)).toEqual(["novembre", "octobre"]);
    expect(findPeriods("les rendez-vous de lundi et jeudi", ASOF)).toEqual([UNREAD_PERIOD]);
  });
  it("joins a weekday and its week, and reads « au total » as a sum", () => {
    expect(read("jeudi, on a qui cette semaine")).toBe("2026-12-03>2026-12-04");
    expect(findPeriods("la semaine dernière, combien au total", ASOF)).toEqual(["la semaine derniere"]);
  });
  it("does not take « not seen since » for a window", () => {
    expect(findPeriods("les patients pas revus depuis 60 jours", ASOF)).toEqual([]);
  });
});

describe("alexa v2 the current day, week and month said without « ce »", () => {
  it.each([
    ["rentrées guichet du jour svp", "2026-12-02>2026-12-03"], ["cumul guichet de la journée d'aujourd'hui", "2026-12-02>2026-12-03"],
    ["quittances guichet du mois svp", "2026-12-01>2027-01-01"], ["depuis le 1er du mois au guichet", "2026-12-01>2027-01-01"],
    ["quittances guichet de la semaine", "2026-11-29>2026-12-06"], ["guichet au jour d'hui svp", "2026-12-02>2026-12-03"],
  ])("reads « %s »", (sentence, window) => { expect(read(sentence)).toBe(window); });

  it("keeps a stated other week", () => { expect(read("quittances guichet de la semaine dernière")).toBe("2026-11-22>2026-11-29"); });
  it("reads the day of the week in parentheses", () => { expect(resolvePeriod("samedi (semaine en cours)", ASOF)?.from.slice(0, 10)).toBe("2026-12-05"); });
});
