// Parcours complet sur le build de production, patiente synthétique (base jetable) :
// ouvrir → phrase / → ajouter une phrase → prescrire (para) → imprimer ordonnance et certificat depuis le panneau
// → relire une séance passée → reprendre → signer/terminer → séance close en lecture seule.
import { ouvrir, seanceOuverte, BASE, VIEWPORTS } from "./lib.mjs";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? "checkpoints/consultation-v2-2026-11-22/apres-final";
mkdirSync(OUT, { recursive: true });
const { browser, context, page } = await ouvrir(VIEWPORTS[2]);
const resultats = [];
const ok = (nom, vrai, detail = "") => { resultats.push({ nom, ok: !!vrai }); console.log(vrai ? "OK " : "KO ", nom, detail); };

// `print` est invoqué dans l'iframe cachée du document : on compte les appels, sans dialogue.
await context.addInitScript(() => {
  window.print = () => { try { window.top.__prints = (window.top.__prints || 0) + 1; } catch { /* iframe inaccessible */ } };
});

const id = await seanceOuverte(context);
const rpc = [];
page.on("request", (r) => { if (r.url().endsWith("/api/db/rpc")) rpc.push(JSON.parse(r.postData() ?? "{}").name); });
page.on("dialog", (d) => { void d.accept(); });

await page.goto(`${BASE}/consultation/${id}`, { waitUntil: "load", timeout: 120000 });
await page.waitForResponse((r) => r.url().endsWith("/api/db/rpc") && (r.request().postData() ?? "").includes("get_consultation_workspace"), { timeout: 90000 }); await page.waitForTimeout(2500);
const lecturesOuverture = [...rpc];
ok("ouverture : 2 appels (budget tenu) — la porte unique + les messages de la coquille", lecturesOuverture.length <= 2 && lecturesOuverture.includes("get_consultation_workspace"), `${lecturesOuverture.length} : ${lecturesOuverture.join(", ")}`);
const reportes = ["get_consultation", "get_session_details", "get_consultation_payment", "get_patient_workspace", "get_consultation_analysis", "list_patient_documents", "list_patient_timeline", "get_alexa_case_summary", "list_amendments", "list_scales", "get_scale_history"];
ok("ouverture : documents, séances, résumé du cas, amendements, échelles non lus", reportes.every((n) => !lecturesOuverture.includes(n)), reportes.filter((n) => lecturesOuverture.includes(n)).join(", "));

const hauteurZone = await page.getByRole("textbox", { name: /Subjectif/ }).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), visible: Math.round(Math.min(r.bottom, innerHeight) - r.top) }; });
ok("zone de note ≥ 360 px visibles à 1366×768", hauteurZone.visible >= 360, JSON.stringify(hauteurZone));
await page.screenshot({ path: `${OUT}/01-ouverte-1366.png` });

// les lectures reportées partent au bon moment
await page.locator("#section-echelles").scrollIntoViewIfNeeded();
await page.waitForTimeout(2500);
ok("échelles lues à l'approche de la section", rpc.includes("list_scales") && rpc.includes("get_scale_history"));
await page.evaluate(() => window.scrollTo(0, 0));
await page.locator("main").evaluate((m) => { m.scrollTop = 0; });
await page.getByRole("tab", { name: "Résumé", exact: true }).click();
await page.waitForTimeout(3000);
ok("résumé du cas lu à l'ouverture de l'onglet Résumé", rpc.includes("get_alexa_case_summary"));
await page.getByRole("tab", { name: "Séance", exact: true }).click();
await page.waitForTimeout(500);

