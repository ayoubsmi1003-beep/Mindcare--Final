// Fabrique les fichiers --diag des expériences de substitution à partir de gold-plans.json (par identifiant de cas).
//   node scripts/alexa-v2/eval/diagnostic/fabriquer.mjs C|D   -> .eval-out/alexa-v2/diag-source-<exp>.json  + liste des ids
//   C : le plan vérifié remplace la compréhension (intention, créneaux, route, arguments : en v2 le plan EST les arguments).
//   D : en plus, l'identité du patient est fournie par le contexte (page patient) au lieu d'être cherchée par le nom.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const dossier = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const gold = JSON.parse(readFileSync(path.join(dossier, "gold-plans.json"), "utf8"));
const dev = Object.fromEntries(JSON.parse(readFileSync(path.join(dossier, "..", "..", "..", "..", "tests", "eval", "alexa-v2-555", "familles.dev.json"), "utf8")).map((c) => [c.id, c]));
const exp = process.argv[2];
if (!["C", "D", "E"].includes(exp)) throw new Error("C, D ou E");
const sortie = {};
if (exp === "E") {
  for (const [id, plan] of Object.entries(JSON.parse(readFileSync(path.join(dossier, "gold-plans-e.json"), "utf8")))) if (!id.startsWith("_")) sortie[id] = { plan };
}
for (const [id, plan] of Object.entries(exp === "E" ? {} : gold)) {
  if (id.startsWith("_")) continue;
  if (exp === "C") { sortie[id] = { plan }; continue; }
  // D : seulement les cas qui nomment le patient ; son identifiant vient du relevé de vérité du banc (jamais d'une réponse d'Alexa).
  if (plan.subject?.ref !== "named") continue;
  const m = /(?:\bp\.id|\bpatient_id)\s*=\s*'([0-9a-f-]{36})'/u.exec(dev[id].expect.oracle ?? "");
  if (!m) continue;
  sortie[id] = { plan: { ...plan, subject: { ref: "page" } }, appContext: { patientId: m[1], page: "patient" } };
}
mkdirSync(path.join(dossier, "..", "..", "..", "..", ".eval-out", "alexa-v2"), { recursive: true });
const fichier = path.join(dossier, "..", "..", "..", "..", ".eval-out", "alexa-v2", `diag-source-${exp}.json`);
writeFileSync(fichier, JSON.stringify(sortie, null, 1));
console.log(`${Object.keys(sortie).length} cas → ${fichier}\n${Object.keys(sortie).join(",")}`);
