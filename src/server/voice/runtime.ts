import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isAbsolute, join } from "node:path";

import { env } from "@/server/env";
import { suivre } from "../ops/activite";
import { enRetrait, filsSynthese, filsWhisper } from "../ops/budget-fils";
import { codeSur, noterVoix, suivreStderr } from "../ops/erreurs-voix";
import { resoudreCheminsVoix } from "./chemins";
import { MODELES_VOIX, verifierDossierModele, verifierFichierModele } from "./modeles";
import { CanalVoixNative, type EntreeVoix, type ReponseVoix } from "./protocole";
import { SESSION_PRECHARGE } from "./session";

// The first load after install scans and maps 486 MB of model files; on a cold
// Windows cache that exceeded two minutes, while warm starts take 15-40 s.
// Doubled 2026-11-28 for slow office PCs (cold synthesis measured at 45 s on the doctor PC).
const READY_TIMEOUT_MS = 360_000;
const STT_TIMEOUT_MS = 120_000;
const TTS_TIMEOUT_MS = 240_000;

/** STT and TTS live in two processes: neither blocks the other. */
export type RoleVoix = "stt" | "tts";
const ROLES: readonly RoleVoix[] = ["stt", "tts"];

interface Travailleur {
  readonly processus: ChildProcessWithoutNullStreams;
  readonly canal: CanalVoixNative;
  /** Réattribuée quand une session adopte des moteurs préchargés, ou les rend à la déconnexion. */
  sessionId: string;
  readonly pret: Promise<void>;
}

interface EtatRole {
  courant: Travailleur | null;
  etat: "stopped" | "starting" | "ready" | "busy" | "error";
  dernierErreur: string | null;
}

interface EtatVoix {
  roles: Record<RoleVoix, EtatRole>;
  verification: Promise<void> | null;
  generation: number;
}

const nouveauRole = (): EtatRole => ({ courant: null, etat: "stopped", dernierErreur: null });
const globalVoix = globalThis as typeof globalThis & { __mindcareVoiceRuntimes?: EtatVoix };
const etat: EtatVoix = (globalVoix.__mindcareVoiceRuntimes ??= {
  roles: { stt: nouveauRole(), tts: nouveauRole() },
  verification: null,
  generation: 0,
});

function chemins() {
  return resoudreCheminsVoix({ cwd: process.cwd(), env: process.env });
}

async function verifierModeles(): Promise<void> {
  const c = chemins();
  if (!isAbsolute(c.assets) || !isAbsolute(c.python) || !isAbsolute(c.packages)) {
    throw new Error("configuration: chemins");
  }
  await verifierDossierModele(join(c.assets, MODELES_VOIX.stt.dir), MODELES_VOIX.stt);
  await verifierFichierModele(join(c.assets, MODELES_VOIX.ttsModel.file), MODELES_VOIX.ttsModel);
  await verifierFichierModele(join(c.assets, MODELES_VOIX.ttsVoices.file), MODELES_VOIX.ttsVoices);
}

function detruire(role: RoleVoix): void {
  const r = etat.roles[role];
  const courant = r.courant;
  r.courant = null;
  r.etat = "stopped";
  if (courant !== null) {
    courant.canal.echouer();
    courant.processus.kill();
  }
}

