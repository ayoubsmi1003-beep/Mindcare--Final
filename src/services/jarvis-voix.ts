/**
 * La voix de Jarvis — V-JARVIS-CORE.
 *
 * Dictée : `MediaRecorder` presser-pour-parler → PCM16 → route locale
 * `jarvis-voice-in` (faster-whisper small int8). Lecture : bouton par bulle → API
 * locale `jarvis-voice-out` (Kokoro `ff_siwis`) → WAV en mémoire.
 *
 * ═══ FRONTIÈRES, ET ELLES NE BOUGENT PAS ═══
 * · Le transport passe PAR LE PORT (`invokeFunction`/`invokeFunctionStream`)
 *   — aucun fetch direct ici ; l'adaptateur porte l'exemption nommée.
 * · AUCUN AUDIO SUR DISQUE : ni cache, ni IndexedDB, ni fichier (contrôle 3 du
 *   préflight). Les blobs vivent en mémoire et sont révoqués à la fin.
 * · Les capacités se DÉCOUVRENT par les codes d'erreur de la passerelle :
 *   `configuration` = non activée pour ce déploiement (bouton inerte nommé),
 *   `frontiere` = navigateur sans API requise. L'interface ne devine jamais
 *   une capacité, elle la constate.
 */

import { encoderPCM16 } from "@/shared/jarvis/pcm";
import { reglerVolume } from "./lecture-auto";
import { fr } from "@/i18n/fr";

import { db } from "./db";
import { logFieldsFor, type AppError } from "./errors";
import { log } from "./log";
import { prendreMicro, type PriseMicro } from "./micro-partage";
import { err, ok, type Result } from "./result";
import { setPlaybackBusy } from "./voice-activity";

/** MIME acceptés des deux côtés (allowlist commune à la passerelle). */
const MIMES_DICTEE = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

export interface CapacitesVoix {
  /** MediaRecorder + getUserMedia disponibles dans CE navigateur. */
  readonly dicteePossible: boolean;
  readonly mimeDictée: string | null;
}

export function detecterCapacitesVoix(): CapacitesVoix {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return { dicteePossible: false, mimeDictée: null };
  }
  for (const mime of MIMES_DICTEE) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return { dicteePossible: true, mimeDictée: mime };
    }
  }
  // Un recorder existe mais aucun conteneur connu : on tentera le défaut du
  // navigateur — la passerelle validera le MIME réel, pas la promesse.
  return { dicteePossible: true, mimeDictée: null };
}

// ═══════════════════════════════════════════════════════════════════════════
// DICTÉE — presser-pour-parler
// ═══════════════════════════════════════════════════════════════════════════

interface DicteeEnCours {
  recorder: MediaRecorder;
  prise: PriseMicro;
  fragments: Blob[];
  /** Horodatage de départ — sert la seule métrique de durée, jamais l'audio. */
  debut: number;
  runId: string;
}

let dictee: DicteeEnCours | null = null;
let jetonDictee = 0;
let controleTranscription: AbortController | null = null;
let generationLecture = 0;
let referenceAudio: { samples: Float32Array; taux: number } | null = null;
let controleLecture: AbortController | null = null;

/**
 * LE JETON DE PROPRIÉTÉ DE L'ENREGISTREUR.
 *
 * Il change à chaque prise (`demarrerDictee`), à chaque arrêt qui prend
 * possession du recorder (`arreterEtTranscrire`) et à chaque abandon
 * (`annulerDictee`). Un appelant qui a capturé un jeton ne possède donc plus
 * rien dès qu'un autre chemin a touché l'enregistreur — c'est ce qui permet au
 * démontage d'un écran de ne pas annuler une capture du réveil.
 */
export function generationDictee(): number {
  return jetonDictee;
}

/** Un enregistreur de dictée (champ ou commande) est-il ouvert ? */
export function dicteeActive(): boolean {
  return dictee !== null;
}

/**
 * Démarre l'enregistrement. Le micro ne s'allume QUE sur un geste explicite ;
 * le flux caméra/micro est arrêté dès l'arrêt — jamais laissé ouvert derrière
 * un écran verrouillé.
 */
