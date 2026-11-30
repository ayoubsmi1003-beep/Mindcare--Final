// Téléchargements APPROUVÉS (docs/alexa/v2/PLAN.md §6) et seulement ceux-là, hors dépôt, empreintes vérifiées
// contre celles de l'éditeur (API Hugging Face, GitHub, PyPI). Reprenable ; journal dans downloads.md.
//
//   node scripts/alexa-v2/telecharger-candidats.mjs [--liste]
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, appendFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export const DOSSIER = "E:\\MindCare\\modeles-candidats";
const JOURNAL = fileURLToPath(new URL("../../docs/alexa/v2/downloads.md", import.meta.url));
const AGENT = { "User-Agent": "mindcare-eval/1.0" };

const hf = (id, depot, fichier, licence, sous = "") => ({ id, hf: { depot, fichier }, url: `https://huggingface.co/${depot}/resolve/main/${fichier}`, nom: path.join(sous, path.basename(fichier)), licence });
const gh = (id, depot, etiquette, nom, licence) => ({ id, github: { depot, etiquette }, url: `https://github.com/${depot}/releases/download/${etiquette}/${nom}`, nom, licence });
const pypi = (paquet, version, nom, licence) => ({ id: "sherpa-onnx-py", pypi: { paquet, version }, nom, licence });
const opus = (id, depot) => ["onnx/encoder_model_int8.onnx", "onnx/decoder_model_merged_int8.onnx", "tokenizer.json", "config.json", "generation_config.json", "source.spm", "target.spm", "vocab.json"]
  .map((f) => hf(id, depot, f, "Apache-2.0 (carte Helsinki-NLP ; export ONNX Xenova)"));

export const FICHIERS = [
  hf("qwen3-0.6b-q4km", "unsloth/Qwen3-0.6B-GGUF", "Qwen3-0.6B-Q4_K_M.gguf", "Apache-2.0 (Qwen ; quantification unsloth)"),
  hf("qwen3-1.7b-q4km", "unsloth/Qwen3-1.7B-GGUF", "Qwen3-1.7B-Q4_K_M.gguf", "Apache-2.0 (Qwen ; quantification unsloth)"),
  hf("granite-4.0-1b-q4km", "ibm-granite/granite-4.0-1b-GGUF", "granite-4.0-1b-Q4_K_M.gguf", "Apache-2.0"),
  hf("lfm2.5-1.2b-q4km", "LiquidAI/LFM2.5-1.2B-Instruct-GGUF", "LFM2.5-1.2B-Instruct-Q4_K_M.gguf", "LFM Open License v1.0 (gratuit sous 10 M$ de chiffre d'affaires)"),
  hf("lfm2.5-1.2b-q4km", "LiquidAI/LFM2.5-1.2B-Instruct-GGUF", "LICENSE", "texte de la licence"),
  gh("parakeet-v3-int8", "k2-fsa/sherpa-onnx", "asr-models", "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2", "CC-BY-4.0 (NVIDIA)"),
  pypi("sherpa-onnx", "2.0.3", "sherpa_onnx-2.0.3-cp312-cp312-win_amd64.whl", "Apache-2.0"),
  pypi("sherpa-onnx-core", "2.0.3", "sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl", "Apache-2.0"),
  { id: "silero-vad-v6", url: "https://github.com/snakers4/silero-vad/raw/v6.3/src/silero_vad/data/silero_vad.onnx", nom: "silero_vad.onnx", licence: "MIT" },
  hf("smart-turn-v3", "pipecat-ai/smart-turn-v3", "smart-turn-v3.2-cpu.onnx", "BSD-2-Clause"),
  gh("kokoro-fp32", "thewh1teagle/kokoro-onnx", "model-files-v1.1", "kokoro-v1.0.onnx", "Apache-2.0 (poids) ; export MIT"),
  gh("piper-fr-siwis-medium", "k2-fsa/sherpa-onnx", "tts-models", "vits-piper-fr_FR-siwis-medium.tar.bz2", "voir MODEL_CARD dans l'archive"),
  gh("piper-fr-gilles-low", "k2-fsa/sherpa-onnx", "tts-models", "vits-piper-fr_FR-gilles-low.tar.bz2", "voir MODEL_CARD dans l'archive"),
  hf("bge-m3-int8", "Xenova/bge-m3", "onnx/model_int8.onnx", "MIT (BAAI ; export ONNX Xenova)"),
  hf("bge-m3-int8", "Xenova/bge-m3", "tokenizer.json", "MIT"),
  hf("bge-m3-int8", "Xenova/bge-m3", "config.json", "MIT"),
  ...opus("opus-mt-fr-en", "Xenova/opus-mt-fr-en"),
  ...opus("opus-mt-en-fr", "Xenova/opus-mt-en-fr"),
];

