/** Compteurs des travaux lourds, pour savoir ce qui tournait quand la boucle d'événements a tardé. */
export type Activite = "recherche" | "empreintes" | "modele" | "stt" | "tts";

// Sur globalThis : Next charge ce module plusieurs fois (instrumentation, routes) — un compteur par copie resterait vide.
const global_ = globalThis as typeof globalThis & { __mindcareActivite?: { enCours: Map<Activite, number>; lances: Map<Activite, number> } };
const { enCours, lances } = (global_.__mindcareActivite ??= { enCours: new Map(), lances: new Map() });

export async function suivre<T>(nom: Activite, travail: () => Promise<T>): Promise<T> {
  enCours.set(nom, (enCours.get(nom) ?? 0) + 1);
  lances.set(nom, (lances.get(nom) ?? 0) + 1);
  try {
    return await travail();
  } finally {
    enCours.set(nom, (enCours.get(nom) ?? 1) - 1);
  }
}

/** Travaux en cours à cet instant, et travaux lancés depuis le relevé précédent. */
export function releverActivite(): { enCours: Partial<Record<Activite, number>>; lances: Partial<Record<Activite, number>> } {
  const releve = {
    enCours: Object.fromEntries([...enCours].filter(([, n]) => n > 0)),
    lances: Object.fromEntries(lances),
  };
  lances.clear();
  return releve;
}
