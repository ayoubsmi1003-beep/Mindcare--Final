import { normaliser } from "@/services/phrases/phrases";

export interface LigneComparee {
  readonly texte: string;
  /** Absente de la note précédente : à mettre en évidence dans la comparaison. */
  readonly nouvelle: boolean;
}

function lignes(texte: string | null | undefined): string[] {
  return (texte ?? "")
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

/** Clé de comparaison : sans puce, sans accents ni casse, espaces réduits. */
function cle(ligne: string): string {
  return normaliser(ligne.replace(/^[•·▪◦\-–—\s]+/u, "")).replace(/\s+/gu, " ");
}

/**
 * Comparaison DOUCE ligne à ligne : une ligne est « nouvelle » si elle ne figure
 * pas (à la mise en forme près) dans la note précédente. Ce n'est pas un diff
 * mot à mot : on ne réécrit ni ne réordonne le texte clinique, on le marque.
 */
export function comparerNotes(
  precedente: string | null | undefined,
  courante: string | null | undefined,
): readonly LigneComparee[] {
  const connues = new Set(lignes(precedente).map(cle));
  return lignes(courante).map((texte) => ({ texte, nouvelle: !connues.has(cle(texte)) }));
}
