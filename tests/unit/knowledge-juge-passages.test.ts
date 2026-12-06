import { describe, expect, it } from "vitest";

import { extraitJuge, lireVerdict, promptJuge, reordonnerParJuge } from "@/server/knowledge/juge-passages";

describe("juge des passages (phase 3.2)", () => {
  it("lit la liste du modèle : bornes, doublons, cinq au plus, JSON invalide = null", () => {
    expect(lireVerdict('{"answering":[3,1]}', 5)).toEqual([2, 0]);
    expect(lireVerdict('{"answering":[0,6,2,2,1.5]}', 5)).toEqual([1]);
    expect(lireVerdict('{"answering":[1,2,3,4,5,6]}', 10)).toEqual([0, 1, 2, 3, 4]);
    expect(lireVerdict('{"answering":[]}', 5)).toEqual([]);
    expect(lireVerdict("pas du json", 5)).toBeNull();
    expect(lireVerdict('{"autre":[1]}', 5)).toBeNull();
  });
  it("met en tête les passages retenus, garde les autres dans leur ordre ; un verdict vide ou en échec ne change rien", () => {
    expect(reordonnerParJuge(["a", "b", "c", "d"], [2, 0])).toEqual(["c", "a", "b", "d"]);
    expect(reordonnerParJuge(["a", "b"], [])).toEqual(["a", "b"]);
    expect(reordonnerParJuge(["a", "b"], null)).toEqual(["a", "b"]);
  });
  it("retire les marques de page et coupe un long passage à un mot", () => {
    expect(extraitJuge("[stahl p.12] Lithium  levels\nare monitored.")).toBe("Lithium levels are monitored.");
    const long = extraitJuge("word ".repeat(400));
    expect(long.length).toBeLessThanOrEqual(705);
    expect(long.endsWith(" …")).toBe(true);
  });
  it("numérote les passages dans la consigne", () => {
    const p = promptJuge("question synthétique ?", [{ section: "A", texte: "x" }, { section: null, texte: "y" }]);
    expect(p).toContain("[1] (A) x");
    expect(p).toContain("[2] y");
  });
});
