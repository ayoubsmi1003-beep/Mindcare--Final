"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Bouton } from "@/components/ui";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import type { ChampSoap } from "@/services/consultations";
import {
  LONGUEUR_MAX_PHRASE,
  RUBRIQUES,
  exporterBibliotheque,
  importerBibliotheque,
  nouvelId,
  type Bibliotheque,
  type Modele,
} from "@/services/phrases/phrases";

const t = frConsultationCockpit.phrases;

const classeChamp =
  "w-full rounded-lg border border-rule bg-card px-3 py-2 font-ui text-body text-ink-900 outline-none focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset";

/**
 * « Mes phrases et modèles » — créer, modifier, réordonner, supprimer ; modèles
 * de note complets (S+O+E+C) ; export / import JSON (sauvegarde). Ce sont des
 * préférences de la praticienne, pas des données cliniques : la suppression est
 * permise (règle 3 vise les données cliniques et financières).
 */
export function GestionnairePhrases({
  bibliotheque,
  onChanger,
  libelles,
  rubriqueInitiale,
  onFermer,
}: {
  readonly bibliotheque: Bibliotheque;
  readonly onChanger: (b: Bibliotheque) => void;
  readonly libelles: Readonly<Record<ChampSoap, string>>;
  readonly rubriqueInitiale: ChampSoap;
  readonly onFermer: () => void;
}): React.JSX.Element | null {
  const [onglet, setOnglet] = useState<ChampSoap | "modeles">(rubriqueInitiale);
  const [nouvelle, setNouvelle] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const fermer = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    fermer.current?.focus();
    const echap = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onFermer();
    };
    document.addEventListener("keydown", echap);
    return () => document.removeEventListener("keydown", echap);
  }, [onFermer]);

  if (typeof document === "undefined") return null;

  const { phrases, modeles } = bibliotheque;
  const deLaRubrique = onglet === "modeles" ? [] : phrases.filter((p) => p.rubrique === onglet);

  const ajouter = (): void => {
    const texte = nouvelle.trim().slice(0, LONGUEUR_MAX_PHRASE);
    if (texte === "" || onglet === "modeles") return;
    onChanger({ ...bibliotheque, phrases: [...phrases, { id: nouvelId(), rubrique: onglet, texte, usages: 0 }] });
    setNouvelle("");
  };

  const changerTexte = (id: string, texte: string): void =>
    onChanger({ ...bibliotheque, phrases: phrases.map((p) => (p.id === id ? { ...p, texte: texte.slice(0, LONGUEUR_MAX_PHRASE) } : p)) });

  const retirer = (id: string): void => onChanger({ ...bibliotheque, phrases: phrases.filter((p) => p.id !== id) });

  /** Échange deux phrases voisines DE LA MÊME rubrique dans la liste globale. */
  const deplacer = (id: string, sens: -1 | 1): void => {
    const index = deLaRubrique.findIndex((p) => p.id === id);
    const voisine = deLaRubrique[index + sens];
    const courante = deLaRubrique[index];
    if (voisine === undefined || courante === undefined) return;
    onChanger({
      ...bibliotheque,
      phrases: phrases.map((p) => (p.id === courante.id ? voisine : p.id === voisine.id ? courante : p)),
    });
  };

  const majModele = (id: string, patch: Partial<Modele>): void =>
    onChanger({ ...bibliotheque, modeles: modeles.map((m) => (m.id === id ? { ...m, ...patch } : m)) });

  const exporter = (): void => {
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(new Blob([exporterBibliotheque(bibliotheque)], { type: "application/json" }));
    lien.download = "mes-phrases-mindcare.json";
    lien.click();
    URL.revokeObjectURL(lien.href);
  };

  const importer = (fichier: File): void => {
    void fichier.text().then((contenu) => {
      const lu = importerBibliotheque(contenu);
      if (!lu.ok) {
        setMessage(t.importErreur);
        return;
      }
      const connues = new Set(phrases.map((p) => `${p.rubrique}|${p.texte}`));
      const idsModeles = new Set(modeles.map((m) => m.id));
      const nouvellesPhrases = lu.bibliotheque.phrases.filter((p) => !connues.has(`${p.rubrique}|${p.texte}`));
      const nouveauxModeles = lu.bibliotheque.modeles.filter((m) => !idsModeles.has(m.id));
      onChanger({ phrases: [...phrases, ...nouvellesPhrases], modeles: [...modeles, ...nouveauxModeles] });
      setMessage(t.importOk(nouvellesPhrases.length + nouveauxModeles.length));
    });
  };

  const classeOnglet = (actif: boolean): string =>
    [
      "inline-flex min-h-target items-center rounded-xl border px-3 py-1.5 font-ui text-body font-semibold outline-none",
      "focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset",
      actif ? "border-action-600 bg-action-50 text-action-900" : "border-rule bg-card text-ink-500 hover:text-ink-900",
    ].join(" ");

  return createPortal(
    <>
      <div className="panneau-impression-voile" aria-hidden="true" onClick={onFermer} />
      <section role="dialog" aria-modal="true" aria-label={t.gerer} className="panneau-impression">
        <header className="flex items-center justify-between gap-3 border-b border-rule px-4 py-2">
          <h2 className="m-0 font-ui text-title font-bold text-ink-900">{t.gerer}</h2>
          <button
            ref={fermer}
            type="button"
            onClick={onFermer}
            className="inline-flex min-h-target items-center rounded-lg border border-rule bg-card px-4 font-ui text-body font-semibold text-ink-900 outline-none hover:border-action-600 focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
          >
            {t.fermer}
          </button>
        </header>

        <div className="panneau-impression-corps flex flex-col gap-4 pt-4">
          <div role="tablist" aria-label={t.gerer} className="flex flex-wrap gap-2">
            {RUBRIQUES.map((r) => (
              <button key={r} type="button" role="tab" aria-selected={onglet === r} className={classeOnglet(onglet === r)} onClick={() => setOnglet(r)}>
                {libelles[r]}
              </button>
            ))}
            <button type="button" role="tab" aria-selected={onglet === "modeles"} className={classeOnglet(onglet === "modeles")} onClick={() => setOnglet("modeles")}>
              {t.modeles}
            </button>
          </div>

          {onglet === "modeles" ? (
            <div className="flex flex-col gap-4">
              <p className="m-0 font-ui text-label text-ink-500">{t.modeleAide}</p>
              {modeles.length === 0 ? <p className="m-0 font-ui text-body text-ink-500">{t.modeleAucun}</p> : null}
              {modeles.map((m) => (
                <div key={m.id} className="flex flex-col gap-2 rounded-2xl border border-rule bg-card p-4">
                  <div className="flex items-end gap-2">
                    <label className="flex flex-1 flex-col gap-1 font-ui text-label font-semibold text-ink-500">
                      {t.modeleTitre}
                      <input className={classeChamp} value={m.titre} maxLength={80} onChange={(e) => majModele(m.id, { titre: e.target.value })} />
                    </label>
                    <Bouton rang="discret" onClick={() => onChanger({ ...bibliotheque, modeles: modeles.filter((x) => x.id !== m.id) })}>
                      {t.supprimer}
                    </Bouton>
                  </div>
                  <p className="m-0 font-ui text-label text-ink-500">{t.utilisations(m.usages)}</p>
                  <div className="flex flex-col gap-2">
                    {RUBRIQUES.map((r) => (
                      <label key={r} className="flex w-full flex-col gap-1 font-ui text-label font-semibold text-ink-500">
                        {libelles[r]}
                        <textarea
                          className={classeChamp}
                          rows={3}
                          maxLength={2000}
                          value={m.champs[r] ?? ""}
                          onChange={(e) => majModele(m.id, { champs: { ...m.champs, [r]: e.target.value } })}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <div>
                <Bouton
                  rang="principal"
                  onClick={() => onChanger({ ...bibliotheque, modeles: [...modeles, { id: nouvelId(), titre: t.modeleNouveau, champs: {}, usages: 0 }] })}
                >
                  {t.modeleNouveau}
                </Bouton>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-1 font-ui text-label font-semibold text-ink-500">
                  {t.nouvelle}
                  <input
                    className={classeChamp}
                    value={nouvelle}
                    maxLength={LONGUEUR_MAX_PHRASE}
                    onChange={(e) => setNouvelle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        ajouter();
                      }
                    }}
                  />
                </label>
                <Bouton rang="principal" onClick={ajouter}>
                  {t.ajouterBouton}
                </Bouton>
              </div>
              {deLaRubrique.length === 0 ? <p className="m-0 font-ui text-body text-ink-500">{t.aucune}</p> : null}
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {deLaRubrique.map((p, i) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-rule bg-card p-2">
                    <textarea
                      aria-label={p.texte}
                      className={`${classeChamp} min-w-0 flex-1`}
                      rows={2}
                      value={p.texte}
                      onChange={(e) => changerTexte(p.id, e.target.value)}
                    />
                    <span className="font-ui text-label text-ink-500">{t.utilisations(p.usages)}</span>
                    <Bouton rang="discret" taille="icone" etiquette={t.monter} disabled={i === 0} onClick={() => deplacer(p.id, -1)}>
                      ↑
                    </Bouton>
                    <Bouton rang="discret" taille="icone" etiquette={t.descendre} disabled={i === deLaRubrique.length - 1} onClick={() => deplacer(p.id, 1)}>
                      ↓
                    </Bouton>
                    <Bouton rang="discret" onClick={() => retirer(p.id)}>
                      {t.supprimer}
                    </Bouton>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <footer className="mt-auto flex flex-wrap items-center gap-3 border-t border-rule pt-3">
            <Bouton rang="secondaire" onClick={exporter}>
              {t.exporter}
            </Bouton>
            <label className="inline-flex min-h-target cursor-pointer items-center rounded-lg border border-rule bg-card px-4 font-ui text-body font-semibold text-ink-900 hover:border-action-600">
              {t.importer}
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f !== undefined) importer(f);
                  e.target.value = "";
                }}
              />
            </label>
            {message === null ? null : (
              <p role="status" className="m-0 font-ui text-label text-ink-700">
                {message}
              </p>
            )}
          </footer>
        </div>
      </section>
    </>,
    document.body,
  );
}