export async function demarrerDictee(): Promise<Result<true>> {
  if (dictee !== null) return err({ code: "conflit", message: fr.jarvis.voix.dejaEnCours });
  if (typeof MediaRecorder === "undefined") {
    return err({ code: "indisponible", message: fr.jarvis.voix.microIndisponible });
  }

  controleTranscription?.abort();
  const generation = ++jetonDictee;
  // ⚠️ LE MICRO VIENT DU COURTIER. Ouvrir un second `getUserMedia` pendant que
  // le détecteur de mot de réveil tient déjà le sien fait redemander la
  // permission sous Firefox et peut échouer sous Safari — au moment précis où
  // la praticienne vient de dire « Alexa » et attend d'être entendue.
  const acces = await prendreMicro();
  if (!acces.ok) return err(acces.error);
  const prise = acces.data;
  if (generation !== jetonDictee) { prise.rendre(); return err({ code: "indisponible", message: fr.jarvis.voix.indisponible }); }

  const capacites = detecterCapacitesVoix();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(
      prise.flux,
      capacites.mimeDictée === null ? undefined : { mimeType: capacites.mimeDictée },
    );
  } catch {
    // Conteneur refusé par CE navigateur : on rend le micro plutôt que de le
    // laisser ouvert derrière un enregistreur qui n'existe pas.
    prise.rendre();
    return err({ code: "indisponible", message: fr.jarvis.voix.microIndisponible });
  }
  const fragments: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) fragments.push(e.data);
  };
  recorder.start(250); // fragment toutes les 250 ms — stop net, pas de queue perdue

  dictee = { recorder, prise, fragments, debut: Date.now(), runId: crypto.randomUUID() };

  // ⚠️ DIAGNOSTIC : DES MÉTADONNÉES, JAMAIS UN ÉCHANTILLON.
  // Ce qui a manqué le 2026-08-27 n'était pas l'audio — c'était de savoir si
  // un octet partait seulement. Le conteneur réellement retenu par CE
  // navigateur est un repère de format, pas une donnée de patiente ; il change
  // d'un navigateur à l'autre et décide de l'extension envoyée au fournisseur.
  // `LogFields` reste FERMÉE : aucun champ nouveau, donc aucun canal nouveau.
  log.info("jarvis.voix.enregistrementDemarre", { context: recorder.mimeType || "inconnu" });
  return ok(true);
}

/** Arrête et transcrit. Résout le texte reconnu, ou une erreur nommée. */
export async function arreterEtTranscrire(): Promise<Result<string>> {
  const enCours = dictee;
  if (enCours === null) return err({ code: "regle-metier", message: fr.jarvis.voix.aucuneDictee });
  dictee = null;

  // ⚠️ PRENDRE POSSESSION PÉRIME LE JETON DE DÉMARRAGE. Un démontage qui a
  // capturé le jeton d'avant l'arrêt ne doit plus pouvoir annuler cette
  // transcription — et une continuation de `demarrerDictee` doit abandonner.
  const generation = ++jetonDictee;

  // ═══ LE CONTRAT DE FINALISATION ═══
  //
  // ⚠️ `stop()` NE SIGNIFIE PAS « LE BLOB EXISTE ». Le dernier `dataavailable`
  // est émis APRÈS l'appel, juste avant `onstop`. Assembler le blob sans
  // attendre `onstop` fait perdre le dernier fragment — donc la fin de la
  // phrase, systématiquement, et sans aucune erreur visible.
  const fini = new Promise<void>((resoudre) => {
    enCours.recorder.onstop = () => resoudre();
    // Un `onstop` qui n'arrive jamais laisserait cette promesse en suspens et
    // la machine à états bloquée en « traitement ». On borne l'attente.
    setTimeout(resoudre, 2_000);
  });
  try {
    enCours.recorder.stop();
  } catch {
    // Déjà arrêté : la promesse est résolue par le minuteur ci-dessus.
  }
  await fini;
  enCours.prise.rendre();

  if (enCours.fragments.length === 0) {
    return err({ code: "regle-metier", message: fr.jarvis.voix.aucuneDictee });
  }
  const blob = new Blob(enCours.fragments, { type: enCours.recorder.mimeType || "audio/webm" });

  // Octets, durée, conteneur — de quoi distinguer « le micro n'a rien capté »
  // de « le fournisseur a refusé un audio valide », qui étaient jusqu'ici le
  // même écran. Ni transcription, ni base64, ni échantillon.
  log.info("jarvis.voix.enregistrementClos", {
    count: blob.size,
    durationMs: Date.now() - enCours.debut,
    context: blob.type,
  });

  // Audio vide malgré des fragments : conteneur sans piste. On le CONSTATE
  // plutôt que de payer une transcription pour du néant.
  if (blob.size === 0) {
    return err({ code: "regle-metier", message: fr.jarvis.voix.aucuneDictee });
  }

  // Plafond aligné sur la passerelle (10 Mio APRÈS décodage) : on refuse plus
  // tôt avec un mot clair plutôt qu'un 413 opaque après coup.
  if (blob.size > 8_000_000) {
    return err({ code: "regle-metier", message: fr.jarvis.voix.tropLongue });
  }


  const controle = new AbortController(); controleTranscription = controle;
  let morceaux: string[];
  try {
    const contexte = new OfflineAudioContext(1, 1, 16000);
    const tampon = await contexte.decodeAudioData(await blob.arrayBuffer());
    const mono = tampon.getChannelData(0).slice();
    if (tampon.numberOfChannels > 1) { const droite = tampon.getChannelData(1); for (let i = 0; i < mono.length; i++) mono[i] = (mono[i]! + droite[i]!) / 2; }
    morceaux = decouperDictee(mono, tampon.sampleRate).map((partie) => {
      let binary = ""; for (const byte of encoderPCM16([partie], tampon.sampleRate)) binary += String.fromCharCode(byte);
      return btoa(binary);
    });
  } catch {
    return err({ code: "transcription", message: fr.jarvis.voix.indisponible });
  }
  // A note longer than Whisper's 30 s window is transcribed piece by piece, in order.
  const textes: string[] = [];
  let incompris: AppError | null = null;
  for (const pcmBase64 of morceaux) {
    if (controle.signal.aborted || generation !== jetonDictee) return err({ code: "indisponible", message: fr.jarvis.voix.indisponible });
    const utteranceId = crypto.randomUUID();
    const resultat = await db().invokeFunction<{ texte: string; runId: string; utteranceId: string }>("jarvis-voice-in", {
      pcmBase64, sampleRate: 16000, runId: enCours.runId, utteranceId, langue: "fr",
    }, controle.signal);
    if (controle.signal.aborted || generation !== jetonDictee) return err({ code: "indisponible", message: fr.jarvis.voix.indisponible });
    if (!resultat.ok) {
      // A silent or unintelligible piece (a pause) is skipped, never the whole note.
      if (resultat.error.code === "regle-metier") { incompris = resultat.error; continue; }
      log.warn("jarvis.voix.dictation", logFieldsFor(resultat.error));
      return err(resultat.error);
    }
    if (resultat.data.runId !== enCours.runId || resultat.data.utteranceId !== utteranceId) return err({ code: "transcription", message: fr.jarvis.voix.indisponible });
    if (resultat.data.texte.trim()) textes.push(resultat.data.texte.trim());
  }
  if (controleTranscription === controle) controleTranscription = null;
  if (textes.length === 0 && incompris !== null) return err(incompris);
  return ok(textes.join(" "));
}

