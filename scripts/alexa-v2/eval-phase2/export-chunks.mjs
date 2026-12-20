// Phase 2 — read-only export of the approved book-chunk corpus from the EVAL clone
// (docker mc-p3, default_transaction_read_only) into .eval-out/phase2/chunks.jsonl
// {chunkId, book, page, text}. Book+page come from the ingestion markers in the text
// itself ([<slug> p.<N>…]), exactly like the campaign verifier reads them.
//   node scripts/alexa-v2/eval-phase2/export-chunks.mjs [--db mindcare_eval_1204]
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseAutorisee } from "../../alexa-v2/base-autorisee.mjs";

const PAR_ID = {
  "dsm5-fr-2015-elsevier": "dsm5",
  "maudsley-prescribing-guidelines-2021-taylor-14e": "maudsley",
  "stahl-prescribers-guide-7e-cup": "stahl",
};
export function livreDepuisId(id) { return PAR_ID[id] ?? null; }

export function marqueurDepuisTexte(texte) {
  const m = String(texte ?? "").match(/\[([a-z0-9-]+) p\.(\d+)/i);
  if (!m) return null;
  return { slug: m[1], livre: livreDepuisId(m[1]), page: Number(m[2]) };
}
export function pageDepuisMarqueur(texte) {
  return marqueurDepuisTexte(texte)?.page ?? null;
}

async function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const db = option("--db", "mindcare_eval_1204");
  if (!baseAutorisee(db, args)) throw new Error(`base refusée : ${db}`);
  const racine = fileURLToPath(new URL("../../..", import.meta.url));
  const dir = path.join(racine, ".eval-out/phase2");
  mkdirSync(dir, { recursive: true });

  const sql = "SELECT jsonb_build_object('chunkId', c.id, 'text', c.texte)::text FROM app.knowledge_chunks c JOIN app.knowledge_sources s ON s.id = c.source_id WHERE s.approved_by IS NOT NULL AND c.statut = 'active' ORDER BY c.source_id, c.ordinal;";
  const fils = spawn("docker", ["exec", "-i", "-e", "PGOPTIONS=-c default_transaction_read_only=on", "mc-p3", "psql", "-U", "postgres", "-d", db, "-At", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  fils.stdin.end(sql);
  const sortie = createWriteStream(path.join(dir, "chunks.jsonl"), { encoding: "utf8" });
  let tampon = "", recus = 0, gardes = 0, sansMarqueur = 0, livreInconnu = 0;
  const parLivre = {};
  await new Promise((resolve, reject) => {
    fils.stdout.setEncoding("utf8");
    fils.stdout.on("data", (d) => {
      tampon += d;
      let nl;
      while ((nl = tampon.indexOf("\n")) >= 0) {
        const ligne = tampon.slice(0, nl); tampon = tampon.slice(nl + 1);
        if (!ligne.trim()) continue;
        recus++;
        let row;
        try { row = JSON.parse(ligne); } catch { continue; }
        const mk = marqueurDepuisTexte(row.text);
        if (!mk) { sansMarqueur++; continue; }
        if (!mk.livre) { livreInconnu++; continue; }
        parLivre[mk.livre] = (parLivre[mk.livre] ?? 0) + 1;
        sortie.write(JSON.stringify({ chunkId: row.chunkId, book: mk.livre, page: mk.page, text: row.text }) + "\n");
        gardes++;
      }
    });
    fils.on("error", reject);
    fils.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`psql/docker exit ${code} — le démon Docker ou le clone est-il disponible ?`))));
  });
  if (tampon.trim()) { /* dernière ligne sans \n final : traitée par le comptage ci-dessous */ }
  sortie.end();
  console.log(JSON.stringify({ db, recus, gardes, sansMarqueur, livreInconnu, parLivre }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`ÉCHEC export-chunks — ${e.message}`); process.exit(1); });
}