const json = async (url) => { const r = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };
async function sha256(fichier) {
  const empreinte = createHash("sha256");
  for await (const bloc of createReadStream(fichier)) empreinte.update(bloc);
  return empreinte.digest("hex");
}

/** L'empreinte annoncée par l'éditeur, quand il en publie une (les petits fichiers texte n'en ont pas). */
async function attendu(f) {
  if (f.hf) {
    const dossier = path.posix.dirname(f.hf.fichier);
    const liste = await json(`https://huggingface.co/api/models/${f.hf.depot}/tree/main${dossier === "." ? "" : `/${dossier}`}`);
    return { sha: liste.find((e) => e.path === f.hf.fichier)?.lfs?.oid ?? null, url: f.url };
  }
  if (f.github) {
    const version = await json(`https://api.github.com/repos/${f.github.depot}/releases/tags/${f.github.etiquette}`);
    return { sha: version.assets.find((a) => a.name === f.nom)?.digest?.replace("sha256:", "") ?? null, url: f.url };
  }
  if (f.pypi) {
    const u = (await json(`https://pypi.org/pypi/${f.pypi.paquet}/${f.pypi.version}/json`)).urls.find((x) => x.filename === f.nom);
    return { sha: u.digests.sha256, url: u.url };
  }
  return { sha: null, url: f.url };
}

async function telecharger(f) {
  const cible = path.join(DOSSIER, f.id, f.nom);
  const { sha, url } = await attendu(f);
  if (existsSync(cible) && (!sha || (await sha256(cible)) === sha)) return console.log(`déjà là : ${f.id}/${f.nom}`);
  mkdirSync(path.dirname(cible), { recursive: true });
  const reponse = await fetch(url, { headers: AGENT });
  if (!reponse.ok) throw new Error(`${reponse.status} ${url}`);
  await pipeline(Readable.fromWeb(reponse.body), createWriteStream(`${cible}.partiel`));
  const obtenu = await sha256(`${cible}.partiel`);
  if (sha && obtenu !== sha) throw new Error(`empreinte différente de celle de l'éditeur : ${f.id}/${f.nom}`);
  renameSync(`${cible}.partiel`, cible);
  const ligne = `| ${f.id}/${f.nom.replaceAll("\\", "/")} | ${url.split("?")[0]} | ${(statSync(cible).size / 1e6).toFixed(1)} MB | ${obtenu}${sha ? " (= éditeur)" : " (éditeur : aucune)"} | ${f.licence} | ${new Date().toISOString().slice(0, 10)} |\n`;
  if (!readFileSync(JOURNAL, "utf8").includes(obtenu)) appendFileSync(JOURNAL, ligne);
  console.log(`téléchargé : ${f.id}/${f.nom} (${(statSync(cible).size / 1e6).toFixed(1)} MB)`);
}

if (process.argv.includes("--liste")) console.log(FICHIERS.map((f) => `${f.id}/${f.nom}`).join("\n"));
else {
  let echecs = 0;
  for (const f of FICHIERS) {
    try { await telecharger(f); } catch (erreur) { echecs += 1; console.error(`ÉCHEC ${f.id}/${f.nom} : ${erreur.message.slice(0, 200)}`); }
  }
  console.log(echecs ? `${echecs} échec(s)` : "TOUT EST LÀ");
  process.exit(echecs ? 1 : 0);
}
