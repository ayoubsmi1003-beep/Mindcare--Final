import { execFile, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createSecureContext } from "node:tls";
import { PORT_BACKEND } from "./config.js";
import { creerChienDeGarde } from "./chien-de-garde.js";
import { validerOrigineCabinet } from "./connexion-cabinet.js";
import { messageErreurFR, orchestrerDemarrage } from "./orchestrateur.js";
import { arreterBackend } from "./processus-backend.js";
import { journalDesktop, masquerDetailDemarrage } from "./journal-desktop.js";
import { cheminBattementServeur, INTERVALLE_BATTEMENT_MS } from "./recherche-cabinet.js";
import { demarrerProxyCabinet } from "./proxy-cabinet.js";
import { annoncerCabinet } from "./decouverte-cabinet.js";
import { cheminInvitation, consommerInvitation, enregistrerEchec, lireInvitation } from "./invitations.js";
import { enregistrerAppareil, toucherAppareil, verifierJeton } from "./paired-devices.js";
import type { Socket } from "node:dgram";
import { X509Certificate } from "node:crypto";

const VARIABLES_SERVEUR = new Set([
  "ALEXA_ENGINE", "ALEXA_PROFILE", "ALEXA_STT_THREADS", "ALEXA_TTS_THREADS",
  "ALEXA_HMAC_KEY", "ALEXA_LOCAL_MODEL_IDLE_MS", "ALEXA_NATIVE_AGENT_ENABLED", "ALEXA_LIVE_DEBUG", "ALEXA_LOCAL_VOICE",
  "ALEXA_VOICE_ROOT", "ALEXA_VOICE_ASSETS", "ALEXA_VOICE_PACKAGES", "ALEXA_VOICE_PYTHON",
  "ALEXA_VOICE_WORKER", "ALEXA_VOICE_WORKER_DIR", "ALEXA_WAKE_WORKER", "ALEXA_WAKE_WORKER_DIR",
  "MINDCARE_PACKAGED",
  "COMM_WEBHOOK_SECRET", "COMPOSIO_API_KEY", "COMPOSIO_BASE_URL", "COMPOSIO_ENTITY_ID", "COMPOSIO_LIST_PATH",
  "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "GEMINI_API_KEY", "GEMINI_FREE_QUALIFICATION_FILE", "GOOGLE_API_KEY", "GROQ_API_KEY", "GROQ_FREE_QUALIFICATION_FILE",
  "INTENT_CLASSIFIER_ENABLED", "JARVIS_CHAT_MODEL", "JARVIS_ENABLED", "JARVIS_RESOLUTION_ENABLED", "JARVIS_RESUME_MODEL", "JARVIS_STREAMING", "JARVIS_VOICE_ENABLED", "LLM_MODEL",
  "KNOWLEDGE_VECTOR", "KNOWLEDGE_VECTOR_RECETTE", "KNOWLEDGE_RERANK",
  "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "OPENROUTER_MODEL_TIMEOUT_MS", "OPENROUTER_QUALIFICATION_FILE", "STT_MODEL", "TTS_MODEL", "VOICE_PROVIDER",
]);

// Retained in older installations but unused by this version of the server.
const VARIABLES_ANCIEN_RELAIS = new Set([
  // Relais de modèle en ligne abandonné : Alexa reste 100 % locale.
  "JARVIS_JEV_ENABLED", "JEV_MODEL",
  "MINDCARE_BOOKING_ENABLED", "MINDCARE_BOOKING_EDGE_ORIGIN",
  "MINDCARE_BOOKING_BRIDGE_SECRET", "MINDCARE_BOOKING_IDLE_POLL_MS",
]);

// Une valeur mal écrite arrêterait un moteur au milieu d'une consultation : refusée au démarrage.
const FILS = /^(?:[1-9]|1[0-6])$/u;
const VALEURS_ADMISES: Record<string, RegExp> = {
  KNOWLEDGE_RERANK: /^mmarco$/u,
  ALEXA_ENGINE: /^v[12]$/u,
  ALEXA_PROFILE: /^cabinet-(?:cpu|gpu)$/u,
  ALEXA_STT_THREADS: FILS,
  ALEXA_TTS_THREADS: FILS,
};

