// Lanceur de la campagne « 555 » : chaque tour part à /api/alexa/turn avec son écran, les conversations dans l'ordre.
// Une ligne par tour sous .eval-out/alexa-v2-555/ ; la vérité SQL est relevée juste avant le tour.
// La partie scellée est déchiffrée en mémoire et ses lignes restent chiffrées sur le disque (id en clair, pour reprendre).
//
//   node --env-file=.env scripts/alexa-v2/eval/run.mjs --set dev|sealed [--engine v1|v2] [--label <nom>] [--limit N]
//        [--resume] [--ids a,b] [--target harness|dev] [--url http://127.0.0.1:3110] [--dist <resources>] [--db mindcare_eval]
//        [--priority belownormal|normal] [--port 3140] [--fichier tests/eval/alexa-v2-docteur/questions.json]
//   node scripts/alexa-v2/eval/run.mjs --self-test
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { executerOracles } from "../../../tests/eval/alexa-v2-555/oracles.mjs";
import { chiffrer, dechiffrer, FICHIERS, ouvrirScelle } from "../../../tests/eval/alexa-v2-555/scelle.mjs";
import { connecter, demarrerServeurPaquet, distParDefaut, envoyerTour, modeleRequisV2, nouvelleConversation, variablesModele } from "../serveur-paquet.mjs";

const SORTIE = fileURLToPath(new URL("../../../.eval-out/alexa-v2-555/", import.meta.url));
export const fichierResultats = (label, set) => path.join(SORTIE, `resultats-${label}-${set}.jsonl`);

/** Une unité = une conversation entière (dans l'ordre de ses tours) ou une question seule. */
export function unites(tours) {
  const parCle = new Map();
  for (const t of tours) {
    const cle = t.conversation ?? t.id;
    if (!parCle.has(cle)) parCle.set(cle, []);
    parCle.get(cle).push(t);
  }
  return [...parCle.values()].map((u) => u.sort((a, b) => a.turn - b.turn));
}

/** Une conversation interrompue est rejouée en entier : ses derniers tours dépendent des premiers. */
export const aJouer = (tours, faits) => unites(tours).filter((u) => u.some((t) => !faits.has(t.id)));

export const ecrireLigne = (ligne, set, cle) =>
  `${JSON.stringify(set === "sealed" ? { id: ligne.id, chiffre: chiffrer(ligne, cle).toString("base64") } : ligne)}\n`;

/** id → dernière ligne écrite pour ce tour. Une ligne coupée par un arrêt brutal est ignorée (le tour sera rejoué). */
export function lireResultats(fichier, cle) {
  const lignes = new Map();
  if (!existsSync(fichier)) return lignes;
  for (const texte of readFileSync(fichier, "utf8").split("\n")) {
    let ligne;
    try { ligne = JSON.parse(texte); } catch { continue; }
    lignes.set(ligne.id, ligne.chiffre ? dechiffrer(Buffer.from(ligne.chiffre, "base64"), cle) : ligne);
  }
  return lignes;
}

export function resumeReponse(reponse) {
  const phrases = reponse.evenements.filter((e) => e.type === "sentence");
  return {
    statut: reponse.statut, ms: reponse.ms, ...(reponse.delai ? { delai: true } : {}), ...(reponse.corps ? { corps: reponse.corps } : {}),
    premierePhraseMs: phrases[0]?.ms ?? null, reponse: phrases.map((e) => e.text).join("\n"),
    propositions: reponse.evenements.filter((e) => e.type === "proposal"),
    fin: reponse.evenements.find((e) => e.type === "done") ?? null, evenements: reponse.evenements,
  };
}

