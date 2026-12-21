// Fait tourner le serveur EMPAQUETÉ (resources/serveur/server.js) comme electron/main/orchestrateur.ts,
// en HTTP local, sur un CLONE d'évaluation. Ne lance jamais MindCare OS.exe (il s'auto-installe).
//
//   node scripts/alexa-v2/serveur-paquet.mjs --preparer [--source <resources>] [--nom v1]
//   node --env-file=.env scripts/alexa-v2/serveur-paquet.mjs [--self-check] [--priority normal|belownormal]
//        [--db mindcare_eval] [--port 3100] [--dist <resources>]
//
// `--env-file=.env` ne sert qu'à passer l'URL du rôle applicatif au serveur : rien n'en est affiché.
// La liste des variables du serveur est celle de l'installation (rien d'autre ne passe de l'environnement).
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, openSync } from "node:fs";
import { request } from "node:http";
import { createRequire } from "node:module";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { baseAutorisee } from "./base-autorisee.mjs";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const COMPTE = "owner.dev@invalid.local";
const SYSTEME = ["SystemRoot", "SystemDrive", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA",
  "APPDATA", "ProgramData", "ProgramFiles", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "USERNAME", "USERDOMAIN"];

export const distParDefaut = (nom = "v1") => path.join(RACINE, ".eval-out", `dist-${nom}`, "resources");

/** M1 (ADR-057): explicit candidate id for the v2 model slot; anything else stays on Qwen3-4B. */
export const MODELE_CANDIDAT_ID = "medgemma-2-e4b-it-q4km";
export const modeleRequisV2 = (modelId) => (modelId === MODELE_CANDIDAT_ID ? "medgemma-2-E4B-it-Q4_K_M.gguf" : "Qwen3-4B-Q4_K_M.gguf");
export const variablesModele = (modelId) => (modelId === MODELE_CANDIDAT_ID ? { ALEXA_V2_MODEL_ID: modelId } : {});

/**
 * Écriture réservée à ce compte et aux administrateurs : ce code tourne avec le mot de passe de la base (E:\ l'ouvre à tous).
 * À appeler sur un dossier VIDE : les fichiers créés ensuite héritent. Jamais `/T` : il retire les droits des fichiers sans en remettre.
 */
export function verrouiller(dossier) {
  execFileSync("icacls", [dossier, "/inheritance:r", "/grant", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F",
    `${process.env.USERNAME}:(OI)(CI)F`, "*S-1-5-32-545:(OI)(CI)RX", "/Q"], { stdio: "ignore" });
}

/** Copie neuve des ressources empaquetées, sous .eval-out uniquement, dans un dossier verrouillé AVANT la copie. */
export function preparerDist(source, cible) {
  const parent = path.dirname(path.resolve(cible));
  if (!parent.startsWith(path.join(RACINE, ".eval-out") + path.sep)) throw new Error("copie hors de .eval-out refusée");
  if (existsSync(parent)) throw new Error(`${parent} existe déjà (choisir un autre --nom, pour ne pas mêler deux versions)`);
  for (const dossier of ["serveur", "voix", "alexa"]) {
    if (!existsSync(path.join(source, dossier))) throw new Error(`source incomplète : ${dossier}`);
  }
  mkdirSync(parent, { recursive: true });
  verrouiller(parent);
  for (const dossier of ["serveur", "voix", "alexa"]) cpSync(path.join(source, dossier), path.join(cible, dossier), { recursive: true });
}

export function urlClone(db) {
  if (!baseAutorisee(db)) throw new Error(`base refusée : ${db}`);
  let url;
  try { url = new URL(process.env.MINDCARE_DATABASE_URL); } catch { throw new Error("MINDCARE_DATABASE_URL absente : lancer avec node --env-file=.env"); }
  // mc-p3 publishes 127.0.0.1:54441 on this machine today; the historic env URL says 55441.
  // Accept both loopback ports, target MINDCARE_EVAL_DB_PORT (default the published 54441).
  const portsAcceptes = new Set(["55441", "54441"]);
  const portCibleVoulu = process.env.MINDCARE_EVAL_DB_PORT;
  const portCible = portCibleVoulu && portsAcceptes.has(portCibleVoulu) ? portCibleVoulu : "54441";
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !portsAcceptes.has(url.port) || url.username !== "mindcare_app") {
    throw new Error("URL de base inattendue (attendu mindcare_app sur 127.0.0.1:55441 ou 54441)");
  }
  url.port = portCible;
  url.pathname = `/${db}`;
  url.search = "";
  return url.href;
}

