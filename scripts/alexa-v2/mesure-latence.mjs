// Temps par étape sur le serveur EMPAQUETÉ : chaque question tapée, puis dite (voix de synthèse → transcription →
// tour → première phrase lue). Phrases de CHARGE seulement, jamais la campagne d'évaluation. Reprenable.
//
//   node --env-file=.env scripts/alexa-v2/mesure-latence.mjs --label v1 [--dist <resources>] [--priority belownormal]
//   node scripts/alexa-v2/mesure-latence.mjs --self-test
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { connecter, demarrerServeurPaquet, distParDefaut, envoyerTour, nouvelleConversation } from "./serveur-paquet.mjs";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
export const QUESTIONS = [
  "Bonjour", "Que peux-tu faire ?", "Combien de rendez-vous aujourd'hui ?", "Quel est le prochain patient ?",
  "Montre-moi l'agenda de demain.", "Combien de consultations ce mois-ci ?", "Combien ai-je encaissé cette semaine ?",
  "Quels paiements sont en attente ?", "Combien de patients au total ?", "Quels patients n'ont pas de numéro de téléphone ?",
  "Et parmi eux, combien sont mineurs ?", "Y a-t-il des consultations non signées ?", "Qui n'est pas venu cette semaine ?",
  "Quelle surveillance biologique pour le lithium ?", "Quels sont les effets indésirables de la clozapine ?",
  "Quelle posologie de départ pour la sertraline ?", "Quels sont les critères d'un épisode dépressif caractérisé ?",
  "Comment ajouter un document dans l'application ?", "Combien de nouveaux patients ce trimestre ?", "Merci, c'est tout.",
];

export function centiles(valeurs) {
  const tri = valeurs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const p = (q) => (tri.length ? tri[Math.min(tri.length - 1, Math.ceil((q / 100) * tri.length) - 1)] : null);
  return { n: tri.length, p50: p(50), p95: p(95), max: tri.at(-1) ?? null };
}

/** WAV PCM16 mono (n'importe quelle fréquence) → PCM16 16 kHz en base64, comme le micro de l'application. */
export function pcm16k(wav) {
  const frequence = wav.readUInt32LE(24);
  let i = 12;
  while (wav.toString("ascii", i, i + 4) !== "data") i += 8 + wav.readUInt32LE(i + 4);
  const n = wav.readUInt32LE(i + 4) / 2;
  const entree = Array.from({ length: n }, (_, k) => wav.readInt16LE(i + 8 + 2 * k));
  const sortie = Buffer.alloc(Math.floor((n * 16_000) / frequence) * 2);
  for (let k = 0; k * 2 < sortie.length; k++) {
    const x = (k * frequence) / 16_000, j = Math.floor(x), f = x - j;
    sortie.writeInt16LE(Math.round(entree[j] * (1 - f) + (entree[j + 1] ?? entree[j]) * f), k * 2);
  }
  return sortie.toString("base64");
}