/**
 * Whisper hears at most 30 s per request. A longer dictation is cut at the
 * quietest 100 ms between 20 and 28 s, so a cut falls between words.
 */
export function decouperDictee(samples: Float32Array, taux: number): Float32Array[] {
  const max = Math.floor(28 * taux), min = Math.floor(20 * taux), fenetre = Math.max(1, Math.floor(taux / 10));
  const parties: Float32Array[] = [];
  let debut = 0;
  while (samples.length - debut > max) {
    let coupe = debut + max, plusBas = Infinity;
    for (let o = debut + min; o + fenetre <= debut + max; o += fenetre) {
      let p = 0;
      for (let i = o; i < o + fenetre; i++) p += samples[i]! * samples[i]!;
      if (p < plusBas) { plusBas = p; coupe = o + Math.floor(fenetre / 2); }
    }
    parties.push(samples.subarray(debut, coupe));
    debut = coupe;
  }
  parties.push(samples.subarray(debut));
  // A sliver under 100 ms carries no word.
  return parties.filter((p) => p.length >= fenetre);
}

/**
 * Loads Whisper (and Kokoro) as soon as a dictation screen opens, so the first
 * note does not wait for a cold model load. Failures surface on the dictation itself.
 */
export function preparerTranscription(): void {
  void db().invokeFunction("jarvis-voice-session", { action: "prepare" }).catch(() => {});
}

/** Annule sans envoyer : le fragment jeté, le micro rendu. */
export function annulerDictee(): void {
  jetonDictee += 1; controleTranscription?.abort(); controleTranscription = null;
  const enCours = dictee;
  if (enCours === null) return;
  dictee = null;
  try {
    enCours.recorder.stop();
  } catch {
    // déjà arrêté
  }
  enCours.prise.rendre();
}

/**
 * Annule SEULEMENT si ce jeton est encore propriétaire.
 *
 * Un démontage ou un arrêt tardif ne doit pas fermer l'enregistreur qu'une
 * capture du réveil — ou une dictée plus récente — vient d'ouvrir. Le jeton
 * est la seule preuve de propriété ; `dicteeActive()` ne dit pas À QUI.
 */
