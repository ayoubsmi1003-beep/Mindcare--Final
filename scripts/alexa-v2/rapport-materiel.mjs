// Rapport matériel et vitesse des modèles. Écrit un fichier texte sur le Bureau : aucune donnée patient,
// aucun accès à la base, rien ne quitte le poste. Modules Node intégrés seulement : sur le poste du cabinet,
// rapport-materiel.cmd l'exécute avec l'application installée (ELECTRON_RUN_AS_NODE), sans Node ni dépôt.
//
//   rapport-materiel.mjs [--resources <dossier resources d'une installation>] [--sortie <fichier>]
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const option = (nom) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : undefined);
const RUNTIME = "runtime-b11429";
const MODELE = "Qwen3-4B-Q4_K_M.gguf"; // Alexa v2, moteur par défaut depuis 2026-12-05

/** Dans une installation, le script est sous resources/cabinet ; dans le dépôt, sous scripts/alexa-v2. */
function emplacements() {
  const resources = option("--resources") ?? (path.basename(ICI) === "cabinet" ? path.dirname(ICI) : undefined);
  if (resources) {
    const r = path.resolve(resources);
    return { mode: "installation", voix: path.join(r, "voix"), llm: path.join(r, "alexa", "local-model"), e5: path.join(r, "serveur", "resources", "models", "e5-base") };
  }
  const depot = path.resolve(ICI, "..", "..");
  return { mode: "dépôt", voix: path.join(depot, "resources", "voix"), llm: path.join(depot, "resources", "alexa", "local-model"),
    e5: path.join(process.env.LOCALAPPDATA ?? "", "MindCare", "modeles", "e5-base") };
}

const lignes = [];
const noter = (texte = "") => { lignes.push(texte); console.log(texte); };
function section(titre, mesurer) {
  noter();
  noter(`== ${titre}`);
  try { mesurer(); } catch (erreur) { noter(`  ÉCHEC : ${String(erreur.message).split("\n")[0].slice(0, 200)}`); }
}
const executer = (fichier, args, options = {}) => execFileSync(fichier, args, { encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 900_000, maxBuffer: 8 * 1024 * 1024, ...options });
const powershell = (commande) => executer(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", commande]).trim();
const go = (octets) => `${(octets / 1024 ** 3).toFixed(1)} Go`;

function materiel(lieux) {
  const logiques = os.availableParallelism();
  noter(`  processeur : ${os.cpus()[0]?.model.trim()}`);
  noter(`  cœurs : ${powershell("(Get-CimInstance Win32_Processor | Measure-Object NumberOfCores -Sum).Sum")} physiques, ${logiques} logiques`);
  noter(`  mémoire : ${go(os.totalmem())} au total, ${go(os.freemem())} libre`);
  noter(`  système : Windows ${os.release()}`);
  let gpu;
  try { gpu = executer("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader"]).trim(); }
  catch { gpu = `aucune carte NVIDIA utilisable ; affichage : ${powershell("(Get-CimInstance Win32_VideoController).Name -join ', '")}`; }
  noter(`  carte graphique : ${gpu}`);
  for (const disque of new Set(["C:\\", path.parse(lieux.llm).root])) {
    const s = statfsSync(disque);
    noter(`  disque ${disque} : ${go(s.bavail * s.bsize)} libres sur ${go(s.blocks * s.bsize)}`);
  }
}

function lectureDisque(fichier) {
  const tampon = Buffer.alloc(4 * 1024 * 1024);
  const plafond = Math.min(statSync(fichier).size, 1024 ** 3);
  const prise = openSync(fichier, "r");
  const debut = performance.now();
  let lus = 0;
  try { for (let n; lus < plafond && (n = readSync(prise, tampon, 0, tampon.length, null)) > 0;) lus += n; } finally { closeSync(prise); }
  noter(`  ${(lus / 1024 ** 2).toFixed(0)} Mo lus à ${(lus / 1024 ** 2 / ((performance.now() - debut) / 1000)).toFixed(0)} Mo/s (plus rapide si Windows l'avait déjà en mémoire)`);
}