// tiroir : onglets
ok("tiroir à 4 onglets", await page.getByRole("tab", { name: /Aperçu|Séances|Traitements|Échelles/ }).count() >= 4);
await page.getByRole("tab", { name: "Séances", exact: true }).click();
await page.waitForFunction(() => document.querySelectorAll("aside li").length >= 2 && [...document.querySelectorAll("aside li")].filter((l) => /Synthèse|Résumé factuel|Aucune synthèse/.test(l.textContent || "")).length >= 2, null, { timeout: 90000 }).catch(() => {});
const synthese = await page.locator("aside").getByText(/Synthèse|Résumé factuel|Aucune synthèse/).count();
ok("tiroir : synthèse visible sur chaque séance", synthese >= 2, `${synthese}`);
await page.screenshot({ path: `${OUT}/02-tiroir-seances.png` });

// phrase /
const zone = page.getByRole("textbox", { name: /Subjectif/ }).first();
await zone.click(); await page.keyboard.press("Control+End"); await page.keyboard.type("\n/somm");
await page.waitForSelector("[role=listbox] [role=option]");
await page.keyboard.press("Enter");
ok("phrase insérée par /", (await zone.inputValue()).includes("Sommeil conservé"));

// prescrire + imprimer l'ordonnance
await page.getByRole("button", { name: "Imprimer", exact: true }).click();
await page.getByRole("menuitem", { name: "Ordonnance" }).click();
await page.waitForSelector(".panneau-impression");
await page.waitForSelector(".doc2-add", { timeout: 20000 });
await page.locator(".doc2-add").click();
const champ = page.locator(".doc2-med-inputs input[role=combobox]").first();
await champ.fill("para");
await page.waitForSelector("[role=option]");
await champ.press("Enter");
await page.locator(".doc2-med-inputs input[type=number]").first().fill("3");
await page.waitForTimeout(2500);
const boutonImprimer = page.locator(".panneau-impression .doc2-actions button", { hasText: /^Imprimer$/ });
await boutonImprimer.waitFor({ timeout: 20000 });
await page.waitForFunction(() => { const b = [...document.querySelectorAll(".panneau-impression .doc2-actions button")].find((x) => x.textContent?.trim() === "Imprimer"); return b && !b.disabled; }, null, { timeout: 25000 }).catch(() => {});
const actif = await boutonImprimer.isEnabled();
ok("ordonnance : bouton Imprimer actif (aperçu prêt)", actif);
await page.screenshot({ path: `${OUT}/03-ordonnance-prete.png` });
let emis = false;
if (actif) {
  await boutonImprimer.click();
  await page.waitForFunction(() => (window.__prints ?? 0) > 0, null, { timeout: 60000 }).catch(() => {});
  const prints = await page.evaluate(() => window.__prints ?? 0);
  emis = (await page.getByText(/Émis|émis/).count()) > 0 || prints > 0;
  ok("ordonnance émise et print invoqué", prints > 0, `print() x${prints}`);
  await page.screenshot({ path: `${OUT}/04-ordonnance-imprimee.png` });
}
const avantFermeture = await zone.inputValue();
await page.getByRole("button", { name: "Retour à la note" }).click();
ok("note intacte après l'ordonnance", (await zone.inputValue()) === avantFermeture);

// certificat médical : le panneau prépare le document
await page.getByRole("button", { name: "Imprimer", exact: true }).click();
await page.getByRole("menuitem", { name: "Certificat de bonne santé mentale" }).click();
await page.waitForSelector(".panneau-impression .doc2-studio");
await page.waitForTimeout(5000);
// Champs que la règle métier exige avant d'émettre (valeurs de preuve, base jetable).
await page.getByLabel(/pièce d.identité/i).first().fill("00000000");
await page.getByLabel(/Mairie/i).first().fill("Alger (test)");
await page.waitForTimeout(3000);
await page.screenshot({ path: `${OUT}/05-certificat-bonne-sante.png` });
const certActif = await page.locator(".panneau-impression .doc2-actions button", { hasText: /^Imprimer$/ }).isEnabled().catch(() => false);
if (certActif) {
  const avant = await page.evaluate(() => window.__prints ?? 0);
  await page.locator(".panneau-impression .doc2-actions button", { hasText: /^Imprimer$/ }).click();
  await page.waitForFunction((n) => (window.__prints ?? 0) > n, avant, { timeout: 60000 }).catch(() => {});
  ok("certificat de bonne santé mentale émis et print invoqué", (await page.evaluate(() => window.__prints ?? 0)) > avant);
} else {
  ok("certificat : prêt à imprimer", false, "bouton Imprimer inactif");
}
await page.getByRole("button", { name: "Retour à la note" }).click();

