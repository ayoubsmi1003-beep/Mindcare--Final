#!/usr/bin/env node
/**
 * L'artefact empaqueté ne contient QUE ce que le plan autorise — §D, §I.
 *
 * ═══ POURQUOI CE SCRIPT, ALORS QUE LA LISTE BLANCHE EST DÉJÀ ÉCRITE ════════
 *
 * `electron-builder.yml` DÉCLARE une liste blanche ; ce script la PROUVE sur
 * le binaire réellement produit. Ce n'est pas une redondance : entre les deux
 * il y a un empaqueteur, ses motifs par défaut, `extraResources`, et le
 * dossier `resources/serveur` assemblé par un autre script. Chacune de ces
 * couches peut réintroduire un fichier que la déclaration croyait exclu.
 *
 * §29 de la mission — « faire respecter, ne pas promettre ». Une garantie qui
 * ne se mesure pas sur l'artefact n'est qu'une intention.
 *
 * ═══ CE QUI EST REFUSÉ, ET CE QUE CHAQUE REFUS ÉVITE ═══════════════════════
 *
 * · `.env*`      — le paquet ne lit QUE `%ProgramData%\MindCare\mindcare.env`
 *                  (`electron/main/chemins.ts`). Un `.env` de développeur
 *                  embarqué, c'est un cabinet pointé sur la base d'un autre.
 * · `tests/`, `checkpoint-*`, `mesure-*`, `eval-*`, `probe-*`, `sonde-*`,
 *   `*.sh`, `checkpoints/`
 *                — outillage de vérification. Livré, il donne à l'application
 *                  installée des chemins d'exécution qui parlent à des bases
 *                  et à des fournisseurs qui ne sont pas ceux du cabinet.
 * · `docs/`, `*.xlsx`
 *                — documentation, tableurs, images de certificats. Aucun rôle
 *                  à l'exécution, et le tableur des médicaments pèse 240 Kio
 *                  de données qui vivent déjà en base.
 * · `*.map`      — cartes de source : le code serveur relisible chez le
 *                  patient, pour zéro bénéfice.
 * · une URL PostgreSQL AVEC identifiants
 *                — le seul motif de `postgresql://` qui trahisse une fuite.
 *                  Le motif nu apparaît légitimement dans le code qui
 *                  CONSTRUIT l'URL (`provisionnement.ts`) ; ce qui ne doit
 *                  jamais apparaître, c'est un mot de passe déjà écrit.
 * · un paquet SANS pgvector complet (M07, §4 ci-dessous : DLL épinglée par
 *   SHA-256 + `.control` + script de base de la version déclarée + parité
 *   des scripts de montée en version) — sans quoi la migration 092 ne peut
 *   pas s'appliquer sur le poste du cabinet.
 *
 * ═══ CE QUE CE SCRIPT NE PRÉTEND PAS FAIRE ═════════════════════════════════
 *
 * Il ne vérifie ni les noms de secrets fournisseurs dans le paquet renderer
 * (contrôle 2b de `preflight.sh`, déjà en place), ni la surface du preload,
 * ni les permissions Electron : ce sont les tests de sécurité de l'étape 13.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditElectronModules, readAsarModules, readAsarPackage, auditServerDependencies } from "./lib/electron-runtime-audit.mjs";
import {verifyAlexaPackage} from './lib/alexa-package-integrity.mjs';
import {assertDocumentAssets} from './lib/document-package-assets.mjs';
import { verifyKnowledgeAssets } from "./lib/stage-knowledge-assets.mjs";
import { chargerPinsInventaireVoix } from "./lib/voix-inventory-pins.mjs";
import { parcourirPaquet } from "./lib/paquet-inventaire.mjs";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CIBLE = path.resolve(process.argv[2] ?? path.join(RACINE, "dist", "win-unpacked"));

let echecs = 0;
function refuser(titre, details) {
  echecs += 1;
  console.error(`🔴 ${titre}`);
  for (const d of details) console.error(`   ${d}`);
}

if (!existsSync(CIBLE)) {
  console.error(`🔴 artefact introuvable : ${CIBLE}`);
  console.error("   Lancer `pnpm build:desktop` d'abord, ou passer le chemin en argument.");
  process.exit(1);
}

// ── Inventaire : arborescence sur disque + contenu de app.asar ───────────────

const surDisque = parcourirPaquet(CIBLE);

/**
 * L'en-tête d'une archive asar est un « pickle » Chromium : quatre entiers
 * 32 bits en tête, puis le JSON de l'arborescence. On ne lit QUE cet en-tête
 * — les noms suffisent, et extraire les charges utiles coûterait cher pour
 * une garantie que le contrôle de contenu ci-dessous couvre déjà en brut.
 */
