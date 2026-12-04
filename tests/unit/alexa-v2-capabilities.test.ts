import { describe, expect, it } from "vitest";
import { unsupportedFor } from "@/server/alexa/v2/capabilities";
import type { Plan } from "@/shared/alexa/v2/plan";

const list: Plan = { intent: "patients", subject: { ref: "none" }, output: "list" };

describe("alexa v2 what the reads cannot do", () => {
  it("says so for an attribute no gate filters on", () => {
    expect(unsupportedFor(list, "les patients célibataires ou divorcés")?.attribute).toBe("la situation familiale");
    expect(unsupportedFor(list, "les patients qui habitent à Blida")?.attribute).toBe("la ville ou l'adresse");
    // On a patient list, diagnosis and treatment are linked against the cabinet's data (entities.ts), so they are not gaps there; on the other lists they still are.
    const records: Plan = { intent: "consultations", subject: { ref: "none" }, output: "list" };
    expect(unsupportedFor(list, "les patients sous sertraline")).toBeNull();
    expect(unsupportedFor(records, "les consultations pour un stress post-traumatique")?.attribute).toBe("le diagnostic");
    expect(unsupportedFor(records, "les consultations sous sertraline")?.attribute).toBe("le traitement");
    expect(unsupportedFor(list, "les patients les plus réguliers")?.attribute).toBe("la fréquence des visites");
  });
  it("no longer refuses a phone number: the audited matcher answers it (WP-B3c2)", () => {
    expect(unsupportedFor({ intent: "patient", subject: { ref: "none" }, section: "profile" }, "Qui est le patient du 0555123456 ?")).toBeNull();
    expect(unsupportedFor({ intent: "patients", subject: { ref: "none" }, output: "list" }, "qui est au 0555123456 ?")).toBeNull();
    expect(unsupportedFor({ intent: "patient", subject: { ref: "named", name: "Samia Ouaret" }, section: "profile" }, "le 0555123456 est bien à Samia Ouaret ?")).toBeNull();
  });
  it("names what is possible", () => {
    expect(unsupportedFor(list, "les patients mariés")?.alternative).toContain("le sexe");
  });
  it("never blocks a read about one patient, whose diagnoses and treatment are supported", () => {
    expect(unsupportedFor({ intent: "patient", subject: { ref: "named", name: "Aicha Heddadj" }, section: "diagnoses" }, "les diagnostics d'Aicha Heddadj")).toBeNull();
    expect(unsupportedFor({ intent: "consultations", subject: { ref: "focus" }, output: "list" }, "ses consultations pour dépression")).toBeNull();
  });
  it("lets ordinary supported questions through", () => {
    expect(unsupportedFor(list, "combien de femmes de plus de soixante ans")).toBeNull();
    expect(unsupportedFor({ intent: "agenda", subject: { ref: "none" }, output: "count", period: "demain" }, "combien de rendez-vous demain")).toBeNull();
  });
});
