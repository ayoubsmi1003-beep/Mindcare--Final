#!/usr/bin/env node
// WP-E1: is a missed book page a retrieval miss or a ranking miss? Read only (every query in a READ ONLY transaction).
// Dev book turns only. The expected page counts when a chunk of the expected book carries its [book p.N] marker.
//   node --env-file=.env scripts/alexa-v2/mesure-recherche.mjs [--db mindcare_eval_1204] [--lexical] [--mmarco] [--voir <id>]
//   --fichier tests/eval/alexa-v2-docteur/questions.json : the doctor set's book questions; a passage counts when it holds every expected fact.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LIVRES } from "../../tests/eval/alexa-v2-555/oracles.mjs";
import { compilerConnaissance } from "../embeddings-runtime.mjs";
import { chargerEmbeddeur } from "../lib/embedding-livre.mjs";

const RACINE = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
const url = new URL(process.env.MINDCARE_DATABASE_URL);
// mc-p3 publishes 54441 on this machine; historic env URLs say 55441 (same rule as serveur-paquet urlClone).
const portsAcceptes = new Set(["55441", "54441"]);
if (!["127.0.0.1", "localhost"].includes(url.hostname) || !portsAcceptes.has(url.port) || url.username !== "mindcare_app") throw new Error("URL de base inattendue (mesure-recherche: loopback mindcare_app, ports 55441/54441)");
const portVoulu = process.env.MINDCARE_EVAL_DB_PORT;
url.port = portVoulu && portsAcceptes.has(portVoulu) ? portVoulu : "54441";
url.pathname = `/${option("--db", "mindcare_eval_1204")}`;

const { sortie } = await compilerConnaissance(RACINE, "mesure-recherche", "src/server/alexa/knowledge-adapter.ts");
const require = createRequire(import.meta.url);
const Module = require("node:module");
const resolveOriginal = Module._resolveFilename;
Module._resolveFilename = function (demande, ...reste) {
  return resolveOriginal.call(this, demande.startsWith("@/") ? path.join(sortie, demande.slice(2)) : demande, ...reste);
};
const charger = (fichier) => import(pathToFileURL(path.join(sortie, fichier)).href);
const { readKnowledge } = await charger("server/alexa/knowledge-adapter.js");
const { planKnowledgeQuery } = await charger("server/alexa/knowledge-query.js");
const { recetteSecondaireGelee } = await charger("server/knowledge/embeddings-secondaires.js");
const recette = recetteSecondaireGelee("e5-base");

let deps = { vectorActif: false };
if (!args.includes("--lexical")) {
  const emb = await chargerEmbeddeur({ dossier: path.join(process.env.LOCALAPPDATA, "MindCare", "modeles", "e5-base"), slug: "e5-base", maxTokens: 128, threads: 4 });
  deps = {
    vectorActif: true, vecteurRequete: async (q) => (await emb.embed([q], "requete"))[0],
    vectorielSecondaire: { modele: recette.modele, version: recette.version, dimensions: recette.dimensions },
  };
}

// E3 first arm: the pinned reranker as production would load it (head of each chunk).
if (args.includes("--mmarco")) deps = { ...deps, rerankerLocal: (await charger("server/knowledge/rerank-secondaire-production.js")).rerankerSecondaireProduction() };
// Phase 3.2: the local Qwen3-4B judge (run with ALEXA_ENGINE=v2 so the resident model is the v2 one).
const verdicts = { ranked: 0, none: 0, failed: 0 };
if (args.includes("--juge")) {
  const juge = (await charger("server/knowledge/juge-passages.js")).jugePassagesLocal;
  deps = { ...deps, jugePassages: async (...a) => { const v = await juge(...a); verdicts[v === null ? "failed" : v.length ? "ranked" : "none"]++; return v; } };
}
const { default: pg } = await import("pg");
const pool = new pg.Pool({ connectionString: url.href, max: 4 });
const lire = async (sql, valeurs) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL ROLE authenticated");
    return (await client.query(sql, valeurs)).rows;
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
};
let vus = [];
const PORTES = {
  search_knowledge_lexical: ["p_requete", "p_langue", "p_limite"],
  search_knowledge_vector_v2_768: ["p_embedding_json", "p_modele", "p_version", "p_limite"],
};
const client = {
  rpc: async (nom, params) => {
    const noms = PORTES[nom] ?? Object.keys(params);
    try {
      const data = await lire(`SELECT * FROM app.${nom}(${noms.map((n, i) => `${n} => $${i + 1}`).join(",")})`, noms.map((n) => params[n]));
      vus.push({ nom, data });
      return { data, error: null };
    } catch (e) {
      console.error(nom, String(e.message).slice(0, 160));
      return { data: null, error: { code: "indisponible", message: "porte", context: nom } };
    }
  },
};

const plie = (t) => String(t).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’']/gu, "'").replace(/\s+/gu, " ");
const bonne = (ligne, book) => book.facts ? book.facts.every((f) => plie(ligne.texte).includes(plie(f))) : String(ligne.source_titre).startsWith(LIVRES[book.book].titre.replace("%", ""))
  && [...String(ligne.texte).matchAll(/\[[a-z0-9-]+ p\.(\d+)[|\]]/g)].some((m) => book.pages.includes(Number(m[1])));
const rang = (lignes, book) => { const i = lignes.findIndex((l) => bonne(l, book)); return i < 0 ? null : i + 1; };

