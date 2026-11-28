"use client";
/**
 * Onglet « Suivi » du rail de consultation (Aftercare V2) : ce que la patiente a partagé entre les séances,
 * puis ce que la docteure lui renvoie.
 * - Lecture : la courbe vient de get_aftercare_series ; le brief « Avant ma séance » ne s'affiche qu'après
 *   l'ouverture explicite (read_aftercare_object = lecture humaine tracée). Les cases cochées restent locales.
 * - Écriture : récapitulatif et mission se dictent (même dictée locale que la note, via jarvis-voix) ou se tapent,
 *   puis partent seulement après la case de confirmation : publish_aftercare_object, puis envoi de l'outbox.
 */
import { useEffect, useRef, useState } from "react";
import { getAftercareSeries, listAftercareObjects, publishAftercareObject, readAftercareObject, type AftercareSeries } from "@/services/aftercare";
import { transmettreAftercare } from "@/services/db/http";
import type { AftercareObject, AftercarePublication } from "@/services/aftercare-contracts";
import { insererDictee } from "@/services/insertion-dictee";
import { BoutonDictee, useDicteeChamps } from "@/components/consultation/DicteeChamp";
import { suivi } from "@/i18n/suivi";
import { HumeurTraitement, Delta } from "./Graphes";
import "./suivi.css";

type Etat = { serie: AftercareSeries | null; brief: AftercareObject | null; indisponible: boolean };
type Champ = "recap" | "missionTitre" | "missionConsignes";
type Envoi = "idle" | "busy" | "sent" | "error";

/** One confirmed publication: one request id per draft, so a retry never sends twice. */
function usePublication(patientId: string, bindingId: string) {
  const [envoi, setEnvoi] = useState<Envoi>("idle");
  const ids = useRef({ objet: crypto.randomUUID(), requete: crypto.randomUUID() });
  async function publier(publication: AftercarePublication): Promise<void> {
    setEnvoi("busy");
    const r = await publishAftercareObject({ bindingId, objectId: ids.current.objet, expectedVersion: 0, requestId: ids.current.requete, confirmed: true, publication });
    if (!r.ok) { setEnvoi("error"); return; }
    await transmettreAftercare(patientId);
    setEnvoi("sent");
  }
  function nouvelle(): void { ids.current = { objet: crypto.randomUUID(), requete: crypto.randomUUID() }; setEnvoi("idle"); }
  return { envoi, publier, nouvelle };
}

function Ecriture({ patientId, bindingId }: { readonly patientId: string; readonly bindingId: string }): React.JSX.Element {
  const [texte, setTexte] = useState<Record<Champ, string>>({ recap: "", missionTitre: "", missionConsignes: "" });
  const [duree, setDuree] = useState(20), [confirmeRecap, setConfirmeRecap] = useState(false), [confirmeMission, setConfirmeMission] = useState(false), [alerte, setAlerte] = useState("");
  const refs = { recap: useRef<HTMLTextAreaElement>(null), missionTitre: useRef<HTMLInputElement>(null), missionConsignes: useRef<HTMLTextAreaElement>(null) };
  const recap = usePublication(patientId, bindingId), mission = usePublication(patientId, bindingId);
  // Dictated text is inserted where the cursor was, in the field whose microphone was pressed; any edit clears the confirmation.
  const dictee = useDicteeChamps<Champ>((cible, reconnu) => {
    setTexte(t => ({ ...t, [cible]: insererDictee(t[cible], reconnu, refs[cible].current?.selectionStart ?? null).texte }));
    if (cible === "recap") setConfirmeRecap(false); else setConfirmeMission(false);
  }, setAlerte);
  const changer = (champ: Champ, valeur: string) => { setTexte(t => ({ ...t, [champ]: valeur })); if (champ === "recap") setConfirmeRecap(false); else setConfirmeMission(false); };
  const c = suivi.consultation;
  return (
    <>
      {alerte && <p role="status" className="suivi-muet">{alerte}</p>}
      <h3>{c.recap}</h3>
      {recap.envoi === "sent" ? <p className="suivi-muet">{c.recapEnvoye}</p> : <div className="suivi-brief">
        <div className="suivi-champ-tete"><span>{c.recapLibelle}</span><BoutonDictee champ="recap" libelleChamp={c.recapLibelle} dictee={dictee} /></div>
        <textarea ref={refs.recap} className="suivi-recap" rows={4} maxLength={6000} value={texte.recap} placeholder={c.recapAide} onChange={e => changer("recap", e.target.value)} />
        <label className="suivi-confirme"><input type="checkbox" checked={confirmeRecap} onChange={e => setConfirmeRecap(e.target.checked)} /><span>{c.recapConfirme}</span></label>
        <button type="button" className="suivi-bouton" disabled={!confirmeRecap || !texte.recap.trim() || recap.envoi === "busy" || dictee.phase !== "repos"} onClick={() => void recap.publier({ kind: "doctorNote", body: { text: texte.recap.trim(), status: "published" } })}>{c.recapEnvoyer}</button>
        {recap.envoi === "error" && <p role="alert" className="suivi-muet">{suivi.erreur}</p>}
      </div>}
      <h3>{c.mission}</h3>
      {mission.envoi === "sent" ? <div className="suivi-brief"><p className="suivi-muet">{c.missionEnvoyee}</p><button type="button" className="suivi-bouton clair" onClick={() => { mission.nouvelle(); setTexte(t => ({ ...t, missionTitre: "", missionConsignes: "" })); setConfirmeMission(false); }}>{c.missionAutre}</button></div> : <div className="suivi-brief">
        <div className="suivi-champ-tete"><span>{c.missionTitre}</span><BoutonDictee champ="missionTitre" libelleChamp={c.missionTitre} dictee={dictee} /></div>
        <input ref={refs.missionTitre} className="suivi-recap" maxLength={200} value={texte.missionTitre} placeholder={c.missionTitreAide} onChange={e => changer("missionTitre", e.target.value)} />
        <div className="suivi-champ-tete"><span>{c.missionConsignes}</span><BoutonDictee champ="missionConsignes" libelleChamp={c.missionConsignes} dictee={dictee} /></div>
        <textarea ref={refs.missionConsignes} className="suivi-recap" rows={3} maxLength={6000} value={texte.missionConsignes} placeholder={c.missionConsignesAide} onChange={e => changer("missionConsignes", e.target.value)} />
        <label className="suivi-champ-tete"><span>{c.missionDuree}</span><input type="number" className="suivi-duree" min={1} max={180} value={duree} onChange={e => { setDuree(Math.max(1, Math.min(180, Number(e.target.value) || 1))); setConfirmeMission(false); }} /></label>
        <label className="suivi-confirme"><input type="checkbox" checked={confirmeMission} onChange={e => setConfirmeMission(e.target.checked)} /><span>{c.missionConfirme}</span></label>
        <button type="button" className="suivi-bouton" disabled={!confirmeMission || !texte.missionTitre.trim() || !texte.missionConsignes.trim() || mission.envoi === "busy" || dictee.phase !== "repos"} onClick={() => void mission.publier({ kind: "mission", body: { title: texte.missionTitre.trim(), purpose: c.missionBut, instructions: texte.missionConsignes.trim(), durationMinutes: duree, status: "published" } })}>{c.missionEnvoyer}</button>
        {mission.envoi === "error" && <p role="alert" className="suivi-muet">{suivi.erreur}</p>}
      </div>}
    </>
  );
}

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
      <Ecriture patientId={patientId} bindingId={s.bindingId} />
    </div>
  );
}
