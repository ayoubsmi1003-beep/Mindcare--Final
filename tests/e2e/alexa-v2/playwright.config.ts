/**
 * Voix sur le serveur EMPAQUETÉ : le test démarre lui-même le serveur (clone d'évaluation), donc aucun
 * `webServer` ici — la configuration principale lancerait `pnpm start` sur la base principale.
 *
 *   node --env-file=.env node_modules/playwright/cli.js test -c tests/e2e/alexa-v2/playwright.config.ts
 */
import { defineConfig } from "playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 900_000,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
});