/** Fichier optionnel serveur uniquement; pas de variables de processus ou de base. */
export function lireVariablesServeur(texte: string, options: { paquet?: boolean } = {}): Record<string, string> {
  const variables: Record<string, string> = {};
  const vues = new Set<string>();
  for (const ligne of texte.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!ligne.trim() || ligne.trimStart().startsWith("#")) continue;
    const egal = ligne.indexOf("=");
    const nom = ligne.slice(0, egal).trim();
    if (egal > 0 && VARIABLES_ANCIEN_RELAIS.has(nom)) continue;
    if (egal < 1 || !VARIABLES_SERVEUR.has(nom) || vues.has(nom)) throw new Error("CONFIGURATION_CABINET: variable serveur inconnue ou dupliquée dans private/runtime.env.");
    let valeur = ligne.slice(egal + 1).trim();
    if ((valeur.startsWith('"') && valeur.endsWith('"')) || (valeur.startsWith("'") && valeur.endsWith("'"))) valeur = valeur.slice(1, -1);
    if (VALEURS_ADMISES[nom] && !VALEURS_ADMISES[nom].test(valeur)) throw new Error(`CONFIGURATION_CABINET: valeur non prise en charge pour ${nom}.`);
    variables[nom] = valeur;
    vues.add(nom);
  }
  return options.paquet ? { ALEXA_ENGINE: "v2", KNOWLEDGE_VECTOR: "1", KNOWLEDGE_VECTOR_RECETTE: "e5-base", ...variables } : variables;
}

