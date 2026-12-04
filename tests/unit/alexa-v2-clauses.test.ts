import { describe, expect, it } from "vitest";
import { splitClauses } from "@/server/alexa/v2/clauses";

describe("alexa v2 several questions in one", () => {
  it("splits two questions joined by « et »", () => {
    expect(splitClauses("combien de rendez-vous demain et quels paiements sont en attente ?")).toEqual(["combien de rendez-vous demain", "quels paiements sont en attente ?"]);
  });
  it("splits sentences", () => {
    expect(splitClauses("Combien de patients cette année ? Et qui nous doit de l'argent ?")).toHaveLength(2);
  });
  it("does not split what is one question", () => {
    expect(splitClauses("les patients de plus de 60 ans et les femmes")).toHaveLength(1);
    expect(splitClauses("rendez-vous annulés et manqués demain")).toHaveLength(1);
  });
  it("never mixes a change with another request", () => {
    expect(splitClauses("combien de rendez-vous jeudi et supprime le créneau de lundi matin")).toHaveLength(1);
  });
  it("keeps more than three clauses whole", () => {
    expect(splitClauses("combien de patients ? combien de rendez-vous ? quels paiements ? qui doit de l'argent ?")).toHaveLength(1);
  });
});

describe("alexa v2 relative clauses", () => {
  it("keeps « qui … et qui … » together", () => {
    expect(splitClauses("les patients qui ont un solde et qui ne sont pas venus")).toHaveLength(1);
  });
  it("splits before « où »", () => {
    expect(splitClauses("combien de rendez-vous demain et où en sont les paiements")).toHaveLength(2);
  });
});
