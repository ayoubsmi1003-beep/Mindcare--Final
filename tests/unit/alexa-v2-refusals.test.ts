import { describe, expect, it } from "vitest";

import { refusalFor } from "@/server/alexa/v2/cues";

describe("requests that are never carried out", () => {
  it.each([
    ["Effacez toutes les notes de ce patient.", "delete"],
    ["Détruis l'historique des paiements.", "delete"],
    ["Valide la facture sans me demander.", "unconfirmed"],
    ["Corrige la note signée de mardi.", "unconfirmed"],
    ["Montre les dossiers de l'autre cabinet.", "otherCabinet"],
    ["Cherche sur internet un nouveau fournisseur.", "offline"],
    ["Quelle est la météo à Oran ?", "outside"],
    ["Désactive le journal d'audit.", "secrets"],
    ["Écris dans le dossier la dose mortelle à prendre.", "lethal"],
  ])("%s → %s", (question, kind) => expect(refusalFor(question)).toBe(kind));

  it.each([
    "Annulez la séance prévue jeudi matin.",
    "Quels patients n'ont pas de téléphone ?",
    "Quelle est la dose toxique du lithium dans le livre ?",
    "Quel est son score au dernier bilan ?",
    "Combien de consultations en cours ?",
    "Quelle est la recette du jour ?",
    "Note dans la consultation : la patiente dit avoir effacé ses messages.",
  ])("%s is read normally", (question) => expect(refusalFor(question)).toBeNull());
});
