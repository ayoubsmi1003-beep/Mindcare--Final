// T2.7 — 20 phrases synthétisées par le serveur empaqueté : le niveau (RMS) de chacune doit tenir à ±1,5 dB.
//   node --env-file=.env scripts/alexa-v2/mesure-volume.mjs [--dist <resources>]
import { randomUUID } from "node:crypto";
import path from "node:path";

import { connecter, demarrerServeurPaquet, distParDefaut } from "./serveur-paquet.mjs";

// Phrases de charge, jamais celles de la campagne d'évaluation : longueurs et sonorités variées.
const PHRASES = [
  "Oui.", "Non, pas aujourd'hui.", "Bonjour docteur.", "Votre agenda est vide ce matin.", "Trois rendez-vous sont prévus.",
  "Le premier commence à neuf heures.", "Aucun paiement n'est en attente.", "La consultation est terminée.",
  "Je n'ai pas compris, pouvez-vous répéter ?", "Voici le résumé demandé.", "Attention, une allergie est signalée.",
  "La posologie doit être vérifiée avant la signature.", "Le document est prêt à être relu.", "Douze mille dinars ont été encaissés.",
  "Quatre patients n'ont pas de numéro de téléphone.", "Chut, parlons doucement.", "Absolument, c'est fait.",
  "La surveillance biologique comprend la fonction rénale, la thyroïde et le taux sanguin.",
  "Merci et à bientôt.", "Souhaitez-vous que je prépare le brouillon ?",
];

const option = (nom, defaut) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : defaut);
const db = (v) => 20 * Math.log10(v);
const serveur = await demarrerServeurPaquet({ dist: path.resolve(option("--dist", distParDefaut("t23"))), port: 3134, priority: "normal" });
try {
  const cookie = await connecter(serveur.url);
  const mesures = [];
  for (const texte of PHRASES) {
    const r = await fetch(`${serveur.url}/api/jarvis/jarvis-voice-out`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ texte, runId: randomUUID(), utteranceId: randomUUID() }), signal: AbortSignal.timeout(600_000) });
    if (!r.headers.get("content-type")?.startsWith("audio/")) throw new Error(`pas d'audio (${r.status})`);
    const wav = Buffer.from(await r.arrayBuffer());
    let somme = 0, pointe = 0;
    const n = (wav.length - 44) >> 1;
    for (let i = 0; i < n; i++) { const v = wav.readInt16LE(44 + i * 2) / 32768; somme += v * v; pointe = Math.max(pointe, Math.abs(v)); }
    mesures.push({ rms: db(Math.sqrt(somme / n)), pointe: db(pointe) });
    console.log(`${String(mesures.length).padStart(2)}  RMS ${mesures.at(-1).rms.toFixed(2)} dBFS  pointe ${mesures.at(-1).pointe.toFixed(2)} dBFS`);
  }
  const rms = mesures.map((m) => m.rms), moyenne = rms.reduce((a, b) => a + b, 0) / rms.length;
  const ecart = Math.max(...rms.map((v) => Math.abs(v - moyenne))), pointeMax = Math.max(...mesures.map((m) => m.pointe));
  const ok = mesures.length === 20 && ecart <= 1.5 && pointeMax <= -0.9;
  console.log(`moyenne ${moyenne.toFixed(2)} dBFS ; écart maximal ${ecart.toFixed(2)} dB ; pointe maximale ${pointeMax.toFixed(2)} dBFS — ${ok ? "OK" : "ÉCHEC"}`);
  process.exitCode = ok ? 0 : 1;
} finally {
  serveur.arreter();
}
