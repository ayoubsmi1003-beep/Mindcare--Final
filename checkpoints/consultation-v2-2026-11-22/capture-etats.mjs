// Les 5 états de l'écran, déclenchés à la demande (UX_CONTRACT) : chargement, erreur, vide, hors ligne, contenu.
// Chaque état est provoqué par interception réseau ou coupure de connexion, jamais par une donnée inventée.
import { ouvrir, seanceOuverte, BASE, VIEWPORTS } from "./lib.mjs";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? "checkpoints/consultation-v2-2026-11-22/etats";
mkdirSync(OUT, { recursive: true });
const { browser, context, page } = await ouvrir(VIEWPORTS[2]);
const resultats = [];
const ok = (nom, vrai, detail = "") => { resultats.push({ nom, ok: !!vrai }); console.log(vrai ? "OK " : "KO ", nom, detail); };

const id = await seanceOuverte(context);
const url = `${BASE}/consultation/${id}`;

// 1. CHARGEMENT : la lecture de la séance est retardée → squelette à la forme du contenu
await page.route("**/api/db/rpc", async (route) => {
  const nom = JSON.parse(route.request().postData() ?? "{}").name;
  if ((nom === "get_consultation_workspace" || nom === "get_consultation")) await new Promise((r) => setTimeout(r, 6000));
  await route.continue().catch(() => undefined);
});
void page.goto(url, { waitUntil: "commit", timeout: 120000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/1-chargement.png` });
ok("chargement : un squelette, pas un mot d'attente", (await page.locator("[aria-busy=true]").count()) > 0);
await page.unroute("**/api/db/rpc");

// 2. ERREUR : la lecture échoue → l'erreur REMPLACE le contenu, avec une action
await page.route("**/api/db/rpc", async (route) => {
  const nom = JSON.parse(route.request().postData() ?? "{}").name;
  if ((nom === "get_consultation_workspace" || nom === "get_consultation")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, code: "inattendu" }) });
  return route.continue().catch(() => undefined);
});
await page.goto(url, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(3000);
await page.screenshot({ path: `${OUT}/2-erreur.png` });
ok("erreur : alerte avec action, sans la note", (await page.getByRole("alert").count()) > 0 && (await page.getByRole("textbox", { name: /Subjectif/ }).count()) === 0);
await page.unroute("**/api/db/rpc");

// 3. CONTENU
await page.goto(url, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${OUT}/3-contenu.png` });
ok("contenu : la note est là", (await page.getByRole("textbox", { name: /Subjectif/ }).count()) > 0);

// 4. VIDE : onglet Traitements du tiroir (aucun traitement actif) — une phrase qui dit pourquoi et comment
await page.getByRole("tab", { name: "Traitements", exact: true }).click();
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/4-vide-traitements.png` });
ok("vide : explique pourquoi et quoi faire", (await page.getByText(/Aucun traitement actif/).count()) > 0);

// 5. HORS LIGNE : la connexion tombe → bandeau calme ; la note reste lisible
await context.setOffline(true);
// L'écriture échoue réellement : l'enregistrement automatique (2 s) lève le bandeau, la note reste lisible.
await page.getByRole("textbox", { name: /Subjectif/ }).first().click();
await page.keyboard.press("Control+End");
await page.keyboard.type(" (hors ligne)");
await page.waitForTimeout(5000);
await page.screenshot({ path: `${OUT}/5-hors-ligne.png` });
ok("hors ligne : bandeau calme affiché, écriture refusée avec sa raison", (await page.getByRole("status").filter({ hasText: /hors ligne/i }).count()) > 0 && (await page.getByText(/Non enregistré/).count()) > 0);
// Le contrat d'états : un échec de LECTURE remplace l'espace de travail, mais rien n'est perdu — la saisie
// vit dans l'état de l'écran et revient intacte au rétablissement du réseau.
await context.setOffline(false);
const reessayer = page.getByRole("button", { name: /Réessayer/ }).first();
if (await reessayer.count()) await reessayer.click();
await page.waitForTimeout(4000);
ok("retour en ligne : la saisie faite hors ligne est conservée", (await page.getByRole("textbox", { name: /Subjectif/ }).first().inputValue().catch(() => "")).includes("(hors ligne)"));

console.log(JSON.stringify(resultats.filter((r) => !r.ok)));
await browser.close();
process.exit(resultats.every((r) => r.ok) ? 0 : 1);
