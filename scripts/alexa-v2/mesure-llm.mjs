// Vitesse des modèles de langue candidats avec le llama-server de l'application (mêmes réglages de lots).
// Trois temps : chargement ; consigne de ~1500 jetons non mise en cache ; même consigne en cache + question et état
// (~200 jetons) + réponse JSON contrainte de 80 jetons. Reprenable.
//
//   node scripts/alexa-v2/mesure-llm.mjs [--fils 2,4]
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const RUNTIME = path.join(RACINE, ".cache", "alexa", "minicpm", "runtime-b11429");
const C = "E:\\MindCare\\modeles-candidats";
const MODELES = [
  ["MiniCPM-V-4.7-1B (actuel)", path.join(RACINE, ".cache", "alexa", "minicpm", "MiniCPM-V-4_7-1B-Q4_K_M.gguf")],
  ["Qwen3-0.6B", path.join(C, "qwen3-0.6b-q4km", "Qwen3-0.6B-Q4_K_M.gguf")],
  ["Qwen3-1.7B", path.join(C, "qwen3-1.7b-q4km", "Qwen3-1.7B-Q4_K_M.gguf")],
  ["Granite-4.0-1B", path.join(C, "granite-4.0-1b-q4km", "granite-4.0-1b-Q4_K_M.gguf")],
  ["LFM2.5-1.2B", path.join(C, "lfm2.5-1.2b-q4km", "LFM2.5-1.2B-Instruct-Q4_K_M.gguf")],
];
const SCHEMA = { type: "object", properties: {
  intention: { type: "string", enum: ["patients", "agenda", "finance", "documents", "livres", "application", "action", "autre"] },
  filtres: { type: "array", items: { type: "string" }, maxItems: 4 }, periode: { type: "string" },
  sortie: { type: "string", enum: ["nombre", "liste", "total", "detail", "oui_non"] } },
  required: ["intention", "filtres", "periode", "sortie"], additionalProperties: false };

const LIGNE = (i) => `Règle ${i} : pour une demande sur les patients, les rendez-vous, les consultations, les paiements ou les documents, choisis l'intention, les filtres utiles, la période dite et la forme de la réponse, sans rien inventer.\n`;
// Deux fins de consigne SANS début commun : seule la consigne fixe peut venir du cache (~200 jetons neufs).
const QUESTIONS = [
  `
Demande d'échauffement : bonjour.
Plan JSON : `,
  `
État : {"patient":null,"liste":["a1","b2","c3"],"periode":"cette semaine","intention":"patients","filtres":["sans carte d'identité"],"dernierRang":null,"livre":null,"actionEnAttente":null}
Historique : la médecin a demandé les patients sans carte d'identité ; Alexa en a trouvé trois et les a listés à l'écran ; la médecin a ensuite demandé de n'en garder que les adultes suivis depuis plus d'un an, puis elle précise encore sa demande.
Question : et parmi eux, qui a un rendez-vous cette semaine et n'a pas payé sa dernière consultation du mois dernier ?
Plan JSON : `,
];

const portLibre = () => new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
const appel = async (port, route, corps) => {
  const r = await fetch(`http://127.0.0.1:${port}${route}`, { method: corps ? "POST" : "GET", headers: { "Content-Type": "application/json" },
    body: corps ? JSON.stringify(corps) : undefined, signal: AbortSignal.timeout(900_000) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
};

async function mesurer(modele, fils) {
  const port = await portLibre();
  const debut = Date.now();
  const serveur = spawn(path.join(RUNTIME, "llama-server.exe"), ["-m", modele, "--host", "127.0.0.1", "--port", String(port), "-c", "4096",
    "-t", String(fils), "--parallel", "1", "--batch-size", "128", "--ubatch-size", "128", "--gpu-layers", "0", "--no-warmup", "--log-disable", "--no-webui"],
  { cwd: RUNTIME, windowsHide: true, stdio: "ignore" });
  try {
    for (;;) {
      if (serveur.exitCode !== null) throw new Error("le serveur s'est arrêté (architecture non prise en charge ?)");
      try { if ((await appel(port, "/health")).ok) break; } catch { /* pas encore */ }
      if (Date.now() - debut > 600_000) throw new Error("pas prêt en 10 minutes");
      await new Promise((r) => setTimeout(r, 200));
    }
    const chargementS = (Date.now() - debut) / 1000;
    let consigne = "";
    for (let i = 1; ; i++) {
      consigne += LIGNE(i);
      if (i % 5 === 0 && (await appel(port, "/tokenize", { content: consigne })).json.tokens.length >= 1500) break;
    }
    const demande = (n, plus) => appel(port, "/completion", { prompt: consigne + QUESTIONS[n], cache_prompt: true, temperature: 0, ...plus });
    const froid = (await demande(0, { n_predict: 1 })).json.timings;
    const chaud = (await demande(1, { n_predict: 80, json_schema: SCHEMA })).json;
    let jsonValide = false;
    try { jsonValide = Boolean(JSON.parse(chaud.content).intention); } catch { /* tronqué ou invalide */ }
    const t = chaud.timings;
    return { chargementS, consigneJetons: froid.prompt_n, consigneS: froid.prompt_ms / 1000, lectureJetonsParS: froid.prompt_per_second,
      cacheRelus: t.prompt_n, cacheLectureS: t.prompt_ms / 1000, ecrits: t.predicted_n, ecritureS: t.predicted_ms / 1000,
      ecritureJetonsParS: t.predicted_per_second, reponseS: (t.prompt_ms + t.predicted_ms) / 1000, jsonValide, exemple: chaud.content.slice(0, 160) };
  } finally {
    serveur.kill();
    await new Promise((r) => (serveur.exitCode !== null ? r() : serveur.once("exit", r)));
  }
}

const fils = (process.argv.includes("--fils") ? process.argv[process.argv.indexOf("--fils") + 1] : "2,4").split(",").map(Number);
const dossier = path.join(RACINE, ".eval-out", "alexa-v2");
mkdirSync(dossier, { recursive: true });
const fichier = path.join(dossier, "llm.json");
const resultats = existsSync(fichier) ? JSON.parse(readFileSync(fichier, "utf8")) : {};
for (const [nom, modele] of MODELES) {
  for (const t of fils) {
    const cle = `${nom} | ${t} fils`;
    if (resultats[cle] && !resultats[cle].echec) continue;
    try { resultats[cle] = await mesurer(modele, t); } catch (erreur) { resultats[cle] = { echec: erreur.message.slice(0, 160) }; }
    writeFileSync(fichier, JSON.stringify(resultats, null, 1));
    console.log(cle, JSON.stringify(resultats[cle]));
  }
}
console.log("MODÈLES MESURÉS");
