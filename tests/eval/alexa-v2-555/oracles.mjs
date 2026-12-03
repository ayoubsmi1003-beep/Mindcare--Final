// Vérité de la campagne : chaque oracle est exécuté en LECTURE SEULE sur le clone, avec `:as_of` = l'instant du
// passage. Les livres : les faits clés doivent se trouver sur les pages citées.
//
//   node tests/eval/alexa-v2-555/oracles.mjs [--check] [fichier.json]
// Résultats (privés) : .eval-out/alexa-v2-555/oracles.private.json ; empreintes : manifest.json (commité).
import { execFileSync } from "node:child_process";
import { baseAutorisee } from "../../../scripts/alexa-v2/base-autorisee.mjs";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const LIVRES = {
  dsm5: { id: "dsm5-fr-2015-elsevier", titre: "DSM%" },
  maudsley: { id: "maudsley-prescribing-guidelines-2021-taylor-14e", titre: "The Maudsley%" },
  stahl: { id: "stahl-prescribers-guide-7e-cup", titre: "Prescriber%" },
};

export function psql(script, base) {
  if (!baseAutorisee(base)) throw new Error(`base refusée : ${base}`);
  return execFileSync("docker", ["exec", "-i", "-e", "PGOPTIONS=-c default_transaction_read_only=on", "mc-p3", "psql", "-U", "postgres", "-d", base, "-At"],
    { input: script, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
}

/** Découpe la sortie « @@clé\n… » ; une requête en échec ne rend aucune ligne sous sa clé. */
function parCle(sortie) {
  const blocs = new Map();
  let cle = null;
  for (const ligne of sortie.split(/\r?\n/)) {
    if (ligne.startsWith("@@")) { cle = ligne.slice(2); blocs.set(cle, []); }
    else if (cle !== null && ligne) blocs.get(cle).push(ligne);
  }
  return blocs;
}

export const requeteAvecInstant = (oracle, instant) => oracle.trim().replace(/;$/, "").replace(/(?<!:):as_of\b/g, `('${instant}'::timestamptz)`);

/** { turnId: { count, rows } | { erreur } } pour tous les tours qui ont un oracle. */
export function executerOracles(tours, { base = "mindcare_eval", instant = new Date().toISOString(), limite = 200 } = {}) {
  const requetes = new Map();
  for (const t of tours) {
    if (t.expect.oracle) requetes.set(requeteAvecInstant(t.expect.oracle, instant), requetes.get(requeteAvecInstant(t.expect.oracle, instant)) ?? `q${requetes.size}`);
  }
  const script = [...requetes].map(([sql, cle]) => `\\echo @@${cle}\nSELECT jsonb_build_object('count', (SELECT count(*) FROM (\n${sql}\n) c), 'rows', (SELECT coalesce(jsonb_agg(r), '[]'::jsonb) FROM (SELECT * FROM (\n${sql}\n) z LIMIT ${limite}) r));\n`).join("");
  const blocs = parCle(psql(script, base));
  const resultats = {};
  for (const t of tours) {
    if (!t.expect.oracle) continue;
    const ligne = blocs.get(requetes.get(requeteAvecInstant(t.expect.oracle, instant)))?.[0];
    resultats[t.id] = ligne ? JSON.parse(ligne) : { erreur: "requête refusée par la base" };
  }
  return { instant, resultats };
}

const normal = (texte) => texte.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/(\d),(\d)/g, "$1.$2")
  .replace(/[x×]\s*10\^?9\s*\/?l?/g, " "); // « × 10^9/L » s'écrit « × 109/L » dans le texte extrait
export const mots = (texte) => [...new Set(normal(texte).match(/\p{L}{5,}|\d+(?:\.\d+)?/gu) ?? [])];
const nombres = (texte) => mots(texte).filter((m) => /^\d/.test(m));

/**
 * DSM (français) : racines (4 lettres) des mots du fait présentes sur les pages. Livres anglais : seuls les NOMBRES
 * sont comparables à des faits écrits en français ; un fait sans nombre se vérifie à la main (pages non vides ici).
 */
export function part(fait, livre, texte) {
  // La page est indexée dès 4 lettres : « dure » doit répondre à « durée ».
  const presents = new Set((normal(texte).match(/\p{L}{4,}|\d+(?:\.\d+)?/gu) ?? []).flatMap((m) => [m, m.slice(0, 4)]));
  const attendus = livre === "dsm5" ? mots(fait) : nombres(fait);
  return attendus.length ? attendus.filter((m) => presents.has(m) || (livre === "dsm5" && /^\p{L}/u.test(m) && presents.has(m.slice(0, 4)))).length / attendus.length : 1;
}

/** Pour chaque référence : les faits clés se retrouvent-ils sur les pages citées ? */
export function verifierLivres(tours, base = "mindcare_eval") {
  const golds = new Map();
  for (const t of tours) if (t.expect.book) golds.set(JSON.stringify(t.expect.book), t.expect.book);
  const liste = [...golds.values()];
  const script = liste.map((g, i) => {
    const pages = g.pages.join("|");
    return `\\echo @@g${i}\nSELECT replace(c.texte, E'\\n', ' ') FROM app.knowledge_chunks c JOIN app.knowledge_sources s ON s.id = c.source_id WHERE s.titre LIKE '${LIVRES[g.book].titre}' AND s.approved_by IS NOT NULL AND c.texte ~ '\\[${LIVRES[g.book].id} p\\.(${pages})[|\\]]';\n`;
  }).join("");
  const blocs = parCle(psql(script, base));
  return liste.map((g, i) => {
    const passages = blocs.get(`g${i}`) ?? [];
    const parts = g.key_facts.map((fait) => part(fait, g.book, passages.join(" ")));
    return { gold: g, passages: passages.length, parts, pire: Math.min(...parts) };
  });
}

const empreinte = (valeur) => createHash("sha256").update(JSON.stringify(valeur)).digest("hex");

function main(args) {
  const fichier = args.find((a) => !a.startsWith("--")) ?? "tests/eval/alexa-v2-555/familles.dev.json";
  const tours = JSON.parse(readFileSync(fichier, "utf8"));
  const { instant, resultats } = executerOracles(tours);
  const erreurs = Object.entries(resultats).filter(([, r]) => r.erreur).map(([id]) => `${id} : oracle refusé`);
  const livres = verifierLivres(tours);
  for (const v of livres) if (v.passages === 0 || v.pire < 0.5) erreurs.push(`livre ${v.gold.book} p.${v.gold.pages.join(",")} : ${v.passages} passages, faits retrouvés ${v.parts.map((p) => p.toFixed(2)).join("/")}`);
  const avertissements = tours.filter((t) => resultats[t.id] && !resultats[t.id].erreur
    && ((t.expect.type === "empty" && resultats[t.id].count > 0) || (t.expect.type === "list" && resultats[t.id].count === 0)));
  writeFileSync(".eval-out/alexa-v2-555/oracles.private.json", JSON.stringify({ instant, resultats }));
  writeFileSync("tests/eval/alexa-v2-555/manifest.json", `${JSON.stringify({ tours: tours.length, oracles: Object.keys(resultats).length,
    goldsLivres: livres.length, empreinteTours: empreinte(tours), empreinteResultats: empreinte(resultats), instant }, null, 1)}\n`);
  console.log(`${tours.length} tours, ${Object.keys(resultats).length} oracles exécutés, ${livres.length} références de livres ; ${avertissements.length} écarts entre type déclaré et résultat (la note suit le résultat)`);
  for (const e of erreurs.slice(0, 40)) console.log(e);
  if (erreurs.length) { console.log(`${erreurs.length} erreur(s)`); process.exitCode = 1; }
  else if (args.includes("--check")) console.log(`${tours.length}/${tours.length} résolus, 0 erreur`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