const tours = JSON.parse(readFileSync(option("--fichier") ? path.resolve(option("--fichier")) : path.join(RACINE, "tests/eval/alexa-v2-555/familles.dev.json"), "utf8"));
// The doctor set holds the expected facts in place of book and pages.
for (const t of Array.isArray(tours) ? tours : []) if (t.expect?.type === "book" && t.expect.facts && !t.expect.book) t.expect.book = { facts: t.expect.facts, book: "faits" };
const liste = (Array.isArray(tours) ? tours : tours.tours ?? tours.cases);
const resultats = [];
const limite = Number(option("--limite", "0"));
for (const tour of liste.filter((t) => t.expect?.type === "book").slice(0, limite > 0 ? limite : undefined)) {
  // A follow-up is asked with the first question of its conversation, as the engine does with its remembered topic.
  const sujet = tour.conversation && tour.turn > 1 ? liste.find((t) => t.conversation === tour.conversation && t.turn === 1)?.say : null;
  const question = sujet ? `${sujet} ${tour.say}`.slice(0, 500) : tour.say;
  vus = [];
  const reponse = await readKnowledge(client, question, undefined, deps);
  const lignes = new Map(vus.flatMap((v) => v.data).map((l) => [l.chunk_id, l]));
  // --voir <id>: what was asked of the gates and which sections and pages came back, for one turn.
  if (option("--voir") === tour.id) {
    console.log(question, "\n", planKnowledgeQuery(question)?.queries, "\nexpected", tour.expect.book);
    const montrer = (l) => `${bonne(l, tour.expect.book) ? "** " : "   "}${String(l.source_titre).slice(0, 12)} | ${l.section} | p.${[...String(l.texte).matchAll(/\[[a-z0-9-]+ p\.(\d+)[|\]]/g)].map((m) => m[1]).join(",")}`;
    for (const v of vus) console.log(v.nom, "\n" + v.data.slice(0, 8).map(montrer).join("\n"));
    console.log("final\n" + reponse.preuves.map((p) => montrer(lignes.get(p.chunkId ?? p.chunk_id))).join("\n"));
  }
  const final = reponse.preuves.map((p) => lignes.get(p.chunkId ?? p.chunk_id)).filter(Boolean);
  const par = (porte) => vus.filter((v) => v.nom.includes(porte)).map((v) => rang(v.data, tour.expect.book)).filter(Boolean).sort((a, b) => a - b)[0] ?? null;
  resultats.push({
    id: tour.id, suite: !!sujet, etat: reponse.etat, aucun: !!reponse.jugeAucun, livre: tour.expect.book.book, preuves: reponse.preuves.length, relues: final.length,
    lexical: par("lexical"), vectoriel: par("vector"), final: rang(final, tour.expect.book), pertinents: final.slice(0, 5).filter((l) => bonne(l, tour.expect.book)).length,
    tropLong: !!par("") && [...lignes.values()].filter((l) => bonne(l, tour.expect.book)).every((l) => String(l.texte).length > 10_400),
    candidats: lignes.size, livreParmiCandidats: LIVRES[tour.expect.book.book] ? [...lignes.values()].some((l) => String(l.source_titre).startsWith(LIVRES[tour.expect.book.book].titre.replace("%", ""))) : null,
  });
}
await pool.end();
if (args.includes("--juge")) await (await charger("server/alexa/local-model.js")).releaseLocalModel();

const n = resultats.length, part = (f) => `${resultats.filter(f).length}/${n}`;
const mrr = (k) => (resultats.reduce((s, r) => s + (r[k] ? 1 / r[k] : 0), 0) / n).toFixed(3);
const resume = {
  turns: n, vector: deps.vectorActif,
  "page among all candidates": part((r) => r.lexical || r.vectoriel),
  "page in lexical rows": part((r) => r.lexical), "page in vector rows": part((r) => r.vectoriel),
  "page in vector rows @5": part((r) => r.vectoriel && r.vectoriel <= 5), "page in vector rows @10": part((r) => r.vectoriel && r.vectoriel <= 10),
  "page in final passages": part((r) => r.final), "page in final @1": part((r) => r.final === 1), "page in first 3 (spoken)": part((r) => r.final && r.final <= 3),
  "MRR final": mrr("final"), "P@5 final": (resultats.reduce((s, r) => s + r.pertinents, 0) / (5 * n)).toFixed(3), "right book among candidates": part((r) => r.livreParmiCandidats), "evidence rows resolved": `${resultats.reduce((s, r) => s + r.relues, 0)}/${resultats.reduce((s, r) => s + r.preuves, 0)}`,
};
console.log(resume);
if (args.includes("--juge")) console.log("judge verdicts", verdicts, "said none though the page was among candidates:", resultats.filter((r) => r.aucun && (r.lexical || r.vectoriel)).map((r) => r.id).length,
  "spoken first 3 counting a none as a miss:", part((r) => !r.aucun && r.final && r.final <= 3));
for (const livre of Object.keys(LIVRES)) {
  const r = resultats.filter((x) => x.livre === livre);
  if (r.length) console.log(livre, { turns: r.length, candidates: r.filter((x) => x.lexical || x.vectoriel).length, final: r.filter((x) => x.final).length, first3: r.filter((x) => x.final && x.final <= 3).length });
}
writeFileSync(path.join(RACINE, ".eval-out", `mesure-recherche-${option("--fichier") ? "docteur-" : ""}${args.includes("--mmarco") ? "mmarco" : deps.vectorActif ? "hybride" : "lexical"}${args.includes("--juge") ? "-juge" : ""}.json`), JSON.stringify(resultats, null, 1));
