"use client";
/**
 * Suivi entre les séances (Aftercare V2). Deux portes en lecture seule, auditées en SQL :
 * `list_aftercare_radar` (classement) puis `get_aftercare_series` (le patient choisi).
 * L'écran ORDONNE l'attention ; il ne diagnostique pas et n'écrit rien. Les gestes (mission, réponse)
 * restent dans l'espace Aftercare du dossier, derrière la confirmation existante.
 * Tous les visuels sont calculés côté client à partir de ces deux réponses : aucune donnée inventée,
 * chaque patient comparé à ses propres semaines.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { listAftercareRadar, getAftercareSeries, type AftercareRadarRow, type AftercareSeries } from "@/services/aftercare";
import { suivi } from "@/i18n/suivi";
import { Etincelle, HumeurTraitement, GrilleRegularite, Delta, OrbiteRadar, MiniBarres, Anneau, CalendrierHumeur, SemaineType, Emotions, bandeDe, type Bande } from "./Graphes";
import "./suivi.css";

function Compteur({ valeur }: { valeur: number }): React.JSX.Element {
  const [vu, setVu] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setVu(valeur); return; }
    let f = 0; const debut = performance.now();
    const pas = (t: number) => { const k = Math.min(1, (t - debut) / 700); setVu(Math.round(valeur * (1 - Math.pow(1 - k, 3)))); if (k < 1) f = requestAnimationFrame(pas); };
    f = requestAnimationFrame(pas); return () => cancelAnimationFrame(f);
  }, [valeur]);
  return <>{vu.toLocaleString("fr-DZ")}</>;
}

const initiales = (r: AftercareRadarRow) => `${r.first_name.trim()[0] ?? ""}${r.last_name.trim()[0] ?? ""}`.toUpperCase();
const BANDES = ["regarder", "suivre", "stable"] as const;
type Jour = AftercareSeries["days"][number];
const moyenne = (l: readonly Jour[], f: (d: Jour) => number | null) => { const v = l.map(f).filter((x): x is number => x !== null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const regularite = (l: readonly Jour[]) => { const t = l.reduce((a, d) => a + d.taken, 0), m = l.reduce((a, d) => a + d.missed, 0); return t + m ? t / (t + m) : null; };
const niveau = (v: number | null) => (v === null ? "—" : suivi.graphe.niveaux[Math.max(0, Math.min(2, Math.round(v) - 1))]!);
const heureAlger = () => Number(new Intl.DateTimeFormat("fr-DZ", { timeZone: "Africa/Algiers", hour: "2-digit", hourCycle: "h23" }).format(new Date()));

/** Les quatre chiffres « comparé à elle-même » : 14 derniers jours contre les 4 semaines d'avant. */
function Comparaison({ jours }: { jours: readonly Jour[] }): React.JSX.Element {
  const r = jours.slice(-14), a = jours.slice(-42, -14);
  const hR = moyenne(r, d => d.mood), hA = moyenne(a, d => d.mood), sR = moyenne(r, d => d.sleep), sA = moyenne(a, d => d.sleep);
  const gR = regularite(r), gA = regularite(a), pR = r.filter(d => d.mood !== null).length, pA = a.length ? (a.filter(d => d.mood !== null).length * 14) / a.length : null;
  const c = suivi.comparaison;
  return (
    <div className="suivi-comparaison">
      <div className="k-ocean"><span>{c.humeur}</span><strong>{niveau(hR)}</strong><Delta recent={hR} base={hA} /></div>
      <div className="k-sage"><span>{c.sommeil}</span><strong>{sR === null ? "—" : `${sR.toLocaleString("fr-DZ", { maximumFractionDigits: 1 })} h`}</strong><Delta recent={sR} base={sA} unite=" h" /></div>
      <div className="k-lav"><span>{c.regularite}</span><strong>{gR === null ? "—" : `${Math.round(gR * 100)} %`}</strong><Delta recent={gR === null ? null : Math.round(gR * 100)} base={gA === null ? null : Math.round(gA * 100)} unite=" pts" /></div>
      <div className="k-coral"><span>{c.points}</span><strong>{c.surQuatorze(pR)}</strong><Delta recent={pR} base={pA === null ? null : Math.round(pA)} /></div>
    </div>
  );
}

