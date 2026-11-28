// Records the full Aftercare loop on the linked synthetic demo (node scripts/aftercare-demo.mjs --with-sanad).
// Patient check-in (shared) → doctor radar and chart → doctor mission (confirmed) → patient receives it.
//   node scripts/aftercare-loop.browser.mjs <outDir>
import { chromium } from "playwright";
import { readFileSync, mkdirSync, renameSync, readdirSync } from "node:fs";
import path from "node:path";
const out = process.argv[2] ?? "docs/aftercare-v2/gallery/loop";
mkdirSync(out, { recursive: true });
const demo = JSON.parse(readFileSync(".aftercare-demo.json", "utf8"));
const clinic = new URL(demo.clinic).origin;
const sanadRuntime = JSON.parse(readFileSync(process.env.SANAD_RUNTIME ?? "E:/MindCare/sanad-aftercare-v2/.superpowers/sdd/MASTER-TRANSFORMATION/runtime.json", "utf8"));
const sanad = new URL(sanadRuntime.portal).origin;
const pause = ms => new Promise(r => setTimeout(r, ms));
const browser = await chromium.launch();

// 1 — the patient (phone size): a 10-second check-in, shared with the doctor.
const pc = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, recordVideo: { dir: out, size: { width: 390, height: 844 } } });
const patient = await pc.newPage(); patient.setDefaultTimeout(180000);
await patient.request.post(`${sanad}/api/sanad/sign-in`, { headers: { Origin: sanad }, data: { phone: "+447700900001", password: "01011990" } });
await patient.request.post(`${sanad}/api/sanad/command`, { headers: { Origin: sanad }, data: { action: "save", kind: "preferences", body: { locale: "fr", onboardingVersion: 1 }, idempotencyKey: crypto.randomUUID() } });
await patient.addInitScript(id => { try { localStorage.setItem("sanad-v2-share-daily:" + id, "1"); } catch { /* no storage */ } }, sanadRuntime.profileId);
await patient.goto(`${sanad}/sanad?view=home`, { waitUntil: "networkidle" }); await patient.waitForSelector(".v2-home", { state: "attached" }); await pause(2500);
await patient.goto(`${sanad}/sanad?view=home&section=checkin`, { waitUntil: "networkidle" }); await patient.waitForSelector(".v2-emotions", { state: "attached" }); await pause(1500);
for (const e of ["happy", "tired", "anxious"]) { await patient.click(`[data-emotion="${e}"]`); await pause(900); }
await patient.locator('input[type="range"]').fill("4"); await pause(800);
await patient.click(".v2-checkin-panel .v2-cta"); await pause(1200);
await patient.click('.v2-stepper button[aria-label="−"]'); await patient.click('.v2-stepper button[aria-label="−"]'); await pause(600);
await patient.click('.v2-seg button >> nth=0'); await pause(600);
await patient.click(".v2-checkin-panel button[type=submit]"); await patient.waitForSelector(".v2-checkin-done", { timeout: 60000 }); await pause(3000);
await patient.request.post(`${sanad}/api/sanad/delivery/retry`, { headers: { Origin: sanad }, data: {} });

// 2 — the doctor (PC): the radar, then Lina's own curve.
const dc = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
const doctor = await dc.newPage(); doctor.setDefaultTimeout(180000);
await doctor.request.post(`${clinic}/api/auth/sign-in`, { headers: { Origin: clinic }, data: { email: demo.login, password: "Demo-Aftercare-Synthetique-2026!" } });
await doctor.goto(`${clinic}/suivi`, { waitUntil: "networkidle" }); await doctor.waitForSelector(".suivi-radar, .suivi-erreur, .suivi-vide", { state: "attached" }); console.log("doctor view:", await doctor.locator(".suivi-erreur").count() ? "error" : "radar"); await pause(3500);
await doctor.locator(".suivi-nom", { hasText: "Lina" }).first().click({ force: true }); await doctor.waitForSelector(".suivi-graphe", { state: "attached" }); await pause(2500);
await doctor.mouse.move(1300, 560); await pause(800); await doctor.mouse.move(1350, 560); await pause(1500);

// 3 — the doctor prescribes a mission (explicit confirmation, then the outbox is dispatched).
const mission = await doctor.request.post(`${clinic}/api/db/rpc`, { headers: { Origin: clinic }, data: { name: "publish_aftercare_object", args: { p_binding: "c0000000-0000-4000-8000-0000000000b1", p_object: crypto.randomUUID(), p_expected_version: 0, p_kind: "mission", p_body: JSON.stringify({ title: "Marche du matin, 3 fois", purpose: "Retrouver de l’élan après une nuit courte", instructions: "Cette semaine, trois matins : 20 minutes de marche avant 10 h. Notez comment vous vous sentez au retour.", durationMinutes: 20, status: "published" }), p_request: crypto.randomUUID(), p_confirmed: true } } });
const dispatch = await doctor.request.post(`${clinic}/api/aftercare/dispatch`, { headers: { Origin: clinic }, data: { patientId: "d2000000-0000-4000-8000-000000000001" } });
console.log("mission", mission.status(), "dispatch", dispatch.status(), (await dispatch.text()).slice(0, 80));
await doctor.goto(`${clinic}/suivi`, { waitUntil: "networkidle" }); await doctor.waitForSelector(".suivi-radar", { state: "attached" }); await pause(2000);

// 4 — the patient sees it on her home.
await patient.goto(`${sanad}/sanad?view=home`, { waitUntil: "networkidle" }); await patient.waitForSelector(".v2-home", { state: "attached" }); await pause(1500);
await patient.evaluate(() => scrollTo({ top: 640, behavior: "smooth" })); await pause(3500);
const got = await patient.locator("text=Marche du matin").count();
console.log("patient sees the mission:", got > 0);
await pc.close(); await dc.close(); await browser.close();
const vids = readdirSync(out).filter(f => f.endsWith(".webm"));
console.log(JSON.stringify({ out, videos: vids }));
