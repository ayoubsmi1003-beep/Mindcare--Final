/**
 * P5 — premier lancement interrompu : le cluster partiel est mis de côté (jamais
 * supprimé), le marqueur retiré, et la reprise s'arrête après deux essais.
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESSAIS_REPRISE_MAX, mettreDeCoteInitialisationInterrompue } from "../../electron/main/orchestrateur";
import { etatInitial, reduire } from "../../electron/main/etat-demarrage";

function cabinet(): { racine: string; data: string; marqueur: string } {
  const racine = mkdtempSync(path.join(tmpdir(), "mc-reprise-"));
  const data = path.join(racine, "data");
  mkdirSync(data);
  writeFileSync(path.join(data, "PG_VERSION"), "16\n");
  const marqueur = path.join(racine, "clinic-initialization.pending");
  writeFileSync(marqueur, "Initialisation en cours\n");
  return { racine, data, marqueur };
}

describe("reprise d'un premier lancement interrompu", () => {
  it("met le cluster partiel de côté et retire le marqueur", async () => {
    const c = cabinet();
    try {
      await mettreDeCoteInitialisationInterrompue(c.data, c.marqueur);
      expect(existsSync(c.data)).toBe(false);
      expect(existsSync(c.marqueur)).toBe(false);
      const copies = readdirSync(c.racine).filter((n) => n.startsWith("data.interrompu-"));
      expect(copies).toHaveLength(1);
      expect(existsSync(path.join(c.racine, copies[0]!, "PG_VERSION"))).toBe(true);
    } finally { rmSync(c.racine, { recursive: true, force: true }); }
  }, 30_000);

  it("refuse une troisième reprise et ne touche à rien", async () => {
    const c = cabinet();
    try {
      for (let i = 0; i < ESSAIS_REPRISE_MAX; i++) mkdirSync(path.join(c.racine, `data.interrompu-${i}`));
      await expect(mettreDeCoteInitialisationInterrompue(c.data, c.marqueur)).rejects.toThrow(/reprise automatique arrêtée/);
      expect(existsSync(c.data)).toBe(true);
      expect(existsSync(c.marqueur)).toBe(true);
    } finally { rmSync(c.racine, { recursive: true, force: true }); }
  });

  it("le refus termine le démarrage au lieu de boucler", () => {
    const verification = reduire(etatInitial(), { type: "RUNTIME_PRESENT" });
    expect(verification.etat).toBe("CHECKING_RUNTIME");
    const m = reduire(verification, { type: "RESTAURATION_ECHOUEE", detail: "x" });
    expect(m.etat).toBe("FAILED");
  });
});
