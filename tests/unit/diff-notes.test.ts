import { describe, expect, it } from "vitest";

import { comparerNotes } from "@/components/consultation/diff-notes";

describe("comparerNotes", () => {
  it("marque seulement les lignes absentes de la note précédente", () => {
    const r = comparerNotes("• Sommeil fragmenté\nAnxiété persistante", "Sommeil fragmenté\nAnxiété persistante\nNouvel épisode de panique");
    expect(r.map((l) => l.nouvelle)).toEqual([false, false, true]);
  });
  it("ignore puces, accents, casse et espaces", () => {
    expect(comparerNotes("anxiété  stable", "- ANXIETE stable")[0]?.nouvelle).toBe(false);
  });
  it("tout est nouveau sans note précédente ; rien sans note courante", () => {
    expect(comparerNotes(null, "a\nb").every((l) => l.nouvelle)).toBe(true);
    expect(comparerNotes("a", null)).toEqual([]);
  });
});