export function annulerDicteeSi(gen: number): boolean {
  if (gen !== jetonDictee) return false;
  annulerDictee();
  return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// LECTURE — un bouton par bulle, un seul son à la fois
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Délai au-delà duquel une lecture qui n'a émis aucun son est déclarée en
 * échec. Assez large pour un décodage lent, assez court pour qu'un orbe ne
 * reste pas « en train de parler » devant une praticienne qui n'entend rien.
 */
const DELAI_PREMIER_SON_MS = 5_000;

let lectureEnCours: { audio: HTMLAudioElement; url: string; enveloppe?: Float32Array | undefined } | null = null;

/** RMS of each 20 ms block of a canonical PCM16 mono WAV: what the speaker is about to emit. */
export function enveloppeWav(tampon: ArrayBuffer): Float32Array | undefined {
  if (tampon.byteLength <= 44) return undefined;
  const vue = new DataView(tampon);
  const taux = vue.getUint32(24, true), bloc = Math.max(1, Math.round(taux / 50)), n = Math.floor((tampon.byteLength - 44) / 2);
  const sortie = new Float32Array(Math.ceil(n / bloc));
  for (let b = 0; b < sortie.length; b++) {
    let p = 0, k = 0;
    for (let i = b * bloc; i < Math.min(n, (b + 1) * bloc); i++, k++) { const v = vue.getInt16(44 + i * 2, true) / 32768; p += v * v; }
    sortie[b] = k ? Math.sqrt(p / k) : 0;
  }
  return sortie;
}

/**
 * The loudest block Alexa's speaker emitted over the last 300 ms (reverberation
 * and output latency included), at the real playback clock; `null` when
 * nothing plays. Lets the microphone tell the doctor's voice from Alexa's echo.
 */
export function enveloppeLecture(): number | null {
  const l = lectureEnCours;
  if (l === null || !enLecture || l.enveloppe === undefined || !Number.isFinite(l.audio.currentTime)) return null;
  const fin = Math.min(l.enveloppe.length - 1, Math.floor(l.audio.currentTime * 50) + 3);
  let max = 0;
  for (let b = Math.max(0, fin - 18); b <= fin; b++) max = Math.max(max, l.enveloppe[b] ?? 0);
  return max;
}

// ═══════════════════════════════════════════════════════════════════════════
// L'ÉTAT DE LECTURE — CE QUE LE NAVIGATEUR FAIT, PAS CE QU'ON LUI A DEMANDÉ
// ═══════════════════════════════════════════════════════════════════════════

/**
 * ⚠️ « JARVIS PARLE » EST UN FAIT OBSERVÉ, PAS UNE INTENTION.
 *
 * `await audio.play()` ne veut dire que « la requête a été acceptée ». Entre
 * cette acceptation et le premier échantillon audible, il y a le décodage, le
 * tampon, et la politique d'autoplay du navigateur — chacun capable d'échouer.
 * Annoncer la parole sur `play()` afficherait un orbe qui parle dans le silence.
 *
 * On ne publie donc `true` que sur `playing` (élément audio) ou `start`
 * (synthèse locale) : les deux seuls événements qui signifient qu'un son sort
 * réellement du haut-parleur.
 */
type AbonneLecture = (enLecture: boolean, source: SourceLecture | null) => void;
const abonnesLecture = new Set<AbonneLecture>();
let enLecture = false;
let sourceLecture: SourceLecture | null = null;

/**
 * QUI a parlé — et pourquoi cette distinction n'est pas cosmétique.
 *
 * `local` : Kokoro-82M, le seul synthétiseur actif. L'ancien chemin `cloud`
 * (ElevenLabs/Gemini) est retiré du produit.
 *
 * ⚠️ SANS CETTE DISTINCTION, UN DIAGNOSTIC FAUX DEVIENT INÉVITABLE. Mesuré le
 * 2026-08-30 : la passerelle vocale était injoignable depuis le navigateur
 * (`CORS_ORIGINS` jamais posée), mais les réponses NOMMANT une patiente
 * partaient en synthèse locale et sortaient normalement du haut-parleur. On en
 * a conclu « la sortie marche, l'entrée non », et on a cherché des heures du
 * côté de la transcription — alors que les DEUX directions étaient bloquées à
 * la même porte. Une lecture locale n'est pas une lecture cloud réussie : le
 * dire, c'est rendre la panne visible au lieu de la maquiller.
 */
export type SourceLecture = "cloud" | "local";

function publierLecture(valeur: boolean, source: SourceLecture | null = null): void {
  // Pas de doublon (`pause` suit `ended`), sauf si la SOURCE change : passer du
  // cloud au local sans le publier laisserait l'écran sur l'ancienne provenance.
  if (enLecture === valeur && sourceLecture === (valeur ? source : null)) {
    setPlaybackBusy(valeur);
    return;
  }
  enLecture = valeur;
  sourceLecture = valeur ? source : null;
  // La lecture est un fait observé, pas une intention : elle devient « busy »
  // au premier son et retombe à la fin, à l'arrêt ou sur erreur. Une capture
  // qui commence pendant ce temps est refusée par `lectureInterdite()`.
  setPlaybackBusy(valeur);
  for (const a of abonnesLecture) a(enLecture, sourceLecture);
}

export function abonnerLecture(abonne: AbonneLecture): () => void {
  abonnesLecture.add(abonne);
  abonne(enLecture, sourceLecture);
  return () => {
    abonnesLecture.delete(abonne);
  };
}

/**
 * Attend la FIN réelle d'une lecture (ou `timeoutMs`).
 *
 * `lireTexte` résout au PREMIER son, pas à la fin : c'est ce qu'il faut pour
 * afficher « Alexa parle » tôt, mais pas pour enchaîner deux réponses ni pour
 * ouvrir le micro d'une commande après l'accusé de réveil. Sans cette attente,
 * l'accusé serait enregistré, et deux réponses successives se couperaient.
 *
 * ⚠️ Appelée seulement APRÈS un `lireTexte` réussi, donc un `playing` a déjà
 * été publié. Si la lecture est déjà finie, `abonnerLecture` rappelle
 * immédiatement avec `false` et la promesse se résout tout de suite.
 */
export function attendreFinLecture(timeoutMs = 5_000): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    let unsubscribe: (() => void) | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const stop = abonnerLecture((active) => {
      if (!active) finish();
    });
    unsubscribe = stop;
    // La source peut déjà être silencieuse au moment de l'abonnement : le
    // rappel synchrone a résolu la promesse avant que `stop` soit connu.
    if (done) stop();
  });
}

