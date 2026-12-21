// Phase 2 Stage 4 — planner LLM A/B, component level, production-faithful.
// Uses the REAL compiled planner (planQuestion + plannerSystemPrompt + planCatalogue)
// with an injected infer that mirrors production inferLocalRaw: /v1/chat/completions,
// temperature 0, response_format json_schema strict (planJsonSchema), max_tokens 350.
// Gold: tests/eval/alexa-v2-555/intentions.dev.json (intent/subject/output), single-intent
// entries only, denominator always printed. State per turn comes from the manifest tours
// (page/patientId/recent conversation says); lastPlan=null — a named component limitation
// (production carries the real last plan; the full-100 packaged run covers that path).
//   node scripts/alexa-v2/eval-phase2/planner-ab.mjs --modele <gguf> --serveur <llama-server.exe> --label <nom> [--limit N] [--ctx 4096]
// Resumable: appends to .eval-out/phase2/planner-<label>.jsonl, skips finished ids.
import { spawn, spawnSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const listeGold = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

/** Production-faithful transport (node:http, as local-model.ts): no fetch headers cap — a
 * slow first-token response legitimately exceeds undici's 300 s default (M1 fix). */
export function posterJson(port, chemin, corps, signal) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port, path: chemin, method: "POST", signal,
      headers: { "Content-Type": "application/json" } }, (res) => {
      const chunks = [];
      let octets = 0;
      res.on("data", (c) => { octets += c.length; if (octets > 1048576) { res.destroy(new Error("réponse trop volumineuse")); return; } chunks.push(c); });
      res.on("end", () => {
        let parsed = null;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { parsed = null; }
        resolve({ statut: res.statusCode ?? 0, corps: parsed });
      });
    });
    req.on("error", reject);
    req.end(JSON.stringify(corps));
  });
}

export function noter(plan, gold) {
  if (!plan || typeof plan !== "object" || typeof plan.intent !== "string") {
    return { schemaValid: false, intentOk: false, subjectOk: false, outputOk: false, subjectSet: false, subjectInvented: false };
  }
  // Gold subject/output are lists of acceptable refs; membership, not === (M1 fix:
  // the old string-vs-array comparison made subjectOk/outputOk always false).
  const ref = plan.subject?.ref ?? null;
  const subjectOk = ref !== null && listeGold(gold.subject).includes(ref);
  const subjectSet = ref !== null && ref !== "none";
  return {
    schemaValid: true,
    intentOk: listeGold(gold.intent).includes(plan.intent),
    subjectOk,
    outputOk: plan.output != null && listeGold(gold.output).includes(plan.output),
    subjectSet,
    subjectInvented: subjectSet && !subjectOk,
  };
}

export function resumer(rows) {
  const ms = rows.map((r) => r.ms).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    n: rows.length,
    schemaValid: rows.filter((r) => r.schemaValid).length,
    intentOk: rows.filter((r) => r.intentOk).length,
    subjectOk: rows.filter((r) => r.subjectOk).length,
    subjectSet: rows.filter((r) => r.subjectSet).length,
    subjectInvented: rows.filter((r) => r.subjectInvented).length,
    outputOk: rows.filter((r) => r.outputOk).length,
    msMediane: ms.length ? ms[Math.floor(ms.length / 2)] : null,
    msMax: ms.length ? ms[ms.length - 1] : null,
  };
}