async function voix(url, cookie, route, corps) {
  const debut = Date.now();
  const reponse = await fetch(`${url}/api/jarvis/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(corps), signal: AbortSignal.timeout(600_000) });
  const audio = reponse.headers.get("content-type")?.startsWith("audio/");
  const contenu = audio ? Buffer.from(await reponse.arrayBuffer()) : await reponse.json();
  return { ms: Date.now() - debut, audio: audio ? contenu : null, json: audio ? null : contenu };
}
const dire = (url, cookie, texte) => voix(url, cookie, "jarvis-voice-out", { texte: texte.slice(0, 1900), runId: randomUUID(), utteranceId: randomUUID() });

function resumeTour(tour) {
  const phrases = tour.evenements.filter((e) => e.type === "sentence");
  return { statut: tour.statut, totalMs: tour.ms, premierEvenementMs: tour.evenements[0]?.ms ?? null, premierePhraseMs: phrases[0]?.ms ?? null,
    etapes: [...new Set(tour.evenements.filter((e) => e.type === "stage").map((e) => e.stage))],
    fin: tour.evenements.find((e) => e.type === "done")?.status ?? null, reponse: phrases.map((e) => e.text).join(" ").slice(0, 400) };
}

// Une conversation tapée et une conversation parlée : « et parmi eux » suit la question précédente.
async function mesurer(serveur, cookie, text, conversations) {
  const ligne = { question: text };
  ligne.tape = resumeTour(await envoyerTour(serveur.url, cookie, { text, conversationId: conversations.tapee }));
  const question = await dire(serveur.url, cookie, text);
  if (!question.audio) return { ...ligne, voix: { echec: "synthèse de la question" } };
  const stt = await voix(serveur.url, cookie, "jarvis-voice-in", { pcmBase64: pcm16k(question.audio), sampleRate: 16_000, runId: randomUUID(), utteranceId: randomUUID(), langue: "fr" });
  const entendu = stt.json?.data?.texte ?? "";
  if (!entendu) return { ...ligne, voix: { sttMs: stt.ms, echec: stt.json?.error?.code ?? "vide" } };
  const tour = resumeTour(await envoyerTour(serveur.url, cookie, { text: entendu, conversationId: conversations.parlee }));
  const lecture = tour.reponse ? await dire(serveur.url, cookie, tour.reponse.split(/(?<=[.!?…])\s/)[0]) : null;
  ligne.voix = { sttMs: stt.ms, entendu, tourMs: tour.totalMs, premierSonMs: lecture?.ms ?? null,
    boutEnBoutMs: lecture ? stt.ms + tour.totalMs + lecture.ms : null };
  return ligne;
}

export function tableau(lignes) {
  const etape = (nom, valeurs) => { const c = centiles(valeurs); const s = (v) => (v === null ? "–" : `${(v / 1000).toFixed(1)} s`); return `| ${nom} | ${c.n} | ${s(c.p50)} | ${s(c.p95)} | ${s(c.max)} |`; };
  return ["| Stage | n | P50 | P95 | Max |", "|---|---:|---:|---:|---:|",
    etape("typed: first sentence", lignes.map((l) => l.tape?.premierePhraseMs)),
    etape("typed: complete answer", lignes.map((l) => l.tape?.totalMs)),
    etape("spoken: transcription", lignes.map((l) => l.voix?.sttMs)),
    etape("spoken: turn", lignes.map((l) => l.voix?.tourMs)),
    etape("spoken: first answer sound", lignes.map((l) => l.voix?.premierSonMs)),
    etape("spoken: end to end (end of speech to first sound)", lignes.map((l) => l.voix?.boutEnBoutMs)),
  ].join("\n");
}

function selfTest() {
  assert.deepEqual(centiles([5, 1, 3, 2, 4]), { n: 5, p50: 3, p95: 5, max: 5 });
  assert.equal(centiles([undefined, null]).p50, null);
  const entete = Buffer.alloc(44);
  entete.write("RIFF", 0); entete.write("WAVE", 8); entete.write("fmt ", 12); entete.writeUInt32LE(16, 16); entete.writeUInt32LE(32_000, 24);
  entete.write("data", 36); entete.writeUInt32LE(8, 40);
  const wav = Buffer.concat([entete, Buffer.from(Int16Array.from([0, 100, 200, 300]).buffer)]);
  assert.deepEqual([...new Int16Array(Uint8Array.from(Buffer.from(pcm16k(wav), "base64")).buffer)], [0, 200]);
  console.log("self-test OK");
}

async function main() {
  const option = (nom, defaut) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : defaut);
  const label = option("--label", "v1");
  const dossier = path.join(RACINE, ".eval-out", "alexa-v2");
  mkdirSync(dossier, { recursive: true });
  const fichier = path.join(dossier, `latence-${label}.json`);
  const resultats = existsSync(fichier) ? JSON.parse(readFileSync(fichier, "utf8")) : { lignes: [] };
  const serveur = await demarrerServeurPaquet({ dist: path.resolve(option("--dist", distParDefaut("t08"))), port: 3130, priority: option("--priority", "belownormal") });
  try {
    const cookie = await connecter(serveur.url);
    const prepare = await voix(serveur.url, cookie, "jarvis-voice-session", { action: "prepare" });
    resultats.preparationVoixMs ??= prepare.ms;
    const conversations = { tapee: await nouvelleConversation(serveur.url, cookie), parlee: await nouvelleConversation(serveur.url, cookie) };
    for (const text of QUESTIONS.slice(resultats.lignes.length)) {
      let ligne;
      try { ligne = await mesurer(serveur, cookie, text, conversations); } catch (erreur) { ligne = { question: text, echec: String(erreur.message).slice(0, 120) }; }
      resultats.lignes.push(ligne);
      writeFileSync(fichier, JSON.stringify(resultats, null, 1));
      console.log(`${resultats.lignes.length}/${QUESTIONS.length} tapé=${ligne.tape?.totalMs ?? "-"} ms voix=${ligne.voix?.boutEnBoutMs ?? ligne.voix?.echec ?? "-"}`);
    }
    console.log(`préparation de la voix : ${(resultats.preparationVoixMs / 1000).toFixed(1)} s`);
    console.log(tableau(resultats.lignes));
  } finally {
    serveur.arreter();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main().catch((erreur) => { console.error(`ÉCHEC — ${erreur.message}`); process.exit(1); });
}
