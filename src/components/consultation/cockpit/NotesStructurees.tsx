"use client";

import { useEffect, useRef, useState } from "react";

import { Bouton, ChampTexte, ChampZoneTexte } from "@/components/ui";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import { fr } from "@/i18n/fr";
import { CHAMPS_SOAP, type ChampSoap } from "@/services/consultations";
import {
  LONGUEUR_MAX_PHRASE,
  RUBRIQUES,
  classerParUsage,
  declencheurSlash,
  filtrer,
  nouvelId,
  resoudreVariables,
  stockageLocal,
  type Bibliotheque,
  type ContexteVariables,
  type Modele,
} from "@/services/phrases/phrases";

import { ecouterCommandes, type CommandeConsultation } from "./commandes-consultation";
import { GestionnairePhrases } from "./GestionnairePhrases";
import { ajouterPiste } from "./modele-cockpit";

/**
 * L'anneau de complétion SOAP : n rubriques remplies sur 4. L'arc grandit en
 * douceur (transition CSS) ; le texte « n/4 » double l'image pour le lecteur
 * d'écran et pour ceux qui ne distinguent pas les couleurs.
 */
function AnneauCompletion({ remplis, total }: { readonly remplis: number; readonly total: number }): React.JSX.Element {
  const rayon = 9;
  const circonference = 2 * Math.PI * rayon;
  return (
    <span
      role="img"
      aria-label={frConsultationCockpit.anneau(remplis, total)}
      className="inline-flex items-center gap-1.5 font-ui text-label font-semibold tabular-nums text-ink-700"
    >
      <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
        <g transform="rotate(-90 12 12)" fill="none" strokeWidth="3" strokeLinecap="round">
          <circle cx="12" cy="12" r={rayon} stroke="currentColor" className="text-rule" />
          <circle
            cx="12"
            cy="12"
            r={rayon}
            stroke="currentColor"
            className="text-action-600 transition-all duration-normal ease-out"
            strokeDasharray={`${String((circonference * remplis) / total)} ${String(circonference)}`}
          />
        </g>
      </svg>
      {remplis}/{total}
    </span>
  );
}

