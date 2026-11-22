// Aides de capture — base JETABLE uniquement (127.0.0.1:55442), patiente synthétique.
// Les valeurs de connexion viennent de l'environnement ; rien n'est écrit ici.
// Les fixtures (texte de note) vivent dans ce script de preuve, jamais dans un seed livré (règle 8).
import { chromium } from "playwright";

export const BASE = process.env.MESURE_URL ?? "http://127.0.0.1:3102";
export const PATIENTE = "a1000000-0000-4000-8000-000000001016"; // Nadia Belkacem, is_synthetic = true
export const VIEWPORTS = [
  { nom: "1920", width: 1920, height: 1080 },
  { nom: "1440", width: 1440, height: 900 },
  { nom: "1366", width: 1366, height: 768 },
  { nom: "1024", width: 1024, height: 768 },
];

export async function ouvrir(viewport = VIEWPORTS[2]) {
  const email = process.env.CONSULT_EMAIL;
  const password = process.env.CONSULT_PASSWORD;
  if (!email || !password) throw new Error("CONSULT_EMAIL / CONSULT_PASSWORD absents de l'environnement.");
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: "fr-FR", timezoneId: "Africa/Algiers" });
  const page = await context.newPage();
  const r = await context.request.post(`${BASE}/api/auth/sign-in`, { data: { email, password } });
  if (!r.ok()) throw new Error(`connexion refusée : ${r.status()}`);
  return { browser, context, page };
}

export async function rpc(context, name, args) {
  const r = await context.request.post(`${BASE}/api/db/rpc`, { data: { name, args } });
  const j = await r.json();
  if (!j.ok) throw new Error(`${name} : ${JSON.stringify(j).slice(0, 200)}`);
  return j.data;
}

/** Séance ouverte de la patiente synthétique, avec un début de note (fixture de preuve). */
export async function seanceOuverte(context, { note = true } = {}) {
  let ouverte = await rpc(context, "get_open_consultation", {});
  const premier = ouverte?.[0];
  let id = typeof premier === "string" ? premier : premier?.id ?? Object.values(premier ?? {})[0];
  if (!id) {
    const rdv = await rpc(context, "create_appointment", {
      p_patient_id: PATIENTE,
      p_practitioner_id: "00000000-0000-0000-0000-0000000000a1",
      p_starts_at: new Date().toISOString(),
      p_duration_minutes: 30,
      p_notes_admin: null,
      p_kind: "suivi",
    });
    const rdvId = typeof rdv[0] === "string" ? rdv[0] : Object.values(rdv[0])[0];
    const d = await rpc(context, "start_consultation", { p_patient_id: PATIENTE, p_appointment_id: rdvId });
    const b = d[0];
    id = typeof b === "string" ? b : Object.values(b)[0];
  }
  if (note) {
    await rpc(context, "save_note", {
      p_consultation_id: id,
      p_changes: JSON.stringify({
        subjective: "Patiente revue à un mois. Sommeil fragmenté avec endormissement difficile. Anxiété persistante en contexte professionnel, sans attaque de panique.",
        objective: "Contact de bonne qualité, humeur stable, discours organisé.",
      }),
    });
  }
  return id;
}
