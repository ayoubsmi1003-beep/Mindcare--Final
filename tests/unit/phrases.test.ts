import { describe, expect, it } from "vitest";

import {
  classerParUsage,
  declencheurSlash,
  depuisAnciensFavoris,
  exporterBibliotheque,
  filtrer,
  importerBibliotheque,
  resoudreVariables,
} from "@/services/phrases/phrases";

describe("declencheurSlash", () => {
  it("détecte un / en début de texte et après un blanc", () => {
    expect(declencheurSlash("/an", 3)).toEqual({ debut: 0, requete: "an" });
    expect(declencheurSlash("Sommeil.\n/", 10)).toEqual({ debut: 9, requete: "" });
    expect(declencheurSlash("ok /som", 7)).toEqual({ debut: 3, requete: "som" });
  });
  it("ignore « et/ou », une URL et un / suivi d'un blanc", () => {
    expect(declencheurSlash("et/ou", 5)).toBeNull();
    expect(declencheurSlash("http://x", 8)).toBeNull();
    expect(declencheurSlash("/ ok", 4)).toBeNull();
    expect(declencheurSlash("aucun", 5)).toBeNull();
  });
});

describe("filtrer / classerParUsage", () => {
  const items = [
    { t: "Anxiété contenue", usages: 1 },
    { t: "Sommeil conservé", usages: 5 },
    { t: "Humeur stable", usages: 5 },
  ];
  it("ignore accents et casse", () => {
    expect(filtrer(items, "ANXIETE", (i) => i.t)).toHaveLength(1);
    expect(filtrer(items, "", (i) => i.t)).toHaveLength(3);
  });
  it("trie par usage décroissant, ordre d'origine à égalité", () => {
    expect(classerParUsage(items).map((i) => i.t)).toEqual(["Sommeil conservé", "Humeur stable", "Anxiété contenue"]);
  });
});

describe("resoudreVariables", () => {
  it("résout les variables connues et laisse visible une inconnue", () => {
    const r = resoudreVariables("{prenom}, {age} ans, le {date}", { prenom: "Nadia", date: "22/11/2026", age: null });
    expect(r).toBe("Nadia, {age} ans, le 22/11/2026");
  });
});

describe("import / export", () => {
  it("fait un aller-retour", () => {
    const b = { phrases: [{ id: "a", rubrique: "plan" as const, texte: "Revoir dans un mois", usages: 2 }], modeles: [] };
    const lu = importerBibliotheque(exporterBibliotheque(b));
    expect(lu.ok && lu.bibliotheque.phrases[0]?.texte).toBe("Revoir dans un mois");
  });
  it("refuse un contenu invalide", () => {
    expect(importerBibliotheque("pas du json").ok).toBe(false);
    expect(importerBibliotheque(JSON.stringify({ phrases: [{ id: "a", rubrique: "autre", texte: "x" }], modeles: [] })).ok).toBe(false);
  });
  it("migre les anciens favoris", () => {
    let n = 0;
    const b = depuisAnciensFavoris({ subjective: ["Sommeil conservé", ""], plan: ["Revoir"] }, () => `id${++n}`);
    expect(b.phrases.map((p) => [p.rubrique, p.texte])).toEqual([
      ["subjective", "Sommeil conservé"],
      ["plan", "Revoir"],
    ]);
  });
});
