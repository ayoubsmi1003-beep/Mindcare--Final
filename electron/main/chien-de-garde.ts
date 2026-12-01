/**
 * Serveur vivant mais muet : le processus tourne, la santé ne répond plus. Au bout du seuil sans aucune réponse,
 * le superviseur le signale UNE fois. Un grand trou entre deux passages (veille du PC) ne compte pas comme une panne.
 */
export function creerChienDeGarde({ seuilMs = 120_000, veilleMs = 30_000, maintenant = Date.now } = {}) {
  let dernierSucces = maintenant();
  let dernierPassage = maintenant();
  let signale = false;
  const passer = () => {
    const instant = maintenant();
    if (instant - dernierPassage > veilleMs) dernierSucces = instant;
    dernierPassage = instant;
  };
  return {
    succes(): void { passer(); dernierSucces = maintenant(); },
    /** Vrai une seule fois, quand le serveur n'a plus répondu depuis le seuil. */
    echec(): boolean {
      passer();
      if (signale || maintenant() - dernierSucces < seuilMs) return false;
      signale = true;
      return true;
    },
  };
}