/** Chaque changement de traitement publié, avec l'humeur des 14 jours avant et après (ses propres points). */
function Chronologie({ serie }: { serie: AftercareSeries }): React.JSX.Element | null {
  const l = [...serie.treatments].sort((a, b) => a.at.localeCompare(b.at));
  if (!l.length) return null;
  const date = new Intl.DateTimeFormat("fr-DZ", { day: "numeric", month: "short", timeZone: "Africa/Algiers" });
  return (
    <ol className="suivi-chronologie">
      {l.map(t => {
        const i = serie.days.findIndex(d => d.day >= t.at.slice(0, 10));
        const avant = i < 0 ? null : moyenne(serie.days.slice(Math.max(0, i - 14), i), d => d.mood), apres = i < 0 ? null : moyenne(serie.days.slice(i, i + 14), d => d.mood);
        return (
          <li key={`${t.objectId}-${t.version}`}>
            <time>{date.format(new Date(t.at))}</time>
            <div><strong>{suivi.graphe.changement(t.name ?? "", t.dose ?? "")}</strong>
              {t.version <= 1 ? <span className="suivi-muet">{suivi.chronologie.premier}</span>
                : avant === null || apres === null ? <span className="suivi-muet">{suivi.chronologie.peu}</span>
                : <span className="c-effet">{suivi.chronologie.effet(niveau(avant), niveau(apres))}<Delta recent={apres} base={avant} /></span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Suivi(): React.JSX.Element {
  const [jours, setJours] = useState<7 | 14 | 30>(14);
  const [plage, setPlage] = useState<30 | 60 | 90>(90);
  const [lignes, setLignes] = useState<AftercareRadarRow[] | null>(null);
  const [erreur, setErreur] = useState(false);
  const [choix, setChoix] = useState<string | null>(null);
  const [serie, setSerie] = useState<AftercareSeries | null>(null);
  const [serieErreur, setSerieErreur] = useState(false);
  const detail = useRef<HTMLElement>(null);

  // Selecting a patient loads their series in the same handler: the last selection wins, earlier answers are dropped.
  const selection = useRef<string | null>(null);
  const selectionner = useCallback(async (id: string) => {
    selection.current = id; setChoix(id); setSerie(null); setSerieErreur(false);
    const r = await getAftercareSeries(id, 90);
    if (selection.current !== id) return;
    if (r.ok) setSerie(r.data); else setSerieErreur(true);
  }, []);
  const charger = useCallback(async () => {
    setErreur(false); setLignes(null);
    const r = await listAftercareRadar(jours);
    if (!r.ok) { setErreur(true); return; }
    setLignes(r.data);
    const garde = r.data.find(x => x.patient_id === selection.current)?.patient_id ?? r.data[0]?.patient_id;
    if (garde) void selectionner(garde);
  }, [jours, selectionner]);
  useEffect(() => { void charger(); }, [charger]);
  const depuisOrbite = (id: string) => { void selectionner(id); if (window.matchMedia("(max-width: 1180px)").matches) detail.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const somme = (k: keyof AftercareRadarRow) => (lignes ?? []).reduce((a, r) => a + (typeof r[k] === "number" ? r[k] : 0), 0);
  const choisi = lignes?.find(r => r.patient_id === choix) ?? null;
  const bandes = new Map((lignes ?? []).map(r => [r.patient_id, bandeDe(r.reasons)] as const));
  const compte = (b: Bande) => (lignes ?? []).filter(r => bandes.get(r.patient_id) === b).length;
  const mieux = (lignes ?? []).filter(r => r.reasons.includes("improving")).length;
  const parJour = (() => { const n = Math.max(0, ...(lignes ?? []).map(r => r.mood_trend?.length ?? 0)); return Array.from({ length: n }, (_, i) => (lignes ?? []).filter(r => r.mood_trend?.[i] != null).length); })();
  const notees = somme("doses_recorded"), oubliees = somme("doses_missed"), part = notees ? (notees - oubliees) / notees : null;
  const nonLus = (lignes ?? []).filter(r => r.unread > 0);
  const vue = serie ? serie.days.slice(-plage) : [];
  const changements = (serie?.treatments ?? []).map(t => ({ at: t.at, version: t.version, label: suivi.graphe.changement(t.name ?? "", t.dose ?? "") })).filter(c => !vue[0] || c.at.slice(0, 10) >= vue[0].day);
  const effets = (serie?.effects ?? []).map(e => e.at).filter(at => !vue[0] || at.slice(0, 10) >= vue[0].day);

  return (
    <div className="suivi suivi-v2">
      {(erreur || !lignes?.length) && <header className="suivi-tete"><div><h1>{suivi.titre}</h1><p>{suivi.sousTitre}</p></div></header>}
      {erreur ? <div className="suivi-carte suivi-erreur" role="alert"><p>{suivi.erreur}</p><button type="button" onClick={() => void charger()}>{suivi.reessayer}</button></div>
        : lignes === null ? <div className="suivi-squelette" role="status" aria-label={suivi.chargement}><b className="large" /><i /><i /><i /><i /><b /><b /></div>
        : lignes.length === 0 ? <div className="suivi-carte suivi-vide"><svg viewBox="0 0 220 140" aria-hidden="true"><circle cx="110" cy="70" r="54" fill="var(--suivi-ocean-soft)" /><circle cx="110" cy="70" r="30" fill="none" stroke="var(--suivi-ocean)" strokeWidth="3" strokeDasharray="4 7" /><circle cx="148" cy="44" r="8" fill="var(--suivi-sage)" /><circle cx="74" cy="98" r="6" fill="var(--suivi-lav)" /></svg><h2>{suivi.vide.titre}</h2><p>{suivi.vide.texte}</p><Link href="/patients" className="suivi-bouton">{suivi.vide.action}</Link></div>
        : <>
          <section className="suivi-hero">
            <div className="h-texte">
              <span className="h-sur">{suivi.titre}</span>
              <h1>{suivi.hero.salut(heureAlger())}</h1>
              <p className="h-resume">{suivi.hero.resume(compte("regarder"), compte("suivre"), mieux)}</p>
              <div className="suivi-segments" role="group" aria-label={suivi.periodes}>{([7, 14, 30] as const).map(n => <button key={n} type="button" aria-pressed={jours === n} onClick={() => setJours(n)}>{suivi.periode(n)}</button>)}</div>
              <p className="h-note">{suivi.hero.note}</p>
            </div>
            <OrbiteRadar choix={choix} onChoix={depuisOrbite} bulles={lignes.map(r => ({ id: r.patient_id, initiales: initiales(r), nom: `${r.first_name} ${r.last_name}`, bande: bandes.get(r.patient_id) ?? "stable", points: r.checkins_recent, resume: r.reasons.map(x => suivi.courtes[x]).join(", ") || suivi.radar.rien }))} />
          </section>

          <section className="suivi-tuiles">
            <div className="t-ocean"><span>{suivi.tuiles.lies}</span><strong><Compteur valeur={lignes.length} /></strong>
              <div className="t-repartition" role="img" aria-label={suivi.tuilesV2.repartition}>{BANDES.map(b => compte(b) > 0 && <i key={b} className={`rb-${b}`} style={{ flexGrow: compte(b) }} />)}</div>
              <small className="t-legende">{BANDES.map(b => <span key={b}><i className={`rb-${b}`} />{compte(b)} {suivi.orbite.bandes[b].toLowerCase()}</span>)}</small></div>
            <div className="t-sage"><span>{suivi.tuiles.points}</span><strong><Compteur valeur={somme("checkins_recent")} /></strong><small>{suivi.periode(jours)}</small>
              {parJour.length > 1 && <MiniBarres valeurs={parJour} titre={suivi.tuilesV2.parJour} />}</div>
            <div className="t-lav t-ligne"><div><span>{suivi.tuilesV2.regularite}</span><strong><Compteur valeur={notees} /></strong><small>{suivi.tuiles.prises}</small>{oubliees > 0 && <small className="suivi-delta baisse">{suivi.tuiles.manquees(oubliees)}</small>}</div>
              <Anneau part={part} titre={part === null ? suivi.tuilesV2.regularite : suivi.tuilesV2.regulariteTitre(Math.round(part * 100))} /></div>
            <div className="t-coral"><span>{suivi.tuiles.nonLus}</span><strong><Compteur valeur={somme("unread")} /></strong>
              {nonLus.length ? <div className="t-avatars">{nonLus.slice(0, 5).map(r => <button key={r.patient_id} type="button" className="suivi-avatar" title={`${r.first_name} ${r.last_name}`} onClick={() => depuisOrbite(r.patient_id)}>{initiales(r)}</button>)}<small>{suivi.tuilesV2.nonLusDe(nonLus.length)}</small></div> : <small>{suivi.tuilesV2.nonLusAucun}</small>}</div>
          </section>

          <div className="suivi-corps">
            <section className="suivi-carte suivi-radar">
              <h2>{suivi.radar.titre}</h2>
              <table>
                <thead><tr><th>{suivi.radar.colonnes.patient}</th><th>{suivi.radar.colonnes.pourquoi}</th><th>{suivi.radar.colonnes.tendance}</th><th>{suivi.radar.colonnes.humeur}</th><th>{suivi.radar.colonnes.sommeil}</th></tr></thead>
                {BANDES.map(b => { const l = lignes.filter(r => bandes.get(r.patient_id) === b); return l.length === 0 ? null : (
                  <tbody key={b}>
                    <tr className={`suivi-groupe g-${b}`}><th colSpan={5}><i />{suivi.groupes[b]}<small>{l.length}</small></th></tr>
                    {l.map((r, k) => (
                      <tr key={r.patient_id} className={`b-${b}`} aria-selected={r.patient_id === choix} onClick={() => void selectionner(r.patient_id)} style={{ animationDelay: `${k * 40}ms` }}>
                        <td><button type="button" className="suivi-nom" onClick={() => void selectionner(r.patient_id)}><span className="suivi-avatar">{initiales(r)}</span><span><strong>{r.first_name} {r.last_name}</strong>{r.last_signal_at && <small>{suivi.heures(r.last_signal_at)}</small>}</span></button></td>
                        <td><div className="suivi-raisons">{r.reasons.length ? r.reasons.map(x => <span key={x} className={`raison r-${x}`} title={suivi.raisons[x]}>{suivi.courtes[x]}</span>) : <span className="raison r-calme">{suivi.radar.rien}</span>}</div></td>
                        <td><Etincelle valeurs={r.mood_trend ?? []} /></td>
                        <td><Delta recent={r.mood_recent} base={r.mood_baseline} /></td>
                        <td><Delta recent={r.sleep_recent} base={r.sleep_baseline} unite=" h" /></td>
                      </tr>))}
                  </tbody>); })}
              </table>
            </section>
            <section ref={detail} className="suivi-carte suivi-detail" aria-live="polite">
              {!choisi ? <p>{suivi.detail.choisir}</p> : <>
                <header><span className={`suivi-avatar grand a-${bandes.get(choisi.patient_id) ?? "stable"}`}>{initiales(choisi)}</span><div><h2>{choisi.first_name} {choisi.last_name}</h2>
                  <div className="suivi-raisons">{choisi.reasons.length ? choisi.reasons.map(x => <span key={x} className={`raison r-${x}`}>{suivi.raisons[x]}</span>) : <span className="raison r-calme">{suivi.radar.rien}</span>}</div></div></header>
                {serieErreur ? <p role="alert">{suivi.erreur}</p> : !serie ? <div className="suivi-squelette"><b /></div> : <>
                  <h3>{suivi.comparaison.titre}</h3>
                  <Comparaison jours={serie.days} />
                  <div className="suivi-h3-ligne"><h3>{suivi.detail.titre}</h3>
                    <div className="suivi-segments petit" role="group" aria-label={suivi.plages.titre}>{([30, 60, 90] as const).map(n => <button key={n} type="button" aria-pressed={plage === n} onClick={() => setPlage(n)}>{suivi.plages.jours(n)}</button>)}</div></div>
                  <HumeurTraitement key={plage} jours={vue} changements={changements} effets={effets} />
                  <div className="suivi-duo">
                    <div><h3>{suivi.calendrier.titre}</h3><CalendrierHumeur jours={serie.days} /></div>
                    <div><h3>{suivi.semaine.titre}</h3><SemaineType jours={serie.days} /><p className="suivi-muet">{suivi.semaine.aide}</p></div>
                  </div>
                  <h3>{suivi.emotionsTitre}</h3>
                  <Emotions jours={serie.days} />
                  <h3>{suivi.grille.titre}</h3>
                  <GrilleRegularite jours={serie.days} />
                  <h3>{suivi.chronologie.titre}</h3>
                  <Chronologie serie={serie} />
                  <h3>{suivi.detail.effets}</h3>
                  {serie.effects.length ? <ul className="suivi-effets">{serie.effects.slice(0, 4).map((e, i) => <li key={i}><time>{suivi.heures(e.at)}</time><p>{e.text}</p></li>)}</ul> : <p className="suivi-muet">{suivi.detail.aucunEffet}</p>}
                </>}
                <p className="suivi-muet">{suivi.detail.aide}</p>
                <div className="suivi-actions"><Link className="suivi-bouton" href={`/patients/${choisi.patient_id}?onglet=aftercare`}>{suivi.detail.dossier}</Link><Link className="suivi-bouton clair" href={`/patients/${choisi.patient_id}?onglet=aftercare#mission`}>{suivi.detail.mission}</Link></div>
              </>}
            </section>
          </div>
        </>}
    </div>
  );
}
