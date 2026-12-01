/**
 * Vie du travailleur d'IA : un seul processus, sous la normale, relancé avec un délai croissant s'il tombe. Les
 * demandes en cours échouent quand il s'arrête ; l'appelant se dégrade (recherche par mots) ou calcule lui-même.
 */
import { fork, type ChildProcess } from "node:child_process";
import { join } from "node:path";

import { enRetrait } from "../ops/budget-fils";

const DELAI_MAX_MS = 60_000;
/** Au-delà, le travailleur est tenu pour bloqué : il est tué et la demande échoue (l'appelant se dégrade). */
export const DELAI_DEMANDE_MS = 600_000;

interface Attente { readonly resoudre: (valeur: unknown) => void; readonly rejeter: (erreur: Error) => void }

interface Etat {
  enfant: ChildProcess | null;
  attentes: Map<number, Attente>;
  suivant: number;
  echecs: number;
  pasAvant: number;
}

// Les routes Next et le rechargement à chaud partagent le même processus.
const hote = globalThis as typeof globalThis & { mindcareTravailleurIA?: Etat };
const etat: Etat = (hote.mindcareTravailleurIA ??= { enfant: null, attentes: new Map(), suivant: 1, echecs: 0, pasAvant: 0 });

const chemin = () => join(process.cwd(), "scripts", "travailleur-ia.mjs");

function environnement(): NodeJS.ProcessEnv {
  // Ni URL de base ni secret : le travailleur n'en a pas besoin. ELECTRON_RUN_AS_NODE : le paquet lance Node par Electron.
  const noms = ["SystemRoot", "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "ELECTRON_RUN_AS_NODE"];
  return { NODE_ENV: "production", ...Object.fromEntries(noms.flatMap((n) => (process.env[n] === undefined ? [] : [[n, process.env[n]]]))) };
}

function tombe(enfant: ChildProcess): void {
  if (etat.enfant !== enfant) return;
  etat.enfant = null;
  etat.echecs += 1;
  etat.pasAvant = Date.now() + Math.min(DELAI_MAX_MS, 500 * 2 ** etat.echecs);
  for (const attente of etat.attentes.values()) attente.rejeter(new Error("travailleur-arrete"));
  etat.attentes.clear();
}

function demarrer(): ChildProcess {
  if (etat.enfant) return etat.enfant;
  if (Date.now() < etat.pasAvant) throw new Error("travailleur-en-pause");
  const enfant = fork(chemin(), [], { serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"], env: environnement(), execArgv: [] });
  etat.enfant = enfant;
  enRetrait(enfant.pid);
  enfant.on("message", (reponse: { id: number; ok: boolean; valeur?: unknown; motif?: string }) => {
    const attente = etat.attentes.get(reponse.id);
    if (!attente) return;
    etat.attentes.delete(reponse.id);
    etat.echecs = 0;
    if (reponse.ok) attente.resoudre(reponse.valeur);
    else attente.rejeter(new Error(`travailleur : ${reponse.motif ?? "erreur"}`));
  });
  enfant.on("error", () => tombe(enfant));
  enfant.on("exit", () => tombe(enfant));
  // Il ne retient pas le serveur à l'arrêt.
  enfant.unref();
  enfant.channel?.unref();
  return enfant;
}

export async function demander(demande: Record<string, unknown>, signal?: AbortSignal, delaiMs = DELAI_DEMANDE_MS): Promise<unknown> {
  signal?.throwIfAborted();
  const enfant = demarrer();
  const id = etat.suivant++;
  return await new Promise<unknown>((resoudre, rejeter) => {
    // Tant qu'une réponse est attendue, le serveur reste en vie pour elle.
    enfant.channel?.ref();
    const delai = setTimeout(() => { tombe(enfant); enfant.kill(); }, delaiMs);
    const finir = () => { clearTimeout(delai); signal?.removeEventListener("abort", abandon); if (!etat.attentes.size) enfant.channel?.unref(); };
    const abandon = () => { etat.attentes.delete(id); finir(); rejeter(signal?.reason instanceof Error ? signal.reason : new Error("abandon")); };
    etat.attentes.set(id, {
      resoudre: (valeur) => { finir(); resoudre(valeur); },
      rejeter: (erreur) => { finir(); rejeter(erreur); },
    });
    signal?.addEventListener("abort", abandon, { once: true });
    enfant.send({ ...demande, id }, (erreur) => { if (erreur) tombe(enfant); });
  });
}

/** Pour les essais : le processus courant, et une remise à zéro. */
export const pidTravailleur = (): number | undefined => etat.enfant?.pid;
export function arreterTravailleur(): void {
  const enfant = etat.enfant;
  etat.enfant = null;
  for (const attente of etat.attentes.values()) attente.rejeter(new Error("travailleur-arrete"));
  etat.attentes.clear();
  etat.echecs = 0;
  etat.pasAvant = 0;
  enfant?.kill();
}
