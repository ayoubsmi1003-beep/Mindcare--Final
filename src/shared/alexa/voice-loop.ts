import { reponseInachevee } from "./parole";
import type { AlexaNavigation, AlexaSource } from "./turn";
import type { MarqueVoix } from "./voice-trace";

export interface TrameVoix { readonly samples: Float32Array; readonly sampleRate: number }
export interface ResultatTourVoix { readonly texte: string; readonly sources?: readonly AlexaSource[]; readonly patientId?: string | null; readonly persiste?: boolean; readonly navigation?: AlexaNavigation; readonly speechAllowed?:boolean; readonly speechLimited?: true; readonly status?: string; readonly parole?: string; readonly porteIdentite?: boolean; readonly parts?: readonly { readonly status: string }[]; /** Dit après la réponse : la carte à confirmer, lue à voix haute. */ readonly apres?: string; /** Appelé seulement si `apres` a été lu jusqu'au bout. */ readonly apresLu?: () => void }
export interface TourVoix extends Omit<ResultatTourVoix, "texte"> { readonly id: string; readonly texte: string; readonly reponse?: string; readonly error?: "capture" | "stt" | "turn" | "tts" | "interrompu" }
/**
 * `voixDetectee`: the doctor is speaking, live partials are shown.
 * `transcription`: she stopped, Whisper writes the final text.
 */
export type PhaseVoixLocale = "desactive" | "reveille" | "ecoute" | "voixDetectee" | "transcription" | "traitement" | "parole" | "erreur";
export interface PortsVoixLocale {
  ouvrir: (recevoir: (frame: TrameVoix) => void) => Promise<() => void>;
  transcrire: (samples: Float32Array, rate: number, signal: AbortSignal) => Promise<string|{texte:string;utteranceId:string}>;
  repondre: (text: string, signal: AbortSignal, sentence: (text: string) => void,clientTurnId:string) => Promise<ResultatTourVoix>;
  lire: (text: string, signal: AbortSignal, playing: () => void) => Promise<void>;
  couper: () => void;
  phase: (state: PhaseVoixLocale, error?: "capture" | "stt" | "turn" | "tts" | "incompris") => void;
  tour: (turn: TourVoix) => void;
  navigate?: (target: AlexaNavigation) => void;
  speechLimitNotice?: (utterance: string) => string;
  /** Dite après une réponse incomplète. */
  noticePartielle?: () => string;
  /** Affiché, et dit une fois, quand l'énoncé ne donne aucun texte : jamais de silence sans explication. */
  noticeIncompris?: () => string;
  /** Dite quand la praticienne clôt la conversation (« merci », « au revoir ») ; la boucle repasse alors en veille. */
  noticeAuRevoir?: () => string;
  /** Said every 20 s while a long turn has not spoken yet (owner Q8: she may think long, but not in silence). */
  noticePatience?: () => string;
  /** Une consultation est ouverte : chaque demande exige « Alexa », la conversation ne reste jamais ouverte. */
  consultation?: () => boolean;
  /** « oui » ou « non » : rend ce qu'Alexa répond si une carte est ouverte, `null` sinon. */
  decisionCarte?: (decision: "oui" | "non") => Promise<string | null>;
  /** Said instead of an answer that may not be read aloud, so a partial or failed turn is never silent. */
  speechWithheldNotice?: (utterance: string) => string;
  /** Streaming recognizer for the live transcript. `reset` opens a new utterance. Display only: Whisper writes the final text. */
  partiel?: (samples: Float32Array, rate: number, reset: boolean, signal: AbortSignal) => Promise<string>;
  /** The live transcript while she speaks; `null` once the final text replaces it or the utterance is dropped. */
  apercu?: (texte: string | null) => void;
  /** The wake acknowledgement ("Oui Docteur, je vous écoute."), from cache. Same contract as `lire`. */
  accuse?: (signal: AbortSignal, playing: () => void) => Promise<void>;
  /** Loudness of what Alexa's speaker emits right now (RMS envelope), `null` when silent/unknown: tells her echo from the doctor. */
  echoReference?: () => number | null;
  /** Timing marks only (voice-trace): never text. */
  trace?: (marque: MarqueVoix) => void;
}