/** Une lecture est-elle réellement en cours ? Un FAIT, pas une supposition. */
export function lectureActive(): boolean {
  return enLecture;
}

/** Par quelle voie sort le son EN CE MOMENT — `null` si rien ne sort. */
export function sourceLectureActive(): SourceLecture | null {
  return sourceLecture;
}

/** Stoppe toute lecture en cours et révoque le blob — avant d'en lancer une autre. */
export function arreterLecture(): void {
  referenceAudio = null;
  generationLecture += 1; controleLecture?.abort(); controleLecture = null;
  // La synthèse LOCALE aussi : « Stop » doit couper la voix quelle qu'en soit
  // la source. Une seule des deux coupées, et l'orbe afficherait « arrêté »
  // pendant que Jarvis continue de parler.
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  const enCours = lectureEnCours;
  if (enCours === null) {
    publierLecture(false);
    return;
  }
  lectureEnCours = null;
  // On détache les gestionnaires AVANT `pause()` : sinon `onpause` republierait
  // un état qu'on vient déjà de clore.
  enCours.audio.onplaying = null;
  enCours.audio.onended = null;
  enCours.audio.onerror = null;
  enCours.audio.onpause = null;
  enCours.audio.pause();
  URL.revokeObjectURL(enCours.url);
  publierLecture(false);
}

/**
 * Limite du routeur de synthèse, côté client et côté passerelle.
 */
const LIMITE_LECTURE = 2_000;

/**
 * Découpe une réponse longue aux frontières naturelles, sans jamais dépasser
 * la limite du synthétiseur.
 *
 * Une phrase se coupe après son point, un paragraphe après son saut de ligne,
 * puis au dernier espace. Un texte sans aucun séparateur est coupé dur : mieux
 * vaut une frontière imparfaite qu'une réponse muette.
 */
export function decouperTexteLecture(texte: string, limite = LIMITE_LECTURE): string[] {
  const plafond = Math.max(1, Math.floor(limite));
  let reste = texte.trim();
  const morceaux: string[] = [];
  while (reste.length > plafond) {
    const fenetre = reste.slice(0, plafond);
    let coupe = fenetre.lastIndexOf("\n");
    if (coupe < plafond / 2) {
      const phrase = Math.max(
        fenetre.lastIndexOf(". "),
        fenetre.lastIndexOf("! "),
        fenetre.lastIndexOf("? "),
        fenetre.lastIndexOf("؟ "),
        fenetre.lastIndexOf("。"),
      );
      if (phrase >= coupe) coupe = phrase + 1;
    }
    if (coupe < plafond / 2) {
      const espace = fenetre.lastIndexOf(" ");
      if (espace > coupe) coupe = espace;
    }
    if (coupe < 1) coupe = plafond;
    const morceau = reste.slice(0, coupe).trim();
    if (morceau !== "") morceaux.push(morceau);
    reste = reste.slice(coupe).trimStart();
  }
  if (reste !== "") morceaux.push(reste);
  return morceaux;
}

/**
 * Segments for sentence-level synthesis. A decimal dot belongs to its dosage:
 * split only at a line break or at punctuation followed by whitespace and the
 * next sentence's text. Fragments under 24 characters join the next one, so a
 * "Oui." does not cost a synthesis round trip of its own; every segment stays
 * under the synthesizer's cap.
 */
export function segmenterPhrases(texte: string, limite = LIMITE_LECTURE): string[] {
  const brutes = texte.split(/\r?\n|(?<=[.!?؟。])\s+(?=[\p{L}«\d])/u).map((s) => s.trim()).filter((s) => s !== "");
  const segments: string[] = [];
  let tampon = "";
  for (const phrase of brutes) {
    tampon = tampon === "" ? phrase : `${tampon} ${phrase}`;
    if (tampon.length >= 24) { segments.push(...decouperTexteLecture(tampon, limite)); tampon = ""; }
  }
  if (tampon !== "") segments.push(...decouperTexteLecture(tampon, limite));
  return segments;
}

