import { describe, expect, it } from "vitest";
import { texteOral } from "@/server/voice/texte-oral";

describe("speech text normaliser (G2)", () => {
  it("says times, dates, units, amounts and ranges in words around their figures", () => {
    expect(texteOral("Rendez-vous jeudi 7 janvier à 12:20, confirmé")).toBe("Rendez-vous jeudi 7 janvier à 12 heures 20, confirmé.");
    expect(texteOral("à 09:00")).toBe("à 9 heures.");
    expect(texteOral("consignée le 2026-05-01")).toBe("consignée le 1er mai 2026.");
    expect(texteOral("Sertraline 50 mg, une prise par jour")).toBe("Sertraline 50 milligrammes, une prise par jour.");
    expect(texteOral("Escitalopram 25–50mg")).toBe("Escitalopram 25 à 50 milligrammes.");
    expect(texteOral("Recettes : 230 000 DZD, soit 12 %")).toBe("Recettes : 230 000 dinars, soit 12 pour cent.");
    expect(texteOral("DSM-5, p. 158")).toBe("DSM-5, page 158.");
  });
  it("reads lists as sentences, field names as words, and a phone number in pairs", () => {
    expect(texteOral("Mesures consignées (2) :\n- weight_kg : 60 kg\n- height_cm : 156 cm")).toBe("Mesures consignées (2) : poids : 60 kilos. taille : 156 centimètres.");
    expect(texteOral("le téléphone enregistré est 0552051440")).toBe("le téléphone enregistré est 05 52 05 14 40.");
  });
  it("never touches a word that merely contains a unit or a name with a dash", () => {
    expect(texteOral("Mgr Aït-Ferhat, magnésium")).toBe("Mgr Aït-Ferhat, magnésium.");
  });
});
