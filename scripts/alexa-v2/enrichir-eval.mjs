// Enrichit un CLONE d'évaluation (voir enrichir-eval.sql) en une transaction. `mindcare` est refusée.
//   node scripts/alexa-v2/enrichir-eval.mjs [mindcare_eval]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const base = process.argv[2] ?? "mindcare_eval";
if (!/^mindcare_eval(_[a-z0-9]+)?$/.test(base)) {
  console.error(`ÉCHEC — base refusée : ${base}`);
  process.exit(1);
}
try {
  console.log(execFileSync("docker", ["exec", "-i", "mc-p3", "psql", "-U", "postgres", "-d", base, "-v", "ON_ERROR_STOP=1", "-1", "-qAt", "-F", " : "], {
    input: readFileSync(new URL("./enrichir-eval.sql", import.meta.url)), encoding: "utf8", stdio: "pipe",
  }).trim());
} catch (erreur) {
  console.error(`ÉCHEC — ${String(erreur.stderr ?? erreur.message).trim().split("\n").slice(0, 4).join(" | ")}`);
  process.exit(1);
}
