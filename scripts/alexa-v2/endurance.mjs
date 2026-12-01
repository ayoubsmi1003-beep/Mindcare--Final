// T2.11 — endurance : serveur empaqueté en priorité basse (comme la tâche du cabinet), campagne « dev » en boucle,
// quatre boucles qui saturent le processeur, et la sonde EXACTE de l'application de bureau (5 s, 15 s de budget,
// bandeau après 3 échecs de suite et 20 s sans réponse). Aucun contenu de question n'est affiché ni enregistré.
//
//   node --env-file=.env scripts/alexa-v2/endurance.mjs [--minutes 180] [--dist <resources>] [--port 3150]
// Demande `dist-electron/` (pnpm build:desktop). Bilan écrit toutes les 5 minutes dans .eval-out/alexa-v2/endurance-<min>.json.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { connecter, demarrerServeurPaquet, distParDefaut, envoyerTour, nouvelleConversation } from "./serveur-paquet.mjs";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const option = (nom, defaut) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : defaut);
const MINUTES = Number(option("--minutes", "180"));
const PORT = Number(option("--port", "3150"));
const SORTIE = path.join(RACINE, ".eval-out", "alexa-v2", `endurance-${MINUTES}min.json`);
const regle = path.join(RACINE, "dist-electron", "main", "connexion-cabinet.js");
if (!existsSync(regle)) throw new Error("dist-electron absent : lancer pnpm build:desktop");
const { attendreCabinet, creerStabiliteSondeCabinet } = await import(pathToFileURL(regle).href);

const campagne = JSON.parse(readFileSync(path.join(RACINE, "tests", "eval", "alexa-v2-555", "familles.dev.json"), "utf8"));
const brulerLeProcesseur = () => spawn(process.execPath, ["-e",
  "const {Worker}=require('node:worker_threads');for(let i=0;i<4;i++)new Worker('for(;;){}',{eval:true})"], { stdio: "ignore", windowsHide: true });

const depart = Date.now();
const fin = depart + MINUTES * 60_000;
const bilan = { minutes: MINUTES, debut: new Date(depart).toISOString(), sondes: 0, echecs: 0, bandeaux: 0, sondeMaxMs: 0, echecsConsecutifsMax: 0,
  tours: 0, toursEnErreur: 0, toursEnDelai: 0, libreMinMo: Number.MAX_SAFE_INTEGER, arretServeur: false };

const serveur = await demarrerServeurPaquet({ dist: path.resolve(option("--dist", distParDefaut("t23"))), port: PORT, priority: "belownormal" });
const sature = brulerLeProcesseur();

const boucleEvenements = () => {
  const fichier = path.join(RACINE, ".eval-out", "alexa-v2", `journaux-${PORT}`, "serveur-perf.jsonl");
  const lignes = existsSync(fichier) ? readFileSync(fichier, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => Date.parse(l.at) >= depart) : [];
  const p99 = lignes.map((l) => l.p99Ms).sort((a, b) => a - b);
  return { minutesMesurees: lignes.length, p99MedianMs: p99[Math.floor(p99.length / 2)] ?? 0, p99MaxMs: p99.at(-1) ?? 0,
    minutesP99Plus200: p99.filter((v) => v > 200).length, blocageMaxMs: Math.max(0, ...lignes.map((l) => l.maxMs)) };
};
const enregistrer = (termine = false) => writeFileSync(SORTIE, JSON.stringify({ ...bilan, termine, dureeMin: Math.round((Date.now() - depart) / 60_000), boucle: boucleEvenements() }, null, 1));

// La sonde, au rythme et avec la règle de l'application.
const stabilite = creerStabiliteSondeCabinet();
let occupe = false, suite = 0;
const sonde = setInterval(async () => {
  bilan.libreMinMo = Math.min(bilan.libreMinMo, Math.round(os.freemem() / 1024 ** 2));
  if (occupe) return;
  occupe = true;
  const t = Date.now();
  try {
    await attendreCabinet(serveur.url, (url, options) => fetch(url, options), 15_000);
    suite = 0;
    stabilite.succes();
  } catch {
    bilan.echecs += 1;
    suite += 1;
    bilan.echecsConsecutifsMax = Math.max(bilan.echecsConsecutifsMax, suite);
    if (stabilite.echec()) bilan.bandeaux += 1;
  } finally {
    bilan.sondes += 1;
    bilan.sondeMaxMs = Math.max(bilan.sondeMaxMs, Date.now() - t);
    occupe = false;
  }
}, 5_000);
const periodique = setInterval(() => {
  enregistrer();
  console.log(`${Math.round((Date.now() - depart) / 60_000)} min : ${bilan.sondes} sondes, ${bilan.echecs} échecs, ${bilan.bandeaux} bandeaux, ${bilan.tours} tours`);
}, 300_000);

try {
  let cookie = await connecter(serveur.url);
  // Comme au cabinet : la voix se prépare en arrière-plan.
  void fetch(`${serveur.url}/api/jarvis/jarvis-voice-session`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ action: "prepare" }), signal: AbortSignal.timeout(600_000) }).catch(() => {});
  for (let i = 0, conversation = "", conversationId = null; Date.now() < fin; i += 1) {
    const tour = campagne[i % campagne.length];
    try {
      if (tour.conversation !== conversation || !conversationId) { conversation = tour.conversation; conversationId = await nouvelleConversation(serveur.url, cookie); }
      const envoyer = () => envoyerTour(serveur.url, cookie, { text: tour.say, conversationId, appContext: tour.appContext, delaiMs: Math.max(1000, Math.min(600_000, fin - Date.now())) });
      let reponse = await envoyer();
      if (reponse.statut === 401) { cookie = await connecter(serveur.url); reponse = await envoyer(); }
      bilan.tours += 1;
      if (reponse.delai) bilan.toursEnDelai += 1;
      else if (reponse.statut !== 200) bilan.toursEnErreur += 1;
    } catch {
      bilan.toursEnErreur += 1;
      conversationId = null;
      await new Promise((r) => setTimeout(r, 5_000));
    }
  }
  bilan.arretServeur = await fetch(`${serveur.url}/api/health`, { signal: AbortSignal.timeout(30_000) }).then((r) => !r.ok, () => true);
} finally {
  clearInterval(sonde);
  clearInterval(periodique);
  sature.kill();
  enregistrer(true);
  serveur.arreter();
  console.log(readFileSync(SORTIE, "utf8"));
}
