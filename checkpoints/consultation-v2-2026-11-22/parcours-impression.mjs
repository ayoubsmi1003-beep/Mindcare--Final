// Parcours : note → Imprimer → Ordonnance → recherche « para » → choix → retour à la note intacte.
import { ouvrir, seanceOuverte, BASE, VIEWPORTS } from "./lib.mjs";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? "checkpoints/consultation-v2-2026-11-22/apres-p6";
mkdirSync(OUT, { recursive: true });
const vp = VIEWPORTS[2];
const { browser, context, page } = await ouvrir(vp);
const resultats = [];
const ok = (nom, vrai, detail = "") => { resultats.push({ nom, ok: !!vrai, detail }); console.log(vrai ? "OK " : "KO ", nom, detail); };

const id = await seanceOuverte(context);
let listAudit = 0;
page.on("request", (r) => { if (r.url().endsWith("/api/db/rpc") && (r.postData() ?? "").includes("list_patient_documents")) listAudit++; });

await page.goto(`${BASE}/consultation/${id}`, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(3500);
ok("aucune lecture de documents au montage", listAudit === 0, `list_patient_documents=${listAudit}`);

const avant = await page.getByRole("textbox", { name: /Subjectif/ }).first().inputValue();
await page.getByRole("button", { name: "Imprimer", exact: true }).click();
await page.screenshot({ path: `${OUT}/menu-imprimer.png` });
await page.getByRole("menuitem", { name: "Ordonnance" }).click();
await page.waitForSelector(".panneau-impression", { timeout: 15000 });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${OUT}/panneau-ordonnance.png` });
ok("panneau ouvert, la note reste montée", await page.locator("#panneau-subjective").count() === 1);

// ajouter un médicament et chercher « para »
const ajouter = page.locator(".doc2-add");
if (await ajouter.count()) await ajouter.click();
const champ = page.locator(".doc2-med-inputs input[role=combobox]").first();
await champ.fill("para");
await page.waitForSelector("[role=option]", { timeout: 15000 });
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/recherche-para.png` });
const options = await page.locator("[role=option]").count();
ok("recherche « para » renvoie des résultats", options > 0, `${options} lignes`);
const debord = await page.evaluate(() => [...document.querySelectorAll("[role=option]")].filter((o) => o.scrollWidth > o.clientWidth + 1).length);
ok("aucune ligne de résultat tronquée", debord === 0, `${debord} lignes qui débordent`);

await champ.press("Enter");
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/medicament-choisi.png` });
const nomChoisi = await page.locator(".doc2-med-chosen-name").first().innerText().catch(() => "");
const hauteurNom = await page.locator(".doc2-med-chosen-name").first().evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth })).catch(() => null);
ok("médicament choisi affiché en entier", nomChoisi.length > 0 && hauteurNom && hauteurNom.sw <= hauteurNom.cw + 1, nomChoisi);

// retour à la note
await page.getByRole("button", { name: "Retour à la note" }).click();
await page.waitForTimeout(500);
const apres = await page.getByRole("textbox", { name: /Subjectif/ }).first().inputValue();
ok("note intacte après fermeture", apres === avant && avant.length > 0);
await page.screenshot({ path: `${OUT}/retour-note.png` });

// certificat médical : le panneau s'ouvre et prépare un document
await page.getByRole("button", { name: "Imprimer", exact: true }).click();
await page.getByRole("menuitem", { name: "Certificat médical" }).click();
await page.waitForSelector(".panneau-impression", { timeout: 15000 });
await page.waitForTimeout(4500);
await page.screenshot({ path: `${OUT}/panneau-certificat.png` });
ok("certificat : panneau ouvert", await page.locator(".panneau-impression .doc2-studio").count() === 1);

console.log(JSON.stringify(resultats.filter((r) => !r.ok)));
await browser.close();
process.exit(resultats.every((r) => r.ok) ? 0 : 1);
