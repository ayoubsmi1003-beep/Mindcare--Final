"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Bouton, BlocErreur, EtatVide, Icone, Squelette } from "@/components/ui";
import { dateCivile, heure, jourLong } from "@/components/patients/format";
import { cliniqueUi } from "@/i18n/clinical-ui";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import { fr } from "@/i18n/fr";
import { getConsultation, type ChampSoap, type Consultation } from "@/services/consultations";
import { analyzeSession, chargerAnalyse, type AnalyseSeance } from "@/services/jarvis";
import { listPatientTimeline, type TimelineEvent } from "@/services/patients";
import { filtrer } from "@/services/phrases/phrases";

import { enqueueChargeSeance } from "./charge-seance";
import { comparerNotes } from "./diff-notes";
import { extrait, resumeDeSeance } from "./resume-seance";

const t = frConsultationCockpit.historique;
const MAX_SEANCES = 50;
/** Garde-fou de la recherche dans les notes : 3 lectures par séance, sérialisées. */
const MAX_RECHERCHE = 24;
const AUTO_SYNTHESES = 8;

type Periode = "3" | "6" | "12" | "tout";

interface Charge {
  readonly seance: Consultation | null;
  readonly analyse: AnalyseSeance | null;
  readonly erreur: string | undefined;
}

const RUBRIQUES_LECTURE: readonly {
  readonly champ: ChampSoap;
  readonly bord: string;
  readonly titre: string;
}[] = [
  { champ: "subjective", bord: "border-azure-600", titre: frConsultationCockpit.reprise.rubriques.subjective },
  { champ: "objective", bord: "border-emeraude-600", titre: frConsultationCockpit.reprise.rubriques.objective },
  { champ: "assessment", bord: "border-ambre-600", titre: frConsultationCockpit.reprise.rubriques.assessment },
  { champ: "plan", bord: "border-violet-600", titre: frConsultationCockpit.reprise.rubriques.plan },
];

function dureeMinutes(c: Consultation | null): number | null {
  if (c === null || c.endedAt === null) return null;
  const ms = Date.parse(c.endedAt) - Date.parse(c.startedAt);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 60_000) : null;
}

function texteRecherchable(c: Charge | undefined, a: AnalyseSeance | null | undefined): string {
  const soap = c?.seance?.note?.soap;
  const resume = resumeDeSeance(c?.analyse ?? a ?? null, c?.seance ?? null).texte;
  return [soap?.subjective, soap?.objective, soap?.assessment, soap?.plan, resume].filter(Boolean).join(" ");
}

/**
 * Séances précédentes en maître / détail.
 *
 * À gauche, la frise : date, praticienne, durée et SYNTHÈSE d'une ligne de
 * chaque séance. À droite, la lecture : synthèse complète (analyse enregistrée,
 * sinon résumé factuel), puis S/O/E/C colorés, reprise dans la note en cours et
 * comparaison douce avec la séance précédente.
 *
 * Aucune lecture au montage de la page : ce composant n'existe qu'à
 * l'ouverture de l'onglet. Les synthèses se lisent seules (1 lecture) pour les
 * premières séances ; les notes complètes à la sélection ou à la demande
 * explicite de recherche.
 */
