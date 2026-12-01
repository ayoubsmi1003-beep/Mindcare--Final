/** Ce que le serveur demande au travailleur d'IA. La comparaison avec les valeurs épinglées reste chez l'appelant. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

import { demander } from "./processus";
import { avecRecu } from "./recus";

// Premier chargement : vérification et ouverture d'un modèle d'environ 1 Go. Ensuite, une question.
const DELAI_CHARGEMENT_MS = 600_000;
const DELAI_VECTEURS_MS = 180_000;

async function empreinteLocale(chemin: string, signal?: AbortSignal): Promise<string> {
  const condensat = createHash("sha256");
  for await (const morceau of createReadStream(chemin, { highWaterMark: 1024 * 1024 })) {
    signal?.throwIfAborted();
    condensat.update(morceau as Buffer);
  }
  return condensat.digest("hex");
}

/**
 * SHA-256 d'un fichier, calculé hors du serveur. Travailleur indisponible → calculé ici : la vérification des
 * modèles n'est jamais sautée, elle est seulement plus coûteuse pour le serveur.
 */
export async function empreinteFichier(chemin: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  return await avecRecu(chemin, () => calculer(chemin, signal));
}

async function calculer(chemin: string, signal?: AbortSignal): Promise<string> {
  try {
    const valeur = await demander({ type: "empreinte", chemin }, signal);
    if (typeof valeur === "string" && /^[0-9a-f]{64}$/u.test(valeur)) return valeur;
  } catch {
    // Abandon de l'appelant : transmis. Sinon (travailleur, fichier illisible), on calcule ici, avec l'erreur d'origine.
    signal?.throwIfAborted();
  }
  return await empreinteLocale(chemin, signal);
}

/**
 * Plongements E5 (un vecteur normalisé par texte). Les empreintes épinglées partent avec la demande : le travailleur
 * les vérifie avant de charger le modèle. Aucun texte = vérifier et charger. Lève s'il ne peut pas répondre.
 */
export async function vecteursDistants(
  dossier: string, empreintes: Readonly<Record<string, string>>, textes: readonly string[], dimensions: number,
): Promise<number[][]> {
  const valeur = await demander({ type: "vecteurs", dossier, empreintes, textes: [...textes], dimensions },
    undefined, textes.length ? DELAI_VECTEURS_MS : DELAI_CHARGEMENT_MS);
  if (!Array.isArray(valeur) || valeur.length !== textes.length) throw new Error("travailleur : reponse-inattendue");
  return valeur as number[][];
}
