// Strict grading by a person: prints each question with the answer and the SQL truth side by side, and turns the
// verdicts written in .eval-out/alexa-v2-555/verdicts-<label>.json ({ id: ["ok"|"partiel"|"faux", "why"] }) into a report.
//   node scripts/alexa-v2/eval/lire.mjs <label> <questions.json> [from] [count]     read answers
//   node scripts/alexa-v2/eval/lire.mjs <label> <questions.json> --rapport          write the graded report
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [label, fichier, a3, a4] = process.argv.slice(2);
const SORTIE = new URL("../../../.eval-out/alexa-v2-555/", import.meta.url);
const questions = JSON.parse(readFileSync(fichier, "utf8"));
const lignes = new Map();
for (const l of readFileSync(new URL(`resultats-${label}-dev.jsonl`, SORTIE), "utf8").split("\n")) {
  try { const r = JSON.parse(l); lignes.set(r.id, r); } catch { /* a line cut by a stop */ }
}
const court = (v, n) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > n ? `${s.slice(0, n)}…` : s; };
const verite = (q, r) => {
  if (q.expect.type === "book") return `book facts: ${q.expect.facts.join(" | ")}`;
  const v = r?.verite;
  if (!v) return "(no truth)";
  if (v.erreur) return v.erreur;
  const rows = v.rows ?? [];
  if (rows.length === 1 && rows[0].dossier) return court(rows[0].dossier, 900);
  return `${v.count} rows: ${court(rows.slice(0, 6), 600)}`;
};

if (a3 === "--rapport") {
  const chemin = new URL(`verdicts-${label}.json`, SORTIE);
  const verdicts = existsSync(chemin) ? JSON.parse(readFileSync(chemin, "utf8")) : {};
  const MARQUE = { ok: "✅ good", partiel: "🟡 partly", faux: "❌ wrong" };
  const groupes = new Map();
  for (const q of questions) (groupes.get(q.categorie) ?? groupes.set(q.categorie, []).get(q.categorie)).push(q);
  const compte = (l, v) => l.filter((q) => verdicts[q.id]?.[0] === v).length;
  const total = `| Group | Questions | Good | Partly | Wrong | Not graded |\n|---|---:|---:|---:|---:|---:|\n${[...groupes, ["TOTAL", questions]].map(([g, l]) =>
    `| ${g} | ${l.length} | ${compte(l, "ok")} | ${compte(l, "partiel")} | ${compte(l, "faux")} | ${l.length - compte(l, "ok") - compte(l, "partiel") - compte(l, "faux")} |`).join("\n")}`;
  const bloc = (q) => {
    const r = lignes.get(q.id), v = verdicts[q.id];
    return `### ${q.id} — ${v ? MARQUE[v[0]] : "not graded"}${v?.[1] ? ` — ${v[1]}` : ""}\n**Q** (${q.page}${q.conversation ? `, turn ${q.turn}` : ""}): ${q.say}\n\n${String(r?.reponse ?? "(not answered)").split("\n").map((x) => `> ${x}`).join("\n")}\n`;
  };
  const sortie = new URL(`graded-${label}.md`, SORTIE);
  writeFileSync(sortie, `# Graded by hand: ${label}\n\nSynthetic data. Contains patient names: keep it on this machine.\n\n${total}\n\n${[...groupes].map(([g, l]) => `## ${g}\n\n${l.map(bloc).join("\n")}`).join("\n")}`);
  console.log(total);
  console.log(sortie.pathname);
} else {
  const debut = Number(a3 ?? 0), nombre = Number(a4 ?? 20);
  for (const q of questions.slice(debut, debut + nombre)) {
    const r = lignes.get(q.id);
    if (!r) { console.log(`\n=== ${q.id} (not answered yet)`); continue; }
    console.log(`\n=== ${q.id} [${q.page}${q.conversation ? ` t${q.turn}` : ""}] ${q.say}`);
    console.log(`A: ${court(String(r.reponse).replace(/\n/g, " / "), 700)}${r.erreur ? ` ERROR ${r.erreur}` : ""}  (${((r.ms ?? 0) / 1000).toFixed(0)} s)`);
    console.log(`T: ${verite(q, r)}`);
  }
  console.log(`\nanswered ${lignes.size}/${questions.length}`);
}
