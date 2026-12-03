// Gèle les preuves d'une série d'examens : empreintes SHA-256 des résultats, des notes et du banc (jamais modifiés ensuite).
//   node scripts/alexa-v2/eval/geler-preuves.mjs <label> [<label> ...]   -> docs/alexa/v2/reports/preuves-gelees.sha256
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const racine = new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const labels = process.argv.slice(2);
if (!labels.length) throw new Error("au moins un label (ex. r7-v2)");
const empreinte = (fichier) => createHash("sha256").update(readFileSync(fichier)).digest("hex");
const lignes = [];
const banc = path.join(racine, "tests", "eval", "alexa-v2-555");
for (const f of readdirSync(banc).sort()) if (/^(familles|fragments|recouvrements)/u.test(f) || f.endsWith(".enc")) lignes.push(`${empreinte(path.join(banc, f))}  tests/eval/alexa-v2-555/${f}`);
const sortie = path.join(racine, ".eval-out", "alexa-v2-555");
for (const label of labels) {
  for (const f of readdirSync(sortie).sort()) {
    if (!f.includes(`-${label}-`) || !/\.(json|jsonl)$/u.test(f)) continue;
    lignes.push(`${empreinte(path.join(sortie, f))}  .eval-out/alexa-v2-555/${f}`);
  }
}
const score = path.join(racine, "scripts", "alexa-v2", "eval", "score.mjs");
if (existsSync(score)) lignes.push(`${empreinte(score)}  scripts/alexa-v2/eval/score.mjs`);
writeFileSync(path.join(racine, "docs", "alexa", "v2", "reports", "preuves-gelees.sha256"), lignes.join("\n") + "\n");
console.log(`${lignes.length} empreintes`);