/** Une ligne du menu « / » : une phrase (fixe ou de la praticienne) ou un modèle complet. */
interface Candidat {
  readonly cle: string;
  readonly libelle: string;
  readonly texte?: string;
  readonly phraseId?: string;
  readonly modele?: Modele;
}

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
  variables,
}: {
  /** Valeurs réelles de la séance pour {prenom}, {date}, {age} (jamais de valeur inventée). */
  readonly variables: ContexteVariables;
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
  const [bib, setBib] = useState<Bibliotheque>(() => stockageLocal.lire());
  const [slash, setSlash] = useState<{ readonly debut: number; readonly requete: string } | null>(null);
  const [indexSlash, setIndexSlash] = useState(0);
  const [gestion, setGestion] = useState(false);
  /** La puce qui vient d'insérer son texte « pop » (retour de geste, 400 ms). */
  const [popCle, setPopCle] = useState<string | null>(null);
  const faireSauter = (cle: string): void => {
    setPopCle(cle);
    window.setTimeout(() => setPopCle((c) => (c === cle ? null : c)), 400);
  };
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

  function majBib(suivante: Bibliotheque): void {
    setBib(suivante);
    stockageLocal.ecrire(suivante);
  }

  function ajouterPhrase(texte: string): void {
    const propre = texte.trim().slice(0, LONGUEUR_MAX_PHRASE);
    if (propre === "") return;
    majBib({ ...bib, phrases: [...bib.phrases, { id: nouvelId(), rubrique: actif, texte: propre, usages: 0 }] });
  }

  function memoriser(): void {
    ajouterPhrase(saisieFavori);
    setSaisieFavori("");
    setAjout(false);
  }

  function retirer(id: string): void {
    majBib({ ...bib, phrases: bib.phrases.filter((p) => p.id !== id) });
  }

  function compterUsage(phraseId: string | undefined, modele: Modele | undefined): void {
    if (phraseId !== undefined) {
      majBib({ ...bib, phrases: bib.phrases.map((p) => (p.id === phraseId ? { ...p, usages: p.usages + 1 } : p)) });
    } else if (modele !== undefined) {
      majBib({ ...bib, modeles: bib.modeles.map((m) => (m.id === modele.id ? { ...m, usages: m.usages + 1 } : m)) });
    }
  }

  const phrasesActives = classerParUsage(bib.phrases.filter((p) => p.rubrique === actif));

  /** Le menu « / » : mes phrases (les plus utilisées d'abord), les pistes fixes, puis les modèles. */
  const candidats: readonly Candidat[] =
    slash === null
      ? []
      : filtrer(
          [
            ...phrasesActives.map((p): Candidat => ({ cle: p.id, libelle: p.texte, texte: p.texte, phraseId: p.id })),
            ...cockpit.pistes[actif].map((piste): Candidat => ({ cle: `piste:${piste}`, libelle: piste, texte: piste })),
            ...classerParUsage(bib.modeles).map(
              (m): Candidat => ({ cle: m.id, libelle: frConsultationCockpit.phrases.modeleLibelle(m.titre), modele: m }),
            ),
          ],
          slash.requete,
          (c) => c.libelle,
        ).slice(0, 8);

  /** Remplace « /requête » par la phrase, ou remplit plusieurs rubriques avec un modèle. */
  function inserer(c: Candidat): void {
    const zone = refs[actif].current;
    if (slash === null || zone === null) return;
    const valeur = soap[actif];
    const caret = zone.selectionStart;
    const avant = valeur.slice(0, slash.debut);
    const apres = valeur.slice(caret);
    setSlash(null);

    if (c.texte !== undefined) {
      const texte = resoudreVariables(c.texte, variables);
      onChanger(actif, avant + texte + apres);
      const curseur = avant.length + texte.length;
      requestAnimationFrame(() => {
        zone.focus();
        zone.setSelectionRange(curseur, curseur);
      });
    } else if (c.modele !== undefined) {
      const { champs } = c.modele;
      for (const champ of RUBRIQUES) {
        const base = champ === actif ? avant + apres : soap[champ];
        const part = champs[champ];
        if (part === undefined || part.trim() === "") {
          if (champ === actif) onChanger(champ, base);
          continue;
        }
        const texte = resoudreVariables(part, variables);
        onChanger(champ, base.trim() === "" ? texte : `${base.replace(/\s+$/u, "")}\n${texte}`);
      }
    }
    compterUsage(c.phraseId, c.modele);
  }

  /** Clavier de la zone de note : menu « / » (↑ ↓ Entrée Échap) et Ctrl+Maj+F. */
  function surToucheZone(e: React.KeyboardEvent<HTMLDivElement>): void {
    const cible = e.target;
    if (!(cible instanceof HTMLTextAreaElement)) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      ajouterPhrase(cible.value.slice(cible.selectionStart, cible.selectionEnd));
      return;
    }
    if (slash === null) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setSlash(null);
    } else if (candidats.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setIndexSlash((i) => (i + (e.key === "ArrowDown" ? 1 : candidats.length - 1)) % candidats.length);
    } else if (candidats.length > 0 && (e.key === "Enter" || e.key === "Tab")) {
      const choisi = candidats[Math.min(indexSlash, candidats.length - 1)];
      if (choisi !== undefined) {
        e.preventDefault();
        inserer(choisi);
      }
    }
  }

  // Commandes de la palette d'actions : changer de rubrique, ouvrir « Mes phrases ».
  const surCommande = useRef<(c: CommandeConsultation) => void>(() => undefined);
  surCommande.current = (c) => {
    if (c.type === "rubrique") {
      choisirOnglet(c.champ, false);
      requestAnimationFrame(() => refs[c.champ].current?.focus());
    } else if (c.type === "phrases" && modifiable) {
      setGestion(true);
    }
  };
  useEffect(() => ecouterCommandes((c) => surCommande.current(c)), []);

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
        <div className="flex items-center gap-3">
          <AnneauCompletion
            remplis={CHAMPS_SOAP.filter((c) => soap[c].trim() !== "").length}
            total={CHAMPS_SOAP.length}
          />
          {action ?? null}
        </div>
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
          className={champ === actif ? "relative flex flex-col gap-3" : "hidden"}
          onKeyDownCapture={champ === actif ? surToucheZone : undefined}
          onInput={
            champ === actif
              ? (e) => {
                  const t = e.target;
                  if (!modifiable || !(t instanceof HTMLTextAreaElement)) return;
                  setSlash(declencheurSlash(t.value, t.selectionStart));
                  setIndexSlash(0);
                }
              : undefined
          }
          onBlur={champ === actif ? () => setSlash(null) : undefined}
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
          {champ === actif && slash !== null ? (
            <ul
              role="listbox"
              aria-label={frConsultationCockpit.phrases.slashEtiquette}
              onMouseDown={(e) => e.preventDefault()}
              className="absolute inset-x-4 top-20 z-panneau m-0 flex max-h-liste list-none flex-col gap-0.5 overflow-y-auto rounded-xl border border-rule bg-card p-1 shadow-elevee"
            >
              {candidats.length === 0 ? (
                <li className="px-3 py-2 font-ui text-label text-ink-500">{frConsultationCockpit.phrases.slashAucun}</li>
              ) : (
                candidats.map((c, i) => (
                  <li
                    key={c.cle}
                    role="option"
                    aria-selected={i === indexSlash}
                    onClick={() => inserer(c)}
                    className={[
                      "cursor-pointer break-words rounded-lg px-3 py-2 font-ui text-body text-ink-900",
                      i === indexSlash ? "bg-action-50 ring-1 ring-action-600" : "hover:bg-action-50",
                    ].join(" ")}
                  >
                    {c.libelle}
                  </li>
                ))
              )}
            </ul>
          ) : null}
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
                className={[classePuce, ONGLETS[actif].puce, popCle === `piste:${piste}` ? "animate-pop" : ""].join(" ")}
                onClick={() => {
                  onChanger(actif, ajouterPiste(soap[actif], piste));
                  faireSauter(`piste:${piste}`);
                }}
              >
                {piste}
              </button>
            ))}
            {phrasesActives.map((p) => (
              <span key={p.id} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  title={p.texte}
                  className={[classePuce, ONGLETS[actif].puce, popCle === p.id ? "animate-pop" : ""].join(" ")}
                  onClick={() => {
                    onChanger(actif, ajouterPiste(soap[actif], resoudreVariables(p.texte, variables)));
                    compterUsage(p.id, undefined);
                    faireSauter(p.id);
                  }}
                >
                  {p.texte}
                </button>
                <Bouton
                  rang="discret"
                  taille="icone"
                  onClick={() => retirer(p.id)}
                  etiquette={`${cockpit.favoriRetirer} — ${p.texte}`}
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
              <span className="min-w-0 flex-1">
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
          <div>
            <Bouton rang="discret" taille="compact" onClick={() => setGestion(true)}>
              {frConsultationCockpit.phrases.gerer}
            </Bouton>
          </div>
        </div>
      ) : null}

      {gestion ? (
        <GestionnairePhrases
          bibliotheque={bib}
          onChanger={majBib}
          libelles={{
            subjective: libelles.subjective.titre,
            objective: libelles.objective.titre,
            assessment: libelles.assessment.titre,
            plan: libelles.plan.titre,
          }}
          rubriqueInitiale={actif}
          onFermer={() => setGestion(false)}
        />
      ) : null}
    </section>
  );
}
