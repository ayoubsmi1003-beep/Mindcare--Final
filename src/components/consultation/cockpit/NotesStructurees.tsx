"use client";

import { useEffect, useRef, useState } from "react";

import { Bouton, ChampTexte, ChampZoneTexte } from "@/components/ui";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import { fr } from "@/i18n/fr";
import { CHAMPS_SOAP, type ChampSoap } from "@/services/consultations";

import { ajouterPiste } from "./modele-cockpit";

const CLE_FAVORIS = "mindcare.cockpit.favoris";
const LONGUEUR_MAX_FAVORI = 140;

type Favoris = Partial<Record<ChampSoap, readonly string[]>>;

/** La lettre et la teinte active de chaque rubrique — l'onglet actif se voit. */
const ONGLETS: Readonly<
  Record<ChampSoap, { lettre: string; actif: string; pastille: string; puce: string }>
> = {
  subjective: {
    lettre: "S",
    actif: "border-azure-600 bg-azure-50 text-azure-700",
    pastille: "bg-azure-600",
    puce: "border-azure-100 bg-azure-50 text-azure-700 hover:border-azure-600",
  },
  objective: {
    lettre: "O",
    actif: "border-emeraude-600 bg-emeraude-50 text-emeraude-700",
    pastille: "bg-emeraude-600",
    puce: "border-emeraude-100 bg-emeraude-50 text-emeraude-700 hover:border-emeraude-600",
  },
  assessment: {
    lettre: "E",
    actif: "border-ambre-600 bg-ambre-50 text-ambre-700",
    pastille: "bg-ambre-600",
    puce: "border-ambre-100 bg-ambre-50 text-ambre-700 hover:border-ambre-600",
  },
  plan: {
    lettre: "C",
    actif: "border-violet-600 bg-violet-50 text-violet-700",
    pastille: "bg-violet-600",
    puce: "border-violet-100 bg-violet-50 text-violet-700 hover:border-violet-600",
  },
};

function lireFavoris(): Favoris {
  if (typeof window === "undefined") return {};
  try {
    const brut = window.localStorage.getItem(CLE_FAVORIS);
    if (brut === null) return {};
    const parsed: unknown = JSON.parse(brut);
    if (typeof parsed !== "object" || parsed === null) return {};
    const sortie: Record<string, readonly string[]> = {};
    for (const champ of CHAMPS_SOAP) {
      const v: unknown = (parsed as Record<string, unknown>)[champ];
      if (Array.isArray(v)) {
        sortie[champ] = v.filter((e): e is string => typeof e === "string").slice(0, 20);
      }
    }
    return sortie;
  } catch {
    return {};
  }
}

/**
 * La note clinique en éditeur à onglets — UNE rubrique visible à la fois.
 *
 * Quatre zones empilées forçaient un mur de textareas identiques ; en onglet,
 * la rubrique active a une vraie surface d'écriture (`lignes=5`) sans allonger
 * la page. Les pistes et `Mes formules` — désormais UNIQUES et liées à
 * l'onglet actif — insèrent via `onChanger`, donc via l'autosave existant :
 * aucune écriture propre. `action` porte l'état d'enregistrement et la
 * signature, à côté du titre qu'ils concernent.
 */
