// Remplit une base synthétique (voir enrichir-eval.sql) en UNE transaction, et écrit la liste de ce qui a été ajouté.
// `mindcare` (sans sauvegarde) seulement avec la décision du propriétaire sur la ligne de commande.
//   node scripts/alexa-v2/enrichir-eval.mjs [base] [--essai] [--decision-proprietaire-2026-12-03]
// --essai fait toute la passe puis l'annule (ROLLBACK).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { baseAutorisee } from "./base-autorisee.mjs";

const base = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "mindcare_eval";
const essai = process.argv.includes("--essai");
if (!baseAutorisee(base)) {
  console.error(`ÉCHEC — base refusée : ${base}`);
  process.exit(1);
}
let sortie;
try {
  sortie = execFileSync("docker", ["exec", "-i", "mc-p3", "psql", "-U", "postgres", "-d", base, "-v", "ON_ERROR_STOP=1", "-qAt", "-F", " : "], {
    input: `BEGIN;\n${readFileSync(new URL("./enrichir-eval.sql", import.meta.url), "utf8")}\n${essai ? "ROLLBACK" : "COMMIT"};\n`,
    encoding: "utf8", stdio: "pipe", maxBuffer: 256 * 1024 * 1024,
  });
} catch (erreur) {
  console.error(`ÉCHEC — ${String(erreur.stderr ?? erreur.message).trim().split("\n").slice(0, 4).join(" | ")}`);
  process.exit(1);
}
const lignes = sortie.split(/\r?\n/).filter(Boolean);
const ajouts = lignes.filter((l) => l.startsWith("ID : "));
const parTable = {};
for (const l of ajouts) parTable[l.split(" : ")[1]] = (parTable[l.split(" : ")[1]] ?? 0) + 1;
console.log(lignes.filter((l) => !l.startsWith("ID : ")).join("\n"));
console.log(parTable);
if (essai) console.log("ESSAI : rien n'a été écrit.");
else {
  mkdirSync(new URL("../../.eval-out/", import.meta.url), { recursive: true });
  const fichier = new URL(`../../.eval-out/enrichissement-${base}-${new Date().toISOString().slice(0, 10)}.txt`, import.meta.url);
  writeFileSync(fichier, ajouts.join("\n"));
  console.log(`liste des ajouts : ${fichier.pathname}`);
}
