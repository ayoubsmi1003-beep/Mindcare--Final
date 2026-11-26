"use client";
/**
 * Graphes du Suivi (Aftercare V2) — SVG écrit à la main, comme le reste de l'app (aucune dépendance).
 * Chaque graphe montre la patiente contre SA propre histoire : aucune norme de population, aucun score.
 */
import { useId, useState } from "react";
import { suivi } from "@/i18n/suivi";

/** Courbe lissée (Catmull-Rom → Bézier) sur des points non nuls consécutifs. */
function lisse(points: readonly (readonly [number, number])[]): string {
  if (points.length < 2) return "";
  let d = `M${points[0]![0].toFixed(1)},${points[0]![1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!, p1 = points[i]!, p2 = points[i + 1]!, p3 = points[Math.min(points.length - 1, i + 2)]!;
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

export function Etincelle({ valeurs, largeur = 96, hauteur = 30 }: { valeurs: readonly (number | null)[]; largeur?: number; hauteur?: number }): React.JSX.Element | null {
  const pts = valeurs.map((v, i) => (v === null ? null : ([(i / Math.max(1, valeurs.length - 1)) * largeur, hauteur - 4 - ((v - 1) / 2) * (hauteur - 8)] as const))).filter((p): p is readonly [number, number] => p !== null);
  if (pts.length < 2) return <span className="suivi-etincelle-vide" aria-hidden="true" />;
  const dernier = pts[pts.length - 1]!;
  return (
    <svg className="suivi-etincelle" width={largeur} height={hauteur} viewBox={`0 0 ${largeur} ${hauteur}`} aria-hidden="true">
      <path d={lisse(pts)} fill="none" stroke="var(--suivi-ocean)" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx={dernier[0]} cy={dernier[1]} r="3.2" fill="var(--suivi-teal)" />
    </svg>
  );
}

export type JourSerie = { day: string; mood: number | null; sleep: number | null; taken: number; missed: number };
export type Changement = { at: string; label: string };

/** Humeur × traitement (ref-8) : courbe d'humeur, aire en dégradé, sommeil en pointillé, repères de changement de traitement. */
export function HumeurTraitement({ jours, changements }: { jours: readonly JourSerie[]; changements: readonly Changement[] }): React.JSX.Element {
  const id = useId().replace(/:/g, "");
  const [survol, setSurvol] = useState<number | null>(null);
  const L = 560, H = 230, g = 58, d = 34, h = 26, b = 28;
  const x = (i: number) => g + (i / Math.max(1, jours.length - 1)) * (L - g - d);
  const yHumeur = (v: number) => h + (1 - (v - 1) / 2) * (H - h - b);
  // Sleep has its own hour scale (right axis, 4–9 h) so both curves stay readable.
  const ySommeil = (v: number) => h + (1 - (Math.min(9, Math.max(4, v)) - 4) / 5) * (H - h - b);
  // Moyenne glissante sur 7 jours : lisse le bruit quotidien sans rien inventer (jours manquants ignorés).
  const glisse = (cle: "mood" | "sleep") => jours.map((_, i) => { const f = jours.slice(Math.max(0, i - 6), i + 1).map(j => j[cle]).filter((v): v is number => v !== null); return f.length >= 2 ? f.reduce((a, c) => a + c, 0) / f.length : null; });
  const humeur = glisse("mood"), sommeil = glisse("sleep");
  const ptsH = humeur.map((v, i) => (v === null ? null : ([x(i), yHumeur(v)] as const))).filter((p): p is readonly [number, number] => p !== null);
  const ptsS = sommeil.map((v, i) => (v === null ? null : ([x(i), ySommeil(v)] as const))).filter((p): p is readonly [number, number] => p !== null);
  const courbe = lisse(ptsH);
  const aire = ptsH.length > 1 ? `${courbe}L${ptsH[ptsH.length - 1]![0]},${H - b}L${ptsH[0]![0]},${H - b}Z` : "";
  const indexDe = (at: string) => jours.findIndex(j => j.day >= at.slice(0, 10));
  const j = survol === null ? null : jours[survol];
  return (
    <figure className="suivi-graphe">
      <svg viewBox={`0 0 ${L} ${H}`} role="img" aria-label={suivi.graphe.titre} onMouseLeave={() => setSurvol(null)}
        onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * L; setSurvol(Math.max(0, Math.min(jours.length - 1, Math.round(((px - g) / (L - g - d)) * (jours.length - 1))))); }}>
        <defs>
          <linearGradient id={`a${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--suivi-ocean)" stopOpacity=".35" /><stop offset="1" stopColor="var(--suivi-ocean)" stopOpacity="0" /></linearGradient>
        </defs>
        {[1, 2, 3].map(v => <g key={v}><line x1={g} x2={L - d} y1={yHumeur(v)} y2={yHumeur(v)} stroke="var(--suivi-line)" strokeDasharray="3 5" /><text x={4} y={yHumeur(v) + 4} className="suivi-axe">{suivi.graphe.niveaux[v - 1]}</text></g>)}
        {[5, 7, 9].map(v => <text key={v} x={L - 4} y={ySommeil(v) + 4} textAnchor="end" className="suivi-axe suivi-axe-sommeil">{v} h</text>)}
        {changements.map((c, k) => { const i = indexDe(c.at); if (i < 0) return null; return <g key={k} className="suivi-repere"><line x1={x(i)} x2={x(i)} y1={h - 6} y2={H - b} stroke="var(--suivi-lav-ink)" strokeWidth="1.5" strokeDasharray="4 4" /><rect x={x(i) - 4} y={h - 14} width="8" height="8" rx="2" fill="var(--suivi-lav-ink)" transform={`rotate(45 ${x(i)} ${h - 10})`} /><text x={Math.min(L - 120, x(i) + 8)} y={h - 4} className="suivi-repere-texte">{c.label}</text></g>; })}
        {aire && <path d={aire} fill={`url(#a${id})`} className="suivi-trace" />}
        {ptsS.length > 1 && <path d={lisse(ptsS)} fill="none" stroke="var(--suivi-sage-ink)" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" opacity=".8" className="suivi-trace" />}
        {courbe && <path d={courbe} fill="none" stroke="var(--suivi-teal)" strokeWidth="3" strokeLinecap="round" className="suivi-trace" pathLength={1} />}
        {jours.map((jj, i) => (i % 20 === 0 || i === jours.length - 1) && <text key={jj.day} x={x(i)} y={H - 8} textAnchor="middle" className="suivi-axe">{jj.day.slice(8, 10)}/{jj.day.slice(5, 7)}</text>)}
        {survol !== null && humeur[survol] !== null && <g><line x1={x(survol)} x2={x(survol)} y1={h} y2={H - b} stroke="var(--suivi-teal)" opacity=".25" /><circle cx={x(survol)} cy={yHumeur(humeur[survol]!)} r="6" fill="var(--suivi-card)" stroke="var(--suivi-teal)" strokeWidth="3" /></g>}
      </svg>
      {j && survol !== null && <figcaption className="suivi-bulle" style={{ left: `${(x(survol) / L) * 100}%` }}><strong>{j.day.slice(8, 10)}/{j.day.slice(5, 7)}</strong><span>{j.mood === null ? suivi.graphe.pasDePoint : suivi.graphe.niveaux[j.mood - 1]}</span>{j.sleep !== null && <span>{suivi.graphe.sommeil(j.sleep)}</span>}{j.taken + j.missed > 0 && <span>{suivi.graphe.prises(j.taken, j.taken + j.missed)}</span>}</figcaption>}
      <div className="suivi-legende"><span><i className="l-humeur" />{suivi.graphe.legendeHumeur}</span><span><i className="l-sommeil" />{suivi.graphe.legendeSommeil}</span><span><i className="l-repere" />{suivi.graphe.legendeTraitement}</span></div>
    </figure>
  );
}

/** Régularité des prises (ref-7) : une case par jour, lavande selon la part notée « prise ». */
export function GrilleRegularite({ jours }: { jours: readonly JourSerie[] }): React.JSX.Element {
  const derniers = jours.slice(-91);
  return (
    <div className="suivi-grille" role="img" aria-label={suivi.grille.titre}>
      {derniers.map(j => { const total = j.taken + j.missed; const part = total ? j.taken / total : null; return <i key={j.day} title={`${j.day} · ${total ? suivi.graphe.prises(j.taken, total) : suivi.grille.rien}`} className={part === null ? "vide" : part === 1 ? "plein" : part >= 0.5 ? "moitie" : "faible"} />; })}
    </div>
  );
}

export function Delta({ recent, base, unite = "" }: { recent: number | null; base: number | null; unite?: string }): React.JSX.Element | null {
  if (recent === null || base === null) return null;
  const e = Math.round((recent - base) * 10) / 10;
  if (Math.abs(e) < 0.1) return <span className="suivi-delta neutre">=</span>;
  return <span className={`suivi-delta ${e > 0 ? "hausse" : "baisse"}`}>{e > 0 ? "+" : "−"}{Math.abs(e).toLocaleString("fr-DZ")}{unite}</span>;
}
