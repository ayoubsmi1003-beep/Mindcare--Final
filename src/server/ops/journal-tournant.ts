import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Journaux techniques du serveur : des codes, des durées et des compteurs, jamais un texte
 * dit ou lu. Sans `MINDCARE_LOG_DIR` (développement, tests), rien n'est écrit.
 */
export function ecrireJournal(nom: string, entree: object, limite = 2 * 1024 * 1024, fichiers = 5): void {
  const dossier = process.env["MINDCARE_LOG_DIR"];
  if (!dossier) return;
  try {
    mkdirSync(dossier, { recursive: true });
    const fichier = path.join(dossier, nom);
    if (existsSync(fichier) && statSync(fichier).size > limite) {
      rmSync(`${fichier}.${fichiers - 1}`, { force: true });
      for (let i = fichiers - 2; i >= 1; i--) if (existsSync(`${fichier}.${i}`)) renameSync(`${fichier}.${i}`, `${fichier}.${i + 1}`);
      renameSync(fichier, `${fichier}.1`);
    }
    appendFileSync(fichier, `${JSON.stringify({ at: new Date().toISOString(), ...entree })}\n`);
  } catch { /* un diagnostic ne bloque jamais l'application */ }
}
