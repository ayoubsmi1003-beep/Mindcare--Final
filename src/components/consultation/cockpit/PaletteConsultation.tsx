"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { documentLabels } from "@/i18n/documents-editor";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import type { ChampSoap } from "@/services/consultations";
import { filtrer } from "@/services/phrases/phrases";
import type { DocumentKind } from "@/shared/documents/types";

import { envoyerCommande } from "./commandes-consultation";

const t = frConsultationCockpit.palette;

interface Commande {
  readonly cle: string;
  readonly groupe: string;
  readonly libelle: string;
  /** Vrai si la commande vit dans l'onglet Séance (il faut y revenir d'abord). */
  readonly dansSeance: boolean;
  readonly agir: () => void;
}

/**
 * Palette d'actions de la consultation (Ctrl+Maj+P) : aller à un onglet, changer
 * de rubrique, imprimer un document, chercher un médicament, programmer un
 * rendez-vous, ouvrir « Mes phrases et modèles ». Ctrl+K reste à Alexa.
 */
export function PaletteConsultation({
  ouvert,
  onFermer,
  onglets,
  onAller,
  rubriques,
  noteModifiable,
  peutImprimer,
}: {
  readonly ouvert: boolean;
  readonly onFermer: () => void;
  readonly onglets: readonly { readonly cle: string; readonly libelle: string }[];
  readonly onAller: (cle: string) => void;
  readonly rubriques: Readonly<Record<ChampSoap, string>>;
  readonly noteModifiable: boolean;
  readonly peutImprimer: boolean;
}): React.JSX.Element | null {
  const [requete, setRequete] = useState("");
  const [index, setIndex] = useState(0);
  const champ = useRef<HTMLInputElement>(null);

  const commandes = useMemo((): readonly Commande[] => {
    // Les commandes de l'onglet Séance attendent qu'il soit remonté (la barre
    // d'impression n'existe que là) avant d'être émises.
    const dansSeance = (agir: () => void): (() => void) => () => {
      onAller("seance");
      window.setTimeout(agir, 150);
    };
    const liste: Commande[] = [];
    for (const o of onglets) {
      liste.push({ cle: `aller:${o.cle}`, groupe: t.aller, libelle: o.libelle, dansSeance: false, agir: () => onAller(o.cle) });
    }
    if (noteModifiable) {
      for (const [c, libelle] of Object.entries(rubriques) as [ChampSoap, string][]) {
        liste.push({
          cle: `rubrique:${c}`,
          groupe: t.rubrique,
          libelle,
          dansSeance: true,
          agir: dansSeance(() => envoyerCommande({ type: "rubrique", champ: c })),
        });
      }
      liste.push({
        cle: "phrases",
        groupe: t.phrases,
        libelle: frConsultationCockpit.phrases.gerer,
        dansSeance: true,
        agir: dansSeance(() => envoyerCommande({ type: "phrases" })),
      });
    }
    if (peutImprimer) {
      for (const [genre, libelle] of Object.entries(documentLabels) as [DocumentKind, string][]) {
        liste.push({
          cle: `imprimer:${genre}`,
          groupe: t.imprimer,
          libelle,
          dansSeance: true,
          agir: dansSeance(() => envoyerCommande({ type: "imprimer", genre })),
        });
      }
      liste.push({
        cle: "medicament",
        groupe: t.prescrire,
        libelle: t.chercherMedicament,
        dansSeance: true,
        agir: dansSeance(() => envoyerCommande({ type: "imprimer", genre: "ordonnance" })),
      });
    }
    liste.push({ cle: "rdv", groupe: t.rendezVous, libelle: t.programmerRdv, dansSeance: false, agir: () => onAller("rendezVous") });
    return liste;
  }, [onglets, onAller, rubriques, noteModifiable, peutImprimer]);

  const visibles = useMemo(() => filtrer(commandes, requete, (c) => `${c.groupe} ${c.libelle}`), [commandes, requete]);

  useEffect(() => {
    if (ouvert) {
      setRequete("");
      setIndex(0);
      requestAnimationFrame(() => champ.current?.focus());
    }
  }, [ouvert]);

  if (!ouvert || typeof document === "undefined") return null;

  const lancer = (c: Commande | undefined): void => {
    if (c === undefined) return;
    onFermer();
    c.agir();
  };

  return createPortal(
    <>
      <div className="panneau-impression-voile" aria-hidden="true" onClick={onFermer} />
      <div role="dialog" aria-modal="true" aria-label={t.titre} className="palette-consultation">
        <input
          ref={champ}
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-consultation-liste"
          aria-activedescendant={visibles[index] === undefined ? undefined : `palette-${visibles[index].cle}`}
          value={requete}
          placeholder={t.placeholder}
          onChange={(e) => {
            setRequete(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onFermer();
            } else if (e.key === "ArrowDown" && visibles.length > 0) {
              e.preventDefault();
              setIndex((i) => (i + 1) % visibles.length);
            } else if (e.key === "ArrowUp" && visibles.length > 0) {
              e.preventDefault();
              setIndex((i) => (i + visibles.length - 1) % visibles.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              lancer(visibles[index]);
            }
          }}
          className="min-h-target-lg w-full rounded-xl border border-rule bg-card px-4 font-ui text-body text-ink-900 outline-none focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
        />
        <ul id="palette-consultation-liste" role="listbox" aria-label={t.titre} className="m-0 mt-2 flex max-h-liste list-none flex-col gap-0.5 overflow-y-auto p-0">
          {visibles.length === 0 ? (
            <li className="px-3 py-2 font-ui text-label text-ink-500">{t.aucune}</li>
          ) : (
            visibles.map((c, i) => (
              <li
                key={c.cle}
                id={`palette-${c.cle}`}
                role="option"
                aria-selected={i === index}
                onMouseMove={() => setIndex(i)}
                onClick={() => lancer(c)}
                className={[
                  "flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2 font-ui text-body text-ink-900",
                  i === index ? "bg-action-50 ring-1 ring-action-600" : "",
                ].join(" ")}
              >
                <span className="break-words">{c.libelle}</span>
                <span className="shrink-0 font-ui text-label text-ink-500">{c.groupe}</span>
              </li>
            ))
          )}
        </ul>
      </div>
    </>,
    document.body,
  );
}