function selfTest() {
  const tours = [{ id: "a", conversation: null, turn: 1 }, { id: "c2", conversation: "c", turn: 2 }, { id: "c1", conversation: "c", turn: 1 }];
  assert.deepEqual(unites(tours).map((u) => u.map((t) => t.id)), [["a"], ["c1", "c2"]]);
  assert.deepEqual(aJouer(tours, new Map([["a", 1], ["c1", 1]])).map((u) => u.map((t) => t.id)), [["c1", "c2"]]);
  assert.equal(aJouer(tours, new Map([["a", 1], ["c1", 1], ["c2", 1]])).length, 0);
  const cle = randomBytes(32);
  const chiffree = ecrireLigne({ id: "x", reponse: "texte secret é" }, "sealed", cle);
  assert.ok(!chiffree.includes("secret"));
  assert.equal(dechiffrer(Buffer.from(JSON.parse(chiffree).chiffre, "base64"), cle).reponse, "texte secret é");
  assert.ok(ecrireLigne({ id: "x", reponse: "clair" }, "dev").includes("clair"));
  assert.equal(resumeReponse({ statut: 200, ms: 5, evenements: [{ type: "sentence", text: "Un.", ms: 3 }, { type: "done", ms: 4 }] }).premierePhraseMs, 3);
  console.log("self-test OK");
}

