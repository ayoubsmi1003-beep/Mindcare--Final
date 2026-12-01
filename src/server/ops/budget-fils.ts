/**
 * Qui calcule, avec combien de fils et à quelle priorité. Le serveur reste en priorité NORMALE (il répond à la sonde
 * du poste) ; les moteurs d'IA passent derrière les logiciels du médecin. Pendant une réponse, le modèle et la
 * synthèse vocale calculent ensemble : leur somme laisse un processeur logique libre (à partir de 4). La
 * transcription calcule à un autre moment ; le mot de réveil (un fil, au repos presque tout le temps) est hors budget.
 */
import { availableParallelism, constants, getPriority, setPriority } from "node:os";

/** Modèle : la lecture de l'invite domine ; deux fils mesurés au mieux sur 4 processeurs logiques. */
export function filsModele(coeurs = availableParallelism()): number {
  if (coeurs <= 2) return 1;
  return Math.max(2, Math.min(4, Math.floor(coeurs / 2)));
}

/** Whisper : la moitié des processeurs logiques, entre 2 et 8 (ALEXA_STT_BENCHMARK.md). */
export function filsWhisper(coeurs = availableParallelism()): number {
  return Math.max(2, Math.min(8, Math.floor(coeurs / 2)));
}

/** Synthèse vocale : ce que le modèle laisse, sans quoi ONNX Runtime prendrait tous les cœurs. */
export function filsSynthese(coeurs = availableParallelism()): number {
  return Math.max(1, Math.min(4, coeurs - 1 - filsModele(coeurs)));
}

/** Un moteur d'IA passe derrière les autres programmes. */
export function enRetrait(pid: number | undefined): void {
  if (!pid) return;
  try { setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* le processus est déjà arrêté */ }
}

/** La tâche Windows du cabinet démarrait le serveur sous la normale : il se remet au niveau des autres. */
export function prioriteNormale(): void {
  try {
    if (getPriority() > constants.priority.PRIORITY_NORMAL) setPriority(constants.priority.PRIORITY_NORMAL);
  } catch { /* refusé par le système : sans gravité */ }
}