export function HistoriqueMaitreDetail({
  patientId,
  consultationActuelleId,
  onReprendre,
}: {
  readonly patientId: string;
  readonly consultationActuelleId: string;
  readonly onReprendre?: (champ: ChampSoap, texte: string) => void;
}): React.JSX.Element {
  const [evenements, setEvenements] = useState<readonly TimelineEvent[] | undefined>(undefined);
  const [erreur, setErreur] = useState<string | undefined>(undefined);
  const [selection, setSelection] = useState<string | null>(null);
  const [periode, setPeriode] = useState<Periode>("tout");
  const [recherche, setRecherche] = useState("");
  const [comparer, setComparer] = useState(false);
  const [charges, setCharges] = useState<Readonly<Record<string, Charge>>>({});
  const [analyses, setAnalyses] = useState<Readonly<Record<string, AnalyseSeance | null>>>({});
  const [lectureTotale, setLectureTotale] = useState(false);
  const [analyseEnCours, setAnalyseEnCours] = useState<string | null>(null);
  const [erreurAnalyse, setErreurAnalyse] = useState<string | undefined>(undefined);
  const demandes = useRef(new Set<string>());

  const charger = useCallback((): void => {
    setErreur(undefined);
    setEvenements(undefined);
    void listPatientTimeline(patientId, null, MAX_SEANCES).then((result) => {
      if (!result.ok) {
        setErreur(result.error.message);
        setEvenements([]);
        return;
      }
      const liste = result.data.evenements.filter(
        (e) => e.eventType === "consultation" && e.labelKey === "consultation_close" && e.eventId !== consultationActuelleId,
      );
      setEvenements(liste);
      setSelection(liste[0]?.eventId ?? null);
    });
  }, [patientId, consultationActuelleId]);

  useEffect(charger, [charger]);

  const lireAnalyse = useCallback((id: string): void => {
    const cle = `a:${id}`;
    if (demandes.current.has(cle)) return;
    demandes.current.add(cle);
    void enqueueChargeSeance(() => chargerAnalyse(id)).then((r) => {
      setAnalyses((p) => ({ ...p, [id]: r.ok ? r.data : null }));
    });
  }, []);

  const lireComplet = useCallback((id: string): void => {
    const cle = `c:${id}`;
    if (demandes.current.has(cle)) return;
    demandes.current.add(cle);
    void enqueueChargeSeance(() => Promise.all([getConsultation(id), chargerAnalyse(id)])).then(([s, a]) => {
      setCharges((p) => ({
        ...p,
        [id]: { seance: s.ok ? s.data : null, analyse: a.ok ? a.data : null, erreur: s.ok ? undefined : s.error.message },
      }));
    });
  }, []);

  // Les synthèses d'une ligne : les premières séances, en 1 lecture chacune.
  useEffect(() => {
    (evenements ?? []).slice(0, AUTO_SYNTHESES).forEach((e) => lireAnalyse(e.eventId));
  }, [evenements, lireAnalyse]);

  // La séance sélectionnée se lit en entier.
  useEffect(() => {
    if (selection !== null) lireComplet(selection);
  }, [selection, lireComplet]);

  const borne = useMemo(() => {
    if (periode === "tout") return null;
    const d = new Date();
    d.setMonth(d.getMonth() - Number(periode));
    return d.getTime();
  }, [periode]);

  const dansPeriode = useMemo(
    () => (evenements ?? []).filter((e) => borne === null || Date.parse(e.occurredAt) >= borne),
    [evenements, borne],
  );

  const q = recherche.trim();
  const aLire = dansPeriode.slice(0, MAX_RECHERCHE).filter((e) => charges[e.eventId] === undefined);

  const visibles = useMemo(
    () =>
      q === ""
        ? dansPeriode
        : filtrer(dansPeriode, q, (e) =>
            `${jourLong(e.occurredAt) ?? ""} ${e.practitionerName ?? ""} ${texteRecherchable(charges[e.eventId], analyses[e.eventId])}`,
          ),
    [dansPeriode, q, charges, analyses],
  );

  const lireToutPourChercher = (): void => {
    setLectureTotale(true);
    dansPeriode.slice(0, MAX_RECHERCHE).forEach((e) => lireComplet(e.eventId));
  };

  const analyser = (id: string): void => {
    setErreurAnalyse(undefined);
    setAnalyseEnCours(id);
    void analyzeSession(id).then((r) => {
      setAnalyseEnCours(null);
      if (!r.ok) {
        setErreurAnalyse(cliniqueUi.resume.analyseIndisponible);
        return;
      }
      const analyse = r.data;
      setCharges((p) => ({ ...p, [id]: { seance: p[id]?.seance ?? null, analyse, erreur: p[id]?.erreur } }));
      setAnalyses((p) => ({ ...p, [id]: analyse }));
    });
  };

  // La séance précédente de celle qu'on lit (pour la comparaison) : lue seulement si on compare.
  const idPrecedent = useMemo(() => {
    const liste = evenements ?? [];
    const i = liste.findIndex((e) => e.eventId === selection);
    return i >= 0 ? (liste[i + 1]?.eventId ?? null) : null;
  }, [evenements, selection]);

  useEffect(() => {
    if (comparer && idPrecedent !== null) lireComplet(idPrecedent);
  }, [comparer, idPrecedent, lireComplet]);

  if (erreur !== undefined) {
    return <BlocErreur message={erreur} action={<Bouton onClick={charger}>{fr.actions.reessayer}</Bouton>} />;
  }
  if (evenements === undefined) return <Squelette lignes={6} />;
  if (evenements.length === 0) return <EtatVide message={fr.consultation.historiqueVide} icone="resume" />;

  const courant = selection === null ? undefined : charges[selection];
  const precedent = idPrecedent === null ? undefined : evenements.find((e) => e.eventId === idPrecedent);
  const chargePrecedent = precedent === undefined ? undefined : charges[precedent.eventId];
  const resumeCourant = courant === undefined ? null : resumeDeSeance(courant.analyse, courant.seance);

  const classeChamp =
    "min-h-target rounded-lg border border-rule bg-card px-3 py-2 font-ui text-body text-ink-900 outline-none focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset";

  return (
    <div className="grid grid-cols-1 items-start gap-4 desktop:grid-cols-maitre-detail">
      <section aria-label={t.liste} className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1 font-ui text-label font-semibold text-ink-500">
            {t.rechercher}
            <input
              type="search"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              className={classeChamp}
            />
          </label>
          <label className="flex flex-col gap-1 font-ui text-label font-semibold text-ink-500">
            {t.periode}
            <select value={periode} onChange={(e) => setPeriode(e.target.value as Periode)} className={classeChamp}>
              {(Object.keys(t.periodes) as Periode[]).map((p) => (
                <option key={p} value={p}>
                  {t.periodes[p]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {q !== "" && aLire.length > 0 ? (
          <div className="flex flex-col gap-1">
            <Bouton rang="secondaire" taille="compact" onClick={lireToutPourChercher} disabled={lectureTotale}>
              {lectureTotale ? t.lecture : t.lirePourChercher(Math.min(aLire.length, MAX_RECHERCHE))}
            </Bouton>
          </div>
        ) : null}

        {visibles.length === 0 ? (
          <p className="m-0 font-ui text-body text-ink-500">{t.aucuneCorrespondance}</p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {visibles.map((e) => {
              const actif = e.eventId === selection;
              const c = charges[e.eventId];
              const a = analyses[e.eventId];
              const resume = c !== undefined ? resumeDeSeance(c.analyse, c.seance) : a != null ? resumeDeSeance(a, null) : null;
              const duree = dureeMinutes(c?.seance ?? null);
              return (
                <li key={e.eventId}>
                  <button
                    type="button"
                    aria-current={actif ? "true" : undefined}
                    onClick={() => setSelection(e.eventId)}
                    className={[
                      "flex w-full flex-col gap-1 rounded-xl border border-s-4 bg-card px-3 py-2 text-start outline-none transition duration-quick",
                      "hover:-translate-y-px hover:shadow-lift1 focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset",
                      actif ? "border-action-600 bg-action-50" : "border-rule hover:border-action-600",
                    ].join(" ")}
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="break-words font-ui text-body font-semibold text-ink-900">
                        {jourLong(e.occurredAt) ?? cliniqueUi.commun.dateInconnue} · {heure(e.occurredAt)}
                      </span>
                      {duree === null ? null : (
                        <span className="font-ui text-label tabular-nums text-ink-500">{t.duree(duree)}</span>
                      )}
                    </span>
                    {e.practitionerName === null ? null : (
                      <span className="break-words font-ui text-label text-ink-500">{e.practitionerName}</span>
                    )}
                    {resume !== null && resume.source !== "aucun" ? (
                      <span className="break-words font-ui text-label text-ink-700">
                        <span className="me-1.5 font-semibold text-action-700">
                          {resume.source === "analyse" ? cliniqueUi.resume.synthese : cliniqueUi.resume.syntheseFactuelle}
                        </span>
                        {extrait(resume.texte, 160)}
                      </span>
                    ) : a === null && c === undefined ? (
                      <span className="font-ui text-label text-ink-500">{frConsultationCockpit.synthese.aucune}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section aria-live="polite" className="flex min-w-0 flex-col gap-4">
        {selection === null || courant === undefined ? (
          selection === null ? (
            <p className="m-0 font-ui text-body text-ink-500">{t.choisir}</p>
          ) : (
            <Squelette lignes={6} />
          )
        ) : (
          <>
            <header className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="m-0 font-ui text-heading font-bold text-ink-900">
                {cliniqueUi.seances.seanceDu(
                  jourLong(courant.seance?.startedAt ?? "") ?? cliniqueUi.commun.dateInconnue,
                  heure(courant.seance?.startedAt ?? ""),
                )}
              </h3>
              <Link
                href={`/consultation/${selection}`}
                className="inline-flex min-h-target items-center gap-2 font-ui text-label font-semibold text-action-700 outline-none hover:text-action-900 focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
              >
                {t.ouvrir}
                <Icone nom="fleche" taille={16} />
              </Link>
            </header>

            {courant.erreur === undefined ? null : (
              <p role="alert" className="m-0 font-ui text-label text-attention-ink">
                {courant.erreur}
              </p>
            )}

            {resumeCourant === null || resumeCourant.source === "aucun" ? (
              <p className="m-0 font-ui text-label text-ink-500">{frConsultationCockpit.synthese.aucune}</p>
            ) : (
              <div className="flex max-w-lecture flex-col gap-2 rounded-2xl border border-action-100 bg-action-50 p-4">
                <span className="font-ui text-eyebrow font-semibold uppercase tracking-eyebrow text-action-700">
                  {resumeCourant.source === "analyse" ? cliniqueUi.resume.synthese : cliniqueUi.resume.syntheseFactuelle}
                </span>
                <p className="m-0 whitespace-pre-line break-words font-ui text-notes text-ink-900">
                  {resumeCourant.texte}
                </p>
                {resumeCourant.actions.length === 0 ? null : (
                  <div className="flex flex-wrap gap-1.5">
                    {resumeCourant.actions.slice(0, 5).map((action) => (
                      <span key={action} className="rounded-full border border-rule bg-card px-2.5 py-0.5 font-ui text-label text-ink-700">
                        {action}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {courant.analyse === null || !courant.analyse.aJour ? (
              <div className="flex flex-col gap-1">
                <div>
                  <Bouton rang="secondaire" taille="compact" onClick={() => analyser(selection)} disabled={analyseEnCours === selection}>
                    {analyseEnCours === selection
                      ? cliniqueUi.resume.analyseEnCoursCourt
                      : courant.analyse === null
                        ? cliniqueUi.resume.analyser
                        : cliniqueUi.resume.analyseRelancer}
                  </Bouton>
                </div>
                {erreurAnalyse === undefined ? null : (
                  <p role="alert" className="m-0 font-ui text-label text-attention-ink">
                    {erreurAnalyse}
                  </p>
                )}
              </div>
            ) : null}

            {precedent === undefined ? null : (
              <label className="inline-flex min-h-target items-center gap-2 font-ui text-label font-semibold text-ink-700">
                <input type="checkbox" checked={comparer} onChange={(e) => setComparer(e.target.checked)} />
                {t.comparer}
              </label>
            )}
            {comparer && precedent !== undefined ? (
              <p className="m-0 font-ui text-label text-ink-500">
                {t.legende(dateCivile(precedent.occurredAt.slice(0, 10)) ?? precedent.occurredAt.slice(0, 10))}
              </p>
            ) : null}

            {courant.seance?.note == null ? (
              <p className="m-0 font-ui text-body text-ink-500">{t.notesVides}</p>
            ) : (
              <div className="flex max-w-lecture flex-col gap-4">
                {RUBRIQUES_LECTURE.map(({ champ, bord, titre }) => {
                  const texte = courant.seance?.note?.soap[champ] ?? "";
                  if (texte.trim() === "") return null;
                  // Tant que la séance précédente n'est pas lue, rien n'est surligné
                  // (tout paraîtrait « nouveau » à tort).
                  const lignes = comparerNotes(
                    comparer && chargePrecedent !== undefined ? (chargePrecedent.seance?.note?.soap[champ] ?? "") : texte,
                    texte,
                  );
                  return (
                    <article key={champ} className={["flex flex-col gap-1.5 border-s-4 ps-4", bord].join(" ")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="m-0 font-ui text-body font-bold text-ink-900">{titre}</h4>
                        {onReprendre === undefined ? null : (
                          <button
                            type="button"
                            onClick={() => onReprendre(champ, texte.trim())}
                            className="inline-flex min-h-target items-center rounded-full border border-action-100 bg-action-50 px-3 font-ui text-label font-semibold text-action-900 outline-none hover:border-action-600 focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
                          >
                            {champ === "plan" ? frConsultationCockpit.reprise.plan : frConsultationCockpit.reprise.copier(titre)}
                          </button>
                        )}
                      </div>
                      <div className="flex flex-col gap-1">
                        {lignes.map((l, i) => (
                          <p
                            key={`${champ}-${String(i)}`}
                            className={[
                              "m-0 whitespace-pre-line break-words font-ui text-notes text-ink-900",
                              comparer && l.nouvelle ? "rounded-md bg-ambre-50 px-1.5" : "",
                            ].join(" ")}
                          >
                            {l.texte}
                          </p>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

