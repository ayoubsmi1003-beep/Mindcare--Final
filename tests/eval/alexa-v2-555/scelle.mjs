// Partage de la campagne : environ 60 % « dev » (en clair, commité), 40 % « scellée » (AES-256-GCM, clé HORS dépôt).
// La partie scellée n'est jamais affichée : le lanceur la déchiffre en mémoire. Les empreintes de ses fragments de
// 6 mots permettent d'interdire ses phrases dans le code sans la lire.
//
//   node tests/eval/alexa-v2-555/scelle.mjs --sceller    (une seule fois ; efface le texte en clair)
//   node tests/eval/alexa-v2-555/scelle.mjs --verifier   (déchiffre et ne rend que des comptes)
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, "..", "..", "..");
const BROUILLON = path.join(RACINE, ".eval-out", "alexa-v2-555");
export const FICHIERS = {
  dev: path.join(ICI, "familles.dev.json"),
  scellees: path.join(ICI, "familles.scellees.enc"),
  fragments: path.join(ICI, "fragments-scelles.json"),
  anterieurs: path.join(ICI, "recouvrements-anterieurs.json"),
};
export const CLE = path.join(os.homedir(), ".mindcare", "eval555.key");
const MAGIE = Buffer.from("MC555v1\n");

// Même repli que le test « aucune phrase du banc dans le code ».
export const replier = (texte) => texte.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’]/gu, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
export const empreinte = (texte) => createHash("sha256").update(texte).digest("hex").slice(0, 16);
/** Fragments surveillés d'une phrase : tous ses groupes de 6 mots, ou la phrase entière si elle en a 4 ou 5. */
export function fragments(phrase) {
  const m = replier(phrase).split(" ");
  if (m.length < 4) return [];
  if (m.length < 6) return [m.join(" ")];
  return Array.from({ length: m.length - 5 }, (_, i) => m.slice(i, i + 6).join(" "));
}

export function sources(dossier) {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = path.join(dossier, nom);
    if (statSync(chemin).isDirectory()) return sources(chemin);
    return /\.(?:ts|tsx|mjs|json)$/u.test(nom) && !chemin.includes("alexa-c270") ? [chemin] : [];
  });
}

/** Chaque occurrence d'une phrase de la campagne dans le code ou les tests : « chemin | tour ou empreinte ». */
export function recouvrements(dev, empreintesScellees) {
  const phrasesDev = dev.map((t) => ({ id: t.id, dit: replier(t.say) })).filter((p) => p.dit.split(" ").length >= 4);
  const scellees = new Set(empreintesScellees);
  const trouves = new Set();
  for (const chemin of ["src", path.join("tests", "unit"), path.join("tests", "integration")].flatMap((d) => sources(path.join(RACINE, d)))) {
    const relatif = path.relative(RACINE, chemin).replaceAll("\\", "/");
    const texte = replier(readFileSync(chemin, "utf8"));
    const encadre = ` ${texte} `;
    for (const p of phrasesDev) if (encadre.includes(` ${p.dit} `)) trouves.add(`${relatif} | ${p.id}`);
    const mots = texte.split(" ");
    for (const n of [4, 5, 6]) {
      for (let i = 0; i + n <= mots.length; i++) {
        const h = empreinte(mots.slice(i, i + n).join(" "));
        if (scellees.has(h)) trouves.add(`${relatif} | ${h}`);
      }
    }
  }
  return [...trouves].sort();
}

const lireCle = (chemin = CLE) => Buffer.from(readFileSync(chemin, "utf8").trim(), "hex");

export function chiffrer(objet, cle = lireCle()) {
  const iv = randomBytes(12);
  const chiffreur = createCipheriv("aes-256-gcm", cle, iv);
  const corps = Buffer.concat([chiffreur.update(gzipSync(JSON.stringify(objet))), chiffreur.final()]);
  return Buffer.concat([MAGIE, iv, chiffreur.getAuthTag(), corps]);
}