/** A RIFF/WAVE body with at least one sample. Anything else is not audio. */
export function estWavValide(tampon: ArrayBuffer): boolean {
  if (tampon.byteLength <= 44) return false;
  const tete = new Uint8Array(tampon, 0, 12);
  const ascii = (debut: number) => String.fromCharCode(...tete.subarray(debut, debut + 4));
  return ascii(0) === "RIFF" && ascii(8) === "WAVE";
}

/** Kokoro synthesis of one segment, in RAM. Never rejects: failures are named. */
async function synthetiser(texte: string, signal: AbortSignal): Promise<Result<ArrayBuffer>> {
  try {
    const runId = crypto.randomUUID(), utteranceId = crypto.randomUUID();
    const flux = await db().invokeFunctionStream("jarvis-voice-out", { texte, runId, utteranceId }, signal);
    if (signal.aborted) return err(erreurLectureInterrompue());
    if (!flux.ok) return err(flux.error);
    const tampon = await new Response(flux.data).arrayBuffer();
    if (signal.aborted) return err(erreurLectureInterrompue());
    // ⚠️ UN FLUX VIDE N'EST PAS UNE LECTURE RÉUSSIE.
    if (!estWavValide(tampon)) return err({ code: "indisponible", message: fr.jarvis.voix.indisponible });
    return ok(tampon);
  } catch {
    return err(signal.aborted ? erreurLectureInterrompue() : { code: "indisponible", message: fr.jarvis.voix.indisponible });
  }
}

type FinSegment = "fini" | "interrompu" | "echec" | "bloque";

/**
 * Plays one synthesized segment to its END. "Alexa parle" is published on the
 * first real sound only, and stays published across segments (no flicker).
 */
function jouerSegment(tampon: ArrayBuffer, generation: number, controle: AbortController): Promise<FinSegment> {
  return new Promise((resolve) => {
    if (generation !== generationLecture || controle.signal.aborted) { resolve("interrompu"); return; }
    if (lectureEnCours !== null) URL.revokeObjectURL(lectureEnCours.url);
    const son = reglerVolume(tampon);
    const url = URL.createObjectURL(new Blob([son], { type: "audio/wav" }));
    const audio = new Audio(url);
    // The local worker normalizes its PCM and the volume setting is applied to it; keep the player at unity.
    audio.volume = 1;
    audio.muted = false;
    lectureEnCours = { audio, url, enveloppe: enveloppeWav(son) };
    let demarre = false;
    const fin = (valeur: FinSegment) => {
      clearTimeout(premierSon);
      audio.onplaying = audio.onended = audio.onerror = null;
      controle.signal.removeEventListener("abort", abandon);
      resolve(valeur);
    };
    const abandon = () => fin("interrompu");
    // A `playing` that never comes (no output device) must not hang the queue.
    const premierSon = setTimeout(() => { if (!demarre) fin("echec"); }, DELAI_PREMIER_SON_MS);
    controle.signal.addEventListener("abort", abandon, { once: true });
    audio.onplaying = () => {
      demarre = true;
      if (generation === generationLecture && !controle.signal.aborted) publierLecture(true, "local");
    };
    audio.onended = () => fin("fini");
    audio.onerror = () => fin("echec");
    audio.play().catch((cause: unknown) => {
      fin(cause instanceof DOMException && cause.name === "NotAllowedError" ? "bloque" : "echec");
    });
  });
}

/**
 * ═══ LA SEULE SORTIE VOCALE D'UNE RÉPONSE — tapée ou dite ═══
 *
 * Kokoro, phrase par phrase : la première phrase joue dès qu'elle est
 * synthétisée, la suivante se synthétise PENDANT qu'elle joue (une d'avance,
 * jamais plus), et l'ordre est strict. Une seule réponse à la fois : démarrer
 * une lecture coupe la précédente. `arreterLecture()` (bouton STOP) coupe le
 * son ET abandonne les synthèses en attente ; le texte affiché n'est jamais
 * touché. Résout à la FIN réelle de la dernière phrase.
 */