function modeleDeLangue(lieux) {
  const dossier = path.join(lieux.llm, RUNTIME);
  const logiques = os.availableParallelism();
  const deLApplication = logiques <= 2 ? 1 : Math.max(2, Math.min(4, Math.floor(logiques / 2))); // src/server/alexa/local-model.ts
  for (const fils of new Set([deLApplication, Math.min(4, logiques)])) {
    const sortie = executer(path.join(dossier, "llama-bench.exe"), ["-m", path.join(lieux.llm, MODELE), "-t", String(fils), "-ngl", "0", "-p", "512", "-n", "64", "-r", "1", "-o", "json"], { cwd: dossier });
    const essais = JSON.parse(sortie.slice(sortie.indexOf("[")));
    const lecture = essais.find((e) => e.n_prompt > 0 && e.n_gen === 0);
    const ecriture = essais.find((e) => e.n_gen > 0 && e.n_prompt === 0);
    noter(`  ${fils} fils${fils === deLApplication ? " (réglage actuel)" : ""} : lit ${lecture.avg_ts.toFixed(0)} jetons/s, écrit ${ecriture.avg_ts.toFixed(1)} jetons/s`);
  }
}

// Mêmes paquets que le worker vocal livré. Phrases neutres, audio dans un dossier temporaire effacé.
const MESURES_PYTHON = `
import os, sys, time, wave, json
sys.path.insert(0, sys.argv[1])
if sys.platform == "win32":
    garde = os.add_dll_directory(sys.argv[1])
os.environ["OMP_NUM_THREADS"] = "2"
import numpy as np

def chrono(fonction):
    t = time.perf_counter()
    valeur = fonction()
    return valeur, time.perf_counter() - t

def mesurer(nom, fonction):
    try:
        print(json.dumps({"nom": nom, **fonction()}), flush=True)
    except Exception as erreur:
        print(json.dumps({"nom": nom, "echec": type(erreur).__name__}), flush=True)

actifs, e5, temp = sys.argv[2], sys.argv[3], sys.argv[4]
audio = os.path.join(temp, "phrase.wav")

def voix():
    sys.path.insert(1, os.path.dirname(actifs))  # piper_tts.py, next to the voice worker
    from piper_tts import PiperVoice
    piper, charge = chrono(lambda: PiperVoice(os.path.join(actifs, "piper-siwis-medium.onnx"), 2))
    texte = "Bonjour, voici la liste des rendez-vous prévus ce matin et cet après-midi au cabinet."
    (echantillons, frequence), duree = chrono(lambda: piper.synth(texte))
    with wave.open(audio, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(frequence)
        w.writeframes((np.clip(echantillons, -1, 1) * 32767).astype("<i2").tobytes())
    return {"chargement": charge, "calcul": duree, "audio": len(echantillons) / frequence}

def transcription():
    from faster_whisper import WhisperModel
    modele, charge = chrono(lambda: WhisperModel(os.path.join(actifs, "faster-whisper-small"), device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True))
    # Comme le worker de l'application : des échantillons 16 kHz, jamais un fichier.
    with wave.open(audio, "rb") as w:
        frequence = w.getframerate()
        source = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    secondes = len(source) / frequence
    echantillons = np.interp(np.arange(int(secondes * 16000)) / 16000, np.arange(len(source)) / frequence, source).astype(np.float32)
    texte, duree = chrono(lambda: " ".join(x.text for x in modele.transcribe(echantillons, language="fr", beam_size=1, vad_filter=False)[0]))
    return {"chargement": charge, "calcul": duree, "audio": secondes, "mots": len(texte.split())}

def recherche():
    import onnxruntime as ort
    from tokenizers import Tokenizer
    options = ort.SessionOptions(); options.intra_op_num_threads = 2
    session, charge = chrono(lambda: ort.InferenceSession(os.path.join(e5, "model.onnx"), options, providers=["CPUExecutionProvider"]))
    jetons = Tokenizer.from_file(os.path.join(e5, "tokenizer.json"))
    def requete():
        ids = jetons.encode("query: quels sont les effets indésirables fréquents de ce médicament").ids[:128]
        entrees = {"input_ids": ids, "attention_mask": [1] * len(ids), "token_type_ids": [0] * len(ids)}
        return session.run(None, {x.name: np.array([entrees[x.name]], dtype=np.int64) for x in session.get_inputs()})
    requete()
    _, duree = chrono(requete)
    return {"chargement": charge, "calcul": duree}

mesurer("synthèse vocale (Piper siwis)", voix)
mesurer("transcription (Whisper small)", transcription)
mesurer("recherche dans les livres (e5-base, une question)", recherche)
`;