export function dechiffrer(donnees, cle = lireCle()) {
  if (!donnees.subarray(0, MAGIE.length).equals(MAGIE)) throw new Error("fichier scellé inconnu");
  const debut = MAGIE.length;
  const dechiffreur = createDecipheriv("aes-256-gcm", cle, donnees.subarray(debut, debut + 12));
  dechiffreur.setAuthTag(donnees.subarray(debut + 12, debut + 28));
  return JSON.parse(gunzipSync(Buffer.concat([dechiffreur.update(donnees.subarray(debut + 28)), dechiffreur.final()])).toString("utf8"));
}

export const ouvrirScelle = (fichier = FICHIERS.scellees, cheminCle = CLE) => dechiffrer(readFileSync(fichier), lireCle(cheminCle));

/** Par famille ou conversation entière, strate par strate (catégorie et domaine), dans un ordre tiré par empreinte. */
export function partager(tours, part = 0.4) {
  const strates = new Map();
  for (const t of tours) {
    const strate = `${t.categorie}/${t.domain}`;
    const unite = t.conversation ?? t.family;
    if (!strates.has(strate)) strates.set(strate, new Map());
    if (!strates.get(strate).has(unite)) strates.get(strate).set(unite, []);
    strates.get(strate).get(unite).push(t);
  }
  const dev = [], scellees = [];
  for (const unites of strates.values()) {
    const total = [...unites.values()].reduce((n, u) => n + u.length, 0);
    let pris = 0;
    for (const [, membres] of [...unites].sort(([a], [b]) => empreinte(`555|${a}`).localeCompare(empreinte(`555|${b}`)))) {
      if (pris + membres.length <= Math.round(part * total)) { scellees.push(...membres); pris += membres.length; }
      else dev.push(...membres);
    }
  }
  return { dev, scellees };
}

function sceller() {
  const clair = path.join(BROUILLON, "familles.toutes.json");
  if (existsSync(FICHIERS.scellees)) throw new Error("déjà scellée");
  const tours = JSON.parse(readFileSync(clair, "utf8"));
  const { dev, scellees } = partager(tours);
  mkdirSync(path.dirname(CLE), { recursive: true });
  if (!existsSync(CLE)) writeFileSync(CLE, randomBytes(32).toString("hex"), { flag: "wx" });
  // Les générateurs de l'auteur contiennent toutes les phrases : ils vont dans le scellé avec la partie scellée.
  const generateurs = readdirSync(BROUILLON).filter((n) => n.endsWith(".mjs"));
  const contenu = { tours: scellees, generateurs: Object.fromEntries(generateurs.map((n) => [n, readFileSync(path.join(BROUILLON, n), "utf8")])) };
  writeFileSync(FICHIERS.scellees, chiffrer(contenu));
  if (ouvrirScelle().tours.length !== scellees.length) throw new Error("relecture du scellé impossible : rien n'est effacé");
  writeFileSync(FICHIERS.dev, `${JSON.stringify(dev, null, 1)}\n`);
  const empreintes = [...new Set(scellees.flatMap((t) => fragments(t.say)).map(empreinte))].sort();
  writeFileSync(FICHIERS.fragments, `${JSON.stringify(empreintes)}\n`);
  writeFileSync(FICHIERS.anterieurs, `${JSON.stringify(recouvrements(dev, empreintes), null, 1)}\n`);
  for (const nom of ["familles.toutes.json", "oracles.log", "essai.json", ...generateurs]) {
    const f = path.join(BROUILLON, nom);
    if (existsSync(f)) unlinkSync(f);
  }
  console.log(`dev : ${dev.length} tours, scellés : ${scellees.length} tours, ${empreintes.length} empreintes ; texte en clair effacé`);
  console.log(`CLÉ : ${CLE} (à sauvegarder : sans elle la partie scellée est perdue)`);
}

function verifier() {
  const { tours } = ouvrirScelle();
  const compte = (liste) => Object.entries(liste.reduce((m, t) => ({ ...m, [t.categorie]: (m[t.categorie] ?? 0) + 1 }), {})).map(([k, v]) => `${k}=${v}`).join(" ");
  console.log(`scellé : ${tours.length} tours (${compte(tours)}) ; dev : ${JSON.parse(readFileSync(FICHIERS.dev, "utf8")).length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--sceller")) sceller();
  else if (process.argv.includes("--verifier")) verifier();
  else console.log("--sceller ou --verifier");
}
