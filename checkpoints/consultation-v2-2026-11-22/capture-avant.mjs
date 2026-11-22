import { ouvrir, seanceOuverte, VIEWPORTS, BASE } from "./lib.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
const OUT = process.env.OUT ?? "checkpoints/consultation-v2-2026-11-22/avant";
mkdirSync(OUT, { recursive: true });
const mesures = {};
const { browser, context, page } = await ouvrir(VIEWPORTS[2]);
const id = await seanceOuverte(context);
for (const vp of VIEWPORTS) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(`${BASE}/consultation/${id}`, { waitUntil: "load" });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${OUT}/seance-${vp.nom}.png` });
  const m = await page.evaluate(() => {
    const t = document.querySelector("textarea");
    const r = t?.getBoundingClientRect();
    return { textareaTop: r ? Math.round(r.top) : null, textareaVisibleH: r ? Math.round(Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) : null, scrollW: document.documentElement.scrollWidth, innerW: innerWidth };
  });
  mesures[`seance-${vp.nom}`] = m;
}
// onglets + rail replié à 1366
await page.setViewportSize({ width: 1366, height: 768 });
for (const nom of ["Résumé", "Séances précédentes", "Traitement", "Documents", "Rendez-vous"]) {
  const tab = page.getByRole("tab", { name: nom, exact: true });
  if (await tab.count()) { await tab.click(); await page.waitForTimeout(1500); await page.screenshot({ path: `${OUT}/onglet-${nom.replace(/\s/g, "-")}-1366.png` }); }
}
await page.getByRole("tab", { name: "Séance", exact: true }).click();
const replier = page.getByRole("button", { name: /Replier le contexte/ });
if (await replier.count()) { await replier.click(); await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/rail-replie-1366.png` }); }
writeFileSync(`${OUT}/mesures.json`, JSON.stringify(mesures, null, 2));
console.log(JSON.stringify(mesures, null, 2));
await browser.close();
