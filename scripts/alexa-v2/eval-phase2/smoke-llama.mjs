// Phase 2 Stage 1 — llama.cpp compatibility smoke for ONE candidate GGUF.
// Measures, with the caller's llama-server binary (production pin b11429 or eval-only
// PATH build — never modifies the pinned runtime): file SHA-256, GGUF metadata
// (architecture/params from the file itself), cold start, per-request latency and
// tokens/s (server timings), peak working set, and strict-JSON plan compliance on
// three invented French prompts (written for this harness, not campaign sentences).
//   node scripts/alexa-v2/eval-phase2/smoke-llama.mjs --modele <gguf> --serveur <llama-server.exe> --label <nom>
// Exit 0 = server loaded and answered (JSON validity is data, not the gate). Exit 2 = load failure.
import { spawn, spawnSync, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, openSync, readSync, closeSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PROMPTS_SMOKE = [
  { id: "s1-agenda", text: "Combien de rendez-vous sont prévus demain matin ?" },
  { id: "s2-patients", text: "Montre-moi les patients qui n'ont pas de numéro de téléphone." },
  { id: "s3-livre", text: "D'après les livres, que faut-il surveiller sous lithium ?" },
];
const SYSTEME = "Tu traduis la demande d'une psychiatre en un plan JSON strict. Réponds uniquement avec un objet JSON de la forme {\"intent\": string, \"output\": string}. intent vaut l'un de : patients, patient, agenda, consultations, documents, finance, book, general, clarify. N'ajoute aucun texte autour du JSON.";
const INTENTS = new Set(["patients", "patient", "agenda", "consultations", "documents", "finance", "book", "general", "clarify"]);

/** Minimal GGUF v2/v3 header reader: magic, version, counts and metadata KV (arrays recorded by shape, not content). */
export function parseGgufHeader(buf) {
  const magic = buf.subarray(0, 4).toString("ascii");
  if (magic !== "GGUF") throw new Error(`magic GGUF absent : ${magic}`);
  const version = buf.readUInt32LE(4);
  const tensorCount = Number(buf.readBigUInt64LE(8));
  const kvCount = Number(buf.readBigUInt64LE(16));
  let off = 24;
  const kv = {};
  const TYPES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const readStr = () => { const len = Number(buf.readBigUInt64LE(off)); off += 8; const s = buf.subarray(off, off + len).toString("utf8"); off += len; return s; };
  for (let i = 0; i < kvCount && off < buf.length; i++) {
    const cle = readStr();
    const type = buf.readUInt32LE(off); off += 4;
    if (type === 8) kv[cle] = readStr();
    else if (type === 9) {
      const et = buf.readUInt32LE(off); off += 4;
      const n = Number(buf.readBigUInt64LE(off)); off += 8;
      kv[cle] = `[array:${n}]`;
      // Les gros tableaux (tokens…) dépassent l'en-tête lu et ne nous intéressent pas :
      // les clés communes (architecture, contexte…) précèdent toujours.
      if (n > 4096) return { magic, version, tensorCount, kvCount, kv };
      if (et === 8) { for (let k = 0; k < n; k++) readStr(); }
      else off += (TYPES[et] ?? 4) * n;
    } else if (type === 6) { kv[cle] = buf.readFloatLE(off); off += 4; }
    else if (type === 12) { kv[cle] = buf.readDoubleLE(off); off += 8; }
    else if (type === 10) { kv[cle] = Number(buf.readBigUInt64LE(off)); off += 8; }
    else if (type === 11) { kv[cle] = Number(buf.readBigInt64LE(off)); off += 8; }
    else if (type === 4) { kv[cle] = buf.readUInt32LE(off); off += 4; }
    else if (type === 5) { kv[cle] = buf.readInt32LE(off); off += 4; }
    else { off += TYPES[type] ?? 0; }
  }
  return { magic, version, tensorCount, kvCount, kv };
}

export function extractJson(texte) {
  if (typeof texte !== "string") return null;
  const sansFence = texte.replace(/```(?:json)?/gi, "");
  const a = sansFence.indexOf("{"), b = sansFence.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const v = JSON.parse(sansFence.slice(a, b + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

/** Parse "WorkingSet64,PrivateMemorySize64" (bytes) from the sampler PowerShell call -> MB. */
export function parseMemoireSortie(texte) {
  const m = /^(\d+),(\d+)$/.exec(String(texte ?? "").trim());
  if (!m) return null;
  return { workingSetMo: Math.round(Number(m[1]) / 1048576), commitMo: Math.round(Number(m[2]) / 1048576) };
}

const sha256Fichier = (chemin) => new Promise((res, rej) => {
  const h = createHash("sha256");
  createReadStream(chemin).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej);
});

async function attendreSante(port, fils, limiteMs) {
  const debut = Date.now();
  while (Date.now() - debut < limiteMs) {
    if (fils.exitCode !== null) return null;
    try { if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).ok) return Date.now() - debut; } catch { /* pas prêt */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function main(args) {
  // Le timeout d'en-tête par défaut d'undici (300 s) tue les réponses lentes d'un premier
  // tour CPU : on le lève explicitement, comme le serveur de production (1 h).
  try { const { setGlobalDispatcher, Agent } = await import("undici"); setGlobalDispatcher(new Agent({ headersTimeout: 0, bodyTimeout: 0 })); } catch { /* undici absent : défauts */ }
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const modele = option("--modele", ""), serveur = option("--serveur", ""), label = option("--label", "sans-nom");
  if (!modele || !serveur || !/^[a-z0-9-]+$/.test(label)) throw new Error("--modele <gguf> --serveur <llama-server.exe> --label <a-z0-9-> requis");
  const racine = fileURLToPath(new URL("../../..", import.meta.url));
  const sortieDir = path.join(racine, ".eval-out/phase2");
  mkdirSync(sortieDir, { recursive: true });

  const fd = openSync(modele, "r");
  const entete = Buffer.alloc(1024 * 1024);
  const n = readSync(fd, entete, 0, entete.length, 0);
  closeSync(fd);
  const meta = parseGgufHeader(entete.subarray(0, n));
  const versionBrute = spawnSync(serveur, ["--version"], { encoding: "utf8", timeout: 15000 });
  const versionServeur = `${versionBrute.stdout ?? ""}${versionBrute.stderr ?? ""}`.split("\n")[0].trim();

  const port = 18000 + Math.floor(Math.random() * 2000);
  const journal = path.join(sortieDir, `smoke-${label}.log`);
  const resultats = [];
  let fils = null, froidMs = null, maxRamMo = null, maxCommitMo = null, drapeau = null;
  const lancer = async (avecJinja) => {
    drapeau = avecJinja ? "--jinja" : "(sans --jinja)";
    const sortieLog = await import("node:fs").then((m) => m.openSync(journal, "a"));
    const argsSrv = ["-m", modele, "--host", "127.0.0.1", "--port", String(port), "-c", option("--ctx", "4096"), "-t", option("--threads", "4"), "--parallel", "1", "--batch-size", "128", "--ubatch-size", "128", "--load-mode", "none"];
    if (avecJinja) argsSrv.push("--jinja");
    fils = spawn(serveur, argsSrv, { stdio: ["ignore", sortieLog, sortieLog], windowsHide: true });
    froidMs = await attendreSante(port, fils, 240_000);
    return fils;
  };
  await lancer(true);
  if (froidMs === null && fils.exitCode !== null) { fils = null; await lancer(false); froidMs = fils ? await attendreSante(port, fils, 240_000) : null; }

  const resultat = {
    label, modele: path.basename(modele), sha256: await sha256Fichier(modele),
    serveur: path.basename(serveur), versionServeur, drapeau,
    gguf: { architecture: meta.kv["general.architecture"], name: meta.kv["general.name"], contextLength: meta.kv["general.context_length"] ?? meta.kv[`${meta.kv["general.architecture"]}.context_length`], embeddingLength: meta.kv[`${meta.kv["general.architecture"]}.embedding_length`], fileType: meta.kv["general.file_type"], tensors: meta.tensorCount },
    froidMs, maxRamMo, maxCommitMo, requetes: resultats,
  };

  if (froidMs !== null && fils) {
    const echantillonneur = setInterval(() => {
      execFile("powershell", ["-NoProfile", "-Command", `$p=Get-Process -Id ${fils.pid} -ErrorAction SilentlyContinue; if($p){"$($p.WorkingSet64),$($p.PrivateMemorySize64)"}`], { timeout: 5000 }, (err, out) => {
        const mem = err ? null : parseMemoireSortie(out);
        if (mem && mem.workingSetMo > 0) maxRamMo = Math.max(maxRamMo ?? 0, mem.workingSetMo);
        if (mem && mem.commitMo > 0) maxCommitMo = Math.max(maxCommitMo ?? 0, mem.commitMo);
      });
    }, 1000);
    try {
      for (const p of PROMPTS_SMOKE) {
        const debut = Date.now();
        const corps = (kw) => JSON.stringify({ model: "local", messages: [{ role: "system", content: SYSTEME }, { role: "user", content: p.text }], temperature: 0, max_tokens: 200, ...(kw ? { chat_template_kwargs: { enable_thinking: false } } : {}) });
        let rep = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: corps(true), signal: AbortSignal.timeout(600_000) }).catch((e) => ({ erreur: e.cause?.code ?? e.name }));
        if (rep?.erreur || rep?.status >= 400) {
          rep = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: corps(false), signal: AbortSignal.timeout(600_000) }).catch((e) => ({ erreur: e.cause?.code ?? e.name }));
        }
        const ms = Date.now() - debut;
        if (rep?.erreur || !rep.status) { resultats.push({ id: p.id, ok: false, erreur: String(rep?.erreur ?? "réponse vide"), ms }); continue; }
        const json = await rep.json().catch(() => null);
        const contenu = json?.choices?.[0]?.message?.content ?? "";
        const plan = extractJson(contenu);
        resultats.push({
          id: p.id, ok: rep.status === 200, statut: rep.status, ms,
          timings: json?.timings ?? null,
          jsonValide: !!plan, intent: plan?.intent ?? null, intentConnu: plan ? INTENTS.has(plan.intent) : false,
          extrait: contenu.slice(0, 200),
        });
      }
    } finally {
      clearInterval(echantillonneur);
      resultat.maxRamMo = maxRamMo;
      resultat.maxCommitMo = maxCommitMo;
      try { spawnSync("taskkill", ["/PID", String(fils.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* déjà arrêté */ }
    }
  }

  const fichier = path.join(sortieDir, `smoke-${label}.json`);
  writeFileSync(fichier, JSON.stringify(resultat, null, 1));
  console.log(JSON.stringify({ label, froidMs, maxRamMo: resultat.maxRamMo, arch: resultat.gguf.architecture, requetes: resultats.map((r) => ({ id: r.id, ok: r.ok, ms: r.ms, jsonValide: r.jsonValide, intent: r.intent, tokS: r.timings?.predicted_per_second ?? null })) }, null, 1));
  process.exit(froidMs === null ? 2 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`ÉCHEC smoke — ${e.message}`); process.exit(1); });
}