function voixEtRecherche(lieux) {
  const temp = mkdtempSync(path.join(os.tmpdir(), "mindcare-mesure-"));
  try {
    const script = path.join(temp, "mesures.py");
    writeFileSync(script, MESURES_PYTHON, "utf8");
    const sortie = executer(path.join(lieux.voix, "python", "python.exe"), ["-I", "-B", "-X", "utf8", script,
      path.join(lieux.voix, "packages"), path.join(lieux.voix, "assets"), lieux.e5, temp]);
    for (const ligne of sortie.split(/\r?\n/).filter((l) => l.startsWith("{"))) {
      const m = JSON.parse(ligne);
      if (m.echec) noter(`  ${m.nom} : ÉCHEC (${m.echec})`);
      else noter(`  ${m.nom} : chargement ${m.chargement.toFixed(1)} s, calcul ${m.calcul.toFixed(2)} s${m.audio ? ` pour ${m.audio.toFixed(1)} s de son` : ""}${m.mots === undefined ? "" : ` (${m.mots} mots reconnus)`}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Lecture seule : Paramètres → Confidentialité → Microphone, dont « applications de bureau » (MindCare en est une). */
function microphone() {
  const lire = (cle) => { try { return /Value\s+REG_SZ\s+(\w+)/u.exec(executer("reg", ["query", cle, "/v", "Value"]))?.[1] ?? "non défini"; } catch { return "non défini"; } };
  const base = String.raw`\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone`;
  const machine = lire(`HKLM${base}`), utilisateur = lire(`HKCU${base}`), bureau = lire(String.raw`HKCU${base}\NonPackaged`);
  noter(`  accès au micro sur ce poste : ${machine} ; pour cet utilisateur : ${utilisateur} ; applications de bureau : ${bureau}`);
  if ([machine, utilisateur, bureau].includes("Deny")) noter("  À FAIRE : Paramètres → Confidentialité → Microphone → autoriser l'accès, et « Autoriser les applications de bureau ».");
  else noter("  micro autorisé (aucun refus Windows).");
}

const lieux = emplacements();
const maintenant = new Date();
const horodatage = new Date(maintenant.getTime() - maintenant.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
noter(`MindCare — rapport matériel du ${maintenant.toLocaleString("fr-FR")} (modèles lus depuis : ${lieux.mode})`);
noter("Comptez quelques minutes. Fermez les autres programmes pour une mesure juste.");
section("Matériel", () => materiel(lieux));
section("Lecture du disque", () => lectureDisque(path.join(lieux.e5, "model.onnx")));
section("Modèle de langue (Qwen3-4B, Alexa v2)", () => {
  if (!existsSync(path.join(lieux.llm, MODELE))) throw new Error("modèle de langue absent");
  modeleDeLangue(lieux);
});
section("Voix et recherche", () => voixEtRecherche(lieux));
section("Microphone (confidentialité Windows)", microphone);

const bureau = path.join(os.homedir(), "Desktop");
const sortie = option("--sortie") ?? path.join(existsSync(bureau) ? bureau : os.homedir(), `mindcare-rapport-materiel-${horodatage}.txt`);
writeFileSync(sortie, `${lignes.join("\r\n")}\r\n`, "utf8");
console.log(`\nRapport écrit : ${sortie}`);