export function NotesStructurees({
  soap,
  onChanger,
  refs,
  micro,
  modifiable,
  libelles,
  action,
}: {
  readonly soap: Record<ChampSoap, string>;
  readonly onChanger: (champ: ChampSoap, v: string) => void;
  readonly refs: Readonly<Record<ChampSoap, React.RefObject<HTMLTextAreaElement | null>>>;
  readonly micro: (champ: ChampSoap) => React.ReactNode;
  readonly modifiable: boolean;
  readonly libelles: Readonly<Record<ChampSoap, { titre: string; indication: string }>>;
  readonly action?: React.ReactNode;
}): React.JSX.Element {
  const cockpit = fr.consultation.cockpit;
  const [actif, setActif] = useState<ChampSoap>("subjective");
  const [favoris, setFavoris] = useState<Favoris>(lireFavoris);
  const [saisieFavori, setSaisieFavori] = useState("");
  const [ajout, setAjout] = useState(false);
  const refsOnglets = useRef<Record<ChampSoap, HTMLButtonElement | null>>({
    subjective: null,
    objective: null,
    assessment: null,
    plan: null,
  });

  function choisirOnglet(champ: ChampSoap, focus = true): void {
    setActif(champ);
    setSaisieFavori("");
    if (focus) {
      requestAnimationFrame(() => refsOnglets.current[champ]?.focus());
    }
  }

  /**
   * Navigation clavier d'un vrai tablist WAI-ARIA : flèches, Home, End.
   * Sans elle, `role="tab"` promet un comportement que le clavier ne tient pas.
   */
  function surToucheOnglet(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void {
    const dernier = CHAMPS_SOAP.length - 1;
    let cible: ChampSoap | null = null;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        cible = CHAMPS_SOAP[(index + 1) % CHAMPS_SOAP.length] ?? null;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        cible = CHAMPS_SOAP[(index - 1 + CHAMPS_SOAP.length) % CHAMPS_SOAP.length] ?? null;
        break;
      case "Home":
        cible = CHAMPS_SOAP[0] ?? null;
        break;
      case "End":
        cible = CHAMPS_SOAP[dernier] ?? null;
        break;
      default:
        return;
    }
    if (cible === null) return;
    event.preventDefault();
    choisirOnglet(cible);
  }

  function memoriser(): void {
    const propre = saisieFavori.trim().slice(0, LONGUEUR_MAX_FAVORI);
    if (propre === "") return;
    const suivants = [...(favoris[actif] ?? []), propre];
    const etat: Favoris = { ...favoris, [actif]: suivants };
    setFavoris(etat);
    try {
      window.localStorage.setItem(CLE_FAVORIS, JSON.stringify(etat));
    } catch {
      // Stockage indisponible : les favoris vivent en mémoire de session.
    }
    setSaisieFavori("");
  }

  function retirer(texte: string): void {
    const suivants = (favoris[actif] ?? []).filter((f) => f !== texte);
    const etat: Favoris = { ...favoris, [actif]: suivants };
    setFavoris(etat);
    try {
      window.localStorage.setItem(CLE_FAVORIS, JSON.stringify(etat));
    } catch {
      // Stockage indisponible : voir `memoriser`.
    }
  }

  // Ctrl+1…4 : change de rubrique et replace le curseur dans la zone.
  useEffect(() => {
    const clavier = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const champ = CHAMPS_SOAP[Number(e.key) - 1];
      if (champ === undefined) return;
      e.preventDefault();
      choisirOnglet(champ, false);
      requestAnimationFrame(() => refs[champ].current?.focus());
    };
    document.addEventListener("keydown", clavier);
    return () => document.removeEventListener("keydown", clavier);
  });

  const classePuce = [
    "inline-flex min-h-target items-center rounded-full border px-3.5 py-1.5 text-start",
    "font-ui text-body font-medium transition duration-quick ease-out hover:-translate-y-px hover:shadow-lift1",
    "active:scale-95 outline-none focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset",
  ].join(" ");

  return (
    <section
      aria-label={cockpit.notesTitre}
      className="flex scroll-mt-28 flex-col gap-3 rounded-2xl border border-action-100 bg-card p-4 shadow-elevee"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="sr-only">{cockpit.notesTitre}</h2>
        <div role="tablist" aria-label={cockpit.notesTitre} className="flex flex-wrap gap-2">
          {CHAMPS_SOAP.map((champ, index) => {
            const onglet = ONGLETS[champ];
            const estActif = champ === actif;
            const rempli = soap[champ].trim() !== "";
            return (
              <button
                key={champ}
                id={`onglet-${champ}`}
                type="button"
                role="tab"
                aria-selected={estActif}
                aria-controls={`panneau-${champ}`}
                tabIndex={estActif ? 0 : -1}
                ref={(element) => {
                  refsOnglets.current[champ] = element;
                }}
                onClick={() => choisirOnglet(champ, false)}
                onKeyDown={(event) => surToucheOnglet(event, index)}
                className={[
                  "inline-flex min-h-target items-center gap-2 rounded-xl border px-3 py-1.5",
                  "font-ui text-body font-semibold",
                  "transition duration-quick ease-out",
                  "outline-none focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset",
                  estActif
                    ? onglet.actif
                    : "border-rule bg-card text-ink-500 hover:border-ink-300 hover:text-ink-900",
                ].join(" ")}
              >
                <span
                  aria-hidden="true"
                  className={[
                    "inline-flex h-5 w-5 items-center justify-center rounded-md font-ui text-label font-bold",
                    estActif ? "bg-card text-ink-900 shadow-lift1" : `${onglet.pastille} text-on-brand`,
                  ].join(" ")}
                >
                  {onglet.lettre}
                </span>
                {libelles[champ].titre}
                <span aria-hidden="true" className="font-ui text-label">
                  {rempli ? "✓" : ""}
                </span>
              </button>
            );
          })}
        </div>
        {action ?? null}
      </div>

      {/*
        Toutes les zones restent montées (`hidden`, pas de démontage) : les
        `ref` de dictée doivent survivre au changement d'onglet, et un test
        comme une dictée en vol écrivent dans une référence qui ne doit jamais
        devenir nulle — même motif que la séance montée de la page.
      */}
      {CHAMPS_SOAP.map((champ) => (
        <div
          key={champ}
          id={`panneau-${champ}`}
          role="tabpanel"
          aria-labelledby={`onglet-${champ}`}
          hidden={champ !== actif}
          className={champ === actif ? "flex flex-col gap-3" : "hidden"}
        >
          <ChampZoneTexte
            libelle={libelles[champ].titre}
            indication={libelles[champ].indication}
            valeur={soap[champ]}
            onChange={(v) => onChanger(champ, v)}
            zoneRef={refs[champ]}
            lignes={14}
            clinique
            action={modifiable && champ === actif ? micro(champ) : undefined}
          />
        </div>
      ))}

      {modifiable ? (
        <div className="flex flex-col gap-2 border-t border-rule pt-3">
          <p className="m-0 font-ui text-label font-semibold text-ink-500">
            {frConsultationCockpit.phrases.titre} — {libelles[actif].titre}
          </p>
          <div className="flex flex-wrap gap-2">
            {cockpit.pistes[actif].map((piste) => (
              <button
                key={piste}
                type="button"
                title={piste}
                className={[classePuce, ONGLETS[actif].puce].join(" ")}
                onClick={() => onChanger(actif, ajouterPiste(soap[actif], piste))}
              >
                {piste}
              </button>
            ))}
            {(favoris[actif] ?? []).map((f) => (
              <span key={f} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  title={f}
                  className={[classePuce, ONGLETS[actif].puce].join(" ")}
                  onClick={() => onChanger(actif, ajouterPiste(soap[actif], f))}
                >
                  {f}
                </button>
                <Bouton
                  rang="discret"
                  taille="icone"
                  onClick={() => retirer(f)}
                  etiquette={`${cockpit.favoriRetirer} — ${f}`}
                >
                  ×
                </Bouton>
              </span>
            ))}
            <button
              type="button"
              aria-expanded={ajout}
              onClick={() => setAjout((v) => !v)}
              className={[
                classePuce,
                "gap-1.5 border-dashed border-ink-300 bg-card text-ink-700 hover:border-action-600",
              ].join(" ")}
            >
              <span aria-hidden="true">+</span>
              {frConsultationCockpit.phrases.ajouter}
            </button>
          </div>
          {ajout ? (
            <div className="flex flex-wrap items-end gap-2">
              <span className="min-w-40 flex-1">
                <ChampTexte
                  libelle={frConsultationCockpit.phrases.nouvelle}
                  valeur={saisieFavori}
                  onChange={setSaisieFavori}
                />
              </span>
              <Bouton rang="principal" onClick={memoriser}>
                {cockpit.favoriMemoriser}
              </Bouton>
            </div>
          ) : (
            <p className="m-0 font-ui text-label text-ink-500">{frConsultationCockpit.phrases.aide}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
