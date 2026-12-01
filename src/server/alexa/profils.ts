/**
 * Réglages du modèle local par poste, choisis par `ALEXA_PROFILE` (défaut : processeur seul). Le modèle reste chargé
 * dans les profils de cabinet : un rechargement coûtait des dizaines de secondes à la question suivante.
 */
export interface ProfilModele {
  readonly contexte: number;
  readonly couchesGpu: number;
  /** null = jamais déchargé pour inactivité. */
  readonly dechargementInactiviteMs: number | null;
}

export const PROFILS = {
  "cabinet-cpu": { contexte: 4096, couchesGpu: 0, dechargementInactiviteMs: null },
  // NON VÉRIFIÉ : demande la version CUDA de llama.cpp, à installer avec les cartes graphiques.
  "cabinet-gpu": { contexte: 8192, couchesGpu: 99, dechargementInactiviteMs: null },
} as const satisfies Record<string, ProfilModele>;

export function profilModele(nom = process.env["ALEXA_PROFILE"]): ProfilModele {
  return nom && Object.hasOwn(PROFILS, nom) ? PROFILS[nom as keyof typeof PROFILS] : PROFILS["cabinet-cpu"];
}
