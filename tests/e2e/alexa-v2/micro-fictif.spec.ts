/**
 * T0.7 — « aucune transcription » : un faux micro dit une phrase à trois niveaux, le vrai écran, le vrai
 * serveur empaqueté et les vrais moteurs. Chaque étape est notée dans .eval-out/alexa-v2/micro/<niveau>.json.
 */
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, expect, test } from "@playwright/test";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SORTIE = path.join(RACINE, ".eval-out", "alexa-v2", "micro");
const PORT = 3120;
const NIVEAUX = (process.env["MINDCARE_E2E_NIVEAUX"] ?? "-12,-24,-36").split(",").map(Number);

type Serveur = { url: string; arreter: () => void };
let serveur: Serveur;
let cookie = "";

test.skip(!process.env["MINDCARE_DATABASE_URL"], "lancer avec node --env-file=.env (voir playwright.config.ts)");

test.beforeAll(async () => {
  const harnais = await import("../../../scripts/alexa-v2/serveur-paquet.mjs");
  const wav = await import("../../../scripts/alexa-v2/wav-fictifs.mjs");
  mkdirSync(SORTIE, { recursive: true });
  if (!NIVEAUX.every((n: number) => existsSync(wav.cheminWav(n)))) wav.genererWav();
  serveur = await harnais.demarrerServeurPaquet({ dist: harnais.distParDefaut(process.env["MINDCARE_E2E_DIST"] ?? "t08"), port: PORT, priority: "normal" });
  cookie = await harnais.connecter(serveur.url);
});

test.afterAll(() => serveur?.arreter());

// La réponse « rien compris » du moteur est simulée (un bruit seul ne passe pas le filtre du navigateur,
// rien ne serait envoyé) ; la parole, la boucle et l'écran sont les vrais.
test("une parole que le moteur ne comprend pas est dite « pas compris », jamais ignorée en silence", async () => {
  const wav = await import("../../../scripts/alexa-v2/wav-fictifs.mjs");
  const navigateur = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav.cheminWav(NIVEAUX[0] ?? -24)}%noloop`, "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const contexte = await navigateur.newContext({ permissions: ["microphone"] });
    const [nom = "", ...valeur] = cookie.split("=");
    await contexte.addCookies([{ name: nom, value: valeur.join("="), url: serveur.url }]);
    const page = await contexte.newPage();
    await page.route("**/api/jarvis/jarvis-voice-in", (route) => route.fulfill({
      status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "regle-metier", message: "rien" } }),
    }));
    await page.goto(`${serveur.url}/jarvis`, { timeout: 180_000 });
    await page.getByRole("button", { name: "Parler à Alexa" }).first().click({ timeout: 180_000 });
    await expect(page.getByText("Je n’ai pas compris, pouvez-vous répéter ?").first()).toBeVisible({ timeout: 300_000 });
  } finally {
    await navigateur.close();
  }
});

for (const niveau of NIVEAUX) {
  test(`transcription au niveau ${niveau} dBFS`, async () => {
    const wav = await import("../../../scripts/alexa-v2/wav-fictifs.mjs");
    const navigateur = await chromium.launch({
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${wav.cheminWav(niveau)}%noloop`, "--autoplay-policy=no-user-gesture-required"],
    });
    const journal: Record<string, unknown>[] = [];
    const t0 = Date.now();
    const noter = (entree: Record<string, unknown>) => journal.push({ s: Math.round((Date.now() - t0) / 100) / 10, ...entree });
    try {
      const contexte = await navigateur.newContext({ permissions: ["microphone"] });
      const [nom = "", ...valeur] = cookie.split("=");
      await contexte.addCookies([{ name: nom, value: valeur.join("="), url: serveur.url }]);
      const page = await contexte.newPage();
      page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") noter({ console: m.text().slice(0, 200) }); });
      page.on("response", async (r) => {
        const route = new URL(r.url()).pathname;
        if (!route.startsWith("/api/jarvis/") && route !== "/api/alexa/turn") return;
        let detail: Record<string, unknown> = {};
        const action = (() => { try { return (r.request().postDataJSON() as { action?: string } | null)?.action; } catch { return undefined; } })();
        if (route !== "/api/alexa/turn" && !route.endsWith("voice-out")) {
          const corps = (await r.json().catch(() => null)) as { ok?: boolean; error?: { code?: string }; data?: { texte?: string; ready?: unknown } } | null;
          detail = { ok: corps?.ok, code: corps?.error?.code, mots: corps?.data?.texte?.split(/\s+/).filter(Boolean).length };
        }
        if (action !== "partial") noter({ route: route.replace("/api/jarvis/", ""), action, http: r.status(), ...detail });
      });
      await page.goto(`${serveur.url}/jarvis`, { timeout: 180_000 });
      const bouton = page.getByRole("button", { name: "Parler à Alexa" }).first();
      await bouton.click({ timeout: 180_000 });
      noter({ clic: "Parler à Alexa" });

      // Attend la première réponse de la transcription, ou l'arrêt de la boucle sur une erreur.
      const reponse = await page
        .waitForResponse((r) => r.url().endsWith("/api/jarvis/jarvis-voice-in"), { timeout: niveau < -36 ? 120_000 : 600_000 })
        .catch(() => null);
      let texte = "";
      if (reponse) {
        const corps = (await reponse.json().catch(() => null)) as { data?: { texte?: string } } | null;
        texte = corps?.data?.texte ?? "";
        await page.waitForTimeout(3_000);
      }
      const traces = await page.evaluate(() => window.__mindcareVoiceTraces?.rapport() ?? null);
      const ecran = (await page.locator("body").innerText()).split("\n").filter((l) => /voix|écoute|transcri|micro|Alexa|entendu|compris|indisponible/i.test(l)).slice(0, 12);
      const voixLog = path.join(RACINE, ".eval-out", "alexa-v2", `journaux-${PORT}`, "voix.log");
      const serveurVoix = existsSync(voixLog) ? readFileSync(voixLog, "utf8").trim().split("\n").filter((l) => Date.parse((JSON.parse(l) as { at: string }).at) >= t0) : [];
      await page.screenshot({ path: path.join(SORTIE, `${niveau}.png`) });
      writeFileSync(path.join(SORTIE, `${niveau}.json`), JSON.stringify({ niveau, journal, traces, ecran, serveurVoix }, null, 1));

      expect(reponse, "aucune demande de transcription n'a été envoyée").not.toBeNull();
      expect(texte.split(/\s+/).filter(Boolean).length, "transcription vide").toBeGreaterThanOrEqual(3);
    } finally {
      if (!existsSync(path.join(SORTIE, `${niveau}.json`))) writeFileSync(path.join(SORTIE, `${niveau}.json`), JSON.stringify({ niveau, journal }, null, 1));
      await navigateur.close();
    }
  });
}
