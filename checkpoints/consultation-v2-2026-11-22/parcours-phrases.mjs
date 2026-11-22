// Parcours : menu « / », ajout de phrase, Ctrl+Maj+F, gestionnaire, modèle avec variable, export.
import { ouvrir, seanceOuverte, BASE, VIEWPORTS } from "./lib.mjs";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? "checkpoints/consultation-v2-2026-11-22/apres-p4";
mkdirSync(OUT, { recursive: true });
const { browser, context, page } = await ouvrir(VIEWPORTS[2]);
const resultats = [];
const ok = (nom, vrai, detail = "") => { resultats.push({ nom, ok: !!vrai }); console.log(vrai ? "OK " : "KO ", nom, detail); };

const id = await seanceOuverte(context);
await page.goto(`${BASE}/consultation/${id}`, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(3500);

const zone = page.getByRole("textbox", { name: /Subjectif/ }).first();
const fin = async () => { await zone.click(); await page.keyboard.press("Control+End"); };

// 1. « / » + filtre accent-insensible, Entrée insère
await fin();
await page.keyboard.type("\n/somm");
await page.waitForSelector("[role=listbox] [role=option]", { timeout: 5000 });
await page.screenshot({ path: `${OUT}/menu-slash.png` });
ok("menu / ouvert avec « Sommeil conservé »", (await page.locator("[role=listbox] [role=option]").first().innerText()).includes("Sommeil conservé"));
await page.keyboard.press("Enter");
const v1 = await zone.inputValue();
ok("Entrée insère la phrase et retire /somm", v1.includes("Sommeil conservé") && !v1.includes("/somm"));

// 2. ajouter une phrase en ligne
await page.getByRole("button", { name: /Ajouter une phrase/ }).click();
await page.getByLabel("Nouvelle phrase pour cette rubrique").fill("Prise régulière du traitement");
await page.getByRole("button", { name: /Mémoriser/ }).click();
ok("phrase ajoutée sous forme de puce", await page.getByRole("button", { name: "Prise régulière du traitement", exact: true }).count() === 1);

// 3. elle est trouvée par « / » sans accent
await fin();
await page.keyboard.type("\n/prise");
await page.waitForSelector("[role=listbox] [role=option]");
await page.keyboard.press("Enter");
ok("phrase ajoutée retrouvée par /", (await zone.inputValue()).includes("Prise régulière du traitement"));

// 4. Ctrl+Maj+F : sélection → phrase
await zone.click();
await page.keyboard.press("Control+A");
await page.keyboard.press("Control+Shift+F");
await page.waitForTimeout(300);
const puces = await page.locator("button[title]").count();
ok("Ctrl+Maj+F enregistre la sélection", puces >= 5, `${puces} puces`);

// 5. gestionnaire : modèle avec variable
await page.getByRole("button", { name: "Mes phrases et modèles" }).click();
await page.waitForSelector(".panneau-impression");
await page.getByRole("tab", { name: "Modèles" }).click();
await page.getByRole("button", { name: "Nouveau modèle" }).click();
const dlg = page.getByRole("dialog");
await dlg.getByLabel("Titre du modèle").fill("Suivi anxiété");
await dlg.getByLabel("Subjectif").last().fill("{prenom} revue, anxiété stable le {date}.");
await page.screenshot({ path: `${OUT}/gestionnaire-modeles.png` });
const [dl] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: /Exporter/ }).click()]);
ok("export JSON proposé", dl.suggestedFilename().endsWith(".json"));
await dlg.getByRole("button", { name: "Retour à la note" }).click();

// 6. le modèle s'insère avec les variables résolues
await zone.click();
await page.keyboard.press("Control+A");
await page.keyboard.press("Delete");
await page.keyboard.type("/suivi");
await page.waitForSelector("[role=listbox] [role=option]");
await page.keyboard.press("Enter");
const v6 = await zone.inputValue();
ok("modèle inséré, {prenom} résolu", v6.includes("Nadia revue") && !v6.includes("{prenom}"), v6.slice(0, 60));
ok("{date} résolue (jj/mm/aaaa)", /\d{2}\/\d{2}\/\d{4}/.test(v6));
await page.screenshot({ path: `${OUT}/modele-insere.png` });

// 7. persistance après rechargement
await page.reload({ waitUntil: "load" });
await page.waitForTimeout(3000);
ok("phrases conservées après rechargement", await page.getByRole("button", { name: "Prise régulière du traitement", exact: true }).count() === 1);

console.log(JSON.stringify(resultats.filter((r) => !r.ok)));
await browser.close();
process.exit(resultats.every((r) => r.ok) ? 0 : 1);
