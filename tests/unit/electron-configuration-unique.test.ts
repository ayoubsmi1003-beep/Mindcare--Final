import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { environnementBackend } from "../../electron/main/orchestrateur";
import { lireVariablesServeur } from "../../electron/main/serveur-cabinet";

// Ce qui change le comportement d'Alexa doit être identique ; port, base, journaux et dossier privé sont propres au poste.
const compare = (env: Record<string, string | undefined>) => Object.fromEntries(Object.entries(env)
  .filter(([nom]) => /^(?:ALEXA_|KNOWLEDGE_)|^(?:MINDCARE_PACKAGED|MINDCARE_ELECTRON_ENV|NODE_ENV|ELECTRON_RUN_AS_NODE)$/u.test(nom))
  .sort(([a], [b]) => a.localeCompare(b)));

afterEach(() => vi.unstubAllEnvs());

describe("une seule configuration pour l'application et la campagne", () => {
  it("le banc d'évaluation reçoit le même environnement que le serveur empaqueté", async () => {
    vi.stubEnv("MINDCARE_DATABASE_URL", "postgresql://mindcare_app@127.0.0.1:55441/mindcare");
    const { environnement } = await import("../../scripts/alexa-v2/serveur-paquet.mjs");
    const resources = path.join("C:", "essai", "resources");
    // Comme demarrerServeur : les réglages protégés d'abord, puis l'environnement du processus serveur.
    const paquet = environnementBackend({ ...lireVariablesServeur("", { paquet: true }), NODE_ENV: "production", MINDCARE_ELECTRON_ENV: "production" },
      path.join(resources, "serveur"), "env", path.join("C:", "essai", "logs"), true);
    expect(compare(environnement(resources, "mindcare_eval", 3100))).toEqual(compare(paquet));
  });

  it("admet le moteur, le profil et les fils ; refuse une valeur inconnue", () => {
    expect(lireVariablesServeur("ALEXA_ENGINE=v2\nALEXA_PROFILE=cabinet-cpu\nALEXA_STT_THREADS=4\nALEXA_TTS_THREADS=2"))
      .toEqual({ ALEXA_ENGINE: "v2", ALEXA_PROFILE: "cabinet-cpu", ALEXA_STT_THREADS: "4", ALEXA_TTS_THREADS: "2" });
    for (const ligne of ["ALEXA_ENGINE=v3", "ALEXA_PROFILE=gpu", "ALEXA_STT_THREADS=0", "ALEXA_TTS_THREADS=99", "ALEXA_TTS_THREADS=deux"]) {
      expect(() => lireVariablesServeur(ligne)).toThrow(/CONFIGURATION/u);
    }
  });

  it("ignore l'ancien relais en ligne au lieu de refuser le démarrage", () => {
    expect(lireVariablesServeur("JARVIS_JEV_ENABLED=true\nJEV_MODEL=ancien\nSTT_MODEL=local")).toEqual({ STT_MODEL: "local" });
  });
});
