/**
 * T2.5 — le micro n'attend pas les moteurs : ouvert une seconde après le lancement du serveur empaqueté, il écoute
 * aussitôt, et la phrase dite pendant la préparation est transcrite dès que la voix est prête.
 *   node --env-file=.env node_modules/playwright/cli.js test -c tests/e2e/alexa-v2/playwright.config.ts voix-demarrage
 */
import { existsSync } from "node:fs";

import { chromium, expect, test } from "@playwright/test";

const PORT = 3125;

test.skip(!process.env["MINDCARE_DATABASE_URL"], "lancer avec node --env-file=.env");

test("micro ouvert au démarrage : écoute tout de suite, transcrit dès que la voix est prête", async () => {
  const harnais = await import("../../../scripts/alexa-v2/serveur-paquet.mjs");
  const wav = await import("../../../scripts/alexa-v2/wav-fictifs.mjs");
  if (!existsSync(wav.cheminWav(-24))) wav.genererWav();
  const serveur = await harnais.demarrerServeurPaquet({ dist: harnais.distParDefaut(process.env["MINDCARE_E2E_DIST"] ?? "t23"), port: PORT, priority: "normal" });
  const navigateur = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav.cheminWav(-24)}%noloop`, "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const cookie = await harnais.connecter(serveur.url);
    const contexte = await navigateur.newContext({ permissions: ["microphone"] });
    const [nom = "", ...valeur] = cookie.split("=");
    await contexte.addCookies([{ name: nom, value: valeur.join("="), url: serveur.url }]);
    const page = await contexte.newPage();
    const preparations: string[] = [];
    page.on("console", (m) => preparations.push(m.text()));
    await page.goto(`${serveur.url}/jarvis`, { timeout: 180_000 });
    const clic = Date.now();
    await page.getByRole("button", { name: "Parler à Alexa" }).first().click({ timeout: 180_000 });
    // Le micro écoute avant que les moteurs soient prêts.
    await expect(page.getByText(/Microphone actif/).first()).toBeVisible({ timeout: 30_000 });
    const microMs = Date.now() - clic;
    await expect(page.getByText(/Préparation de la voix locale/)).toHaveCount(0);
    const reponse = await page.waitForResponse((r) => r.url().endsWith("/api/jarvis/jarvis-voice-in"), { timeout: 600_000 });
    const corps = (await reponse.json()) as { data?: { texte?: string } };
    const mots = (corps.data?.texte ?? "").split(/\s+/).filter(Boolean).length;
    console.log(`micro actif ${(microMs / 1000).toFixed(1)} s après le clic ; transcription ${((Date.now() - clic) / 1000).toFixed(1)} s après le clic, ${mots} mots`);
    expect(mots).toBeGreaterThanOrEqual(3);
  } finally {
    await navigateur.close();
    serveur.arreter();
  }
});