async function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const modele = option("--modele", ""), serveur = option("--serveur", ""), label = option("--label", "");
  if (!modele || !serveur || !/^[a-z0-9-]+$/.test(label)) throw new Error("--modele <gguf> --serveur <llama-server.exe> --label requis");
  const racine = fileURLToPath(new URL("../../..", import.meta.url));
  const sortieDir = path.join(racine, ".eval-out/phase2");
  mkdirSync(sortieDir, { recursive: true });

  const { compilerConnaissance } = await import(pathToFileURL(path.join(racine, "scripts/embeddings-runtime.mjs")).href);
  const { sortie } = await compilerConnaissance(racine, "phase2-planner", "src/server/alexa/v2/planner.ts");
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const resolveOriginal = Module._resolveFilename;
  Module._resolveFilename = function (demande, ...reste) {
    return resolveOriginal.call(this, demande.startsWith("@/") ? path.join(sortie, demande.slice(2)) : demande, ...reste);
  };
  const charger = (fichier) => import(pathToFileURL(path.join(sortie, fichier)).href);
  const { planQuestion } = await charger("server/alexa/v2/planner.js");
  const { planJsonSchema } = await charger("shared/alexa/v2/plan.js");

  const tours = JSON.parse(readFileSync(path.join(sortieDir, "questions100.json"), "utf8"));
  const manifeste = JSON.parse(readFileSync(path.join(sortieDir, "manifest.json"), "utf8"));
  const gold = JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-555/intentions.dev.json"), "utf8"));
  const origParNewId = new Map(manifeste.items.map((x) => [x.newId, x.origId]));
  const recents = new Map();
  const cas = [];
  for (const t of tours) {
    const recent = t.conversation ? [...(recents.get(t.conversation) ?? [])] : undefined;
    if (t.conversation) recents.set(t.conversation, [...(recents.get(t.conversation) ?? []), t.say]);
    if (/livre/.test(t.domain ?? "")) continue;
    const o = gold[origParNewId.get(t.id)] ?? gold[t.family];
    if (!o?.intent || o.intent.length !== 1) continue;
    cas.push({ t, gold: o, recent });
  }
  const limite = Number(option("--limit", "0"));
  const selection = limite > 0
    ? [...cas].sort((a, b) => (createHash("sha256").update(a.t.id).digest("hex") < createHash("sha256").update(b.t.id).digest("hex") ? -1 : 1)).slice(0, limite)
    : cas;
  console.log(`cas gold à intent unique : ${cas.length} ; sélection : ${selection.length}`);

  const port = 19000 + Math.floor(Math.random() * 1000);
  const journal = path.join(sortieDir, `planner-${label}.log`);
  const logFd = openSync(journal, "a");
  const versionBrute = spawnSync(serveur, ["--version"], { encoding: "utf8", timeout: 15000 });
  const serveurVersion = `${versionBrute.stdout ?? ""}${versionBrute.stderr ?? ""}`.split("\n")[0].trim();
  const fils = spawn(serveur, ["-m", modele, "--host", "127.0.0.1", "--port", String(port), "-c", option("--ctx", "4096"), "-t", option("--threads", "2"),
    "--parallel", "1", "--batch-size", "128", "--ubatch-size", "128", "--load-mode", "none", "--jinja", "--reasoning", "off", "--no-context-shift", "--no-warmup", "--no-webui"],
    { stdio: ["ignore", logFd, logFd], windowsHide: true });
  const arreter = () => { try { spawnSync("taskkill", ["/PID", String(fils.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* déjà arrêté */ } };
  process.once("exit", arreter);
  try {
    const debutServeur = Date.now();
    for (;;) {
      if (fils.exitCode !== null) throw new Error(`serveur arrêté au chargement (voir ${path.basename(journal)})`);
      try { if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).ok) break; } catch { /* pas prêt */ }
      if (Date.now() - debutServeur > 600_000) throw new Error("serveur pas prêt en 10 min");
      await new Promise((r) => setTimeout(r, 500));
    }
    const froidMs = Date.now() - debutServeur;
    const fichierJsonl = path.join(sortieDir, `planner-${label}.jsonl`);
    const faits = new Map();
    if (existsSync(fichierJsonl)) for (const l of readFileSync(fichierJsonl, "utf8").split("\n")) { try { const x = JSON.parse(l); faits.set(x.id, x); } catch { /* ligne coupée */ } }

    const appels = [];
    const infer = async (messages, signal) => {
      const t0 = Date.now();
      let rep;
      try {
        rep = await posterJson(port, "/v1/chat/completions", { model: "local", stream: false, temperature: 0, max_tokens: 350, messages,
          response_format: { type: "json_schema", json_schema: { name: "alexa_response", strict: true, schema: planJsonSchema() } } }, signal);
      } catch (e) { appels.push({ statut: 0, ms: Date.now() - t0 }); throw e; }
      const body = rep.corps;
      const ms = Date.now() - t0;
      if (rep.statut !== 200) { appels.push({ statut: rep.statut, ms }); throw new Error(`LocalModelUnavailable:${rep.statut}`); }
      const contenu = body?.choices?.[0]?.message?.content ?? "";
      appels.push({ statut: 200, ms, timings: body?.timings ?? null, contenu });
      return contenu;
    };

    // Échauffement identique à la production (warmPlanner) : consigne mise en cache, non noté.
    await planQuestion("bonjour", { page: "/", pagePatient: false, focusPatient: false, listSize: 0, lastPlan: null }, AbortSignal.timeout(1_200_000), infer).catch(() => null);
    appels.length = 0;

    const rows = [];
    for (const { t, gold: g, recent } of selection) {
      if (faits.has(t.id)) { rows.push(faits.get(t.id)); continue; }
      appels.length = 0;
      const t0 = Date.now();
      let plan = null, erreur = null;
      try {
        plan = await planQuestion(t.say, {
          page: t.appContext?.page ?? "/", pagePatient: !!t.appContext?.patientId, focusPatient: false,
          listSize: 0, lastPlan: null, ...(recent?.length ? { recent } : {}),
        }, AbortSignal.timeout(1_200_000), infer);
      } catch (e) { erreur = String(e.cause?.code ?? e.name ?? e.message); }
      const ms = Date.now() - t0;
      const note = erreur ? { schemaValid: false, intentOk: false, subjectOk: false, outputOk: false } : noter(plan, g);
      const ligne = { id: t.id, origId: origParNewId.get(t.id), domain: t.domain, goldIntent: g.intent[0], goldSubject: g.subject ?? null, goldOutput: g.output ?? null,
        planIntent: plan?.intent ?? null, planSubjectRef: plan?.subject?.ref ?? null, planOutput: plan?.output ?? null,
        ...note, ms, appels: appels.length, erreur,
        tokS: appels.map((a) => a.timings?.predicted_per_second ?? null) };
      appendFileSync(fichierJsonl, JSON.stringify(ligne) + "\n");
      rows.push(ligne);
      console.log(`${t.id} intent=${ligne.planIntent} gold=${g.intent[0]} ok=${note.intentOk} ${Math.round(ms / 1000)}s appels=${appels.length}`);
    }
    const resume = { label, modele: path.basename(modele), serveur: path.basename(serveur), serveurVersion, threads: Number(option("--threads", "2")), ctx: Number(option("--ctx", "4096")), froidMs, casTotal: cas.length, selection: selection.length, ...resumer(rows) };
    writeFileSync(path.join(sortieDir, `planner-${label}-summary.json`), JSON.stringify(resume, null, 1));
    console.log(JSON.stringify(resume, null, 1));
  } finally {
    arreter();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`ÉCHEC planner-ab — ${e.message}`); process.exit(1); });
}