export function environnement(resources, db, port) {
  const voix = path.join(resources, "voix");
  const env = Object.fromEntries(SYSTEME.filter((nom) => process.env[nom] !== undefined).map((nom) => [nom, process.env[nom]]));
  return {
    ...env,
    // Défauts de lireVariablesServeur(…, { paquet: true }) — electron/main/serveur-cabinet.ts
    ALEXA_ENGINE: "v2", KNOWLEDGE_VECTOR: "1", KNOWLEDGE_VECTOR_RECETTE: "e5-base",
    ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1",
    MINDCARE_ELECTRON_ENV: "production", MINDCARE_PACKAGED: "1", CORS_ORIGINS: `http://127.0.0.1:${port}`,
    ALEXA_VOICE_ROOT: voix, ALEXA_VOICE_ASSETS: path.join(voix, "assets"), ALEXA_VOICE_PYTHON: path.join(voix, "python", "python.exe"),
    ALEXA_VOICE_PACKAGES: path.join(voix, "packages"), ALEXA_VOICE_WORKER_DIR: voix, ALEXA_WAKE_WORKER_DIR: voix,
    MINDCARE_DATABASE_URL: urlClone(db),
    MINDCARE_LOG_DIR: path.join(RACINE, ".eval-out", "alexa-v2", `journaux-${port}`),
  };
}

const portPris = (port) => new Promise((resoudre) => {
  const prise = connect({ host: "127.0.0.1", port });
  prise.once("connect", () => { prise.destroy(); resoudre(true); });
  prise.once("error", () => resoudre(false));
});

export async function demarrerServeurPaquet({ dist = distParDefaut(), db = "mindcare_eval", port = 3100, priority = "belownormal", variables = {} } = {}) {
  const serveur = path.join(dist, "serveur");
  if (!existsSync(path.join(serveur, "server.js"))) throw new Error(`pas de serveur empaqueté dans ${serveur} (lancer --preparer)`);
  if (await portPris(port)) throw new Error(`port ${port} déjà occupé`);
  const electron = createRequire(import.meta.url)("electron"); // même Node que l'application installée
  mkdirSync(path.join(RACINE, ".eval-out", "alexa-v2"), { recursive: true });
  const journal = path.join(RACINE, ".eval-out", "alexa-v2", `serveur-${port}.log`);
  const sortie = openSync(journal, "a");
  const fils = spawn(electron, [path.join(serveur, "server.js")], { cwd: serveur, env: { ...environnement(dist, db, port), ...variables }, stdio: ["ignore", sortie, sortie], windowsHide: true });
  // « belownormal » = ce que reçoit la tâche planifiée du cabinet ; les processus d'IA en héritent.
  if (priority === "belownormal") os.setPriority(fils.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  const arreter = () => {
    if (fils.exitCode !== null) return;
    try { execFileSync("taskkill", ["/PID", String(fils.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* déjà arrêté */ }
  };
  process.once("exit", arreter); // aucun serveur oublié si ce script s'arrête
  const url = `http://127.0.0.1:${port}`;
  const limite = Date.now() + 180_000;
  while (Date.now() < limite && fils.exitCode === null) {
    try {
      if ((await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) })).ok) return { url, arreter, journal, pid: fils.pid };
    } catch { /* pas encore prêt */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  arreter();
  throw new Error(`le serveur n'a pas répondu (journal : ${journal})`);
}

/** Sur un CLONE : mot de passe neuf, gardé en mémoire. Sur `mindcare` : jamais changé, il est fourni par MINDCARE_EVAL_PASSWORD. */
export async function connecter(url, db = "mindcare_eval") {
  if (!baseAutorisee(db)) throw new Error(`base refusée : ${db}`);
  const motDePasse = db === "mindcare" ? process.env.MINDCARE_EVAL_PASSWORD : poserMotDePasse(db);
  if (!motDePasse) throw new Error("base mindcare : mettre le mot de passe du compte de développement dans MINDCARE_EVAL_PASSWORD");
  return ouvrirSession(url, motDePasse);
}

function poserMotDePasse(db) {
  const motDePasse = randomBytes(18).toString("base64url");
  let maj;
  try {
    maj = execFileSync("docker", ["exec", "-i", "mc-p3", "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-At"], {
      input: `UPDATE auth.users SET encrypted_password = crypt('${motDePasse}', gen_salt('bf')) WHERE email = '${COMPTE}';\n`, encoding: "utf8", stdio: "pipe" });
  } catch { throw new Error("mise à jour du compte d'évaluation impossible"); } // l'erreur de psql recopierait le mot de passe
  if (!maj.includes("UPDATE 1")) throw new Error("compte d'évaluation introuvable sur le clone");
  return motDePasse;
}

async function ouvrirSession(url, motDePasse) {
  const reponse = await fetch(`${url}/api/auth/sign-in`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: COMPTE, password: motDePasse }), signal: AbortSignal.timeout(60_000) });
  const cookie = reponse.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!reponse.ok || !cookie) throw new Error(`connexion refusée (${reponse.status})`);
  return cookie;
}

