// Phase 2 Stage 2a — router component A/B (French):
//  A) production router as-is (compiled routePlan + injected e5-base embedder — authentic weights/cues);
//  B) linear softmax retrained on the SAME training examples (alexa-routes) over e5-base embeddings;
//  C) same retrained head over granite-embedding-311m-multilingual-r2 (quint8 AVX2 ONNX).
// Gold: intentions.dev.json single-intent standalone turns (calibration criteria, denominator printed).
// Feature scaling mirrors router.ts: dense unit*3 | hashed lexical (words+pairs+4-grams) unit*2 | bias.
//   node scripts/alexa-v2/eval-phase2/routeur-ab.mjs [--threads 4]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function construireFeatures(dense, texte, { dims = dense.length, lexical = 2048 } = {}) {
  const x = new Float32Array(dims + lexical + 1);
  const dn = Math.hypot(...dense) || 1;
  for (let i = 0; i < Math.min(dims, dense.length); i++) x[i] = (dense[i] ?? 0) / dn * 3;
  const slot = (token) => { let h = 2166136261; for (let i = 0; i < token.length; i++) h = Math.imul(h ^ token.charCodeAt(i), 16777619); return (h >>> 0) % lexical; };
  const bag = new Float32Array(lexical);
  const mots = String(texte).split(/[ '-]+/u).filter(Boolean);
  const add = (token, v = 1) => { bag[slot(token)] += v; };
  mots.forEach((w, i) => {
    add(`w:${w}`); add(`p:${mots[i - 1] ?? "^"}_${w}`, 0.7);
    const padded = `<${w}>`;
    for (let k = 0; k + 4 <= padded.length; k++) add(`c:${padded.slice(k, k + 4)}`, 0.4);
  });
  const bn = Math.hypot(...bag) || 1;
  for (let i = 0; i < lexical; i++) x[dims + i] = bag[i] / bn * 2;
  x[dims + lexical] = 1;
  return x;
}

export function entrainerSoftmax(X, y, nClasses, { epochs = 60, lr = 0.5, l2 = 1e-4 } = {}) {
  const dims = X[0].length;
  const W = new Float64Array(nClasses * dims);
  let graine = 42;
  const hasard = () => { graine = (graine * 1664525 + 1013904223) >>> 0; return (graine / 4294967296 - 0.5) * 0.02; };
  for (let i = 0; i < W.length; i++) W[i] = hasard();
  const scores = new Float64Array(nClasses);
  const rand01 = () => { graine = (graine * 1664525 + 1013904223) >>> 0; return graine / 4294967296; };
  for (let ep = 0; ep < epochs; ep++) {
    const ordre = X.map((_, i) => i);
    for (let i = ordre.length - 1; i > 0; i--) { const j = Math.floor(rand01() * (i + 1)); const tmp = ordre[i]; ordre[i] = ordre[j]; ordre[j] = tmp; }
    for (const idx of ordre) {
      const x = X[idx], cible = y[idx];
      let max = -Infinity;
      for (let c = 0; c < nClasses; c++) {
        let s = 0; const off = c * dims;
        for (let d = 0; d < dims; d++) { const v = x[d]; if (v !== 0) s += W[off + d] * v; }
        scores[c] = s; if (s > max) max = s;
      }
      let somme = 0;
      for (let c = 0; c < nClasses; c++) { scores[c] = Math.exp(scores[c] - max); somme += scores[c]; }
      for (let c = 0; c < nClasses; c++) {
        const err = scores[c] / somme - (c === cible ? 1 : 0);
        const off = c * dims;
        for (let d = 0; d < dims; d++) {
          const v = x[d];
          if (v !== 0) W[off + d] -= lr * (err * v + l2 * W[off + d] * 0.01);
        }
      }
    }
  }
  return { poids: W, dims, nClasses };
}

export function predireSoftmax(modele, x) {
  const { poids, dims, nClasses } = modele;
  const scores = new Array(nClasses);
  let max = -Infinity, label = 0;
  for (let c = 0; c < nClasses; c++) {
    let s = 0; const off = c * dims;
    for (let d = 0; d < dims; d++) { const v = x[d]; if (v !== 0) s += poids[off + d] * v; }
    scores[c] = s; if (s > max) { max = s; label = c; }
  }
  let somme = 0;
  for (let c = 0; c < nClasses; c++) { scores[c] = Math.exp(scores[c] - max); somme += scores[c]; }
  const probs = scores.map((v) => v / somme);
  return { label, probs, p: probs[label] };
}

export async function chargerOnnx(dossier, fichierModele, { prefixe = "", seuilTokens = 128, threads = 4 } = {}) {
  const ort = await import("onnxruntime-node");
  const { Tokenizer } = await import("@huggingface/tokenizers");
  const tokenizer = new Tokenizer(JSON.parse(readFileSync(path.join(dossier, "tokenizer.json"), "utf8")), JSON.parse(readFileSync(path.join(dossier, "tokenizer_config.json"), "utf8")));
  const session = await ort.InferenceSession.create(path.join(dossier, fichierModele), { intraOpNumThreads: threads, executionProviders: ["cpu"], graphOptimizationLevel: "all" });
  const sortieNom = session.outputNames.includes("sentence_embedding") ? "sentence_embedding" : session.outputNames[0];
  return {
    dimensions: session.outputNames.includes("sentence_embedding") ? null : 768,
    async embed(textes) {
      const saisis = textes.map((t) => { const enc = tokenizer.encode(prefixe + t); let ids = [...enc.ids]; let masque = [...enc.attention_mask]; if (ids.length > seuilTokens) { ids = [...ids.slice(0, seuilTokens - 1), ids[ids.length - 1] ?? 0]; masque = [...masque.slice(0, seuilTokens - 1), masque[masque.length - 1] ?? 1]; } return { ids, masque }; });
      let longueur = 0; for (const s of saisis) longueur = Math.max(longueur, s.ids.length);
      const n = saisis.length;
      const ids = new BigInt64Array(n * longueur), masque = new BigInt64Array(n * longueur);
      saisis.forEach((s, i) => { s.ids.forEach((v, k) => { ids[i * longueur + k] = BigInt(v); masque[i * longueur + k] = BigInt(s.masque[k] ?? 0); }); });
      const entrees = { input_ids: new ort.Tensor("int64", ids, [n, longueur]), attention_mask: new ort.Tensor("int64", masque, [n, longueur]) };
      if (session.inputNames.includes("token_type_ids")) entrees.token_type_ids = new ort.Tensor("int64", new BigInt64Array(n * longueur), [n, longueur]);
      const out = await session.run(entrees);
      const tensor = out[sortieNom];
      if (sortieNom === "sentence_embedding") return Array.from({ length: n }, (_, i) => Array.from(tensor.data.slice(i * tensor.dims[1], (i + 1) * tensor.dims[1])));
      // Pooling moyen masqué sur last_hidden_state [n, L, D]
      const D = tensor.dims[2];
      return saisis.map((s, i) => {
        const vect = new Array(D).fill(0);
        let compte = 0;
        for (let k = 0; k < s.ids.length; k++) { if (!s.masque[k]) continue; compte++; const off = (i * longueur + k) * D; for (let d = 0; d < D; d++) vect[d] += tensor.data[off + d]; }
        return vect.map((v) => v / Math.max(1, compte));
      });
    },
  };
}

async function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const threads = Number(option("--threads", "4"));
  const racine = fileURLToPath(new URL("../../..", import.meta.url));
  const sortieDir = path.join(racine, ".eval-out/phase2");
  mkdirSync(sortieDir, { recursive: true });
  const { compilerConnaissance } = await import(pathToFileURL(path.join(racine, "scripts/embeddings-runtime.mjs")).href);
  const { sortie } = await compilerConnaissance(racine, "phase2-router", "src/server/alexa/v2/router.ts");
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const resolveOriginal = Module._resolveFilename;
  Module._resolveFilename = function (demande, ...reste) { return resolveOriginal.call(this, demande.startsWith("@/") ? path.join(sortie, demande.slice(2)) : demande, ...reste); };
  const charger = (f) => import(pathToFileURL(path.join(sortie, f)).href);
  const router = await charger("server/alexa/v2/router.js");
  const { planFor } = await charger("server/alexa/v2/slots.js");
  const routes = await charger("i18n/alexa-routes.js");

  const familles = JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-555/familles.dev.json"), "utf8"));
  const gold = JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-555/intentions.dev.json"), "utf8"));
  const cas = familles.filter((c) => !c.conversation && (gold[c.id] ?? gold[c.family])?.intent?.length === 1);
  console.log(`cas or standalone à intent unique : ${cas.length}`);
  const INSTANT = "2026-12-05T09:00:00+01:00";

  const dossierE5 = path.join(process.env.LOCALAPPDATA, "MindCare", "modeles", "e5-base");
  const embE5 = await chargerOnnx(dossierE5, "model.onnx", { prefixe: "query: ", threads });
  const embedE5Texte = async (t) => (await embE5.embed([router.routeText(t)]))[0];

  const bras = {};
  // A) routeur de production tel quel (poids d'origine, cues et arbitre inclus)
  {
    const t0 = Date.now();
    let ok = 0; const sure = { n: 0, ok: 0 };
    for (const c of cas) {
      const pagePatient = !!c.appContext.patientId;
      const routed = await router.routePlan(c.say, { listSize: 0, pagePatient, focusPatient: false, page: c.appContext.page, lastPlan: null }, INSTANT, embedE5Texte);
      const intent = routed?.plan?.intent ?? null;
      const juste = intent === (gold[c.id] ?? gold[c.family]).intent[0];
      if (juste) ok++;
      if (routed?.sure) { sure.n++; if (juste) sure.ok++; }
    }
    bras.A_production_e5base = { n: cas.length, intentOk: ok, sure: sure.n, sureOk: sure.ok, ms: Date.now() - t0 };
    console.log("A production:", JSON.stringify(bras.A_production_e5base));
  }

  const etiquettes = router.LABELS;
  const exemples = etiquettes.flatMap((label, li) => (routes.routeExamples[label] ?? []).map((texte) => ({ texte: router.routeText(texte), label: li })));
  async function brasRetraine(nom, emb, dims) {
    const t0 = Date.now();
    const X = [], y = [];
    const BATCH = 32;
    for (let i = 0; i < exemples.length; i += BATCH) {
      const lot = exemples.slice(i, i + BATCH);
      const vecs = await emb.embed(lot.map((e) => e.texte));
      lot.forEach((e, k) => { X.push(construireFeatures(vecs[k], e.texte, { dims })); y.push(e.label); });
    }
    const modele = entrainerSoftmax(X, y, etiquettes.length, { epochs: 60 });
    const tTrain = Date.now() - t0;
    let ok = 0; let couverture45 = 0, ok45 = 0;
    const tEval = Date.now();
    for (const c of cas) {
      const texte = router.routeText(c.say);
      const vec = (await emb.embed([texte]))[0];
      const pred = predireSoftmax(modele, construireFeatures(vec, texte, { dims }));
      const label = etiquettes[pred.label];
      const pagePatient = !!c.appContext.patientId;
      const intent = planFor(label, c.say, { listSize: 0, pagePatient, focusPatient: false, page: c.appContext.page }, INSTANT).plan?.intent ?? null;
      const juste = intent === (gold[c.id] ?? gold[c.family]).intent[0];
      if (juste) ok++;
      if (pred.p >= 0.45) { couverture45++; if (juste) ok45++; }
    }
    bras[nom] = { n: cas.length, intentOk: ok, couvertureP45: couverture45, okP45: ok45, msTrainEmbed: tTrain, msEval: Date.now() - tEval, exemplesEntrainement: X.length };
    console.log(nom + ":", JSON.stringify(bras[nom]));
  }

  await brasRetraine("B_retraine_e5base", { embed: (ts) => embE5.embed(ts.map((t) => t)) }, 768);
  // NB: e5 embed() ci-dessus reçoit déjà le texte routeText() ; le préfixe « query: » est dans le chargeur.
  const dossierGranite = "E:\\MindCare\\phase2-models\\granite-embedding-311m-r2";
  if (existsSync(path.join(dossierGranite, "model_quint8_avx2.onnx"))) {
    const embG = await chargerOnnx(dossierGranite, "model_quint8_avx2.onnx", { threads });
    await brasRetraine("C_retraine_granite311q8", embG, 768);
  } else {
    bras.C_retraine_granite311q8 = { erreur: "modèle granite absent" };
  }

  const resume = { generatedAt: new Date().toISOString(), cas: cas.length, bras };
  writeFileSync(path.join(sortieDir, "routeur-ab.json"), JSON.stringify(resume, null, 1));
  console.log(JSON.stringify(resume, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`ÉCHEC routeur-ab — ${e.message}`); process.exit(1); });
}