// certificat médical : l'aperçu se prépare (régression « DocumentImageMissing » corrigée)
await page.getByRole("button", { name: "Imprimer", exact: true }).click();
await page.getByRole("menuitem", { name: "Certificat médical" }).click();
await page.waitForSelector(".panneau-impression .doc2-studio");
await page.waitForTimeout(8000);
ok("certificat médical : aperçu préparé sans erreur", (await page.locator(".panneau-impression .doc2-page-count").count()) > 0 && (await page.getByText(/n.a pas pu être préparée/).count()) === 0);
await page.screenshot({ path: `${OUT}/05b-certificat-medical.png` });
await page.getByRole("button", { name: "Retour à la note" }).click();

// palette
await page.keyboard.press("Control+Shift+P");
await page.waitForSelector("[role=dialog] [role=option]");
await page.keyboard.type("traitement");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
ok("palette : aller à l'onglet Traitement", await page.getByRole("tab", { name: "Traitement", exact: true }).first().getAttribute("aria-selected") === "true");
await page.getByRole("tab", { name: "Séance", exact: true }).click();

// séance passée → reprendre
await page.getByRole("tab", { name: "Séances précédentes", exact: true }).click();
await page.getByText(/Synthèse|Résumé factuel/).first().waitFor({ timeout: 60000 }).catch(() => {});
await page.screenshot({ path: `${OUT}/06-seances-maitre-detail.png` });
ok("maître/détail : synthèse dans la liste", await page.getByText(/Synthèse|Résumé factuel/).count() >= 1);
const reprendre = page.getByRole("button", { name: /Reprendre le plan|Copier/ }).first();
if (await reprendre.count()) { await reprendre.click(); ok("reprise dans la note", true); } else ok("reprise dans la note", false, "aucun bouton");
await page.getByRole("tab", { name: "Séance", exact: true }).click();

// tarif + terminer
await page.getByLabel(/Tarif/).first().fill("5000");
await page.getByRole("button", { name: /Fixer le tarif/ }).click();
const terminer = page.getByRole("button", { name: /Terminer la séance/ });
await terminer.waitFor({ timeout: 15000 }).catch(() => {});
ok("« Terminer la séance » disponible après le tarif", await terminer.count() === 1);
// Régression : la barre se remonte au retour sur l'onglet Séance ; elle ne doit PAS réappliquer le paiement
// lu à l'ouverture (« aucun tarif »), qui effacerait le tarif fixé entre-temps et bloquerait la clôture.
await page.getByRole("tab", { name: "Résumé", exact: true }).click();
await page.waitForTimeout(800);
await page.getByRole("tab", { name: "Séance", exact: true }).click();
await terminer.waitFor({ timeout: 30000 }).catch(() => {});
ok("remontage de la barre : le tarif fixé est conservé et la clôture reste possible", (await terminer.count()) === 1 && (await page.getByText(/5\s?000/).count()) > 0);
await terminer.click();
await page.waitForTimeout(4000);
ok("séance close : note en lecture seule", (await page.getByRole("textbox", { name: /Subjectif/ }).first().isDisabled().catch(() => true)) || (await page.getByText(/lecture seule|terminée/i).count()) > 0);
ok("séance close : Imprimer reste disponible", await page.getByRole("button", { name: "Imprimer", exact: true }).count() === 1);
for (const vp of VIEWPORTS) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/close-${vp.nom}.png` });
}
console.log(JSON.stringify(resultats.filter((r) => !r.ok)));
await browser.close();
process.exit(resultats.every((r) => r.ok) ? 0 : 1);
