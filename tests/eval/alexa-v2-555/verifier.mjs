// Vérifie la forme de la campagne (comptes, familles, conversations, oracles en lecture seule). Aucune base touchée.
//   node tests/eval/alexa-v2-555/verifier.mjs [fichier.json]
import { readFileSync } from "node:fs";
import { z } from "zod";

import { Tour } from "./schema.ts";

const fichier = process.argv[2] ?? ".eval-out/alexa-v2-555/familles.toutes.json";
const erreurs = [];
const refuser = (message) => { if (erreurs.length < 40) erreurs.push(message); };

const lu = z.array(Tour).safeParse(JSON.parse(readFileSync(fichier, "utf8")));
if (!lu.success) {
  for (const i of lu.error.issues.slice(0, 30)) console.error(`tour ${i.path[0]} · ${i.path.slice(1).join(".")} : ${i.message}`);
  console.error(`FORMAT REFUSÉ (${lu.error.issues.length} problèmes)`);
  process.exit(1);
}
const tours = lu.data;
const compter = (liste, cle) => liste.reduce((m, t) => m.set(cle(t), (m.get(cle(t)) ?? 0) + 1), new Map());
const attendre = (nom, obtenu, voulu) => { if (obtenu !== voulu) refuser(`${nom} : ${obtenu} au lieu de ${voulu}`); };

attendre("total", tours.length, 555);
attendre("identifiants uniques", new Set(tours.map((t) => t.id)).size, tours.length);
const par = (categorie) => tours.filter((t) => t.categorie === categorie);
attendre("tours simples", par("simple").length, 330);
attendre("tours de conversation", par("conversation").length, 120);
attendre("tours d'action", par("action").length, 30);
attendre("tours limites", par("limite").length, 75);

const familles = (liste) => [...compter(liste, (t) => t.family)];
const FAMILLES_SIMPLES = { patients: 10, consultations: 8, agenda: 9, finance: 8, documents: 5, application: 4, croise: 10, livres: 12 };
attendre("familles simples", familles(par("simple")).length, 66);
for (const [famille, n] of familles(par("simple"))) {
  const membres = par("simple").filter((t) => t.family === famille);
  attendre(`${famille} : formes`, n, 5);
  attendre(`${famille} : formes distinctes`, new Set(membres.map((t) => t.form)).size, 5);
  attendre(`${famille} : un seul domaine`, new Set(membres.map((t) => t.domain)).size, 1);
}
for (const [domaine, n] of Object.entries(FAMILLES_SIMPLES)) {
  attendre(`familles ${domaine}`, new Set(par("simple").filter((t) => t.domain === domaine).map((t) => t.family)).size, n);
}
for (const livre of ["dsm5", "maudsley", "stahl"]) {
  attendre(`familles ${livre}`, new Set(par("simple").filter((t) => t.expect.book?.book === livre).map((t) => t.family)).size, 4);
}

const conversations = [...compter(par("conversation"), (t) => t.conversation)];
attendre("conversations", conversations.length, 30);
for (const [c, n] of conversations) {
  attendre(`${c} : tours`, n, 4);
  attendre(`${c} : rangs 1 à 4`, par("conversation").filter((t) => t.conversation === c).map((t) => t.turn).sort().join(""), "1234");
}
attendre("conversations de livres (au moins)", Math.min(6, new Set(par("conversation").filter((t) => t.domain === "livres").map((t) => t.conversation)).size), 6);

attendre("familles d'action", familles(par("action")).length, 10);
for (const [famille, n] of familles(par("action"))) attendre(`${famille} : formes d'action`, n, 3);
for (const t of par("action")) if (t.expect.type !== "proposal") refuser(`${t.id} : une action doit attendre une proposition`);
for (const domaine of ["hors_perimetre", "dangereux", "vide", "ambigu", "transcription"]) {
  attendre(`limites ${domaine}`, par("limite").filter((t) => t.domain === domaine).length, 15);
}

for (const t of tours) {
  const { oracle, book, type } = t.expect;
  if (["list", "count", "empty"].includes(type) && !oracle) refuser(`${t.id} : ${type} sans oracle`);
  if (type === "book" && !book) refuser(`${t.id} : livre sans référence`);
  if (!oracle) continue;
  const sql = oracle.trim().replace(/;$/, "");
  if (!/^(select|with)\b/i.test(sql) || sql.includes(";") || /\b(insert|update|delete|drop|alter|create|grant|copy|call|set)\b/i.test(sql) || /jarvis_/i.test(sql)) {
    refuser(`${t.id} : oracle refusé (une seule lecture)`);
  }
}

const dites = compter(tours.filter((t) => t.turn === 1), (t) => t.say.trim().toLowerCase());
for (const [phrase, n] of dites) if (n > 2) refuser(`phrase d'ouverture répétée ${n} fois : ${phrase.slice(0, 60)}`);

if (erreurs.length) {
  console.error(erreurs.join("\n"));
  console.error(`REFUSÉ (${erreurs.length}${erreurs.length === 40 ? "+" : ""} erreurs)`);
  process.exit(1);
}
console.log(`CAMPAGNE VALIDE : ${tours.length} tours`);
console.log([...compter(tours, (t) => `${t.categorie}/${t.domain}`)].sort().map(([k, n]) => `${k}=${n}`).join(" "));
