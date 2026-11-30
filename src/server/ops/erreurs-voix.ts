import type { Readable } from "node:stream";

import { ecrireJournal } from "./journal-tournant";

/**
 * Les processus vocaux manipulent de l'audio et des phrases de patients : de leur sortie d'erreur,
 * seuls la CLASSE d'exception et NOS codes sont gardés. Tout autre texte est jeté.
 */
const EXCEPTION = /^(?:[a-z_]\w*\.)*([A-Z][A-Za-z0-9]{0,59}(?:Error|Exception|Exit|Interrupt|Warning))(?::\s*(.*))?$/;
// Listes EXACTES : la classe comme le code viennent du texte d'erreur, un motif ouvert laisserait passer un nom.
const CLASSES = new Set(["ValueError", "RuntimeError", "RuntimeException", "OSError", "MemoryError", "SystemExit", "KeyboardInterrupt",
  "ImportError", "ModuleNotFoundError", "FileNotFoundError", "PermissionError", "TypeError", "KeyError", "IndexError", "AttributeError",
  "AssertionError", "TimeoutError", "ConnectionError", "BrokenPipeError", "EOFError", "UnicodeDecodeError", "UnicodeEncodeError",
  "JSONDecodeError", "OverflowError", "ZeroDivisionError", "NotImplementedError", "RecursionError"]);
const CODES = new Set([
  // workers Python (resources/voix/*.py)
  "action", "confiance", "json", "langue-non-supportee", "role", "silence", "volume", "health", "runtime", "network-disabled",
  "assets", "assets:health", "assets:stt", "assets:tts", "configuration:role", "configuration:threads", "health:stt", "health:tts",
  "runtime:faster-whisper", "runtime:kokoro-onnx",
  // serveur (src/server/voice)
  "annulee", "occupe", "timeout", "format", "regle-metier", "live-read-unavailable",
  "configuration", "configuration: chemins", "configuration: modele", "configuration: sante", "configuration: session", "configuration: voix-locale",
]);

export function erreursUtiles(texte: string): { classe: string; code?: string }[] {
  return texte.split(/\r?\n/).flatMap((ligne) => {
    const trouve = EXCEPTION.exec(ligne.trimEnd());
    if (!trouve) return [];
    const [, nom = "", message = ""] = trouve;
    const classe = CLASSES.has(nom) ? nom : "autre";
    return [CODES.has(message) ? { classe, code: message } : { classe }];
  });
}

/** Le code d'une panne tel qu'on peut l'écrire ; tout message non prévu devient « inconnu ». */
export function codeSur(cause: unknown): string {
  return cause instanceof Error && CODES.has(cause.message) ? cause.message : "inconnu";
}

export function noterVoix(entree: object): void {
  ecrireJournal("voix.log", entree);
}

/** Vide le flux (un tuyau jamais lu bloquerait le processus) en n'en gardant que les erreurs reconnues. */
export function suivreStderr(flux: Readable, role: string): void {
  let reste = "";
  let tronquee = false; // la suite d'une ligne trop longue n'est pas une ligne
  flux.setEncoding("utf8");
  flux.on("data", (morceau: string) => {
    reste += morceau;
    if (tronquee) {
      const suite = reste.indexOf("\n");
      if (suite < 0) { reste = ""; return; }
      reste = reste.slice(suite + 1);
      tronquee = false;
    }
    const fin = reste.lastIndexOf("\n");
    if (fin >= 0) {
      for (const erreur of erreursUtiles(reste.slice(0, fin))) noterVoix({ role, evenement: "erreur", ...erreur });
      reste = reste.slice(fin + 1);
    }
    if (reste.length > 8192) { reste = ""; tronquee = true; }
  });
}
