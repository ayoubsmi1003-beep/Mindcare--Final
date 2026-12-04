import { describe, expect, it } from "vitest";
import { chooseCandidate, chooseReading } from "@/server/alexa/v2/clarify";

const pending = { question: "les annulés demain", labels: ["appointments", "payments"] } as const;

describe("alexa v2 question asked back", () => {
  it("takes « le premier » and « le second »", () => {
    expect(chooseReading("le premier", pending)).toBe("appointments");
    expect(chooseReading("Le second s'il vous plaît", pending)).toBe("payments");
    expect(chooseReading("la deuxième", pending)).toBe("payments");
  });
  it("takes an answer that repeats the words of one option", () => {
    expect(chooseReading("les rendez-vous", pending)).toBe("appointments");
    expect(chooseReading("plutôt les paiements", pending)).toBe("payments");
  });
  it("treats anything else as a new question", () => {
    expect(chooseReading("combien de patients avons-nous cette année dans le cabinet", pending)).toBeNull();
    expect(chooseReading("merci", pending)).toBeNull();
  });
});

describe("alexa v2 « voulez-vous dire … ? »", () => {
  const one = [{ patientId: "a", label: "karim zorblax" }];
  const two = [...one, { patientId: "b", label: "samir guichet" }];
  it("takes « oui » for the only name and asks which for two", () => {
    expect(chooseCandidate("Oui, c'est ça.", one)).toBe("a");
    expect(chooseCandidate("oui", two)).toBe("which");
  });
  it("takes a rank or a name", () => {
    expect(chooseCandidate("le deuxième", two)).toBe("b");
    expect(chooseCandidate("oui, Guichet", two)).toBe("b");
  });
  it("leaves a refusal or a new question alone", () => {
    expect(chooseCandidate("non", one)).toBeNull();
    expect(chooseCandidate("combien de rendez-vous demain", one)).toBeNull();
  });
});
