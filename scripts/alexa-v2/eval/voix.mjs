// Voix de bout en bout sur le serveur EMPAQUETÉ : un faux micro dit des questions DEV (lues à l'exécution, jamais
// recopiées ici), le vrai écran écoute, répond et parle. Voix de synthèse : les chiffres sont optimistes face à une
// vraie voix. Reprenable (une ligne par question).
//
//   node --env-file=.env scripts/alexa-v2/eval/voix.mjs [--label baseline] [--n 40] [--dist <resources>] [--priority belownormal]
//   node scripts/alexa-v2/eval/voix.mjs --self-test
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FICHIERS } from "../../../tests/eval/alexa-v2-555/scelle.mjs";
import { centiles } from "../mesure-latence.mjs";
import { connecter, demarrerServeurPaquet, distParDefaut } from "../serveur-paquet.mjs";
import { plier } from "./score.mjs";

const RACINE = fileURLToPath(new URL("../../../", import.meta.url));
const DOSSIER = path.join(RACINE, ".eval-out", "alexa-v2-555", "voix");
const SEUIL_AUDIBLE = -45; // dBFS : en dessous, la réponse n'est pas entendue dans un cabinet

/** Taux d'erreur de mots : distance d'édition entre les deux phrases repliées, rapportée à la référence. */
export function tauxErreurMots(reference, entendu) {
  const r = plier(reference).split(" "), e = plier(entendu).split(" ").filter(Boolean);
  let ligne = Array.from({ length: e.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    let diagonale = ligne[0];
    ligne[0] = i;
    for (let j = 1; j <= e.length; j++) {
      const garde = ligne[j];
      ligne[j] = Math.min(ligne[j] + 1, ligne[j - 1] + 1, diagonale + (r[i - 1] === e[j - 1] ? 0 : 1));
      diagonale = garde;
    }
  }
  return ligne[e.length] / r.length;
}

const donnees = (wav) => {
  let i = 12;
  while (wav.toString("ascii", i, i + 4) !== "data") i += 8 + wav.readUInt32LE(i + 4);
  const n = Math.min(wav.readUInt32LE(i + 4), wav.length - i - 8) >> 1;
  return { frequence: wav.readUInt32LE(24), echantillons: Int16Array.from({ length: n }, (_, k) => wav.readInt16LE(i + 8 + 2 * k)) };
};

/** Niveau efficace de la parole (silences exclus), en dBFS. */
export function niveau(wav) {
  const parole = donnees(wav).echantillons.filter((v) => Math.abs(v) > 327);
  if (!parole.length) return -Infinity;
  return 20 * Math.log10(Math.sqrt(parole.reduce((s, v) => s + v * v, 0) / parole.length) / 32768);
}

/** La question synthétisée, à -24 dBFS, en 48 kHz, avec 1,5 s de silence avant et 5 s après (faux micro). */
export function wavDeMicro(wav) {
  const { frequence, echantillons } = donnees(wav);
  const gain = 10 ** ((-24 - niveau(wav)) / 20);
  const parole = new Int16Array(Math.floor((echantillons.length * 48_000) / frequence));
  for (let k = 0; k < parole.length; k++) {
    const x = (k * frequence) / 48_000, j = Math.floor(x), f = x - j;
    const v = (echantillons[j] * (1 - f) + (echantillons[j + 1] ?? echantillons[j]) * f) * gain;
    parole[k] = Math.max(-32_768, Math.min(32_767, Math.round(v)));
  }
  const tout = new Int16Array(72_000 + parole.length + 240_000);
  tout.set(parole, 72_000);
  const entete = Buffer.alloc(44);
  entete.write("RIFF", 0); entete.writeUInt32LE(36 + tout.length * 2, 4); entete.write("WAVE", 8); entete.write("fmt ", 12);
  entete.writeUInt32LE(16, 16); entete.writeUInt16LE(1, 20); entete.writeUInt16LE(1, 22); entete.writeUInt32LE(48_000, 24);
  entete.writeUInt32LE(96_000, 28); entete.writeUInt16LE(2, 32); entete.writeUInt16LE(16, 34); entete.write("data", 36); entete.writeUInt32LE(tout.length * 2, 40);
  return Buffer.concat([entete, Buffer.from(tout.buffer)]);
}

/** Tirage fixe de questions d'ouverture bien écrites (les formes « fautes » et « transcription » ne se prononcent pas),
 * sans écran de patient ou de consultation : le micro est essayé sur l'écran d'Alexa. */
export const tirer = (tours, n) => tours
  .filter((t) => t.turn === 1 && !["fautes", "transcription"].includes(t.form) && t.domain !== "transcription"
    && !t.appContext?.patientId && !t.appContext?.consultationId && !t.appContext?.documentId)
  .sort((a, b) => createHash("sha256").update(a.id).digest("hex").localeCompare(createHash("sha256").update(b.id).digest("hex")))
  .slice(0, n);

async function api(url, cookie, route, corps) {
  return await fetch(`${url}/api/jarvis/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(corps), signal: AbortSignal.timeout(600_000) });
}

/** Dans la page : chaque son RÉELLEMENT joué, avec son niveau (dBFS), son volume et l'horloge des traces de l'application. */
function ecouterLesSorties() {
  const contenus = new Map();
  const creer = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (objet) => { const u = creer(objet); if (objet.type === "audio/wav") contenus.set(u, objet.arrayBuffer()); return u; };
  window.__sons = [];
  const jouer = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(...args) {
    const element = this;
    element.addEventListener("playing", async () => {
      const son = { t: performance.now(), volume: element.volume, muet: element.muted, niveau: null };
      window.__sons.push(son);
      const octets = await contenus.get(element.src);
      if (!octets) return;
      const echantillons = new Int16Array(octets, 44, (octets.byteLength - 44) >> 1).filter((v) => Math.abs(v) > 327);
      son.niveau = echantillons.length ? 20 * Math.log10(Math.sqrt(echantillons.reduce((s, v) => s + v * v, 0) / echantillons.length) / 32768) : -120;
    }, { once: true });
    return jouer.apply(this, args);
  };
}

export const entendu = (son) => !son.muet && son.volume >= 0.5 && son.niveau !== null && son.niveau > SEUIL_AUDIBLE;

async function essayer(chromium, url, cookie, tour, fichier) {
  const navigateur = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${fichier}%noloop`, "--autoplay-policy=no-user-gesture-required"] });
  try {
    const contexte = await navigateur.newContext({ permissions: ["microphone"] });
    const [nom = "", ...valeur] = cookie.split("=");
    await contexte.addCookies([{ name: nom, value: valeur.join("="), url }]);
    const page = await contexte.newPage();
    await page.addInitScript(ecouterLesSorties);
    let texte = "", tourFini = 0;
    page.on("response", async (r) => {
      const route = new URL(r.url()).pathname;
      try {
        if (route === "/api/alexa/turn") { await r.finished(); tourFini = Date.now(); }
        else if (route.endsWith("jarvis-voice-in") && r.request().postDataJSON()?.action !== "partial") texte ||= (await r.json())?.data?.texte ?? "";
      } catch { /* page fermée avant la fin de la réponse */ }
    });
    await page.goto(`${url}/jarvis`, { timeout: 180_000 });
    await page.getByRole("button", { name: "Parler à Alexa" }).first().click({ timeout: 180_000 });
    const marques = () => page.evaluate(() => window.__mindcareVoiceTraces?.traces()[0]?.marques ?? {});
    const limite = Date.now() + 600_000;
    let m = {}, sons = [];
    // Fini au premier son joué après la parole ; sinon 90 s après la réponse du tour sans un son = rien d'audible.
    while (Date.now() < limite) {
      m = await marques();
      sons = await page.evaluate(() => window.__sons);
      if (m.finParole !== undefined && sons.some((s) => s.t > m.finParole && s.niveau !== null)) break;
      if (tourFini && Date.now() - tourFini > 90_000) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const apres = sons.filter((s) => m.finParole !== undefined && s.t > m.finParole);
    const audible = apres.find(entendu);
    const entre = (a, b) => (m[a] !== undefined && m[b] !== undefined ? Math.round(m[b] - m[a]) : null);
    return { id: tour.id, domaine: tour.domain, entendu: texte, wer: texte ? tauxErreurMots(tour.say, texte) : 1,
      transcriptionMs: entre("finParole", "final"), alexaMs: entre("tourEnvoye", "tourRecu"), premierSonMs: audible ? Math.round(audible.t - m.finParole) : null,
      niveauReponse: apres[0]?.niveau ?? null, sonMarque: m.lectureDebut !== undefined, audible: !!audible };
  } finally {
    await navigateur.close();
  }
}

