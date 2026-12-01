/**
 * T2.8 — une demande envoyée se corrige et se renvoie.
 *   node --env-file=.env node_modules/playwright/cli.js test -c tests/e2e/alexa-v2/playwright.config.ts modifier
 */
import { chromium, expect, test } from "@playwright/test";

const PORT = 3127;

test.skip(!process.env["MINDCARE_DATABASE_URL"], "lancer avec node --env-file=.env");

test("modifier puis renvoyer une demande", async () => {
  const harnais = await import("../../../scripts/alexa-v2/serveur-paquet.mjs");
  const serveur = await harnais.demarrerServeurPaquet({ dist: harnais.distParDefaut(process.env["MINDCARE_E2E_DIST"] ?? "t23"), port: PORT, priority: "normal" });
  const navigateur = await chromium.launch();
  try {
    const cookie = await harnais.connecter(serveur.url);
    const contexte = await navigateur.newContext();
    const [nom = "", ...valeur] = cookie.split("=");
    await contexte.addCookies([{ name: nom, value: valeur.join("="), url: serveur.url }]);
    const page = await contexte.newPage();
    await page.goto(`${serveur.url}/jarvis`, { timeout: 180_000 });
    const saisie = page.getByRole("textbox").first();
    await saisie.fill("Bonjour");
    await saisie.press("Enter");
    const modifier = page.getByRole("button", { name: "Modifier la demande" });
    await expect(modifier).toHaveCount(1, { timeout: 180_000 });
    await modifier.click();
    const champ = page.getByRole("textbox", { name: "Modifier la demande" });
    await expect(champ).toHaveValue("Bonjour");
    await champ.fill("Bonsoir");
    await page.getByRole("button", { name: "Renvoyer" }).click();
    await expect(champ).toHaveCount(0);
    await expect(page.getByText("Bonsoir", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
    await expect(modifier).toHaveCount(2, { timeout: 180_000 });
  } finally {
    await navigateur.close();
    serveur.arreter();
  }
});
