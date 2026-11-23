// Audit d'accessibilité rapide (clavier, noms, cibles, focus, mouvement réduit) sur la consultation ouverte.
// Ce n'est PAS un test de lecteur d'écran ni un contrôle de contraste mesuré.
import { chromium } from "playwright";
import { seanceOuverte, BASE, VIEWPORTS } from "./lib.mjs";

const email = process.env.CONSULT_EMAIL, password = process.env.CONSULT_PASSWORD;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: VIEWPORTS[2].width, height: VIEWPORTS[2].height }, locale: "fr-FR", reducedMotion: "reduce" });
const page = await context.newPage();
await context.request.post(`${BASE}/api/auth/sign-in`, { data: { email, password } });
const id = await seanceOuverte(context);
await page.goto(`${BASE}/consultation/${id}`, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(4000);

const rapport = await page.evaluate(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const nom = (e) => (e.getAttribute("aria-label") || (e.getAttribute("aria-labelledby") ? document.getElementById(e.getAttribute("aria-labelledby"))?.textContent : "") || (e.labels && e.labels[0]?.textContent) || e.textContent || e.title || e.getAttribute("placeholder") || "").trim();
  const interactifs = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=tab], [role=option], [role=menuitem]")].filter(visible);
  const sansNom = interactifs.filter((e) => nom(e) === "").map((e) => e.outerHTML.slice(0, 90));
  const petits = interactifs.filter((e) => e.getBoundingClientRect().height < 32 && e.type !== "checkbox" && e.type !== "radio" && !e.classList.contains("sr-only")).map((e) => `${Math.round(e.getBoundingClientRect().height)}px ${nom(e).slice(0, 40)}`);
  // Une animation « active » = durée ≥ 1 ms (la règle reduced-motion la ramène à 0,01 ms).
  const anim = [...document.querySelectorAll("*")].filter((e) => { const s = getComputedStyle(e); return s.animationName !== "none" && s.animationDuration.split(",").some((x) => parseFloat(x) >= 0.001); }).length;
  return { interactifs: interactifs.length, sansNom, petits: petits.slice(0, 12), nbPetits: petits.length, animationsActivesEnMouvementReduit: anim };
});

// Parcours clavier : le focus est-il visible à chaque arrêt ?
const arrets = [];
for (let i = 0; i < 40; i++) {
  await page.keyboard.press("Tab");
  const r = await page.evaluate(() => {
    const e = document.activeElement; if (!e || e === document.body) return null;
    const s = getComputedStyle(e);
    const visible = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
    return { nom: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 30), visible };
  });
  if (r) arrets.push(r);
}
const sansFocus = arrets.filter((a) => !a.visible).map((a) => a.nom);
console.log(JSON.stringify({ ...rapport, arretsClavier: arrets.length, sansFocusVisible: sansFocus }, null, 1));
await browser.close();
