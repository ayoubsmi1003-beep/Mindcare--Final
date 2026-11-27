"use client";
/**
 * Onglet « Suivi » du rail de consultation (Aftercare V2) : ce que la patiente a partagé entre les séances.
 * Lecture seule : la courbe vient de get_aftercare_series ; le brief « Avant ma séance » ne s'affiche qu'après
 * l'ouverture explicite (read_aftercare_object = lecture humaine tracée). Les cases cochées restent locales.
 */
import { useEffect, useState } from "react";
import { getAftercareSeries, listAftercareObjects, readAftercareObject, type AftercareSeries } from "@/services/aftercare";
import type { AftercareObject } from "@/services/aftercare-contracts";
import { suivi } from "@/i18n/suivi";
import { HumeurTraitement, Delta } from "./Graphes";
import "./suivi.css";

type Etat = { serie: AftercareSeries | null; brief: AftercareObject | null; indisponible: boolean };

export function SuiviConsultation({ patientId }: { readonly patientId: string }): React.JSX.Element {
  const [etat, setEtat] = useState<Etat | null>(null);
  const [ouvert, setOuvert] = useState<AftercareObject | null>(null);
  const [coches, setCoches] = useState<Record<number, boolean>>({});
  useEffect(() => {
    let actif = true;
    void Promise.all([getAftercareSeries(patientId, 90), listAftercareObjects(patientId, 50, 0)]).then(([s, o]) => {
      if (!actif) return;
      const brief = o.ok ? o.data.filter(x => x.source === "sanad" && x.kind === "preparation").sort((a, b) => b.effective_at.localeCompare(a.effective_at))[0] ?? null : null;
      setEtat({ serie: s.ok ? s.data : null, brief, indisponible: !s.ok });
    });
    return () => { actif = false; };
  }, [patientId]);
  async function ouvrir(o: AftercareObject): Promise<void> {
    const r = await readAftercareObject(o.binding_id, o.object_id, o.version);
    if (r.ok && r.data[0]) setOuvert(r.data[0]);
  }
  if (etat === null) return <div className="suivi-squelette"><b /></div>;
  if (etat.indisponible || !etat.serie) return <p className="suivi-muet">{suivi.consultation.aucun}</p>;
  const s = etat.serie, recent = s.days.slice(-14), avant = s.days.slice(-42, -14);
  const moyenne = (l: typeof recent) => { const v = l.map(d => d.mood).filter((x): x is number => x !== null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const sommeil = (l: typeof recent) => { const v = l.map(d => d.sleep).filter((x): x is number => x !== null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const questions = ouvert && typeof ouvert.body.questions === "string" ? ouvert.body.questions.split("\n").map(q => q.trim()).filter(Boolean) : [];
  return (
    <div className="suivi suivi-compact">
      <div className="suivi-question"><strong>{suivi.consultation.depuis}</strong><span>{suivi.graphe.legendeHumeur}</span><Delta recent={moyenne(recent)} base={moyenne(avant)} /><span>{suivi.graphe.legendeSommeil}</span><Delta recent={sommeil(recent)} base={sommeil(avant)} unite=" h" /></div>
      <HumeurTraitement jours={s.days} changements={s.treatments.map(t => ({ at: t.at, label: suivi.graphe.changement(t.name ?? "", t.dose ?? "") }))} />
      <h3>{suivi.consultation.brief}</h3>
      {!etat.brief ? <p className="suivi-muet">{suivi.consultation.pasDeBrief}</p>
        : !ouvert ? <button type="button" className="suivi-bouton clair" onClick={() => void ouvrir(etat.brief!)}>{suivi.consultation.ouvrir}</button>
        : <div className="suivi-brief">
          {typeof ouvert.body.summary === "string" && <p className="suivi-brief-texte">{ouvert.body.summary}</p>}
          {typeof ouvert.body.improved === "string" && <p><strong>{suivi.consultation.mieux}</strong> {ouvert.body.improved}</p>}
          {typeof ouvert.body.difficult === "string" && <p><strong>{suivi.consultation.difficile}</strong> {ouvert.body.difficult}</p>}
          {questions.length > 0 && <ul className="suivi-questions">{questions.map((q, i) => <li key={i}><label><input type="checkbox" checked={coches[i] === true} onChange={e => setCoches(c => ({ ...c, [i]: e.target.checked }))} /><span>{q}</span></label></li>)}</ul>}
          <p className="suivi-muet">{suivi.consultation.separe}</p>
        </div>}
    </div>
  );
}
