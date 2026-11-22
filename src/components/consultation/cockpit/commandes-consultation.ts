import type { ChampSoap } from "@/services/consultations";
import type { DocumentKind } from "@/shared/documents/types";

/**
 * Le bus de commandes de la consultation.
 *
 * La palette d'actions n'importe ni l'éditeur ni le menu d'impression : elle
 * émet une commande, le composant concerné (déjà monté, souvent masqué)
 * l'écoute. Aucune donnée ne transite : seulement l'intention.
 */
export type CommandeConsultation =
  | { readonly type: "rubrique"; readonly champ: ChampSoap }
  | { readonly type: "phrases" }
  | { readonly type: "imprimer"; readonly genre: DocumentKind };

const NOM = "mindcare:consultation";

export function envoyerCommande(commande: CommandeConsultation): void {
  window.dispatchEvent(new CustomEvent<CommandeConsultation>(NOM, { detail: commande }));
}

export function ecouterCommandes(reaction: (commande: CommandeConsultation) => void): () => void {
  const ecouteur = (e: Event): void => {
    if (e instanceof CustomEvent) reaction(e.detail as CommandeConsultation);
  };
  window.addEventListener(NOM, ecouteur);
  return () => window.removeEventListener(NOM, ecouteur);
}