export function chargerServeurCabinet(fichier: string): { origin: string; resourcesDir: string; racineDonnees: string } {
  try {
    if (!path.isAbsolute(fichier) || path.basename(fichier) !== "clinic-server.json" || path.basename(path.dirname(fichier)) !== "private" || path.basename(path.dirname(path.dirname(fichier))).toLowerCase() !== "mindcare" || statSync(fichier).size > 8192) throw new Error("chemin");
    const config = JSON.parse(readFileSync(fichier, "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
    if (!config || config.version !== 1 || typeof config.origin !== "string" || typeof config.resourcesDir !== "string" || !path.isAbsolute(config.resourcesDir) || Object.keys(config).some(key => !["version", "origin", "resourcesDir"].includes(key))) throw new Error("format");
    return { origin: validerOrigineCabinet(config.origin), resourcesDir: config.resourcesDir, racineDonnees: path.dirname(path.dirname(fichier)) };
  } catch { throw new Error("CONFIGURATION_CABINET: configuration privée du serveur absente ou invalide."); }
}

/** DPAPI LocalMachine, avec fichier protégé SYSTEM/Administrateurs par l'installation. */
export async function descelerSecretTls(fichier: string): Promise<string> {
  if (!path.isAbsolute(fichier) || !existsSync(fichier) || statSync(fichier).size > 8192) throw new Error("CERTIFICAT_CABINET: secret TLS absent ou invalide.");
  const executable = path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const commande = "Add-Type -AssemblyName System.Security; try { $value = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:MINDCARE_TLS_SECRET_FILE), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine); [Console]::Out.Write([Text.Encoding]::UTF8.GetString($value)) } catch { exit 1 }";
  return await new Promise<string>((resolve, reject) => {
    execFile(executable, ["-NoProfile", "-NonInteractive", "-Command", commande], { env: { ...process.env, MINDCARE_TLS_SECRET_FILE: fichier }, windowsHide: true, timeout: 10_000, maxBuffer: 8192, encoding: "utf8" }, (error, stdout) => {
      if (error || !stdout || /[\r\n]/.test(stdout) || stdout.length > 512) reject(new Error("CERTIFICAT_CABINET: secret TLS illisible sur ce poste."));
      else resolve(stdout);
    });
  });
}

function surveillerSante(backend: () => ChildProcess | undefined, bloque: () => void): void {
  const garde = creerChienDeGarde();
  let encours = false;
  const minuteur = setInterval(async () => {
    const enfant = backend();
    if (encours || !enfant || enfant.exitCode !== null || enfant.signalCode !== null) return;
    encours = true;
    try {
      const reponse = await fetch(`http://127.0.0.1:${PORT_BACKEND}/api/health`, { signal: AbortSignal.timeout(10_000) });
      if (!reponse.ok) throw new Error("sante");
      garde.succes();
    } catch {
      if (garde.echec()) { clearInterval(minuteur); bloque(); }
    } finally { encours = false; }
  }, 5_000);
  minuteur.unref();
}

async function demarrerServeur(fichier: string): Promise<void> {
  const config = chargerServeurCabinet(fichier);
  // Premier lancement interrompu (clinic-initialization.pending) : repris par orchestrerDemarrage (cluster partiel mis de côté, 2 essais max).
  const prive = path.dirname(fichier);
  const fichierInvitation = cheminInvitation(prive);
  const fichierAppareils = path.join(prive, "paired-devices.json");
  const pfx = readFileSync(path.join(prive, "clinic.pfx"));
  const passphrase = await descelerSecretTls(path.join(prive, "clinic-pfx-password.dpapi"));
  createSecureContext({ pfx, passphrase, minVersion: "TLSv1.2" });
  for (const nom of VARIABLES_SERVEUR) delete process.env[nom];
  const runtime = path.join(prive, "runtime.env");
  if (existsSync(runtime) && statSync(runtime).size > 64 * 1024) throw new Error("CONFIGURATION_CABINET: runtime.env trop volumineux.");
  const texteRuntime = existsSync(runtime) ? readFileSync(runtime, "utf8") : "";
  const paquet = existsSync(path.join(config.resourcesDir, "serveur", "server.js"));
  Object.assign(process.env, lireVariablesServeur(texteRuntime, { paquet }));
  delete process.env["MINDCARE_DATABASE_URL"];
  delete process.env["MINDCARE_START_URL"];
  delete process.env["NODE_OPTIONS"];
  process.env["MINDCARE_ELECTRON_ENV"] = "production";
  process.env["MC_HTTPS"] = "1";
  process.env["CORS_ORIGINS"] = config.origin;
  const journalDir = path.join(config.racineDonnees, "logs");
  mkdirSync(journalDir, { recursive: true });
  const journal = (message: string) => journalDesktop(journalDir, message);
  let backend: ChildProcess | undefined;
  let proxy: Awaited<ReturnType<typeof demarrerProxyCabinet>> | undefined;
  let annonce: Socket | undefined;
  let fermeture = false;
  const annulation = new AbortController();
  let demarrage: ReturnType<typeof orchestrerDemarrage> | undefined;
  const arreter = (code: number) => {
    if (fermeture) return;
    fermeture = true;
    finBattement();
    annulation.abort();
    journal(code === 0 ? 'SERVER_STOP' : 'SERVER_FAILED');
    proxy?.closeAllConnections(); proxy?.close();
    annonce?.close();
    void (async () => {
      const resultat = await demarrage;
      await arreterBackend(backend ?? resultat?.backend);
    })().catch(() => journal('BACKEND_STOP_FAILED')).finally(() => { process.exit(code); });
    // Le service PostgreSQL persiste; il n'appartient pas à une fenêtre Electron.
  };
  process.once("SIGTERM", () => arreter(0)); process.once("SIGINT", () => arreter(0));
  journal('SERVER_START');
  // Battement de démarrage : l'application attend tant qu'il est frais (premier lancement ~10 min,
  // démarrage lent après redémarrage) et n'affiche l'écran Réparer que s'il s'arrête (2026-11-28).
  const battement = cheminBattementServeur(config.racineDonnees);
  const pouls = () => { try { writeFileSync(battement, new Date().toISOString()); } catch { /* jamais bloquant */ } };
  pouls();
  const minuteurBattement = setInterval(pouls, INTERVALLE_BATTEMENT_MS);
  minuteurBattement.unref();
  function finBattement(): void { clearInterval(minuteurBattement); try { rmSync(battement, { force: true }); } catch { /* jamais bloquant */ } }
  demarrage = orchestrerDemarrage({
    resourcesPgsqlDir: path.join(config.resourcesDir, "pgsql"), serveurDir: path.join(config.resourcesDir, "serveur"),
    snapshotDir: path.join(config.resourcesDir, "snapshot"), dataDir: path.join(config.racineDonnees, "data"),
    fichierEnv: path.join(config.racineDonnees, "mindcare.env"), journalDir, dossierTemp: path.join(journalDir, "tmp"),
  }, { signal: annulation.signal, sauterPostgresEnDev: false, onEtat: etat => journal(`STATE_${etat}`), onBackendCrash: () => { journal('BACKEND_UNEXPECTED_EXIT'); arreter(1); } });
  const resultat = await demarrage;
  backend = resultat.backend;
  if (fermeture) return;
  // Serveur vivant mais muet depuis 2 minutes : arrêt en échec, la tâche Windows le relance.
  // The window on this PC cannot read the protected logs: the refusal reason (French, no patient data) goes beside them.
  const etatServeur = path.join(config.racineDonnees, "etat-serveur.json");
  if (resultat.etat.etat === "READY") rmSync(etatServeur, { force: true });
  else try { writeFileSync(etatServeur, JSON.stringify({ at: new Date().toISOString(), ...messageErreurFR(resultat.etat) }), "utf8"); } catch { /* never blocks the stop */ }
  if (resultat.etat.etat === "READY") surveillerSante(() => backend, () => { journal('BACKEND_HUNG'); arreter(1); });
  if (resultat.etat.etat !== "READY") {
    journal('STARTUP_REFUSED');
    // Sans cette trace, un refus au premier lancement est indiagnosticable (constaté le 2026-11-26).
    // Dossier logs réservé aux administrateurs ; message seul, contexte SQL coupé (masquerDetailDemarrage).
    try {
      const cause = "cause" in resultat.etat ? String(resultat.etat.cause) : resultat.etat.etat;
      const detail = masquerDetailDemarrage("detail" in resultat.etat ? String(resultat.etat.detail ?? "") : "");
      writeFileSync(path.join(journalDir, "demarrage-erreur.txt"), `${new Date().toISOString()} ${cause}\n${detail}\n`, "utf8");
    } catch { /* le diagnostic ne bloque jamais l'arrêt */ }
    arreter(1); return;
  }
  try {
    proxy = await demarrerProxyCabinet({
      origin: config.origin,
      pfx,
      passphrase,
      upstreamPort: PORT_BACKEND,
      // Le jeton de poste est vérifié AVANT la session : un appareil non
      // appairé ne peut pas même tenter de se connecter. La machine hôte et
      // `/api/health` en sont dispensées (voir `proxy-cabinet.ts`).
      verifierAppareil: (jeton) => {
        const appareil = verifierJeton(fichierAppareils, jeton);
        if (appareil === undefined) return false;
        toucherAppareil(fichierAppareils, appareil.deviceId);
        return true;
      },
    });
    proxy.on("error", () => { journal('HTTPS_FAILED'); arreter(1); });
    try {
    const identity = JSON.parse(readFileSync(path.join(config.racineDonnees, "clinic-identity.json"), "utf8")) as {id: string};
    const publicCertificate = new X509Certificate(readFileSync(path.join(config.racineDonnees, "clinic-public.cer"))).toString();
    annonce = await annoncerCabinet({id:identity.id, origin:config.origin}, publicCertificate, {
      // Lecture à chaque demande : le code est créé par la route
      // `/api/cabinet/invitation` (processus backend, compte SYSTEM), pas par
      // ce processus — un cache rendrait une invitation invisible.
      invitation: () => {
        const invitation = lireInvitation(fichierInvitation);
        return invitation === undefined ? undefined : { secret: invitation.secret, expiresAt: invitation.expiresAt };
      },
      consommer: () => consommerInvitation(fichierInvitation),
      echec: () => enregistrerEchec(fichierInvitation),
      enregistrerAppareil: (label) => enregistrerAppareil(fichierAppareils, label),
    });
    annonce.on("error", () => { journal('DISCOVERY_UNAVAILABLE'); annonce?.close(); annonce = undefined; });
    } catch { journal('DISCOVERY_UNAVAILABLE'); }
    journal('HTTPS_READY');
    finBattement();
  } catch { journal('HTTPS_START_FAILED'); arreter(1); }
}

// Importable pour vérification sans lancer de service, créer de base ou lire de secret.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const fichier = process.env["MINDCARE_CLINIC_CONFIG"];
  if (!fichier) { console.error("CONFIGURATION_CABINET: lancer le serveur via la tâche Windows du cabinet."); process.exitCode = 1; }
  else void demarrerServeur(fichier).catch(() => { console.error(`${new Date().toISOString()} [cabinet] échec de configuration ou de certificat; consulter les journaux protégés.`); process.exitCode = 1; });
}
