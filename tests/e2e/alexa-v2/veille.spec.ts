/**
 * T2.8 — la conversation repasse en veille : après 30 s de silence, et sur « merci, au revoir ».
 *   node --env-file=.env node_modules/playwright/cli.js test -c tests/e2e/alexa-v2/playwright.config.ts veille
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { chromium, expect, test, type Page } from "@playwright/test";

const PORT = 3126;

test.skip(!process.env["MINDCARE_DATABASE_URL"], "lancer avec node --env-file=.env");

/** Silence PCM16 mono 48 kHz : un micro ouvert où personne ne parle. */
function silence(fichier: string): string {
  const n = 48_000 * 2, tampon = Buffer.alloc(44 + n * 2);
  tampon.write("RIFF", 0); tampon.writeUInt32LE(36 + n * 2, 4); tampon.write("WAVEfmt ", 8); tampon.writeUInt32LE(16, 16);
  tampon.writeUInt16LE(1, 20); tampon.writeUInt16LE(1, 22); tampon.writeUInt32LE(48_000, 24); tampon.writeUInt32LE(96_000, 28);
  tampon.writeUInt16LE(2, 32); tampon.writeUInt16LE(16, 34); tampon.write("data", 36); tampon.writeUInt32LE(n * 2, 40);
  writeFileSync(fichier, tampon);
  return fichier;
}

async function avecMicro(wav: string, url: string, cookie: string, essai: (page: Page) => Promise<void>) {
  const navigateur = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`, "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const contexte = await navigateur.newContext({ permissions: ["microphone"] });
    const [nom = "", ...valeur] = cookie.split("=");
    await contexte.addCookies([{ name: nom, value: valeur.join("="), url }]);
    const page = await contexte.newPage();
    await page.goto(`${url}/jarvis`, { timeout: 180_000 });
    await page.getByRole("button", { name: "Parler à Alexa" }).first().click({ timeout: 180_000 });
    await expect(page.getByText(/Microphone actif/).first()).toBeVisible({ timeout: 30_000 });
    await essai(page);
  } finally {
    await navigateur.close();
  }
}

test("veille après 30 s de silence, et sur « merci, au revoir »", async () => {
  const harnais = await import("../../../scripts/alexa-v2/serveur-paquet.mjs");
  const wav = await import("../../../scripts/alexa-v2/wav-fictifs.mjs");
  const dist = harnais.distParDefaut(process.env["MINDCARE_E2E_DIST"] ?? "t23");
  const dossier = path.join(wav.dossierWav, "veille");
  wav.genererWav(dist, "Merci beaucoup, au revoir.", dossier);
  const serveur = await harnais.demarrerServeurPaquet({ dist, port: PORT, priority: "normal" });
  try {
    const cookie = await harnais.connecter(serveur.url);
    await avecMicro(silence(path.join(dossier, "silence.wav")), serveur.url, cookie, async (page) => {
      const debut = Date.now();
      await expect(page.getByText(/Microphone actif/)).toHaveCount(0, { timeout: 50_000 });
      const apres = (Date.now() - debut) / 1000;
      console.log(`micro refermé ${apres.toFixed(1)} s après son ouverture (silence)`);
      expect(apres).toBeGreaterThan(25);
      expect(apres).toBeLessThan(40);
    });
    await avecMicro(path.join(dossier, "phrase-24dBFS.wav"), serveur.url, cookie, async (page) => {
      const debut = Date.now();
      await expect(page.getByText("Au revoir.", { exact: true }).first()).toBeVisible({ timeout: 600_000 });
      await expect(page.getByText(/Microphone actif/)).toHaveCount(0, { timeout: 60_000 });
      console.log(`« au revoir » : réponse et micro refermé ${((Date.now() - debut) / 1000).toFixed(1)} s après l'ouverture`);
    });
  } finally {
    serveur.arreter();
  }
});