function fichiersAsar(cheminAsar) {
  const brut = readFileSync(cheminAsar);
  const tailleJson = brut.readUInt32LE(12);
  const entete = JSON.parse(brut.subarray(16, 16 + tailleJson).toString("utf8"));
  const trouves = [];
  const descendre = (noeud, prefixe) => {
    for (const [nom, valeur] of Object.entries(noeud.files ?? {})) {
      const chemin = prefixe === "" ? nom : `${prefixe}/${nom}`;
      if (valeur.files !== undefined) descendre(valeur, chemin);
      else trouves.push(chemin);
    }
  };
  descendre(entete, "");
  return trouves;
}

const cheminAsar = path.join(CIBLE, "resources", "app.asar");
const dansAsar = existsSync(cheminAsar) ? fichiersAsar(cheminAsar).map((f) => `app.asar!/${f}`) : [];
const inventaire = [...surDisque, ...dansAsar];

console.log(`[paquet] ${CIBLE}`);
console.log(`[paquet] ${surDisque.length} fichiers sur disque, ${dansAsar.length} dans app.asar`);

// Vérifier les imports effectivement émis, avant toute installation.
if (existsSync(cheminAsar)) {
  try {
    const erreurs = auditElectronModules(readAsarModules(cheminAsar));
    if (erreurs.length > 0) refuser("imports Electron non résolus ou hors allowlist :", erreurs);
    if (readAsarPackage(cheminAsar).mindcareDeployment !== "clinic-auto") refuser("métadonnées de connexion automatique absentes :", ["clinic-auto requis"]);
  } catch {
    refuser("archive Electron illisible :", ["resources/app.asar"]);
  }
}
try { await verifyKnowledgeAssets(RACINE, path.join(CIBLE, "resources", "serveur")); } catch { refuser("modeles de connaissances absents ou invalides :", ["e5-base / mmarco-rerank"]); }
const erreursRuntime = auditServerDependencies(path.join(CIBLE, "resources", "serveur"));
if (erreursRuntime.length > 0) refuser("dépendances du serveur non chargeables :", erreursRuntime);
try{verifyAlexaPackage(RACINE,CIBLE);}catch{refuser("provenance Alexa, parcours natif ou fichiers MiniCPM non conformes :",["reconstruire le paquet depuis le code courant vérifié"]);}
try{assertDocumentAssets(RACINE,path.join(CIBLE,'resources','serveur'));}catch{refuser('rendu documentaire final incomplet ou différent des sources :',['rendus v1/v2, fontes, illustrations, identité approuvée et migrations 222–225 requis']);}

// ── 1. Ce qui NE DOIT PAS être là ───────────────────────────────────────────

