// Les six scénarios de T0.6 : (repos | charge | charge + processeur saturé) × (priorité basse | normale).
// Reprenable : un scénario déjà mesuré (fichier présent) est sauté.
//
//   node --env-file=.env scripts/alexa-v2/mesure-interruptions.mjs [--minutes 10] [--dist <resources>] [--essai] [--seulement S2] [--dossier <nom>]
// Résultats rangés par durée : un essai court ne passe jamais pour la mesure de 10 minutes.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connecter, demarrerServeurPaquet, distParDefaut, envoyerTour } from "./serveur-paquet.mjs";
import { resumer } from "./sonde-sante.mjs";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const option = (nom, defaut) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : defaut);
const MINUTES = Number(option("--minutes", "10"));
const DIST = path.resolve(option("--dist", distParDefaut("obs2")));
const SORTIE = path.join(RACINE, ".eval-out", "alexa-v2", option("--dossier", process.argv.includes("--essai") ? "interruptions-essai" : `interruptions-${MINUTES}min`));

// Phrases de CHARGE seulement (pas la campagne d'évaluation).
const GENERALES = [
  "Bonjour", "Combien de rendez-vous aujourd'hui ?", "Quel est le prochain patient ?", "Combien de consultations ce mois-ci ?",
  "Combien ai-je encaissé cette semaine ?", "Montre-moi l'agenda de demain.", "Combien de patients au total ?",
  "Y a-t-il des consultations non signées ?", "Que peux-tu faire ?", "Quels paiements sont en attente ?",
];
const LIVRES = [
  "Quels sont les effets indésirables de la clozapine ?", "Quelle surveillance biologique pour le lithium ?",
  "Quels sont les critères d'un épisode dépressif caractérisé ?", "Quelle posologie de départ pour la sertraline ?",
  "Quelles interactions avec le valproate ?",
];

const brulerLeProcesseur = () => spawn(process.execPath, ["-e",
  "const {Worker}=require('node:worker_threads');for(let i=0;i<4;i++)new Worker('for(;;){}',{eval:true})"], { stdio: "ignore", windowsHide: true });

async function charger(url, cookie, finA) {
  const bilan = { tours: 0, echecs: 0, preparationVoix: "non lancée" };
  const preparation = fetch(`${url}/api/jarvis/jarvis-voice-session`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ action: "prepare" }), signal: AbortSignal.timeout(Math.max(1, finA - Date.now())) })
    .then((r) => { bilan.preparationVoix = `HTTP ${r.status}`; }, () => { bilan.preparationVoix = "pas terminée"; });
  for (let i = 0; Date.now() < finA; i++) {
    const text = i % 2 ? LIVRES[(i >> 1) % LIVRES.length] : GENERALES[(i >> 1) % GENERALES.length];
    try {
      const tour = await envoyerTour(url, cookie, { text, delaiMs: Math.max(1000, finA - Date.now()) });
      bilan.tours += 1;
      if (tour.statut !== 200) bilan.echecs += 1;
    } catch { bilan.echecs += 1; await new Promise((r) => setTimeout(r, 2000)); }
  }
  await preparation;
  return bilan;
}

function boucle(port, depuis) {
  const fichier = path.join(RACINE, ".eval-out", "alexa-v2", `journaux-${port}`, "serveur-perf.jsonl");
  const lignes = existsSync(fichier) ? readFileSync(fichier, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => Date.parse(l.at) >= depuis) : [];
  const lances = {};
  for (const l of lignes) for (const [nom, n] of Object.entries(l.lances)) lances[nom] = (lances[nom] ?? 0) + n;
  return { minutes: lignes.length, p99MaxMs: Math.max(0, ...lignes.map((l) => l.p99Ms)), blocageMaxMs: Math.max(0, ...lignes.map((l) => l.maxMs)),
    minutesBloqueesPlusDe3s: lignes.filter((l) => l.maxMs > 3000).length, lances };
}

async function scenario(nom, priorite, port) {
  const fichier = path.join(SORTIE, `${nom}-${priorite}.json`);
  if (existsSync(fichier)) return console.log(`${nom} ${priorite} : déjà mesuré`);
  const depuis = Date.now();
  const serveur = await demarrerServeurPaquet({ dist: DIST, port, priority: priorite });
  let sature;
  try {
    const cookie = await connecter(serveur.url);
    if (nom === "S3") sature = brulerLeProcesseur();
    const sonde = spawn(process.execPath, [path.join(RACINE, "scripts", "alexa-v2", "sonde-sante.mjs"), "--url", serveur.url, "--duree", String(MINUTES * 60),
      "--sortie", fichier.replace(/\.json$/, ".sondes.json")], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
    const finSonde = new Promise((r) => sonde.once("exit", r));
    const finA = Date.now() + MINUTES * 60_000;
    const charge = nom === "S1" ? null : await charger(serveur.url, cookie, finA);
    await finSonde;
    const resultat = { scenario: nom, priorite, prioriteServeur: os.getPriority(serveur.pid), minutes: MINUTES,
      sonde: resumer(JSON.parse(readFileSync(fichier.replace(/\.json$/, ".sondes.json"), "utf8"))), charge, boucle: boucle(port, depuis) };
    writeFileSync(fichier, JSON.stringify(resultat, null, 1));
    console.log(JSON.stringify(resultat));
  } finally {
    sature?.kill();
    serveur.arreter();
  }
}

mkdirSync(SORTIE, { recursive: true });
let port = 3111;
const seulement = option("--seulement");
for (const nom of ["S1", "S2", "S3"]) for (const priorite of ["belownormal", "normal"]) {
  const p = port++;
  if (!seulement || seulement === nom) await scenario(nom, priorite, p);
}
console.log("TOUS LES SCÉNARIOS MESURÉS");