export async function lireReponse(texte: string, annulee?: () => boolean): Promise<Result<true>> {
  arreterLecture();
  const segments = segmenterPhrases(texte);
  if (segments.length === 0) return err({ code: "regle-metier", message: fr.jarvis.voix.indisponible });
  const generation = generationLecture;
  const controle = new AbortController();
  controleLecture = controle;
  const vivant = () => generation === generationLecture && !controle.signal.aborted && annulee?.() !== true;
  const interrompre = (): Result<true> => {
    // Une capture (ou un mute) a pris la main : on coupe le son en cours.
    if (generation === generationLecture) arreterLecture();
    return err(erreurLectureInterrompue());
  };
  let suivant: Promise<Result<ArrayBuffer>> | null = synthetiser(segments[0]!, controle.signal);
  for (let index = 0; index < segments.length; index += 1) {
    const tampon: Result<ArrayBuffer> = await suivant!;
    if (!vivant()) return interrompre();
    if (!tampon.ok) {
      arreterLecture();
      if (!estLectureInterrompue(tampon.error)) log.warn("jarvis.voix.lecture", logFieldsFor(tampon.error));
      return tampon;
    }
    suivant = index + 1 < segments.length ? synthetiser(segments[index + 1]!, controle.signal) : null;
    const fin = await jouerSegment(tampon.data, generation, controle);
    if (fin === "interrompu" || !vivant()) return interrompre();
    if (fin !== "fini") {
      arreterLecture();
      if (fin === "bloque") return err({ code: "interdit", message: fr.jarvis.voix.lectureBloquee });
      log.warn("jarvis.voix.jamaisDemarree", { code: "indisponible" });
      return err({ code: "indisponible", message: fr.jarvis.voix.indisponible });
    }
  }
  arreterLecture();
  return ok(true);
}

/**
 * The wake acknowledgement, synthesized ONCE by Kokoro and kept in RAM as a
 * validated WAV: on "Alexa" it plays at once, without a synthesis round trip.
 */
let accuseEnCache: { readonly texte: string; readonly tampon: ArrayBuffer } | null = null;

export async function prechargerAccuse(texte: string): Promise<boolean> {
  if (accuseEnCache?.texte === texte) return true;
  const synthese = await synthetiser(texte, AbortSignal.timeout(180_000));
  if (!synthese.ok) return false;
  accuseEnCache = { texte, tampon: synthese.data };
  return true;
}

export function accuseEnCachePret(texte: string): boolean {
  return accuseEnCache?.texte === texte;
}

/** Plays the cached acknowledgement; synthesizes it on the spot only if the cache is missing. */
export async function lireAccuse(texte: string, annulee?: () => boolean): Promise<Result<true>> {
  const cache = accuseEnCache;
  if (cache?.texte !== texte) return lireReponse(texte, annulee);
  arreterLecture();
  const generation = generationLecture;
  const controle = new AbortController();
  controleLecture = controle;
  const fin = await jouerSegment(cache.tampon.slice(0), generation, controle);
  if (generation === generationLecture) arreterLecture();
  if (fin === "fini") return ok(true);
  if (fin === "interrompu" || annulee?.() === true) return err(erreurLectureInterrompue());
  return err(fin === "bloque" ? { code: "interdit", message: fr.jarvis.voix.lectureBloquee } : { code: "indisponible", message: fr.jarvis.voix.indisponible });
}

/** Historical entry point (bubble replay, global reader): same single queue. */
export async function lireTexteLong(
  texte: string,
  porteUneIdentite = false,
  annulee?: () => boolean,
): Promise<Result<true>> {
  // TTS is local: a patient-named answer is spoken like any other.
  void porteUneIdentite;
  if (annulee?.() === true) return err(erreurLectureInterrompue());
  return lireReponse(texte, annulee);
}

/**
 * ═══ LA SYNTHÈSE LOCALE — ET POURQUOI ELLE N'EST PAS UN REPLI DE CONFORT ═══
 *
 * ⚠️ FUITE RÉELLE, CORRIGÉE ICI. Jusqu'à cette passe, `lireTexte` recevait le
 * texte DÉJÀ RÉHYDRATÉ — donc portant les vrais noms — et l'envoyait à
 * ElevenLabs. Le franchissement était journalisé sous `voix-sortie`, mais la
 * pseudonymisation, elle, n'intervenait nulle part sur ce chemin. Toute
 * l'architecture de jetons protégeait le modèle de raisonnement et laissait le
 * synthétiseur vocal recevoir « BELKACEM Nadia » en clair.
 *
 * La bascule est STRUCTURELLE, pas heuristique : on regarde si le texte porte
 * un `{{JETON}}` AVANT rendu. Une heuristique sur le contenu (« est-ce que ça
 * ressemble à un nom ? ») se tromperait en silence ; la présence d'un jeton est
 * un fait, pas une estimation.
 *
 * ⚠️ EN CAS DE DOUTE, LOCAL. La voix locale est moins belle. Une voix moins
 * belle est un inconvénient ; un nom de patiente chez un fournisseur tiers est
 * une infraction à la règle 1. Le sens du défaut n'est pas discutable.
 */
/**
 * Lit un texte à voix haute.
 *
 * `porteUneIdentite` est décidé par l'APPELANT, qui seul sait si le texte
 * provenait d'une réponse à jetons (voir `CarteIdentite.porteUneReference`).
 * Ce fichier ne devine pas : deviner ici serait remettre une décision de
 * frontière à une heuristique de chaîne de caractères.
 */
