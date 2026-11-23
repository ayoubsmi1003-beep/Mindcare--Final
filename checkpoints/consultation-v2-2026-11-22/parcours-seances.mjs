// Parcours : rail → séance passée dépliée → reprise d'un texte dans la note en cours ; menu « / » visible à l'écran.
import { ouvrir, seanceOuverte, BASE, VIEWPORTS } from "./lib.mjs";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? "checkpoints/consultation-v2-2026-11-22/apres-p7";
mkdirSync(OUT, { recursive: true });
const { browser, context, page } = await ouvrir(VIEWPORTS[2]);
const resultats = [];
const ok = (nom, vrai, detail = "") => { resultats.push({ nom, ok: !!vrai }); console.log(vrai ? "OK " : "KO ", nom, detail); };

const id = await seanceOuverte(context);
let lectures = 0;
page.on("request", (r) => { if (r.url().endsWith("/api/db/rpc")) lectures++; });
await page.goto(`${BASE}/consultation/${id}`, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(4000);
const ouverture = lectures;

// séance passée : le tiroir s'ouvre sur l'Aperçu ; la liste des séances ne se lit qu'à l'onglet Séances
await page.getByRole("tab", { name: "Séances", exact: true }).click();
await page.waitForTimeout(3000);
const voir = page.getByRole("button", { name: /Voir le détail/ }).first();
await voir.waitFor({ timeout: 10000 });
const avant = lectures;
await voir.click();
await page.waitForTimeout(2500);
ok("le détail ne se charge qu'au clic", lectures > avant, `${lectures - avant} appels après le clic, ${ouverture} à l'ouverture`);
await page.screenshot({ path: `${OUT}/seance-depliee.png` });

const reprise = page.getByRole("button", { name: /Reprendre le plan|Copier/ }).first();
const nb = await reprise.count();
ok("boutons de reprise proposés", nb > 0);
if (nb > 0) {
  const libelle = await reprise.innerText();
  const champ = libelle.includes("plan") ? "plan" : libelle.includes("Subjectif") ? "subjective" : libelle.includes("Objectif") ? "objective" : "assessment";
  const zone = page.locator(`#panneau-${champ} textarea`);
  const avantTexte = await zone.inputValue();
  await reprise.click();
  await page.waitForTimeout(500);
  const apres = await zone.inputValue();
  ok(`« ${libelle} » insère le texte dans la rubrique`, apres.length > avantTexte.length, `${avantTexte.length} → ${apres.length} car.`);
}

// menu « / » visible à l'écran (dans la fenêtre)
const zoneS = page.getByRole("textbox", { name: /Subjectif/ }).first();
await zoneS.click();
await page.keyboard.press("Control+End");
await page.keyboard.type("\n/h");
const menu = page.locator("[role=listbox]").first();
await menu.waitFor({ timeout: 5000 });
const boite = await menu.boundingBox();
ok("menu / entièrement visible dans la fenêtre", boite && boite.y >= 0 && boite.y + boite.height <= 768, JSON.stringify(boite));
await page.screenshot({ path: `${OUT}/menu-slash-visible.png` });

console.log(JSON.stringify(resultats.filter((r) => !r.ok)));
await browser.close();
process.exit(resultats.every((r) => r.ok) ? 0 : 1);