/**
 * ⚠️ CES MOTIFS VISENT LES ARTEFACTS DU DÉPÔT, PAS LE CODE DES DÉPENDANCES.
 *
 * Mesuré sur le premier paquet produit : `eval-source-map-dev-tool-plugin.js`
 * (un greffon webpack de Next) déclenchait « script d'évaluation », et
 * `next/experimental/testmode/playwright.js` déclenchait « Playwright ». Ce
 * sont des faux positifs — du code de dépendance, tracé parce que le serveur
 * en dépend, qui ne parle ni à notre base ni à nos fournisseurs.
 *
 * Un contrôle qui crie sur ce genre de chose finit désarmé : on l'exclut,
 * parce que la question qu'il pose (« un outil de vérification du DÉPÔT
 * a-t-il été livré ? ») ne concerne que nos fichiers. Ce qui reste appliqué
 * SANS exception à `node_modules` : `.env`, `.git/`, les cartes de source,
 * les tableurs, les scripts shell, et le VRAI paquet Playwright.
 */
const HORS_DEPENDANCES = /(^|\/)node_modules\//;

// Les roues Python sont conservées intégralement : le worker vérifie chaque
// fichier de cet inventaire épinglé. Une exclusion par le seul nom packages/
// laisserait entrer un outil du dépôt. L'exception exige le chemin connu ET
// l'empreinte réelle ; le manifeste empaqueté est l'autorité, jamais une
// valeur figée dans ce script.
const validationsVoix = new Map();
let pinsVoix = new Map();
try {
  pinsVoix = chargerPinsInventaireVoix(path.join(CIBLE, "resources", "voix"));
} catch {
  refuser("inventaire voix non conforme au runtime épinglé :", ["resources/voix/inventory.json"]);
}
function dependanceVoixEpinglee(relatif) {
  if (!pinsVoix.has(relatif)) return false;
  if (!validationsVoix.has(relatif)) {
    let conforme = false;
    try {
      conforme = createHash("sha256").update(readFileSync(path.join(CIBLE, relatif))).digest("hex") === pinsVoix.get(relatif);
    } catch { /* Une dépendance absente ou illisible n'obtient aucune exception. */ }
    validationsVoix.set(relatif, conforme);
  }
  return validationsVoix.get(relatif);
}