export async function lireTexte(
  texte: string,
  porteUneIdentite = false,
): Promise<Result<true>> {
  arreterLecture(); // un seul son à la fois — relire A remplace B, sans doublon
  // TTS is local now. A patient-named answer no longer crosses a provider
  // boundary, so it must be spoken like any other answer.
  void porteUneIdentite;

  // Plafond côté client, aligné sur la passerelle (2000 car.) : refus immédiat
  // lisible plutôt qu'un aller-retour voué à l'échec.
  if (texte.length > 2000) {
    return err({ code: "regle-metier", message: fr.jarvis.voix.texteTropLong });
  }
  if (texte.trim() === "") {
    return err({ code: "regle-metier", message: fr.jarvis.voix.indisponible });
  }


  const generation = generationLecture;
  const controle = new AbortController(); controleLecture = controle;
  const synthese = await synthetiser(texte, controle.signal);
  if (controle.signal.aborted || generation !== generationLecture) return err(erreurLectureInterrompue());
  if (!synthese.ok) return synthese;

  try {
    const tampon = reglerVolume(synthese.data);
    try {
      const contexte = new OfflineAudioContext(1, 1, 16000);
      const ref = await contexte.decodeAudioData(tampon.slice(0));
      if (generation !== generationLecture || controle.signal.aborted) return err(erreurLectureInterrompue());
      referenceAudio = { samples: ref.getChannelData(0), taux: ref.sampleRate };
    } catch { referenceAudio = null; }
    const url = URL.createObjectURL(new Blob([tampon], { type: "audio/wav" }));
    const audio = new Audio(url);
    // The local worker normalizes its PCM; keep the player at unity so a
    // previous muted element or inherited default cannot silence the reply.
    audio.volume = 1;
    audio.muted = false;
    lectureEnCours = { audio, url };

    // On attend le PREMIER SON, pas l'acceptation de la requête. Voir le
    // commentaire d'`abonnerLecture`.
    const demarre = new Promise<boolean>((resoudre) => {
      audio.onplaying = () => {
        if (generation !== generationLecture || controle.signal.aborted) { resoudre(false); return; }
        publierLecture(true, "local");
        resoudre(true);
      };
      audio.onerror = () => {
        // Une erreur de lecture après le premier son doit retomber « busy » ;
        // sinon une dictée resterait refusée par un fantôme sonore.
        if (generation === generationLecture) publierLecture(false);
        resoudre(false);
      };
      // Un `playing` qui n'arrive jamais — flux qui cale, périphérique de sortie
      // absent — laisserait cette promesse en suspens et la machine bloquée.
      setTimeout(() => resoudre(false), DELAI_PREMIER_SON_MS);
    });
    audio.onended = () => { if (generation === generationLecture) arreterLecture(); };
    audio.onpause = () => { if (generation === generationLecture) publierLecture(false); };

    await audio.play();
    if (!(await demarre) || generation !== generationLecture || controle.signal.aborted) {
      if (generation !== generationLecture || controle.signal.aborted) return err(erreurLectureInterrompue());
      arreterLecture();
      log.warn("jarvis.voix.jamaisDemarree", { code: "indisponible" });
      return err({ code: "indisponible", message: fr.jarvis.voix.indisponible });
    }
    return ok(true);
  } catch (cause) {
    if (generation !== generationLecture || controle.signal.aborted) return err(erreurLectureInterrompue());
    arreterLecture();
    // Autoplay bloqué sans geste utilisateur : erreur nommée, pas un aveu.
    if (cause instanceof DOMException && cause.name === "NotAllowedError") {
      return err({ code: "interdit", message: fr.jarvis.voix.lectureBloquee });
    }
    const echec = { code: "indisponible" as const, message: fr.jarvis.voix.indisponible };
    log.warn("jarvis.voix.lecture", logFieldsFor(echec));
    return err(echec);
  }
}

/**
 * Marque technique d'une lecture abandonnée : arrêt volontaire, nouvelle
 * lecture qui remplace la précédente, ou démontage du fil. Ce n'est pas une
 * panne de la voix — l'interface ne doit pas afficher « voix indisponible ».
 */
function erreurLectureInterrompue(): AppError {
  return {
    code: "indisponible",
    message: fr.jarvis.voix.indisponible,
    technical: "lecture-interrompue",
  };
}

export function estLectureInterrompue(error: AppError): boolean {
  return error.technical === "lecture-interrompue";
}

/** Known playback reference, aligned to the actual audio clock; missing reference fails closed. */
export function referencesLecture(longueur: number, taux: number): readonly Float32Array[] {
 const ref = referenceAudio, lecture = lectureEnCours;
 if (!ref || !lecture || !enLecture || longueur <= 0 || !Number.isFinite(lecture.audio.currentTime)) return [];
 return [0, 64, 128, 192, 256, 320].map((delai) => {
  const out = new Float32Array(longueur), fin = lecture.audio.currentTime - delai / 1000;
  for (let i = 0; i < longueur; i++) { const index = Math.floor((fin - (longueur - i) / taux) * ref.taux); out[i] = ref.samples[index] ?? 0; }
  return out;
 });
}
