// Phase 2 Stages 2b/3 — offline book-retrieval A/B over an exported chunk corpus.
// Corpus: .eval-out/phase2/chunks.jsonl {chunkId, book, page, text} (exported read-only
// from the eval DB by a separate step; gold pages NEVER enter the corpus side).
// Gold: questions100 RAG items (manifest goldRef {book, pages}) — page-level relevance:
// a chunk is relevant iff book matches and its page is in the gold pages.
// Arms: bm25 | dense:<emb> | rrf(bm25,dense) | rerank:<cross-encoder> over the hybrid pool.
// Embeddings cached per embedder under .eval-out/phase2/emb-<nom>.json (resumable).
//   node scripts/alexa-v2/eval-phase2/recherche-ab.mjs [--threads 4] [--topk 20]
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chargerOnnx } from "./routeur-ab.mjs";

export function rappelAtK(ranked, gold, k) {
  if (!gold.length) return 0;
  const ensemble = new Set(ranked.slice(0, k));
  return gold.filter((g) => ensemble.has(g)).length / gold.length;
}
export function mrr(ranked, gold) {
  const ensemble = new Set(gold);
  const i = ranked.findIndex((x) => ensemble.has(x));
  return i < 0 ? 0 : 1 / (i + 1);
}
export function ndcgAtK(ranked, gold, k) {
  const ensemble = new Set(gold);
  let dcg = 0;
  ranked.slice(0, k).forEach((id, i) => { if (ensemble.has(id)) dcg += 1 / Math.log2(i + 2); });
  let idcg = 0;
  for (let i = 0; i < Math.min(k, gold.length); i++) idcg += 1 / Math.log2(i + 2);
  return idcg === 0 ? 0 : dcg / idcg;
}
export function fusionRRF(listes, k = 60) {
  const scores = new Map();
  for (const liste of listes) liste.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const plier = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const jetons = (t) => plier(t).match(/[\p{L}\p{N}]{2,}/gu) ?? [];

/** BM25 (k1=1.2, b=0.75) indexé en mémoire sur le corpus. */
export function bm25Index(chunks) {
  const docFreq = new Map(), docs = [];
  let totalLen = 0;
  for (const c of chunks) {
    const toks = jetons(c.text);
    const tf = new Map();
    for (const tok of toks) tf.set(tok, (tf.get(tok) ?? 0) + 1);
    for (const tok of tf.keys()) docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    docs.push({ id: c.chunkId, tf, len: toks.length });
    totalLen += toks.length;
  }
  const moy = totalLen / Math.max(1, docs.length);
  const N = docs.length;
  const idf = (tok) => { const df = docFreq.get(tok) ?? 0; return Math.log(1 + (N - df + 0.5) / (df + 0.5)); };
  return {
    search(requete, topk) {
      const q = [...new Set(jetons(requete))];
      const scores = [];
      for (const d of docs) {
        let s = 0;
        for (const tok of q) {
          const f = d.tf.get(tok);
          if (!f) continue;
          s += idf(tok) * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.len / Math.max(1, moy)));
        }
        if (s > 0) scores.push([d.id, s]);
      }
      return scores.sort((a, b) => b[1] - a[1]).slice(0, topk).map(([id]) => id);
    },
  };
}

const cos = (a, b) => { let s = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return s / (Math.hypot(na, nb) || 1); };

async function embeddingsCorpus(nom, emb, chunks, racine, threads) {
  const cache = path.join(racine, ".eval-out/phase2", `emb-${nom}.json`);
  const parId = new Map();
  if (existsSync(cache)) { try { for (const l of readFileSync(cache, "utf8").split("\n")) { if (!l) continue; const x = JSON.parse(l); parId.set(x.id, x.v); } } catch { /* cache réécrit */ } }
  const manquants = chunks.filter((c) => !parId.has(c.chunkId));
  if (manquants.length) {
    const B = 16;
    for (let i = 0; i < manquants.length; i += B) {
      const lot = manquants.slice(i, i + B);
      const vecs = await emb.embed(lot.map((c) => c.text));
      const lignes = lot.map((c, k) => JSON.stringify({ id: c.chunkId, v: Array.from(vecs[k], (x) => +x.toFixed(5)) })).join("\n") + "\n";
      appendFileSync(cache, lignes);
      lot.forEach((c, k) => parId.set(c.chunkId, vecs[k]));
      if (i % (B * 20) === 0) console.log(`  ${nom}: ${parId.size}/${chunks.length} chunks`);
    }
  }
  return chunks.map((c) => parId.get(c.chunkId));
}