const INTERDITS = [
  [/\.(pfx|p12|dpapi|key|env)$/i, "un secret privé ou une configuration de machine", "partout"],
  [/(^|\/)\.env($|\.)/, "un fichier .env", "partout"],
  [/(^|\/)\.cache\//, "un cache de développement ou de qualification", "partout"],
  [/(^|\/)\.git\//, "des métadonnées git", "partout"],
  // `app-update.yml` : descripteur de mise a jour automatique deduit du dépôt
  // git par electron-builder. Aucun mécanisme de mise à jour n'existe dans
  // cette phase (§E) ; livré, il pointerait le poste du cabinet vers un dépôt
  // public que personne ne lui a donné. Neutralisé par `publish: null`.
  [/(^|\/)app-update\.yml$/, "un descripteur de mise à jour automatique", "partout"],
  [/\.map$/, "une carte de source", "partout"],
  [/\.xlsx$/i, "un tableur", "partout"],
  [/\.sh$/, "un script shell", "partout"],
  // Le paquet Playwright lui-même, pas un fichier qui le nomme.
  [/(^|\/)node_modules\/(@playwright|playwright(-core)?)\//, "le paquet Playwright", "partout"],
  [/(^|\/)tests\//, "le dossier tests/", "dépôt"],
  [/(^|\/)checkpoints?\//, "le dossier checkpoints/", "dépôt"],
  [/(^|\/)checkpoint-[^/]*$/, "un script de checkpoint", "dépôt"],
  [/(^|\/)mesure-[^/]*$/, "un script de mesure", "dépôt"],
  [/(^|\/)eval-[^/]*$/, "un script d'évaluation", "dépôt"],
  [/(^|\/)(probe|sonde)-[^/]*$/, "une sonde de diagnostic", "dépôt"],
  [/(^|\/)docs\//, "le dossier docs/", "dépôt"],
  [/resources\/voix\/assets\/ggml-base\.bin$/, "l'ancien modèle Whisper Base", "partout"],
  [/resources\/voix\/assets\/ggml-large-v3-turbo[^/]*$/, "l'ancien modèle Whisper large-v3-turbo", "partout"],
  [/resources\/voix\/assets\/(fr_FR|ar_JO)-.*\.onnx(?:\.json)?$/, "une voix Piper retirée", "partout"],
  [/(^|\/)public\/wakeword\//, "l'ancien modèle openWakeWord non commercial", "partout"],
];

for (const [motif, quoi, portee] of INTERDITS) {
  const fautifs = inventaire.filter((f) => {
    if (!motif.test(f)) return false;
    if (portee === "dépôt" && (HORS_DEPENDANCES.test(f) || dependanceVoixEpinglee(f))) return false;
    // Cette complétion tierce est inerte sous Windows et fait partie de la
    // roue épinglée ; aucun autre shell, même sous packages/, n'est autorisé.
    if (quoi === "un script shell" && f === "resources/voix/packages/tqdm/completion.sh" && dependanceVoixEpinglee(f)) return false;
    return true;
  });
  if (fautifs.length > 0) {
    refuser(`le paquet contient ${quoi} (${fautifs.length}) :`, fautifs.slice(0, 10));
  }
}

// Vérifier la liste fermée réellement assemblée, y compris un nouveau script
// qui ne porte aucun des préfixes d'outillage connus ci-dessus.
const SCRIPTS_LIVRES = new Set([
  "garde-origine.mjs", "verifier-base.mjs", "sauvegarde.mjs",
  "lib/dburl.mjs", "lib/pg-env.mjs", "lib/base-locale.mjs", "lib/alexa-migrations.mjs",
  "travailleur-ia.mjs",
]);
const scriptsNonLivres = inventaire.filter((f) => {
  const relatif = /^resources\/serveur\/scripts\/(.+)$/.exec(f)?.[1];
  return relatif !== undefined && !SCRIPTS_LIVRES.has(relatif);
});
if (scriptsNonLivres.length > 0) refuser("des scripts hors de la liste livrée sont empaquetés :", scriptsNonLivres.slice(0, 10));
const FICHIERS_CABINET = new Set(["configurer-cabinet.ps1", "lancer-serveur-cabinet.cmd", "deploiement-cabinet.md", "purge-synthetic.sql", "messages-fr.json", "cabinet-letterhead.json", "rapport-materiel.mjs", "rapport-materiel.cmd"]);
const cabinetNonLivres = surDisque.filter(f => f.startsWith("resources/cabinet/") && !FICHIERS_CABINET.has(f.slice("resources/cabinet/".length)));
if (cabinetNonLivres.length > 0) refuser("ressources cabinet non autorisées :", cabinetNonLivres);

// ── 2. Ce qui DOIT être là ──────────────────────────────────────────────────
//
// Une liste blanche trop zélée produit un installateur propre et inutilisable.
// On vérifie donc aussi la présence de ce sans quoi l'application ne démarre
// pas — c'est le même contrôle, vu de l'autre côté.

const REQUIS = [
  ["MindCare OS.exe", "l'exécutable de l'application"],
  ["resources/app.asar", "le paquet applicatif"],
  ["app.asar!/dist-electron/main/index.js", "le processus principal"],
  ["app.asar!/dist-electron/preload/index.cjs", "le preload"],
  ["app.asar!/dist-electron/main/serveur-cabinet.js", "le serveur cabinet indépendant"],
  ["app.asar!/dist-electron/main/bureau-cabinet.js", "la connexion automatique"],
  ["app.asar!/dist-electron/main/ecran-cabinet.js", "l'écran d'appairage (importé par bureau-cabinet)"],
  ["app.asar!/dist-electron/main/recherche-cabinet.js", "la cadence de recherche et la connexion par nom"],
  ["app.asar!/dist-electron/main/decouverte-cabinet.js", "la découverte locale"],
  ["app.asar!/dist-electron/preload/cabinet.cjs", "le pont de première connexion"],
  ["resources/cabinet/purge-synthetic.sql", "la finalisation sans fixtures d'une base neuve"],
  ["resources/cabinet/messages-fr.json", "les messages français de connexion"],
  ["resources/cabinet/configurer-cabinet.ps1", "la configuration des postes du cabinet"],
  ["resources/cabinet/lancer-serveur-cabinet.cmd", "le lancement par la tâche Windows"],
  ["resources/cabinet/deploiement-cabinet.md", "la procédure de déploiement"],
  ["resources/cabinet/rapport-materiel.mjs", "le rapport matériel du poste"],
  ["resources/cabinet/rapport-materiel.cmd", "le lanceur du rapport matériel"],
  ["resources/serveur/server.js", "le backend Next.js autonome"],
  ["resources/serveur/scripts/verifier-base.mjs", "le contrôle de schéma au démarrage"],
  ["resources/serveur/scripts/lib/base-locale.mjs", "le cycle de vie de la base (dépendance de verifier-base)"],
  ["resources/serveur/scripts/garde-origine.mjs", "la garde de port"],
  ["resources/serveur/scripts/travailleur-ia.mjs", "le calcul d'IA hors du serveur"],
  ["resources/serveur/node_modules/@huggingface/tokenizers/dist/tokenizers.mjs", "le découpage des questions pour la recherche"],
  ["resources/serveur/scripts/sauvegarde.mjs", "la sauvegarde"],
  ["resources/serveur/scripts/lib/pg-env.mjs", "la configuration libpq sans identifiants en arguments"],
  ["resources/serveur/public/wake-ack-fr.wav", "l'accusé vocal local du mot de réveil"],
  ["resources/serveur/supabase/bootstrap/010_app_role.sql", "le bootstrap du rôle applicatif"],
  ["resources/pgsql/bin/initdb.exe", "les binaires PostgreSQL empaquetés"],
  ["resources/pgsql/lib/vector.dll", "l'extension pgvector (M07, RAG)"],
  ["resources/pgsql/share/extension/vector.control", "le contrôle d'extension pgvector"],
  ["resources/pgsql/share/extension/vector--0.8.6.sql", "le script de base pgvector 0.8.6"],
  ["resources/voix/native-voice-worker.py", "le worker STT/TTS local"],
  ["resources/voix/wake-voice-worker.py", "le worker de mot de réveil local"],
  ["resources/voix/assets/faster-whisper-small/model.bin", "faster-whisper small int8 (LFS)"],
  ["resources/voix/assets/faster-whisper-small/config.json", "configuration faster-whisper small"],
  ["resources/voix/assets/faster-whisper-small/tokenizer.json", "tokenizer faster-whisper small"],
  ["resources/voix/assets/faster-whisper-small/vocabulary.txt", "vocabulaire faster-whisper small"],
  ["resources/alexa/local-model/Qwen3-4B-Q4_K_M.gguf", "le modèle Qwen3-4B d'Alexa v2 (moteur par défaut)"],
  ["resources/voix/assets/piper-siwis-medium.onnx", "voix Piper siwis"],
  ["resources/voix/assets/piper-siwis-medium.onnx.json", "configuration Piper siwis"],
  ["resources/voix/piper_tts.py", "synthèse Piper"],
  ["resources/voix/python/python.exe", "Python embarqué de la voix"],
  ["resources/voix/assets/vosk-model-small-fr-0.22/conf/model.conf", "modèle Vosk français"],
  ["resources/voix/health/fr-bonjour.wav", "échantillon de santé vocale"],
];

const manquants = REQUIS.filter(([f]) => !inventaire.includes(f));
if (manquants.length > 0) {
  const details = manquants.map(([f, quoi]) => `${quoi} — ${f}`);
  // Les binaires PostgreSQL ne sont pas dans le dépôt (200 Mio, téléchargés
  // chez l'éditeur) : c'est le seul manque dont la réparation est une
  // procédure, pas un correctif. On la nomme, plutôt que de laisser
  // quelqu'un chercher.
  if (manquants.some(([f]) => f.startsWith("resources/pgsql/"))) {
    details.push("→ peupler resources/pgsql/ : voir resources/pgsql/README.md, puis réempaqueter.");
  }
  refuser("le paquet est incomplet — il s'installerait sans pouvoir démarrer :", details);
}

const migrations = inventaire.filter((f) =>
  /^resources\/serveur\/supabase\/migrations\/\d+.*\.sql$/.test(f),
);
if (migrations.length === 0) {
  refuser("aucune migration empaquetée :", ["resources/serveur/supabase/migrations/ est vide"]);
}

// L'installateur commun ne transporte aucune base clinique.
// Seul l'instantané de RÉFÉRENCE (ADR-042) est admis : zéro patient, zéro compte, et un
// base.dump dont l'empreinte est celle du manifeste (un dump clinique sous ce nom échoue).
const SNAPSHOT_ADMIS = new Set(["resources/snapshot/base.dump", "resources/snapshot/manifest.json", "resources/snapshot/gates.sql"]);
const snapshotFichiers = surDisque.filter(f => f.startsWith('resources/snapshot/'));
const snapshotInterdits = snapshotFichiers.filter(f => !SNAPSHOT_ADMIS.has(f));
if (snapshotInterdits.length) refuser('Une base clinique est incluse dans le paquet commun :', snapshotInterdits);
if (snapshotFichiers.length) {
  let m = null; try { m = JSON.parse(readFileSync(path.join(CIBLE, "resources", "snapshot", "manifest.json"), "utf8")); } catch {}
  const c = m?.counts ?? {};
  let dumpSha = ""; try { dumpSha = createHash("sha256").update(readFileSync(path.join(CIBLE, "resources", "snapshot", "base.dump"))).digest("hex"); } catch {}
  if (!String(m?.snapshot_version ?? "").startsWith("reference-") || m.patient_count !== 0 || c["app.patients"] !== 0
      || c["app.profiles"] !== 0 || c["auth.users"] !== 0 || m.sha256 !== dumpSha) {
    refuser("Une base clinique est incluse dans le paquet commun :", ["resources/snapshot/ n'est pas l'instantané de référence vide"]);
  }
  // A snapshot older than the shipped migrations made a fresh install refuse to start (2026-12-05).
  let derniere = ""; try { derniere = readdirSync(path.join(CIBLE, "resources", "serveur", "supabase", "migrations")).filter(f => f.endsWith(".sql")).sort().at(-1)?.slice(0, -4) ?? ""; } catch {}
  if (!derniere || m?.schema_version !== derniere) {
    refuser("L'instantané de référence ne correspond pas aux migrations livrées :", [`manifeste ${String(m?.schema_version)} ≠ dernière migration ${derniere || "(aucune)"} — relancer node scripts/snapshot-reference.mjs`]);
  }
}

// ── 3. Aucune URL PostgreSQL porteuse d'identifiants ────────────────────────

const URL_AVEC_IDENTIFIANTS = /postgres(?:ql)?:\/\/[^\s'"`$;]+:[^\s'"`$;@]+@/;
const porteurs = [];
for (const relatif of surDisque) {
  // `base.dump` est un binaire vérifié par sha256 (§2b), pas du texte à scanner.
  if (relatif === "resources/snapshot/base.dump") continue;
  const complet = path.join(CIBLE, relatif);
  if (statSync(complet).size > 64 * 1024 * 1024) continue; // binaires PostgreSQL
  const contenu = readFileSync(complet).toString("latin1");
  if (URL_AVEC_IDENTIFIANTS.test(contenu)) porteurs.push(relatif);
}
if (porteurs.length > 0) {
  refuser("une URL PostgreSQL avec identifiants est empaquetée :", porteurs.slice(0, 10));
}

// ── 4. Contrat pgvector (M07) — fail-closed ─────────────────────────────────
//
// `CREATE EXTENSION vector` (migration 092) exige dans le paquet : la DLL
// prouvée contre EDB 16.15, le `.control` dont la version par défaut est
// vérifiée, le script de base correspondant, et l'INTÉGRALITÉ des scripts
// de montée en version présents dans l'arbre source (`nmake install` les
// copie tous ; electron-builder ne doit en perdre aucun en route).
//
// La DLL est compilée depuis la source officielle, pas téléchargée : son
// SHA-256 est donc épinglé. Toute reconstruction volontaire met à jour
// cette constante — et prouve le nouvel artefact avant (mission M07).
// Source : tag v0.8.6, commit 8ee86c96f0fd72390f890aa8a336fda6d3ab4c6c.
const VECTOR_DLL_SHA256_ATTENDU =
  "57984F7662DFC1AF443884D4F9D79ED4D50D16C8143C817B1E96BCB6DCCA43EB";

const cheminDllVector = path.join(CIBLE, "resources", "pgsql", "lib", "vector.dll");
if (existsSync(cheminDllVector)) {
  const reel = createHash("sha256").update(readFileSync(cheminDllVector)).digest("hex").toUpperCase();
  if (reel !== VECTOR_DLL_SHA256_ATTENDU) {
    refuser("vector.dll ne correspond pas à l'artefact prouvé (M07) :", [
      `attendu ${VECTOR_DLL_SHA256_ATTENDU}`,
      `lu      ${reel}`,
      "→ reconstruire depuis la source officielle v0.8.6 et prouver avant d'empaqueter.",
    ]);
  }
}

const cheminControlVector = path.join(CIBLE, "resources", "pgsql", "share", "extension", "vector.control");
if (existsSync(cheminControlVector)) {
  const control = readFileSync(cheminControlVector).toString("latin1");
  const version = /^\s*default_version\s*=\s*'([^']+)'/m.exec(control)?.[1];
  if (version === undefined) {
    refuser("vector.control illisible :", ["default_version introuvable"]);
  } else if (!existsSync(path.join(CIBLE, "resources", "pgsql", "share", "extension", `vector--${version}.sql`))) {
    refuser("le script de base pgvector manque pour la version déclarée :", [
      `vector.control déclare default_version='${version}'`,
      `resources/pgsql/share/extension/vector--${version}.sql absent`,
    ]);
  }
}

// Parité source → paquet des scripts de montée en version : ce qui a été
// prouvé dans `resources/pgsql/` du dépôt doit se retrouver dans l'artefact.
// Référence = l'arbre source (déterministe), jamais un simple compteur.
const dirExtensionSource = path.join(RACINE, "resources", "pgsql", "share", "extension");
const dirExtensionPaquet = path.join(CIBLE, "resources", "pgsql", "share", "extension");
if (!existsSync(dirExtensionSource)) {
  refuser("l'arbre source pgvector est absent du dépôt :", [dirExtensionSource]);
} else {
  const attendus = readdirSync(dirExtensionSource).filter((f) => f.startsWith("vector--") && f.endsWith(".sql"));
  if (attendus.length === 0) {
    refuser("aucun script vector--*.sql dans l'arbre source :", [dirExtensionSource]);
  }
  const perdus = attendus.filter((f) => !inventaire.includes(`resources/pgsql/share/extension/${f}`));
  if (perdus.length > 0) {
    refuser("des scripts de montée en version pgvector ont été perdus à l'empaquetage :", perdus.slice(0, 10));
  }
}

if (echecs === 0) console.log("✅ paquet conforme à la liste blanche du plan (§I)");
process.exit(echecs === 0 ? 0 : 1);

