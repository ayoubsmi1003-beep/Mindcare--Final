"use client";
/**
 * Suivi entre les séances (Aftercare V2). Deux portes en lecture seule, auditées en SQL :
 * `list_aftercare_radar` (classement) puis `get_aftercare_series` (le patient choisi).
 * L'écran ORDONNE l'attention ; il ne diagnostique pas et n'écrit rien. Les gestes (mission, réponse)
 * restent dans l'espace Aftercare du dossier, derrière la confirmation existante.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { listAftercareRadar, getAftercareSeries, type AftercareRadarRow, type AftercareSeries } from "@/services/aftercare";
import { suivi } from "@/i18n/suivi";
import { Etincelle, HumeurTraitement, GrilleRegularite, Delta } from "./Graphes";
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

export function Suivi(): React.JSX.Element {
  const [jours, setJours] = useState<7 | 14 | 30>(14);
  const [lignes, setLignes] = useState<AftercareRadarRow[] | null>(null);
  const [erreur, setErreur] = useState(false);
  const [choix, setChoix] = useState<string | null>(null);
  const [serie, setSerie] = useState<AftercareSeries | null>(null);
  const [serieErreur, setSerieErreur] = useState(false);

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

  const somme = (k: keyof AftercareRadarRow) => (lignes ?? []).reduce((a, r) => a + (typeof r[k] === "number" ? r[k] : 0), 0);
  const choisi = lignes?.find(r => r.patient_id === choix) ?? null;
  const changements = (serie?.treatments ?? []).map(t => ({ at: t.at, version: t.version, label: suivi.graphe.changement(t.name ?? "", t.dose ?? "") }));
  // "Did it help?" only for a real change (version 2+), never for the first snapshot.
  const dernier = changements.filter(c => c.version > 1).at(-1);
  const avantApres = (() => {
    if (!serie || !dernier) return null;
    const i = serie.days.findIndex(d => d.day >= dernier.at.slice(0, 10)); if (i < 0) return null;
    const m = (l: typeof serie.days) => { const v = l.map(d => d.mood).filter((x): x is number => x !== null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return { avant: m(serie.days.slice(Math.max(0, i - 14), i)), apres: m(serie.days.slice(i)) };
  })();

  return (
    <div className="suivi">
      <header className="suivi-tete">
        <div><h1>{suivi.titre}</h1><p>{suivi.sousTitre}</p></div>
        <div className="suivi-segments" role="group" aria-label={suivi.periodes}>{([7, 14, 30] as const).map(n => <button key={n} type="button" aria-pressed={jours === n} onClick={() => setJours(n)}>{suivi.periode(n)}</button>)}</div>
      </header>

      {erreur ? <div className="suivi-carte suivi-erreur" role="alert"><p>{suivi.erreur}</p><button type="button" onClick={() => void charger()}>{suivi.reessayer}</button></div>
        : lignes === null ? <div className="suivi-squelette" role="status" aria-label={suivi.chargement}><i /><i /><i /><i /><b /><b /></div>
        : lignes.length === 0 ? <div className="suivi-carte suivi-vide"><svg viewBox="0 0 220 140" aria-hidden="true"><circle cx="110" cy="70" r="54" fill="var(--suivi-ocean-soft)" /><circle cx="110" cy="70" r="30" fill="none" stroke="var(--suivi-ocean)" strokeWidth="3" strokeDasharray="4 7" /><circle cx="148" cy="44" r="8" fill="var(--suivi-sage)" /><circle cx="74" cy="98" r="6" fill="var(--suivi-lav)" /></svg><h2>{suivi.vide.titre}</h2><p>{suivi.vide.texte}</p><Link href="/patients" className="suivi-bouton">{suivi.vide.action}</Link></div>
        : <>
          <section className="suivi-tuiles">
            <div className="t-ocean"><span>{suivi.tuiles.lies}</span><strong><Compteur valeur={lignes.length} /></strong></div>
            <div className="t-sage"><span>{suivi.tuiles.points}</span><strong><Compteur valeur={somme("checkins_recent")} /></strong><small>{suivi.periode(jours)}</small></div>
            <div className="t-lav"><span>{suivi.tuiles.prises}</span><strong><Compteur valeur={somme("doses_recorded")} /></strong>{somme("doses_missed") > 0 && <small className="suivi-delta baisse">{suivi.tuiles.manquees(somme("doses_missed"))}</small>}</div>
            <div className="t-coral"><span>{suivi.tuiles.nonLus}</span><strong><Compteur valeur={somme("unread")} /></strong></div>
          </section>
          <div className="suivi-corps">
            <section className="suivi-carte suivi-radar">
              <h2>{suivi.radar.titre}</h2>
              <table>
                <thead><tr><th>{suivi.radar.colonnes.patient}</th><th>{suivi.radar.colonnes.pourquoi}</th><th>{suivi.radar.colonnes.tendance}</th><th>{suivi.radar.colonnes.humeur}</th><th>{suivi.radar.colonnes.sommeil}</th></tr></thead>
                <tbody>{lignes.map((r, k) => (
                  <tr key={r.patient_id} aria-selected={r.patient_id === choix} onClick={() => void selectionner(r.patient_id)} style={{ animationDelay: `${k * 40}ms` }}>
                    <td><button type="button" className="suivi-nom" onClick={() => void selectionner(r.patient_id)}><span className="suivi-avatar">{initiales(r)}</span><span><strong>{r.first_name} {r.last_name}</strong>{r.last_signal_at && <small>{suivi.heures(r.last_signal_at)}</small>}</span></button></td>
                    <td><div className="suivi-raisons">{r.reasons.length ? r.reasons.map(x => <span key={x} className={`raison r-${x}`} title={suivi.raisons[x]}>{suivi.courtes[x]}</span>) : <span className="raison r-calme">{suivi.radar.rien}</span>}</div></td>
                    <td><Etincelle valeurs={r.mood_trend ?? []} /></td>
                    <td><Delta recent={r.mood_recent} base={r.mood_baseline} /></td>
                    <td><Delta recent={r.sleep_recent} base={r.sleep_baseline} unite=" h" /></td>
                  </tr>))}</tbody>
              </table>
            </section>
            <section className="suivi-carte suivi-detail" aria-live="polite">
              {!choisi ? <p>{suivi.detail.choisir}</p> : <>
                <header><span className="suivi-avatar grand">{initiales(choisi)}</span><div><h2>{choisi.first_name} {choisi.last_name}</h2><p>{choisi.reasons.map(x => suivi.raisons[x]).join(" · ") || suivi.radar.rien}</p></div></header>
                {serieErreur ? <p role="alert">{suivi.erreur}</p> : !serie ? <div className="suivi-squelette"><b /></div> : <>
                  <h3>{suivi.detail.titre}</h3>
                  <HumeurTraitement jours={serie.days} changements={changements} />
                  {avantApres && dernier && <div className="suivi-question"><strong>{suivi.detail.question}</strong><span>{dernier.label}</span><Delta recent={avantApres.apres} base={avantApres.avant} /></div>}
                  <h3>{suivi.grille.titre}</h3>
                  <GrilleRegularite jours={serie.days} />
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
