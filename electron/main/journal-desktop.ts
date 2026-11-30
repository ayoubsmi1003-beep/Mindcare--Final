import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

/** Technical codes only: no URLs, exception messages, tokens or clinical content. */
export function journalDesktop(dossier: string, evenement: string, valeur?: number | boolean, ms?: number): void {
  if (!/^[A-Z_]{1,64}$/.test(evenement)) return;
  try {
    mkdirSync(dossier, { recursive: true });
    const fichier = path.join(dossier, 'desktop-lifecycle.jsonl');
    // Cinq fichiers de 2 Mo : assez pour plusieurs jours, les journaux précédents tenaient moins d'une journée.
    if (existsSync(fichier) && statSync(fichier).size > 2 * 1024 * 1024) {
      rmSync(`${fichier}.4`, { force: true });
      for (let i = 3; i >= 1; i--) if (existsSync(`${fichier}.${i}`)) renameSync(`${fichier}.${i}`, `${fichier}.${i + 1}`);
      renameSync(fichier, `${fichier}.1`);
    }
    appendFileSync(fichier, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, evenement, ...(valeur === undefined ? {} : { valeur }), ...(ms === undefined ? {} : { ms }) }) + '\n');
  } catch { /* Diagnostics must never block application access. */ }
}

/**
 * Sonde de santé : une ligne `HEALTH_OK` par minute (nombre de réponses, latence la plus longue) au lieu
 * d'une toutes les cinq secondes ; chaque échec reste écrit avec sa latence, précédé du résumé en cours.
 */
export function creerResumeSante(ecrire: (evenement: string, valeur?: number, ms?: number) => void, maintenant: () => number = Date.now) {
  let debut = maintenant(), nombre = 0, max = 0, premier = true;
  const vider = () => {
    if (nombre > 0) ecrire('HEALTH_OK', nombre, max);
    nombre = 0; max = 0; debut = maintenant();
  };
  return {
    succes(ms: number): void {
      nombre += 1; max = Math.max(max, ms);
      if (premier || maintenant() - debut >= 60_000) { premier = false; vider(); }
    },
    echec(code: string, ms: number): void { vider(); ecrire(code, undefined, ms); },
  };
}

/**
 * Détail d'un refus de démarrage, réduit au message d'erreur : coupé avant tout contexte SQL
 * (CONTEXT, DETAIL, STATEMENT, LINE, extrait de postgres.log, libellés français compris) et
 * valeurs entre guillemets masquées. Les apostrophes du français (« l'empreinte ») restent lisibles.
 */
export function masquerDetailDemarrage(detail: string): string {
  return detail
    .split(/CONTEXT|D[EÉ]TAIL|STATEMENT|INSTRUCTION|CONTEXTE|LINE \d+:|LIGNE \d+|\| postgres\.log:/)[0]!
    .replace(/"[^"]*"/g, "«…»")
    .replace(/(^|[^A-Za-zÀ-ÿ])'[^']*'/g, "$1«…»")
    .slice(0, 800);
}
