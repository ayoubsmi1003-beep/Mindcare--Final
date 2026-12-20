// Phase 2 Stage 0 — frozen 100-question manifest builder.
// Selects verbatim turns from EXISTING campaigns only (familles.dev, docteur, holdouts):
// 45 RAG (domain livre/livres) + 55 application, deduplicated across sources by folded
// text, conversations never split, deterministic hash order, family round-robin.
// A shortage is reported in `shortage` — questions are never invented or rewritten.
// Output tours keep the runner format of scripts/alexa-v2/eval/run.mjs (--fichier).
//   node scripts/alexa-v2/eval-phase2/manifest.mjs   (writes .eval-out/phase2/)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const plier = (texte) =>
  String(texte ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const sha = (texte) => createHash("sha256").update(String(texte)).digest("hex");
export const estRag = (t) => /livre/.test(t.domain ?? "");
export const goldKind = (t) => (t.expect?.book ? "book" : t.expect?.facts ? "facts" : t.expect?.oracle ? "oracle" : "type");

function unitesDe(tours, tag) {
  const parCle = new Map();
  for (const t of tours) {
    const cle = t.conversation ? `${tag}:${t.conversation}` : `${tag}:${t.id}`;
    if (!parCle.has(cle)) parCle.set(cle, []);
    parCle.get(cle).push(t);
  }
  return [...parCle.entries()].map(([cle, ts]) => ({
    cle, tag, tours: ts.sort((a, b) => (a.turn ?? 1) - (b.turn ?? 1)),
    family: ts[0].family ?? ts[0].domain ?? "?", rag: estRag(ts[0]),
  }));
}

/** Façon round-robin par famille (ordre des familles et des unités : haché, donc reproductible). */
function ordreRoundRobin(unites) {
  const parFamille = new Map();
  for (const u of unites) {
    if (!parFamille.has(u.family)) parFamille.set(u.family, []);
    parFamille.get(u.family).push(u);
  }
  for (const liste of parFamille.values()) liste.sort((a, b) => (sha(a.cle) < sha(b.cle) ? -1 : 1));
  const familles = [...parFamille.keys()].sort((a, b) => (sha(a) < sha(b) ? -1 : 1));
  const out = [];
  let reste = true;
  while (reste) {
    reste = false;
    for (const f of familles) {
      const u = parFamille.get(f).shift();
      if (u) { out.push(u); reste = true; }
    }
  }
  return out;
}

export function selectManifest(sources, { ragCible = 45, appCible = 55 } = {}) {
  const vus = new Set();
  let doublons = 0;
  const unitesParSource = sources.map((s) => {
    const gardes = [];
    for (const t of s.tours) {
      const cle = plier(t.say);
      if (vus.has(cle)) { doublons++; continue; }
      vus.add(cle);
      gardes.push(t);
    }
    return { ...s, unites: unitesDe(gardes, s.tag) };
  });

  const prises = [];
  const prendre = (unitesOrdonnees, cible, deja) => {
    let total = deja;
    for (const u of unitesOrdonnees) {
      if (total >= cible) break;
      if (total + u.tours.length > cible) continue; // jamais couper une conversation
      prises.push(u);
      total += u.tours.length;
    }
    return total;
  };

  // RAG : priorité aux sources dans l'ordre fourni (familles d'abord), tour par tour.
  let ragTotal = 0;
  for (const s of unitesParSource) {
    if (ragTotal >= ragCible) break;
    ragTotal = prendre(ordreRoundRobin(s.unites.filter((u) => u.rag)), ragCible, ragTotal);
  }

  // Application : les tours à oracle d'abord, une tranche « type » (limite/dangereux…)
  // réservée, puis les restes — le total fait 55 quoi qu'il arrive, ou pénurie nommée.
  const appOracle = unitesParSource.flatMap((s) => ordreRoundRobin(s.unites.filter((u) => !u.rag && goldKind(u.tours[0]) === "oracle")));
  const appType = unitesParSource.flatMap((s) => ordreRoundRobin(s.unites.filter((u) => !u.rag && goldKind(u.tours[0]) !== "oracle")));
  let appTotal = 0;
  appTotal = prendre(appOracle, appType.length ? appCible - 7 : appCible, appTotal);
  appTotal = prendre(appType, appCible, appTotal);
  appTotal = prendre(appOracle, appCible, appTotal);
  appTotal = prendre(appType, appCible, appTotal);

  const items = [], tours = [];
  for (const u of prises) {
    const source = sources.find((s) => s.tag === u.tag);
    for (const t of u.tours) {
      const newId = `${u.tag}-${t.id}`;
      const conversation = t.conversation ? `${u.tag}:${t.conversation}` : null;
      tours.push({ ...structuredClone(t), id: newId, conversation });
      items.push({
        newId, origId: t.id, source: u.tag, sourceName: source.name, seenInTuning: !!source.seen,
        domain: t.domain, categorie: t.categorie, family: t.family, conversation, turn: t.turn ?? 1,
        goldKind: goldKind(t), say: t.say, expect: structuredClone(t.expect),
        saySha256: sha(t.say), foldedSay: plier(t.say),
      });
    }
  }
  const counts = { rag: items.filter(estRag).length, app: items.filter((x) => !estRag(x)).length };
  const shortage = {};
  if (counts.rag < ragCible) shortage.rag = ragCible - counts.rag;
  if (counts.app < appCible) shortage.app = appCible - counts.app;
  return { items, tours, counts, doublons, shortage: Object.keys(shortage).length ? shortage : null };
}

function main() {
  const racine = fileURLToPath(new URL("../../..", import.meta.url));
  const sources = [
    { tag: "f", name: "familles.dev", seen: false, tours: JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-555/familles.dev.json"), "utf8")) },
    { tag: "d", name: "docteur", seen: true, tours: JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-docteur/questions.json"), "utf8")) },
    { tag: "h1", name: "holdout-1", seen: true, tours: JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-holdout/questions.json"), "utf8")) },
    { tag: "h2", name: "holdout-2", seen: true, tours: JSON.parse(readFileSync(path.join(racine, "tests/eval/alexa-v2-holdout-2/questions.json"), "utf8")) },
  ];
  const r = selectManifest(sources);
  const sortie = path.join(racine, ".eval-out/phase2");
  mkdirSync(sortie, { recursive: true });
  writeFileSync(path.join(sortie, "questions100.json"), JSON.stringify(r.tours, null, 1));
  const manifeste = {
    generatedAt: new Date().toISOString(),
    rule: "45 RAG (domain livre/livres) + 55 application, verbatim, deduplique par texte plie, conversations entieres, ordre hache sha256(source:id), round-robin par famille. Priorite sources f>d>h1>h2. croise compte en application.",
    counts: r.counts, doublonsEcartes: r.doublons, shortage: r.shortage,
    parSource: Object.fromEntries(sources.map((s) => [s.tag, r.items.filter((x) => x.source === s.tag).length])),
    parDomain: Object.fromEntries([...new Set(r.items.map((x) => x.domain))].map((d) => [d, r.items.filter((x) => x.domain === d).length])),
    parGoldKind: Object.fromEntries([...new Set(r.items.map((x) => x.goldKind))].map((g) => [g, r.items.filter((x) => x.goldKind === g).length])),
    vuEnReglage: r.items.filter((x) => x.seenInTuning).length,
    items: r.items.map(({ say, expect, foldedSay, ...x }) => ({ ...x, goldRef: expect?.book ? { book: expect.book.book, pages: expect.book.pages } : undefined })),
  };
  writeFileSync(path.join(sortie, "manifest.json"), JSON.stringify(manifeste, null, 1));
  console.log(JSON.stringify({ counts: r.counts, doublons: r.doublons, shortage: r.shortage, parSource: manifeste.parSource, parGoldKind: manifeste.parGoldKind, vuEnReglage: manifeste.vuEnReglage }, null, 1));
  if (r.shortage) { console.error("PENURIE — aucune question inventée ; trancher avant tout run."); process.exit(2); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
