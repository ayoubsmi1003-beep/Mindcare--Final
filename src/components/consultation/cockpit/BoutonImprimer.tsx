"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { DocumentWorkspace } from "@/components/documents/DocumentWorkspace";
import { Bouton } from "@/components/ui";
import { documentLabels } from "@/i18n/documents-editor";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import type { DocumentKind } from "@/shared/documents/types";

import { ecouterCommandes } from "./commandes-consultation";

/**
 * « Imprimer » sans quitter la note.
 *
 * Le menu choisit le type ; le panneau coulissant monte `DocumentWorkspace`
 * (préremplissage, aperçu, émission numérotée par la base, impression) et crée
 * tout de suite le document. Fermer le panneau rend la note exactement comme
 * elle était : la page de consultation n'est jamais démontée.
 *
 * Rien n'est lu au montage de la page : `DocumentWorkspace` ne lit (et ne
 * journalise) qu'à l'ouverture du panneau.
 */
export function BoutonImprimer({
  patientId,
}: {
  readonly patientId: string;
}): React.JSX.Element {
  const t = frConsultationCockpit.impression;
  const [menu, setMenu] = useState(false);
  const [type, setType] = useState<DocumentKind | null>(null);
  const racine = useRef<HTMLSpanElement>(null);
  const fermer = useRef<HTMLButtonElement>(null);

  // La palette d'actions (Ctrl+Maj+P) ouvre directement le panneau d'un type.
  useEffect(
    () =>
      ecouterCommandes((c) => {
        if (c.type === "imprimer") setType(c.genre);
      }),
    [],
  );

  useEffect(() => {
    if (!menu) return;
    const dehors = (e: MouseEvent): void => {
      if (racine.current !== null && !racine.current.contains(e.target as Node)) setMenu(false);
    };
    const echap = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("mousedown", dehors);
    document.addEventListener("keydown", echap);
    return () => {
      document.removeEventListener("mousedown", dehors);
      document.removeEventListener("keydown", echap);
    };
  }, [menu]);

  useEffect(() => {
    if (type === null) return;
    fermer.current?.focus();
    const echap = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setType(null);
    };
    document.addEventListener("keydown", echap);
    return () => document.removeEventListener("keydown", echap);
  }, [type]);

  return (
    <span ref={racine} className="relative inline-flex">
      <Bouton rang="secondaire" taille="compact" deploye={menu} onClick={() => setMenu((v) => !v)}>
        {t.bouton}
      </Bouton>

      {menu ? (
        <ul
          role="menu"
          aria-label={t.menu}
          className="absolute end-0 top-full z-panneau m-0 mt-1 flex min-w-64 list-none flex-col gap-0.5 rounded-xl border border-rule bg-card p-1 shadow-elevee"
        >
          {(Object.entries(documentLabels) as [DocumentKind, string][]).map(([cle, libelle]) => (
            <li key={cle} role="none">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  setType(cle);
                }}
                className="flex min-h-target w-full items-center rounded-lg px-3 py-2 text-start font-ui text-body font-medium text-ink-900 outline-none transition-colors duration-quick hover:bg-action-50 focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
              >
                {libelle}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {type === null || typeof document === "undefined" ? null : createPortal(
        <>
          <div className="panneau-impression-voile" aria-hidden="true" onClick={() => setType(null)} />
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`${t.titre} — ${documentLabels[type]}`}
            className="panneau-impression"
          >
            <header className="flex items-center justify-between gap-3 border-b border-rule px-4 py-2">
              <h2 className="m-0 font-ui text-title font-bold text-ink-900">{documentLabels[type]}</h2>
              <button
                ref={fermer}
                type="button"
                onClick={() => setType(null)}
                className="inline-flex min-h-target items-center rounded-lg border border-rule bg-card px-4 font-ui text-body font-semibold text-ink-900 outline-none hover:border-action-600 focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
              >
                {t.retour}
              </button>
            </header>
            <div className="panneau-impression-corps">
              <DocumentWorkspace key={type} patientId={patientId} initialKind={type} embedded autoNew />
            </div>
          </section>
        </>,
        // Portail : la barre collante porte un `backdrop-filter`, qui ferait d'elle le
        // bloc conteneur d'un panneau `fixed` (il s'ouvrirait DANS la barre).
        document.body,
      )}
    </span>
  );
}