export function resume(lignes) {
  const s = (v) => (v === null || v === undefined ? "–" : `${(v / 1000).toFixed(1)} s`);
  const etape = (nom, cle) => { const c = centiles(lignes.map((l) => l[cle])); return `| ${nom} | ${c.n} | ${s(c.p50)} | ${s(c.p95)} |`; };
  const moyenne = lignes.reduce((a, l) => a + l.wer, 0) / (lignes.length || 1);
  return [`| Measure | Result |`, `|---|---|`,
    `| Utterances | ${lignes.length} |`,
    `| Something transcribed | ${lignes.filter((l) => l.entendu).length} |`,
    `| Word error rate (mean) | ${(100 * moyenne).toFixed(1)} % |`,
    `| Exact sentences | ${lignes.filter((l) => l.wer === 0).length} |`,
    `| Answer heard (audible) | ${lignes.filter((l) => l.audible).length} |`,
    ``, `| Stage | n | P50 | P95 |`, `|---|---:|---:|---:|`,
    etape("end of speech → final text", "transcriptionMs"), etape("question sent → answer received", "alexaMs"),
    etape("end of speech → first sound", "premierSonMs")].join("\n");
}

function selfTest() {
  assert.equal(tauxErreurMots("un deux trois quatre", "Un, deux trois quatre !"), 0);
  assert.equal(tauxErreurMots("un deux trois quatre", "un deux quatre"), 0.25);
  assert.equal(tauxErreurMots("un deux", ""), 1);
  const micro = wavDeMicro(Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\xc0\x5d\0\0\x80\xbb\0\0\x02\0\x10\0data\x04\0\0\0", "latin1"),
    Buffer.from(Int16Array.from([8000, -8000]).buffer)]));
  assert.equal(micro.readUInt32LE(24), 48_000);
  assert.ok(Math.abs(niveau(micro) + 24) < 3, String(niveau(micro)));
  assert.equal(entendu({ volume: 1, muet: false, niveau: -20 }), true);
  assert.equal(entendu({ volume: 1, muet: false, niveau: -60 }) || entendu({ volume: 0, muet: false, niveau: -20 }) || entendu({ volume: 1, muet: true, niveau: -20 }), false);
  assert.equal(tirer([{ id: "a", turn: 2, form: "formel" }, { id: "b", turn: 1, form: "fautes" }, { id: "c", turn: 1, form: "formel", domain: "patients" }], 5).length, 1);
  console.log("self-test OK");
}