function ouvrir(role: RoleVoix, sessionId: string): Travailleur {
  const c = chemins();
  const r = etat.roles[role];
  if (env().ALEXA_LOCAL_VOICE === "false") throw new Error("configuration: voix-locale");
  // Le préchargement ne reprend jamais un moteur déjà ouvert par une session.
  if (sessionId === SESSION_PRECHARGE && r.courant !== null && !r.courant.processus.killed) return r.courant;
  if (r.courant !== null && r.courant.sessionId === SESSION_PRECHARGE && !r.courant.processus.killed) r.courant.sessionId = sessionId;
  if (r.courant !== null && r.courant.sessionId !== sessionId) detruire(role);
  if (r.courant !== null && !r.courant.processus.killed) return r.courant;

  r.etat = "starting";
  r.dernierErreur = null;
  const threads = String(role === "stt" ? filsWhisper() : filsSynthese());
  const processus = spawn(c.python, ["-I", "-B", "-u", c.worker, c.packages, c.assets], {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      NODE_ENV: "production",
      // Worker threads copy env case-sensitively (SYSTEMROOT): without it Python asyncio fails (WinError 10106).
      SystemRoot: process.env["SystemRoot"] ?? process.env["SYSTEMROOT"] ?? "",
      WINDIR: process.env["WINDIR"] ?? "",
      PATH: process.env["PATH"] ?? "",
      TEMP: process.env["TEMP"] ?? "",
      TMP: process.env["TMP"] ?? "",
      USERPROFILE: process.env["USERPROFILE"] ?? "",
      OMP_NUM_THREADS: threads,
      ALEXA_VOICE_ROLE: role,
      ALEXA_STT_THREADS: process.env["ALEXA_STT_THREADS"] ?? String(filsWhisper()),
      ALEXA_TTS_THREADS: process.env["ALEXA_TTS_THREADS"] ?? String(filsSynthese()),
      ALEXA_VOICE_STT_MODEL: join(c.assets, MODELES_VOIX.stt.dir),
      ALEXA_KOKORO_MODEL: join(c.assets, MODELES_VOIX.ttsModel.file),
      ALEXA_KOKORO_VOICES: join(c.assets, MODELES_VOIX.ttsVoices.file),
      ALEXA_TTS_VOICE: "ff_siwis",
      ALEXA_TTS_LANG: "fr-fr",
      ALEXA_VOICE_HEALTH: process.env["ALEXA_VOICE_HEALTH"] ?? "1",
    },
  });

  enRetrait(processus.pid);

  const canal = new CanalVoixNative(
    (ligne) => {
      processus.stdin.write(ligne);
    },
    () => {
      if (r.courant?.processus === processus) detruire(role);
      processus.kill();
    },
  );

  let resolvePret!: () => void;
  let rejectPret!: (error: Error) => void;
  const pret = new Promise<void>((resolve, reject) => {
    resolvePret = resolve;
    rejectPret = reject;
  });
  // Prevent an unhandled rejection if the caller aborts before awaiting.
  pret.catch(() => {});

  let buffer = "";
  processus.stdout.setEncoding("utf8");
  processus.stdout.on("data", (fragment: string) => {
    buffer += fragment;
    if (buffer.length > 8_100_000) {
      rejectPret(new Error("runtime"));
      detruire(role);
      return;
    }
    for (;;) {
      const index = buffer.indexOf("\n");
      if (index < 0) break;
      const ligne = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      try {
        const valeur = JSON.parse(ligne) as { ready?: unknown; error?: unknown };
        if (valeur.ready === true) {
          r.etat = "ready";
          resolvePret();
          continue;
        }
        if (valeur.ready === false) {
          const code = typeof valeur.error === "string" ? valeur.error : "health";
          r.dernierErreur = code;
          r.etat = "error";
          rejectPret(new Error(code === "health" ? "configuration: sante" : "configuration: modele"));
          detruire(role);
          continue;
        }
        canal.recevoir(valeur);
      } catch {
        rejectPret(new Error("runtime"));
        detruire(role);
      }
    }
  });
  suivreStderr(processus.stderr, role); // classes d'exception et codes seulement : jamais de texte ni d'audio
  processus.on("error", () => {
    r.dernierErreur = "runtime";
    r.etat = "error";
    rejectPret(new Error("runtime"));
    detruire(role);
  });
  processus.on("exit", (code) => {
    noterVoix({ role, evenement: "arret", sortie: code });
    if (r.courant?.processus === processus) {
      r.etat = "stopped";
      r.courant = null;
    }
    rejectPret(new Error("runtime"));
    canal.echouer();
  });

  const travailleur: Travailleur = { processus, canal, sessionId, pret };
  r.courant = travailleur;
  return travailleur;
}

async function attendrePret(role: RoleVoix, travailleur: Travailleur, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error("annulee");
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const abandon = new Promise<never>((_, reject) => {
    minuteur = setTimeout(() => reject(new Error("timeout")), READY_TIMEOUT_MS);
    minuteur.unref?.();
    signal?.addEventListener("abort", () => reject(new Error("annulee")), { once: true });
  });
  try {
    await Promise.race([travailleur.pret, abandon]);
  } catch (cause) {
    // A caller giving up while the model loads must not throw the load away:
    // only a real failure or the ready deadline destroys the worker.
    if (!(cause instanceof Error && cause.message === "annulee")) detruire(role);
    throw cause;
  } finally {
    if (minuteur !== undefined) clearTimeout(minuteur);
  }
}

