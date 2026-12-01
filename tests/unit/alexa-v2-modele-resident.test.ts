import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { avecRecu, recusAdmis } from "@/server/ai-worker/recus";
import { PROFILS, profilModele } from "@/server/alexa/profils";

const dossier = mkdtempSync(path.join(os.tmpdir(), "mc-recus-"));
const fichier = path.join(dossier, "modele.bin");
const empreinte = (texte: string) => createHash("sha256").update(texte).digest("hex");
writeFileSync(fichier, "version un");
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

const admis = async () => true;

describe("reçus d’empreinte", () => {
  it("n’admet que le compte système lisant sous Program Files", () => {
    expect(recusAdmis("C:\\Program Files\\MindCare OS\\resources\\m.gguf", true, "C:\\Program Files")).toBe(true);
    expect(recusAdmis("C:\\Program Files\\MindCare OS\\m.gguf", false, "C:\\Program Files")).toBe(false);
    expect(recusAdmis("E:\\copie\\m.gguf", true, "C:\\Program Files")).toBe(false);
    expect(recusAdmis("C:\\Program Files\\..\\Users\\m.gguf", true, "C:\\Program Files")).toBe(false);
  });

  it("par défaut (compte de ce poste), rien n’est retenu : tout est recalculé", async () => {
    process.env["MINDCARE_PRIVATE_DIR"] = dossier;
    const recalcul = vi.fn(async () => empreinte("version un"));
    await avecRecu(fichier, recalcul);
    await avecRecu(fichier, recalcul);
    expect(recalcul).toHaveBeenCalledTimes(2);
  });

  const calculer = vi.fn(async () => empreinte("version un"));

  it("sans dossier privé, tout est recalculé", async () => {
    delete process.env["MINDCARE_PRIVATE_DIR"];
    await avecRecu(fichier, calculer, admis);
    await avecRecu(fichier, calculer, admis);
    expect(calculer).toHaveBeenCalledTimes(2);
  });

  it("avec le dossier privé : calculé une fois, relu ensuite", async () => {
    process.env["MINDCARE_PRIVATE_DIR"] = dossier;
    calculer.mockClear();
    expect(await avecRecu(fichier, calculer, admis)).toBe(empreinte("version un"));
    expect(await avecRecu(fichier, calculer, admis)).toBe(empreinte("version un"));
    expect(calculer).toHaveBeenCalledTimes(1);
  });

  it("un fichier modifié est recalculé, même à taille égale et date de modification remise", async () => {
    const date = new Date("2026-01-01T00:00:00Z");
    utimesSync(fichier, date, date);
    await avecRecu(fichier, async () => empreinte("version un"), admis);
    // Même taille, date de modification remise à l'identique : la date de changement NTFS trahit l'écriture.
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(fichier, "version de");
    utimesSync(fichier, date, date);
    const nouveau = vi.fn(async () => empreinte("version de"));
    expect(await avecRecu(fichier, nouveau, admis)).toBe(empreinte("version de"));
    expect(nouveau).toHaveBeenCalledTimes(1);
  });

  it("un reçu illisible ne bloque rien", async () => {
    writeFileSync(path.join(dossier, "empreintes-modeles.json"), "{pas du json");
    const relu = vi.fn(async () => empreinte("x"));
    expect(await avecRecu(fichier, relu, admis)).toBe(empreinte("x"));
    delete process.env["MINDCARE_PRIVATE_DIR"];
  });
});

// Avec le vrai modèle de ce poste (MINDCARE_LIVE_MODEL=1).
describe.skipIf(!process.env["MINDCARE_LIVE_MODEL"])("modèle réel", () => {
  it("une question abandonnée pendant le chargement ne le tue pas : un seul démarrage", async () => {
    const { inferLocalText, releaseLocalModel } = await import("@/server/alexa/local-model");
    process.env["ALEXA_LOCAL_TIMINGS"] = "1";
    const journal = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const abandon = new AbortController();
      setTimeout(() => abandon.abort(new Error("stop")), 3000);
      const question = [{ role: "user" as const, content: "Dis seulement : bonjour." }];
      await expect(inferLocalText(question, { signal: abandon.signal, maxOutputTokens: 60, timeoutMs: 600_000 })).rejects.toThrow("stop");
      expect((await inferLocalText(question, { maxOutputTokens: 60, timeoutMs: 600_000 })).length).toBeGreaterThan(0);
      const demarrages = journal.mock.calls.filter((c) => c[0] === "[alexa-local-timing]" && (c[1] as { phase: string }).phase === "startup");
      expect(demarrages).toHaveLength(1);
    } finally {
      journal.mockRestore();
      delete process.env["ALEXA_LOCAL_TIMINGS"];
      await releaseLocalModel();
    }
  }, 900_000);
});

describe("profils du modèle", () => {
  it("processeur seul par défaut, jamais déchargé, valeurs inconnues ignorées", () => {
    expect(profilModele(undefined)).toBe(PROFILS["cabinet-cpu"]);
    expect(profilModele("n’importe quoi")).toBe(PROFILS["cabinet-cpu"]);
    expect(profilModele("__proto__")).toBe(PROFILS["cabinet-cpu"]);
    expect(profilModele("cabinet-gpu").couchesGpu).toBeGreaterThan(0);
    for (const profil of Object.values(PROFILS)) expect(profil.dechargementInactiviteMs).toBeNull();
  });
});
