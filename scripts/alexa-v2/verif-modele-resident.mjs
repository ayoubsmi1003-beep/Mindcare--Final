// Preuve T2.3 sur le serveur EMPAQUETÉ : modèle préchargé au démarrage, et AUCUN rechargement après 10 minutes
// d'inactivité. Le signal est le compteur que le serveur écrit chaque minute (serveur-perf.jsonl) : un rechargement
// revérifie toujours les fichiers du modèle (« empreintes »). La production retire console.info : les messages de
// phase n'existent pas dans le paquet. (Les reçus d'empreinte ne servent qu'au compte système : essais unitaires.)
//   node --env-file=.env scripts/alexa-v2/verif-modele-resident.mjs --dist <resources> [--attente-min 10]
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connecter, demarrerServeurPaquet, envoyerTour } from "./serveur-paquet.mjs";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const option = (nom, defaut) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : defaut);
const attenteMin = Number(option("--attente-min", "10"));
const dist = path.resolve(option("--dist", ""));
const port = 3160;
// Question de CHARGE (pas la campagne) qui passe par le modèle.
const QUESTION = "Combien de nouveaux patients ce trimestre ?";
const perf = path.join(RACINE, ".eval-out", "alexa-v2", `journaux-${port}`, "serveur-perf.jsonl");

const minutes = (depuis) => {
  try {
    return readFileSync(perf, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => Date.parse(l.at) >= depuis);
  } catch { return []; }
};
const compte = (lignes, nom) => lignes.reduce((s, l) => s + (l.lances?.[nom] ?? 0), 0);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function question(url, cookie) {
  const debut = Date.now();
  const tour = await envoyerTour(url, cookie, { text: QUESTION });
  console.log(`question : ${(tour.ms / 1000).toFixed(1)} s`);
  return { debut, fin: Date.now() };
}

const lancement = Date.now();
const serveur = await demarrerServeurPaquet({ dist, port, priority: "normal" });
try {
  const cookie = await connecter(serveur.url);
  // Préchargement (30 s après le lancement) : visible sans qu'aucune question n'ait été posée.
  while (compte(minutes(lancement), "empreintes") === 0) {
    if (Date.now() - lancement > 600_000) throw new Error("aucun préchargement en 10 minutes");
    await pause(5000);
  }
  const prechargement = compte(minutes(lancement), "empreintes");
  console.log(`préchargement : ${prechargement} fichiers vérifiés sans question posée`);
  await pause(90_000);
  const premiere = await question(serveur.url, cookie);
  console.log(`attente de ${attenteMin} min sans question…`);
  await pause(attenteMin * 60_000);
  const seconde = await question(serveur.url, cookie);
  await pause(75_000); // la minute de la seconde question est écrite
  // Lignes entièrement postérieures à la première question : elles ne contiennent rien d'elle.
  const apres = minutes(premiere.fin + 60_000);
  const rehaches = compte(apres, "empreintes");
  const modele = compte(minutes(seconde.debut), "modele");
  console.log(`après inactivité : ${rehaches} fichiers revérifiés, ${modele} appel(s) du modèle pour la seconde question`);
  const reussi = prechargement >= 52 && rehaches === 0 && modele >= 1;
  console.log(reussi ? "OK : préchargé, et aucun rechargement après inactivité" : "ÉCHEC");
  if (!reussi) process.exitCode = 1;
} finally {
  serveur.arreter();
}