async function preparerRole(role: RoleVoix, sessionId: string, signal?: AbortSignal): Promise<Travailleur> {
  if (env().ALEXA_LOCAL_VOICE === "false" || signal?.aborted) throw new Error("configuration: voix-locale");
  if (!/^[a-f0-9]{64}$/u.test(sessionId)) throw new Error("configuration: session");
  const epoch = etat.generation;
  etat.verification ??= verifierModeles().catch((cause: unknown) => {
    etat.verification = null;
    throw cause;
  });
  await etat.verification;
  if (signal?.aborted || epoch !== etat.generation) throw new Error("annulee");
  const travailleur = ouvrir(role, sessionId);
  await attendrePret(role, travailleur, signal);
  if (signal?.aborted || epoch !== etat.generation) throw new Error("annulee");
  return travailleur;
}

/**
 * Loads both models once and keeps them resident for the session: no idle
 * kill. Reloading costs 15-40 s, which is exactly the "Alexa stopped working"
 * symptom. Only sign-out, an explicit stop or another session ends them.
 */
export async function preparerVoixNative(sessionId: string, signal?: AbortSignal, _continueSession = false): Promise<void> {
  await Promise.all(ROLES.map((role) => preparerRole(role, sessionId, signal).catch((cause: unknown) => {
    noterVoix({ role, evenement: "preparation-echec", code: codeSur(cause) });
    throw cause;
  })));
}

/** Au démarrage du serveur installé : les deux moteurs chargés avant que quiconque parle. */
export async function prechaufferVoix(): Promise<void> {
  if (etat.roles.stt.courant === null && etat.roles.tts.courant === null) await preparerVoixNative(SESSION_PRECHARGE);
}

export async function demanderVoixNative(entree: EntreeVoix, signal?: AbortSignal): Promise<ReponseVoix> {
  const role: RoleVoix = entree.action;
  const debut = Date.now();
  try {
    const travailleur = await preparerRole(role, entree.sessionId, signal);
    const r = etat.roles[role];
    r.etat = "busy";
    try {
      const reponse = await suivre(role, () => travailleur.canal.demander(entree, signal, role === "stt" ? STT_TIMEOUT_MS : TTS_TIMEOUT_MS));
      noterVoix({ role, evenement: "ok", ms: Date.now() - debut, ...(role === "stt" ? { vide: !reponse.texte?.trim() } : {}) });
      return reponse;
    } finally {
      r.etat = r.courant === travailleur ? "ready" : "stopped";
    }
  } catch (cause) {
    noterVoix({ role, evenement: "echec", code: codeSur(cause), ms: Date.now() - debut });
    throw cause;
  }
}

export function arreterVoixNative(sessionId?: string): void {
  for (const role of ROLES) {
    const r = etat.roles[role];
    if (sessionId !== undefined && r.courant !== null && r.courant.sessionId !== sessionId) continue;
    r.dernierErreur = null;
    // Transcription et synthèse ne gardent rien d'une demande à l'autre : sans rien en cours, le moteur est rendu au
    // serveur (pas de rechargement à la prochaine connexion). Sinon il est arrêté, avec la demande en cours.
    if (sessionId !== undefined && r.courant !== null && r.courant.canal.libre) r.courant.sessionId = SESSION_PRECHARGE;
    else detruire(role);
  }
  etat.generation++;
}

export interface StatutVoixNative {
  readonly provider: "local";
  readonly stt: string;
  readonly tts: string;
  readonly voice: string;
  readonly worker: EtatRole["etat"];
  readonly workers: Readonly<Record<RoleVoix, EtatRole["etat"]>>;
  readonly ready: boolean;
  readonly lastError: string | null;
  readonly root: string;
}

const pret = (e: EtatRole["etat"]) => e === "ready" || e === "busy";

export function statutVoixNative(): StatutVoixNative {
  const c = chemins();
  const { stt, tts } = etat.roles;
  const ready = pret(stt.etat) && pret(tts.etat);
  // One summary state for existing callers: the worst of the two.
  const worker = ready
    ? (stt.etat === "busy" || tts.etat === "busy" ? "busy" : "ready")
    : stt.etat === "error" || tts.etat === "error" ? "error"
      : stt.etat === "starting" || tts.etat === "starting" ? "starting" : "stopped";
  return {
    provider: "local",
    stt: MODELES_VOIX.stt.id,
    tts: `${MODELES_VOIX.ttsModel.id}-ff_siwis`,
    voice: "ff_siwis",
    worker,
    workers: { stt: stt.etat, tts: tts.etat },
    ready,
    lastError: stt.dernierErreur ?? tts.dernierErreur,
    root: c.root,
  };
}