async function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const set = option("--set", "dev"), moteur = option("--engine", "v1"), cible = option("--target", "harness");
  const db = option("--db", "mindcare_eval"), priority = option("--priority", "belownormal"), limite = Number(option("--limit", "0"));
  const label = option("--label", moteur);
  if (!["dev", "sealed"].includes(set) || !["v1", "v2"].includes(moteur) || !["harness", "dev"].includes(cible) || !/^[a-z0-9-]+$/.test(label)) {
    throw new Error("--set dev|sealed, --engine v1|v2, --target harness|dev, --label en minuscules");
  }
  const urlDev = option("--url", "");
  // Le serveur de développement du port 3000 lit la base de référence : la campagne y écrirait des conversations.
  if (cible === "dev" && (!/^http:\/\/127\.0\.0\.1:\d+$/.test(urlDev) || urlDev.endsWith(":3000"))) {
    throw new Error("--target dev : --url http://127.0.0.1:<port> d'un serveur lancé sur le clone (jamais le port 3000)");
  }
  // --diag <fichier> : expériences de substitution (jamais un PASS). Par cas : { plan?, text?, appContext? }. Le plan est transmis au serveur par ALEXA_DIAG (clé = texte envoyé).
  const diag = option("--diag", "") ? JSON.parse(readFileSync(option("--diag", ""), "utf8")) : {};
  // --fichier : an open question file of its own (the « docteur » set), run like dev.
  const tous = set === "sealed" ? ouvrirScelle().tours : JSON.parse(readFileSync(option("--fichier", FICHIERS.dev), "utf8"));
  // --ids : la conversation entière de chaque tour demandé, sinon le suivi n'aurait pas son début.
  const choisis = new Set(option("--ids", "").split(",").filter(Boolean));
  const retenus = choisis.size ? unites(tous).filter((u) => u.some((x) => choisis.has(x.id))).flat() : tous;
  const tours = limite > 0 ? retenus.slice(0, limite) : retenus;
  const fichier = fichierResultats(label, set);
  if (existsSync(fichier) && !args.includes("--resume")) throw new Error(`${path.basename(fichier)} existe déjà : --resume, ou un autre --label`);
  const faits = lireResultats(fichier);
  const restant = aJouer(tours, faits);
  const total = restant.reduce((n, u) => n + u.length, 0);
  console.log(`${set} : ${tours.length} tours, ${faits.size} déjà faits, ${total} à envoyer → ${path.basename(fichier)}`);
  if (!total) return;
  mkdirSync(SORTIE, { recursive: true });

  const dist = path.resolve(option("--dist", distParDefaut("v1")));
  // Without its model the v2 engine still answers, but every unsure turn becomes a question: such a run measures nothing.
  const fichierModeleV2 = modeleRequisV2(option("--model-id", ""));
  if (cible === "harness" && moteur === "v2" && !existsSync(path.join(dist, "alexa", "local-model", fichierModeleV2))) {
    throw new Error(`copie de test sans le modèle de la v2 (alexa/local-model/${fichierModeleV2})`);
  }
  const fichierDiag = path.join(SORTIE, `diag-${label}.json`);
  if (Object.keys(diag).length) {
    const parTexte = {};
    for (const t of tours) if (diag[t.id]?.plan) parTexte[diag[t.id].text ?? t.say] = diag[t.id].plan;
    writeFileSync(fichierDiag, JSON.stringify(parTexte));
  }
  let serveur = null, url = urlDev, cookie = "";
  const demarrer = async () => {
    if (cible === "harness") {
      serveur = await demarrerServeurPaquet({ dist, db, priority, port: Number(option("--port", "3140")), variables: { ALEXA_ENGINE: moteur, ALEXA_TRACE: "1", ...variablesModele(option("--model-id", "")), ...(Object.keys(diag).length ? { ALEXA_DIAG: fichierDiag } : {}), ...(option("--meaning", "") ? { ALEXA_MEANING: option("--meaning", "") } : {}) } });
      url = serveur.url;
    }
    // La connexion pose un mot de passe neuf sur le CLONE : un serveur branché ailleurs la refuse.
    cookie = await connecter(url, db);
  };
  const vivant = async () => {
    try { return (await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(30_000) })).ok; } catch { return false; }
  };

  await demarrer();
  let n = 0;
  try {
    for (const unite of restant) {
      let conversationId = null;
      for (const t of unite) {
        const instant = new Date().toISOString();
        let verite = null, resultat;
        // L'erreur de psql peut recopier la requête d'un tour scellé : jamais affichée.
        try { if (t.expect.oracle) verite = executerOracles([t], { base: db, instant, limite: 5000 }).resultats[t.id]; } catch { verite = { erreur: "relevé impossible" }; }
        try {
          conversationId ??= await nouvelleConversation(url, cookie);
          const envoyer = () => envoyerTour(url, cookie, { text: diag[t.id]?.text ?? t.say, conversationId, appContext: { ...t.appContext, ...(diag[t.id]?.appContext ?? {}) },
            // The server owns the turn limit (1 h for v2): a slow answer is measured, not cut. shortcut: heartbeat liveness comes with WP-H3.
            delaiMs: 3_660_000 });
          let reponse = await envoyer();
          if (reponse.statut === 401) { cookie = await connecter(url, db); reponse = await envoyer(); }
          resultat = resumeReponse(reponse);
        } catch (erreur) {
          // Le code seul : un message d'erreur pourrait recopier la question scellée.
          resultat = { statut: 0, erreur: String(erreur.cause?.code ?? erreur.code ?? erreur.name), reponse: "", propositions: [], fin: null, evenements: [] };
        }
        appendFileSync(fichier, ecrireLigne({ id: t.id, set, moteur, base: db, dist: path.basename(path.dirname(dist)), cible, priority, instant, conversationId,
          appContext: t.appContext, verite, ...(diag[t.id] ? { diagnostic: Object.keys(diag[t.id]) } : {}), ...resultat }, set));
        console.log(`${++n}/${total} ${t.id} ${resultat.erreur ?? resultat.statut} ${resultat.delai ? "DÉLAI " : ""}${((resultat.ms ?? 0) / 1000).toFixed(1)} s`);
        if (resultat.erreur && !(await vivant())) {
          if (cible !== "harness") throw new Error("le serveur ne répond plus : le relancer puis --resume");
          console.log("serveur arrêté : redémarrage");
          serveur.arreter();
          await demarrer();
        }
      }
    }
  } finally {
    serveur?.arreter();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main(process.argv.slice(2)).catch((erreur) => { console.error(`ÉCHEC — ${erreur.message}`); process.exit(1); });
}