async function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const label = option("--label", "baseline");
  const sortie = path.join(DOSSIER, `voix-${label}.jsonl`);
  mkdirSync(path.join(DOSSIER, "wav"), { recursive: true });
  const lire = () => (existsSync(sortie) ? readFileSync(sortie, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const faits = new Set(lire().map((l) => l.id));
  const restant = tirer(JSON.parse(readFileSync(FICHIERS.dev, "utf8")), Number(option("--n", "40"))).filter((t) => !faits.has(t.id));
  if (restant.length) {
    const { chromium } = await import("@playwright/test");
    const serveur = await demarrerServeurPaquet({ dist: path.resolve(option("--dist", distParDefaut("v1"))), port: 3150, priority: option("--priority", "belownormal") });
    try {
      const cookie = await connecter(serveur.url);
      await (await api(serveur.url, cookie, "jarvis-voice-session", { action: "prepare" })).arrayBuffer();
      for (const [i, tour] of restant.entries()) {
        const fichier = path.join(DOSSIER, "wav", `${tour.id}.wav`);
        let ligne;
        try {
          if (!existsSync(fichier)) {
            const dit = await api(serveur.url, cookie, "jarvis-voice-out", { texte: tour.say, runId: randomUUID(), utteranceId: randomUUID() });
            if (!dit.headers.get("content-type")?.startsWith("audio/")) throw new Error("synthese");
            writeFileSync(fichier, wavDeMicro(Buffer.from(await dit.arrayBuffer())));
          }
          ligne = await essayer(chromium, serveur.url, cookie, tour, fichier);
        } catch (erreur) {
          // Un essai raté par le banc n'est pas noté : relancer le reprendra.
          console.log(`${i + 1}/${restant.length} ${tour.id} ÉCHEC DU BANC : ${String(erreur.message).split("\n")[0].slice(0, 120)}`);
          continue;
        }
        appendFileSync(sortie, `${JSON.stringify(ligne)}\n`);
        console.log(`${i + 1}/${restant.length} ${tour.id} wer=${ligne.wer.toFixed(2)} son=${ligne.premierSonMs ?? "-"} audible=${ligne.audible}`);
      }
    } finally {
      serveur.arreter();
    }
  }
  console.log(resume(lire()));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main(process.argv.slice(2)).catch((erreur) => { console.error(`ÉCHEC — ${erreur.message}`); process.exit(1); });
}