async function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const threads = Number(option("--threads", "4"));
  const racine = fileURLToPath(new URL("../../..", import.meta.url));
  const dir = path.join(racine, ".eval-out/phase2");
  const chunksPath = path.join(dir, "chunks.jsonl");
  if (!existsSync(chunksPath)) { console.error(`corpus absent : ${chunksPath} (export DB à faire — voir export-chunks) `); process.exit(2); }
  const chunks = readFileSync(chunksPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const manifeste = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const tours = JSON.parse(readFileSync(path.join(dir, "questions100.json"), "utf8"));
  const sayParId = new Map(tours.map((t) => [t.id, t.say]));
  const requetes = manifeste.items.filter((x) => x.goldRef).map((x) => ({ id: x.newId, say: sayParId.get(x.newId), book: x.goldRef.book, pages: x.goldRef.pages }));
  const goldIdsPour = (r) => chunks.filter((c) => c.book === r.book && r.pages.includes(c.page)).map((c) => c.chunkId);
  const LIVRE_PAGE = new Map(chunks.map((c) => [c.chunkId, `${c.book}|${c.page}`]));
  const notePage = (ranked, r) => {
    const goldPages = new Set(r.pages.map((p) => `${r.book}|${p}`));
    const rang = ranked.findIndex((id) => goldPages.has(LIVRE_PAGE.get(id)));
    return { page5: rang >= 0 && rang < 5 ? 1 : 0, page20: rang >= 0 && rang < 20 ? 1 : 0, rang: rang < 0 ? null : rang + 1 };
  };
  const resumer = (parRequete) => {
    const n = parRequete.length;
    const moy = (f) => n ? +(parRequete.reduce((s, x) => s + f(x), 0) / n).toFixed(4) : null;
    return {
      nRequetes: n,
      rappelPage5: moy((x) => x.page5), rappelPage20: moy((x) => x.page20),
      recallGold5: moy((x) => x.r5), recallGold20: moy((x) => x.r20),
      mrrGold: moy((x) => x.mrr), ndcg5Gold: moy((x) => x.ndcg),
    };
  };
  const noter = (rankedParRequete) => rankedParRequete.map((ranked, i) => {
    const r = requetes[i], gold = goldIdsPour(r);
    return { ...notePage(ranked, r), r5: rappelAtK(ranked, gold, 5), r20: rappelAtK(ranked, gold, 20), mrr: mrr(ranked, gold), ndcg: ndcgAtK(ranked, gold, 5) };
  });

  const bras = {};
  console.log(`corpus=${chunks.length} chunks, requêtes or=${requetes.length}`);
  const bm25 = bm25Index(chunks);
  const listesBm25 = requetes.map((r) => bm25.search(r.say, 20));
  bras.bm25 = resumer(noter(listesBm25));
  console.log("bm25:", JSON.stringify(bras.bm25));

  const embedders = [];
  const dossierE5 = path.join(process.env.LOCALAPPDATA, "MindCare", "modeles", "e5-base");
  if (existsSync(path.join(dossierE5, "model.onnx"))) embedders.push(["e5base", dossierE5, "model.onnx", "query: ", 512]);
  const dossierGranite = "E:\\MindCare\\phase2-models\\granite-embedding-311m-r2";
  if (existsSync(path.join(dossierGranite, "model_quint8_avx2.onnx"))) embedders.push(["granite311q8", dossierGranite, "model_quint8_avx2.onnx", "", 512]);
  const dossierBge = "E:\\MindCare\\phase2-models\\bge-m3-onnx";
  if (existsSync(path.join(dossierBge, "model.onnx"))) embedders.push(["bgem3", dossierBge, "model.onnx", "", 512]);

  for (const [nom, dossier, fichier, prefixe, seuil] of embedders) {
    console.log(`dense ${nom}…`);
    const emb = await chargerOnnx(dossier, fichier, { prefixe, seuilTokens: seuil, threads });
    const vecs = await embeddingsCorpus(nom, emb, chunks, racine);
    const listes = [];
    for (const r of requetes) {
      const qv = (await emb.embed([r.say]))[0];
      const scores = chunks.map((c, i) => [c.chunkId, cos(qv, vecs[i])]).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([id]) => id);
      listes.push(scores);
    }
    bras[`dense_${nom}`] = resumer(noter(listes));
    console.log(`dense_${nom}:`, JSON.stringify(bras[`dense_${nom}`]));
    const hybrides = requetes.map((_, i) => fusionRRF([listesBm25[i], listes[i]]));
    bras[`rrf_bm25_${nom}`] = resumer(noter(hybrides));
    console.log(`rrf_bm25_${nom}:`, JSON.stringify(bras[`rrf_bm25_${nom}`]));
    bras[`_listes_${nom}`] = listes; // réutilisé par le reranker si lancé ensuite
  }

  const resume = { generatedAt: new Date().toISOString(), corpus: chunks.length, bras: Object.fromEntries(Object.entries(bras).filter(([k]) => !k.startsWith("_"))) };
  writeFileSync(path.join(dir, "recherche-ab.json"), JSON.stringify(resume, null, 1));
  console.log(JSON.stringify(resume, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`ÉCHEC recherche-ab — ${e.message}`); process.exit(1); });
}