/** An open conversation, however it was opened, waits this long for her next words before returning to standby. */
export const CONVERSATION_SILENCE_MS = 10_000; // owner 2026-12-05: 10 s of follow-up without the wake word

const plier = (texte: string): string => texte.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’]/gu, "'")
  .replace(/[^a-z']+/gu, " ").trim();
/** L'énoncé ENTIER est une clôture : « merci » suivi d'une demande n'en est pas une. */
export function estAuRevoir(texte: string): boolean {
  return /^(?:(?:alexa|ok|okay|d'accord|parfait|tres bien|super|c'est bon) )*(?:merci(?: beaucoup| bien| infiniment| a toi| a vous)?|au revoir|a plus tard|bonne journee|c'est bon|c'est tout|ca ira|ca sera tout|stop)(?: (?:alexa|merci|au revoir|beaucoup|bonne journee|c'est tout))*$/u.test(plier(texte));
}
/** L'énoncé ENTIER est une décision sur une carte : « oui mais à 10 h » reste une demande. */
export function decisionDite(texte: string): "oui" | "non" | null {
  const dit = plier(texte).replace(/^alexa | alexa$/gu, "");
  if (/^(?:oui|oui oui|oui confirme|confirme|je confirme|oui vas y|vas y|oui c'est bon|d'accord confirme|oui je confirme)$/u.test(dit)) return "oui";
  if (/^(?:non|non non|non merci|annule|non annule|annuler|laisse tomber)$/u.test(dit)) return "non";
  return null;
}
/** « Non, je voulais dire … » : elle reprend des mots qu'Alexa vient de dire, ce n'est pas son écho. */
export function estCorrection(texte: string): boolean {
  return /^(?:alexa )?(?:non )?(?:non )?(?:je voulais dire|je veux dire|je disais|j'ai dit)\b/u.test(plier(texte)) || /^(?:alexa )?non (?:pas|plutot)\b/u.test(plier(texte));
}

/**
 * Self-echo guard: a "question" that mostly repeats what Alexa just said is her
 * own voice leaking from the speaker into the microphone, not the doctor.
 * Under three words it is never treated as echo ("Stop", "Merci", "Et les doses ?").
 */
export function ressembleEcho(transcript: string, spoken: string): boolean {
  const words = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/\p{L}{3,}/gu) ?? [];
  const heard = words(transcript);
  if (heard.length < 3) return false;
  const said = new Set(words(spoken));
  return heard.filter((w) => said.has(w)).length / heard.length >= 0.6;
}
/** `ports.lire` rejects with this message when playback was stopped on purpose (STOP, barge-in). */
const isCancelled = (cause: unknown) => cause instanceof Error && cause.message === "cancelled";

/** A decimal dot belongs to its dosage: split only at a line break or punctuation followed by whitespace and the next sentence's text. */
export function splitSentences(text: string): string[] {
  return text.split(/\r?\n|(?<=[.!?؟。])\s+(?=[\p{L}«])/u).map((s) => s.trim()).filter((s) => s !== "");
}

function concat(frames: readonly Float32Array[]): Float32Array {
  const merged = new Float32Array(frames.reduce((n, f) => n + f.length, 0)); let offset = 0;
  for (const frame of frames) { merged.set(frame, offset); offset += frame.length; }
  return merged;
}

/** Local VAD decisions have no tool authority. Only finalized STT enters the server turn. */
export function creerBoucleVoixLocale(ports: PortsVoixLocale) {
  let active = false, generation = 0, close: (() => void) | null = null;
  let control: AbortController | null = null, idle: ReturnType<typeof setTimeout> | undefined;
  let pendingTurn: { id: string; texte: string } | null = null;
  let incomprisDit = false;
  let frames: Float32Array[] = [], lead: Float32Array[] = [];
  // L'énoncé a commencé pendant qu'Alexa parlait : ce peut être son propre écho, il ne confirme jamais rien.
  let parDessus = false;
  let rate = 0, spoken = 0, silence = 0, duration = 0, onset = 0, speaking = false;
  // Live partials: in order, at most one request in flight, audio accumulated meanwhile (nothing skipped).
  // `closing`: the utterance just ended; its partials keep draining so her words
  // stay visible while Whisper writes the final text (seconds on a slow CPU).
  type Live = { pending: Float32Array[]; samples: number; inflight: boolean; first: boolean; failed: boolean; control: AbortController };
  let live: Live | null = null, closing: Live | null = null;
  const shown = (l: Live) => live === l || closing === l;
  const pump = (l: Live | null = live) => {
    if (!l || l.inflight || l.failed || !ports.partiel || l.samples === 0 || (live === l && l.samples < rate * 0.2)) return;
    let n = 0, take = 0;
    while (n < l.pending.length && (n === 0 || take + l.pending[n]!.length <= rate * 1.5)) take += l.pending[n++]!.length;
    const chunk = concat(l.pending.splice(0, n)); l.samples -= chunk.length;
    const reset = l.first; l.first = false; l.inflight = true;
    ports.partiel(chunk, rate, reset, l.control.signal)
      .then((texte) => { if (shown(l) && texte.trim()) { ports.trace?.("premierPartiel"); ports.apercu?.(texte.trim()); } })
      // Display aid only: a failed partial stops the live text for this utterance; the final text still comes from Whisper.
      .catch(() => { l.failed = true; })
      .finally(() => { l.inflight = false; if (shown(l)) pump(l); });
  };
  const endLive = () => { live?.control.abort(); live = null; };
  const endClosing = () => { closing?.control.abort(); closing = null; };
  const clearFrames = () => { endLive(); frames = []; lead = []; spoken = silence = duration = onset = 0; speaking = false; };
  const cut = () => {
    control?.abort(); control = null; ports.couper();
    if (pendingTurn) { const turn = pendingTurn; pendingTurn = null; ports.tour({ ...turn, error: "interrompu" }); }
  };
  const arreter = () => {
    active = false; generation++; clearTimeout(idle); cut(); endClosing(); close?.(); close = null;
    clearFrames(); rate = 0; incomprisDit = false; ports.phase("desactive");
  };
  const fail = (kind: "capture" | "stt" | "turn" | "tts") => {
    if (pendingTurn) { const turn = pendingTurn; pendingTurn = null; ports.tour({ ...turn, error: kind }); }
    arreter(); ports.phase("erreur", kind);
  };
  const alive = (epoch: number, c: AbortController) => active && generation === epoch && control === c && !c.signal.aborted;
  // Opened by the wake word: the cached acknowledgement answers first.
  let conversation = false;
  const touch = () => { clearTimeout(idle); idle = setTimeout(arreter, CONVERSATION_SILENCE_MS); };
  // Après un énoncé traité : on réécoute, sauf pendant une consultation où ses paroles au patient ne doivent pas partir.
  const reprendre = () => {
    if (ports.consultation?.()) { arreter(); return; }
    touch(); ports.trace?.("ecouteReprise"); ports.phase("ecoute");
  };
  // Barge-in gating: while Alexa's audio plays, the microphone also hears it.
  // `echo` follows the loudest residual heard so far; only speech well above it interrupts.
  let playing = false, playingMs = 0, echo = 0, spokenText = "", spokenAt = 0;
  const say = async (text: string, run: (playing: () => void) => Promise<void>, epoch: number, c: AbortController, announce = true) => {
    spokenText = text;
    try {
      await run(() => {
        if (!playing) { playing = true; playingMs = 0; echo = 0; if (announce) ports.trace?.("lectureDebut"); }
        if (announce && alive(epoch, c)) ports.phase("parole");
      });
    } finally { if (playing && announce) ports.trace?.("lectureFin"); playing = false; spokenAt = Date.now(); }
  };
  // A turn (faster-whisper small STT + local-model inference + Kokoro) can
  // outlast a short idle budget on the delivery PC. Suspend the idle timer for
  // the whole turn; re-arm only when back in ecoute. Otherwise arreter()
  // fires cut() mid-turn and the transcript dies as "interrompu".
  const suspend = () => { clearTimeout(idle); idle = undefined; };
  const finish = async (samples: Float32Array, sampleRate: number, pendantLecture = false) => {
    suspend(); cut(); const c = new AbortController(); control = c;
    // Measured on the 2-core delivery PC: the first turn after launch pays the
    // cold faster-whisper/Kokoro load (~40 s ready, ~10 s for the first
    // transcription), plus the local-model turn and synthesis. A 90 s deadline
    // aborts a cold first turn the worker would have completed; bound the
    // whole turn at 10 min instead.
    const epoch = generation, deadline = setTimeout(() => c.abort(), 3_600_000); // owner Q8: correctness over speed, one hour is only the safety net
    let stage: "stt" | "turn" | "tts" = "stt";
    try {
      ports.phase("transcription");
      let transcribed: Awaited<ReturnType<PortsVoixLocale["transcrire"]>>;
      try { transcribed = await ports.transcrire(samples, sampleRate, c.signal); ports.trace?.("final"); }
      finally { endClosing(); if (alive(epoch, c)) ports.apercu?.(null); }
      const texte=(typeof transcribed==="string"?transcribed:transcribed.texte).trim();
      if (!alive(epoch, c)) return;
      if (!texte) {
        // Toux, fragment, parole trop faible : toujours affiché, dit une seule fois par série (sinon un bruit la ferait parler en boucle).
        const notice = ports.noticeIncompris?.();
        ports.phase("ecoute", notice ? "incompris" : undefined);
        if (notice && !incomprisDit) {
          incomprisDit = true;
          try { await say(notice, (p) => ports.lire(notice, c.signal, p), epoch, c, false); }
          catch { /* l'annonce n'a pas pu être dite : le texte reste affiché, l'écoute continue */ }
          if (!alive(epoch, c)) return;
        }
        if (ports.consultation?.()) arreter(); else touch();
        return;
      }
      incomprisDit = false;
      // Alexa's own words came back through the microphone: drop them, keep listening.
      if (spokenText && Date.now() - spokenAt < 5_000 && !estCorrection(texte) && ressembleEcho(texte, spokenText)) { touch(); ports.phase("ecoute"); return; }
      const decision = ports.decisionCarte && !pendantLecture ? decisionDite(texte) : null;
      if (decision) {
        const reponse = await ports.decisionCarte!(decision);
        if (!alive(epoch, c)) return;
        if (reponse !== null) {
          try { await say(reponse, (p) => ports.lire(reponse, c.signal, p), epoch, c); }
          catch { /* le constat reste affiché */ }
          if (alive(epoch, c)) reprendre();
          return;
        }
      }
      if (ports.noticeAuRevoir && estAuRevoir(texte)) {
        const notice = ports.noticeAuRevoir();
        ports.tour({ id: typeof transcribed === "string" ? crypto.randomUUID() : transcribed.utteranceId, texte, reponse: notice, porteIdentite: false });
        try { await say(notice, (p) => ports.lire(notice, c.signal, p), epoch, c); }
        catch { /* la clôture reste affichée */ }
        if (alive(epoch, c)) arreter();
        return;
      }
      ports.phase("traitement");
      const id = typeof transcribed==="string"?crypto.randomUUID():transcribed.utteranceId; pendingTurn = { id, texte }; ports.tour({ id, texte }); stage = "turn";
      let audioError = false, speechLimited = false, spoken = false, queue = Promise.resolve();
      let dites = 0, retenues = 0, longueur = 0;
      // Chaque appel s'ajoute à la file : les phrases arrivées pendant la lecture suivent sans coupure.
      const speak = (text: string) => {
        // The speech queue (ports.lire) synthesizes sentence by sentence with
        // prefetch. Here only the bound is decided: text and source verification
        // continue when speech reaches it; never fail the clinical turn for it.
        const kept: string[] = [];
        for (const segment of splitSentences(text)) {
          if (retenues >= 32 || longueur + segment.length > 20_000 || segment.length > 2_000) { speechLimited = true; break; }
          kept.push(segment); retenues += 1; longueur += segment.length;
        }
        if (!kept.length || !alive(epoch, c)) return;
        spoken = true;
        queue = queue.then(async () => {
          if (audioError || !alive(epoch, c)) return;
          try { const all = kept.join(" "); await say(all, (p) => ports.lire(all, c.signal, p), epoch, c); }
          // STOP is not a voice failure: the turn ends normally, back to listening.
          catch (cause) { if (alive(epoch, c) && !isCancelled(cause)) audioError = true; }
        });
      };
      ports.trace?.("tourEnvoye");
      // Not on the consultation screen (a patient is present), and never once she has started answering.
      const patience = ports.noticePatience && !ports.consultation?.() ? setInterval(() => {
        if (dites || !alive(epoch, c)) return;
        const notice = ports.noticePatience!();
        queue = queue.then(() => say(notice, (p) => ports.lire(notice, c.signal, p), epoch, c, false)).catch(() => { /* a missed reassurance is not a voice failure */ });
      }, 20_000) : undefined;
      let result: Awaited<ReturnType<PortsVoixLocale["repondre"]>>;
      try { result = await ports.repondre(texte, c.signal, (phrase) => { if (alive(epoch, c)) { dites += 1; speak(phrase); } },id); }
      finally { clearInterval(patience); }
      ports.trace?.("tourRecu");
      if (!alive(epoch, c)) return;
      if (result.speechAllowed!==false) {
        if (!dites) speak(result.parole ?? result.texte);
        if (reponseInachevee(result.status, result.parts, result.sources) && ports.noticePartielle) speak(ports.noticePartielle());
      }
      if (result.apres) speak(result.apres);
      pendingTurn = null; ports.tour({ id, texte, reponse: result.texte,
        ...(result.sources !== undefined ? { sources: result.sources } : {}),
        ...(result.patientId !== undefined ? { patientId: result.patientId } : {}),
        ...(result.persiste !== undefined ? { persiste: result.persiste } : {}),
        speechAllowed:result.speechAllowed===true,
        ...(result.porteIdentite !== undefined ? { porteIdentite: result.porteIdentite } : {}),
        ...(speechLimited ? { speechLimited: true } : {}),
      });
      stage = "tts"; await queue;
      if (alive(epoch, c) && !audioError && !speechLimited && result.apres) result.apresLu?.();
      if (alive(epoch, c) && !audioError && result.speechAllowed === false && !spoken && ports.speechWithheldNotice) {
        try { const notice = ports.speechWithheldNotice(texte); await say(notice, (p) => ports.lire(notice, c.signal, p), epoch, c); }
        // A deliberate STOP is not a voice failure.
        catch (cause) { if (alive(epoch, c) && !isCancelled(cause)) { fail("tts"); return; } }
      }
      if (alive(epoch, c) && !audioError && speechLimited && ports.speechLimitNotice) {
        try { const notice = ports.speechLimitNotice(texte); await say(notice, (p) => ports.lire(notice, c.signal, p), epoch, c); }
        catch { audioError = true; }
      }
      if (alive(epoch, c)) {
        if (audioError) fail("tts");
        else { if (result.navigation) ports.navigate?.(result.navigation); if (alive(epoch, c)) reprendre(); }
      }
    } catch { if (alive(epoch, c)) fail(stage); }
    finally {
      clearTimeout(deadline);
      if (control === c) { control = null; if (active && c.signal.aborted) fail(stage); }
    }
  };
  const receive = (frame: TrameVoix) => {
    if (!active) return;
    const { samples, sampleRate } = frame;
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 96000 || !samples.length
      || samples.length > sampleRate / 10 || (rate !== 0 && rate !== sampleRate)) { fail("capture"); return; }
    rate = sampleRate; let power = 0;
    for (const sample of samples) { if (!Number.isFinite(sample)) { fail("capture"); return; } power += sample * sample; }
    const ms = samples.length * 1000 / sampleRate, rms = Math.sqrt(power / samples.length);
    let voiced = rms >= 0.02;
    if (!speaking && playing) {
      // Barge-in while Alexa speaks: the microphone also hears her.
      const ref = ports.echoReference?.() ?? null;
      if (ref !== null) {
        // We know what the speaker plays. `echo` is the speaker→microphone
        // gain: the peak mic/reference ratio over the first 300 ms of clearly
        // audible playback (no interruption meanwhile), then refined only by
        // frames that look like pure echo (within 1.5x of it): her quieter
        // syllables must never raise it — measured 2026-11-12, updating on every
        // non-voice frame drove the gain from 0.15 to 5 and she could not
        // interrupt. The predicted echo follows the reference, so a louder
        // syllable later is still recognized as Alexa's own.
        if (playingMs < 300) { if (ref > 0.03) { playingMs += ms; echo = Math.max(echo, rms / ref); } voiced = false; }
        else {
          voiced = rms >= Math.max(0.02, 3 * echo * ref);
          if (ref > 0.03 && rms / ref <= echo * 1.5) echo = Math.max(echo * 0.999, rms / ref);
        }
      } else {
        // No reference: learn the loudest echo from the first 300 ms of
        // AUDIBLE playback (leading silence teaches nothing), no interruption
        // meanwhile; then only speech above 2.5x that echo counts.
        if (playingMs < 300) { if (rms > 0.005) { playingMs += ms; echo = Math.max(echo, rms); } voiced = false; }
        else { voiced = rms >= Math.max(0.02, echo * 2.5); if (!voiced) echo = Math.max(echo * 0.995, rms); }
      }
    }
    if (!speaking) {
      lead.push(samples.slice()); if (lead.length > 10) lead.shift();
      // Over Alexa's voice, speech is judged frame by frame against her echo and
      // has short dips between syllables: a dip only slows the count down.
      onset = voiced ? onset + ms : playing ? Math.max(0, onset - ms / 2) : 0;
      if (onset < (playing ? 200 : 60)) return;
      // Synchronous cancellation happens at speech onset, before transcription or network work.
      parDessus = playing;
      cut(); touch(); speaking = true; frames = lead; lead = []; spoken = onset;
      duration = frames.reduce((n, f) => n + f.length * 1000 / sampleRate, 0); silence = 0;
      endClosing();
      live = { pending: frames.slice(), samples: frames.reduce((n, f) => n + f.length, 0), inflight: false, first: true, failed: false, control: new AbortController() };
      if (playing) ports.trace?.("stop");
      ports.trace?.("onset"); ports.phase("voixDetectee"); pump(); return;
    }
    frames.push(samples.slice()); duration += ms; spoken += voiced ? ms : 0; silence = voiced ? 0 : silence + ms;
    if (live) { live.pending.push(frames[frames.length - 1]!); live.samples += samples.length; pump(); }
    // A long dictation is finalized at 20 s, never thrown away.
    if (silence < 700 && duration <= 20_000) return;
    const accepted = spoken >= 240;
    const utterance = frames;
    if (accepted) { endClosing(); closing = live; live = null; pump(closing); }
    clearFrames();
    if (!accepted) { ports.apercu?.(null); ports.phase("ecoute"); return; }
    ports.trace?.("finParole");
    void finish(concat(utterance), sampleRate, parDessus);
  };
  return {
    /**
     * `conversation`: opened by the wake word. The microphone opens first, the
     * cached acknowledgement plays (the doctor may talk over it), then the
     * conversation listens and closes itself after a quiet follow-up window.
     */
    demarrer: async (options?: { readonly conversation?: boolean }) => {
      if (active) return;
      active = true; conversation = options?.conversation === true; const epoch = ++generation; ports.phase("reveille");
      try {
        const release = await ports.ouvrir(receive);
        if (!active || generation !== epoch) { release(); return; }
        close = release;
      } catch { if (active && generation === epoch) fail("capture"); return; }
      if (conversation && ports.accuse) {
        const c = new AbortController(); control = c;
        try { await say("", (p) => ports.accuse!(c.signal, p), epoch, c, false); }
        catch { /* A missing acknowledgement never blocks listening; the answer path reports real TTS failures. */ }
        finally { if (control === c) control = null; }
      }
      if (active && generation === epoch && !speaking && control === null) { touch(); ports.phase("ecoute"); }
    },
    /**
     * A typed answer while the conversation is open: spoken by the same
     * queue, then back to listening. A turn in progress owns the speaker.
     */
    parler: async (text: string): Promise<"fini" | "interrompu" | "echec" | "occupe"> => {
      if (!active || control !== null || speaking || !text.trim()) return "occupe";
      suspend(); const c = new AbortController(); control = c; const epoch = generation;
      try {
        await say(text, (p) => ports.lire(text, c.signal, p), epoch, c);
        return "fini";
      } catch (cause) { return alive(epoch, c) && !isCancelled(cause) ? "echec" : "interrompu"; }
      finally {
        if (control === c) { control = null; if (active && generation === epoch && !speaking) { touch(); ports.phase("ecoute"); } }
      }
    },
    arreter, active: () => active,
  };
}