/** Comme l'application : la conversation est ouverte par sa porte avant le premier tour. */
export async function nouvelleConversation(url, cookie) {
  const reponse = await fetch(`${url}/api/db/rpc`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: "start_jarvis_conversation", args: {} }), signal: AbortSignal.timeout(60_000) });
  const id = (await reponse.json()).data?.[0];
  if (!reponse.ok || typeof id !== "string") throw new Error(`conversation refusée (${reponse.status})`);
  return id;
}

// node:http et non fetch : fetch coupe après 300 s sans données, un tour peut rester muet plus longtemps.
export async function envoyerTour(url, cookie, { text, conversationId, appContext = { patientId: null, page: "dashboard" }, delaiMs = 600_000 }) {
  conversationId ??= await nouvelleConversation(url, cookie);
  const debut = Date.now();
  const signal = AbortSignal.timeout(delaiMs);
  const evenements = [];
  let statut = 0, tampon = "";
  try {
    const reponse = await new Promise((resoudre, echec) => {
      request(`${url}/api/alexa/turn`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, signal }, resoudre)
        .on("error", echec).end(JSON.stringify({ text, conversationId, clientTurnId: randomUUID(), appContext }));
    });
    statut = reponse.statusCode;
    reponse.setEncoding("utf8"); // un accent coupé entre deux paquets reste entier
    for await (const morceau of reponse) {
      tampon += morceau;
      let fin;
      while ((fin = tampon.indexOf("\n")) >= 0) {
        const ligne = tampon.slice(0, fin).trim();
        tampon = tampon.slice(fin + 1);
        if (ligne.startsWith("data:")) evenements.push({ ms: Date.now() - debut, ...JSON.parse(ligne.slice(5)) });
      }
    }
  } catch (erreur) {
    if (!signal.aborted) throw erreur;
    return { statut, evenements, ms: Date.now() - debut, delai: true };
  }
  return { statut, evenements, ms: Date.now() - debut, ...(evenements.length ? {} : { corps: tampon.slice(0, 300) }) };
}

const option = (args, nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);

async function main(args) {
  const dist = path.resolve(option(args, "--dist", distParDefaut(option(args, "--nom", "v1"))));
  if (args.includes("--preparer")) {
    const source = path.resolve(option(args, "--source", path.join(RACINE, "..", "mindcare-os-deployment-165e1a", "dist", "win-unpacked", "resources")));
    preparerDist(source, dist);
    console.log(`ressources copiées dans ${dist}`);
    return;
  }
  const db = option(args, "--db", "mindcare_eval");
  const serveur = await demarrerServeurPaquet({ dist, db, port: Number(option(args, "--port", "3100")), priority: option(args, "--priority", "belownormal") });
  console.log(`serveur prêt : ${serveur.url} (base ${db}, journal ${serveur.journal})`);
  if (!args.includes("--self-check")) {
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { serveur.arreter(); process.exit(0); });
    return;
  }
  try {
    console.log("santé : OK");
    const cookie = await connecter(serveur.url, db);
    console.log("connexion du compte d'évaluation : OK");
    const tour = await envoyerTour(serveur.url, cookie, { text: "Bonjour", delaiMs: 240_000 });
    const phrases = tour.evenements.filter((e) => e.type === "sentence").map((e) => e.text);
    const fin = tour.evenements.find((e) => e.type === "done");
    console.log(`tour : HTTP ${tour.statut}, ${tour.ms} ms, fin=${fin ? fin.status ?? "reçue" : "absente"}, réponse : ${phrases.join(" ").slice(0, 160)}`);
    if (tour.statut !== 200 || !fin || !phrases.length) throw new Error("le tour n'a pas rendu de réponse complète");
    console.log("SELF-CHECK OK");
  } finally {
    serveur.arreter();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((erreur) => { console.error(`ÉCHEC — ${erreur.message}`); process.exit(1); });
}
