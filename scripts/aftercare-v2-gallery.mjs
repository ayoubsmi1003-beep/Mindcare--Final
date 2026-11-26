// Captures the doctor Suivi screen of the synthetic demo (scripts/aftercare-demo.mjs). Synthetic data only.
//   node scripts/aftercare-v2-gallery.mjs <outDir> [label] [--widths=1440,768,390] [--dark] [--path=/suivi]
import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const demo = JSON.parse(readFileSync(path.resolve(".aftercare-demo.json"), "utf8"));
const out = process.argv[2] ?? ".aftercare-gallery", label = process.argv[3]?.startsWith("--") ? "suivi" : (process.argv[3] ?? "suivi");
const opt = (n, d) => (process.argv.find(a => a.startsWith(`--${n}=`)) ?? "").split("=")[1] ?? d;
const widths = opt("widths", "1440,768,390").split(",").map(Number), route = opt("path", "/suivi"), dark = process.argv.includes("--dark");
const origin = new URL(demo.clinic).origin;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(), errors = [];
for (const width of widths) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 960 }, deviceScaleFactor: width < 500 ? 2 : 1, colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage(); page.on("console", m => { if (m.type() === "error") errors.push(`${width}: ${m.text().slice(0, 160)}`); });
  const r = await page.request.post(`${origin}/api/auth/sign-in`, { headers: { Origin: origin }, data: { email: demo.login, password: "Demo-Aftercare-Synthetique-2026!" }, timeout: 180000 });
  if (!r.ok()) throw new Error(`sign-in ${r.status()} ${await r.text()}`);
  await page.goto(origin + route, { waitUntil: "networkidle", timeout: 180000 });
  if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForSelector(".suivi-radar, .suivi-vide, .suivi-erreur", { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(1600);
  await page.screenshot({ path: path.join(out, `${label}-${width}${dark ? "-dark" : ""}.png`), fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ out, errors: [...new Set(errors)].slice(0, 12) }, null, 1));
