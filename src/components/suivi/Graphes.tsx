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
export function HumeurTraitement({ jours, changements, effets = [] }: { jours: readonly JourSerie[]; changements: readonly Changement[]; effets?: readonly string[] }): React.JSX.Element {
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
        {[1, 2, 3].map(v => <rect key={`z${v}`} x={g} width={L - g - d} y={yHumeur(Math.min(3, v + .5))} height={yHumeur(Math.max(1, v - .5)) - yHumeur(Math.min(3, v + .5))} className={`suivi-zone z${v}`} />)}
        {[1, 2, 3].map(v => <g key={v}><line x1={g} x2={L - d} y1={yHumeur(v)} y2={yHumeur(v)} stroke="var(--suivi-line)" strokeDasharray="3 5" /><text x={4} y={yHumeur(v) + 4} className="suivi-axe">{suivi.graphe.niveaux[v - 1]}</text></g>)}
        {[5, 7, 9].map(v => <text key={v} x={L - 4} y={ySommeil(v) + 4} textAnchor="end" className="suivi-axe suivi-axe-sommeil">{v} h</text>)}
        {changements.map((c, k) => { const i = indexDe(c.at); if (i < 0) return null; return <g key={k} className="suivi-repere"><line x1={x(i)} x2={x(i)} y1={h - 6} y2={H - b} stroke="var(--suivi-lav-ink)" strokeWidth="1.5" strokeDasharray="4 4" /><rect x={x(i) - 4} y={h - 14} width="8" height="8" rx="2" fill="var(--suivi-lav-ink)" transform={`rotate(45 ${x(i)} ${h - 10})`} /><text x={Math.min(L - 120, x(i) + 8)} y={h - 4} className="suivi-repere-texte">{c.label}</text></g>; })}
        {aire && <path d={aire} fill={`url(#a${id})`} className="suivi-trace" />}
        {ptsS.length > 1 && <path d={lisse(ptsS)} fill="none" stroke="var(--suivi-sage-ink)" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" opacity=".8" className="suivi-trace" />}
        {courbe && <path d={courbe} fill="none" stroke="var(--suivi-teal)" strokeWidth="3" strokeLinecap="round" className="suivi-trace" pathLength={1} />}
        {jours.map((jj, i) => jj.missed > 0 && <rect key={`m${jj.day}`} x={x(i) - 1.5} y={H - b - 7} width="3" height="7" rx="1.5" className="suivi-oubli"><title>{suivi.graphe.prises(jj.taken, jj.taken + jj.missed)}</title></rect>)}
        {effets.map((at, k) => { const i = indexDe(at); if (i < 0) return null; return <g key={`e${k}`} className="suivi-effet-point" transform={`translate(${x(i)} ${H - b - 16})`}><circle r="5" /><title>{suivi.detail.effets}</title></g>; })}
        {jours.map((jj, i) => (i % Math.max(1, Math.round(jours.length / 5)) === 0 || i === jours.length - 1) && <text key={jj.day} x={x(i)} y={H - 8} textAnchor="middle" className="suivi-axe">{jj.day.slice(8, 10)}/{jj.day.slice(5, 7)}</text>)}
        {survol !== null && humeur[survol] !== null && <g><line x1={x(survol)} x2={x(survol)} y1={h} y2={H - b} stroke="var(--suivi-teal)" opacity=".25" /><circle cx={x(survol)} cy={yHumeur(humeur[survol]!)} r="6" fill="var(--suivi-card)" stroke="var(--suivi-teal)" strokeWidth="3" /></g>}
      </svg>
      {j && survol !== null && <figcaption className="suivi-bulle" style={{ left: `${(x(survol) / L) * 100}%` }}><strong>{j.day.slice(8, 10)}/{j.day.slice(5, 7)}</strong><span>{j.mood === null ? suivi.graphe.pasDePoint : suivi.graphe.niveaux[j.mood - 1]}</span>{j.sleep !== null && <span>{suivi.graphe.sommeil(j.sleep)}</span>}{j.taken + j.missed > 0 && <span>{suivi.graphe.prises(j.taken, j.taken + j.missed)}</span>}</figcaption>}
      <div className="suivi-legende"><span><i className="l-humeur" />{suivi.graphe.legendeHumeur}</span><span><i className="l-sommeil" />{suivi.graphe.legendeSommeil}</span><span><i className="l-repere" />{suivi.graphe.legendeTraitement}</span>{effets.length > 0 && <span><i className="l-effet" />{suivi.graphe.legendeEffet}</span>}<span><i className="l-oubli" />{suivi.graphe.legendeOubli}</span></div>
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

// ── V2 visuels : tout est calculé depuis les deux portes existantes (radar, série), rien d'inventé. ──

/** Anneau d'attention, dérivé des raisons SQL (aucun score) : « à regarder », « à suivre », « dans ses habitudes ». */
export type Bande = "regarder" | "suivre" | "stable";
const URGENT = new Set(["mood_drop", "difficult_days", "effects", "silence"]), A_SUIVRE = new Set(["missed_doses", "sleep_drop", "unread"]);
export const bandeDe = (raisons: readonly string[]): Bande => raisons.some(r => URGENT.has(r)) ? "regarder" : raisons.some(r => A_SUIVRE.has(r)) ? "suivre" : "stable";

type Bulle = { id: string; initiales: string; nom: string; bande: Bande; points: number; resume: string };
/** Radar orbital : chaque patient est une bulle sur l'anneau de sa bande ; la taille suit le nombre de points partagés. */
export function OrbiteRadar({ bulles, choix, onChoix }: { bulles: readonly Bulle[]; choix: string | null; onChoix: (id: string) => void }): React.JSX.Element {
  const C = 170, rayons: Record<Bande, number> = { regarder: 72, suivre: 114, stable: 154 };
  const parBande = (b: Bande) => bulles.filter(x => x.bande === b);
  // Bubbles start half a step past the top, so a ring's label (drawn at the top) is never covered.
  const decalage: Record<Bande, number> = { regarder: -Math.PI / 2, suivre: -Math.PI / 2 + .35, stable: -Math.PI / 2 + .2 };
  return (
    <svg className="suivi-orbite" viewBox={`0 0 ${C * 2} ${C * 2}`} role="group" aria-label={suivi.orbite.titre}>
      <defs><radialGradient id="suivi-orbite-coeur"><stop offset="0" stopColor="currentColor" stopOpacity=".35" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></radialGradient></defs>
      <circle cx={C} cy={C} r={C - 4} className="o-fond" />
      {(["stable", "suivre", "regarder"] as const).map(b => <g key={b}><circle cx={C} cy={C} r={rayons[b]} className={`o-anneau o-${b}`} /><text x={C} y={C - rayons[b] - 6} textAnchor="middle" className="o-legende">{suivi.orbite.bandes[b]}</text></g>)}
      <circle cx={C} cy={C} r="34" fill="url(#suivi-orbite-coeur)" className="o-coeur" />
      <text x={C} y={C + 2} textAnchor="middle" className="o-total">{parBande("regarder").length}</text>
      <text x={C} y={C + 18} textAnchor="middle" className="o-total-legende">{suivi.orbite.centre}</text>
      {(["regarder", "suivre", "stable"] as const).flatMap(b => parBande(b).map((x, i, l) => {
        const a = decalage[b] + ((i + .5) / Math.max(1, l.length)) * Math.PI * 2, r = rayons[b], cx = C + Math.cos(a) * r, cy = C + Math.sin(a) * r, t = 15 + Math.min(9, x.points / 2);
        return (
          <g key={x.id} className={`o-bulle o-${b}${x.id === choix ? " choisie" : ""}`} transform={`translate(${cx.toFixed(1)} ${cy.toFixed(1)})`} role="button" tabIndex={0} aria-pressed={x.id === choix} aria-label={`${x.nom} — ${x.resume}`}
            onClick={() => onChoix(x.id)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onChoix(x.id); } }} style={{ animationDelay: `${i * 90}ms` }}>
            {b === "regarder" && <circle r={t} className="o-pouls" />}
            <circle r={t} className="o-disque" /><text y="4" textAnchor="middle">{x.initiales}</text><title>{`${x.nom} — ${x.resume}`}</title>
          </g>
        );
      }))}
    </svg>
  );
}

/** Mini-barres (tuiles) : une barre par jour, hauteur relative au maximum de la série. */
export function MiniBarres({ valeurs, titre }: { valeurs: readonly number[]; titre: string }): React.JSX.Element {
  const max = Math.max(1, ...valeurs);
  return <div className="suivi-minibarres" role="img" aria-label={titre}>{valeurs.map((v, i) => <i key={i} style={{ height: `${Math.max(6, (v / max) * 100)}%`, animationDelay: `${i * 30}ms` }} title={String(v)} />)}</div>;
}

/** Anneau de progression (part de 0 à 1) avec le pourcentage au centre. */
export function Anneau({ part, titre }: { part: number | null; titre: string }): React.JSX.Element {
  const r = 26, l = 2 * Math.PI * r, p = part === null ? 0 : Math.max(0, Math.min(1, part));
  return (
    <svg className="suivi-anneau" viewBox="0 0 64 64" role="img" aria-label={titre}>
      <circle cx="32" cy="32" r={r} className="a-fond" /><circle cx="32" cy="32" r={r} className="a-plein" strokeDasharray={`${l * p} ${l}`} transform="rotate(-90 32 32)" />
      <text x="32" y="36" textAnchor="middle">{part === null ? "—" : `${Math.round(p * 100)} %`}</text>
    </svg>
  );
}

/** Humeur jour par jour (13 semaines) : colonnes = semaines, lignes = lundi → dimanche. */
export function CalendrierHumeur({ jours }: { jours: readonly JourSerie[] }): React.JSX.Element {
  const derniers = jours.slice(-91), premier = derniers[0];
  const decal = premier ? (new Date(`${premier.day}T12:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const cases: (JourSerie | null)[] = [...Array.from({ length: decal }, () => null), ...derniers];
  const mois = new Intl.DateTimeFormat("fr-DZ", { month: "short", timeZone: "UTC" });
  // One label per month, at the first column of that month; a month starting less than 3 columns after the previous label stays unlabelled.
  let dernier = -9;
  const etiquettes = Array.from({ length: Math.ceil(cases.length / 7) }, (_, c) => { const j = cases.slice(c * 7, c * 7 + 7).find(x => x !== null); const prec = c > 0 ? cases.slice(c * 7 - 7, c * 7).find(x => x !== null) : null; if (!j || (prec && prec.day.slice(5, 7) === j.day.slice(5, 7)) || c - dernier < 3) return null; dernier = c; return mois.format(new Date(`${j.day}T12:00:00Z`)); });
  return (
    <div className="suivi-calendrier">
      <div className="c-mois">{etiquettes.map((m, i) => <span key={i}>{m ?? ""}</span>)}</div>
      <div className="c-grille" role="img" aria-label={suivi.calendrier.titre}>
        {cases.map((j, i) => <i key={j?.day ?? `v${i}`} className={!j ? "hors" : j.mood === null ? "vide" : `h${j.mood}`} title={j ? `${j.day} · ${j.mood === null ? suivi.graphe.pasDePoint : suivi.graphe.niveaux[j.mood - 1]}` : undefined} style={{ animationDelay: `${Math.floor(i / 7) * 25}ms` }} />)}
      </div>
      <div className="c-legende">{suivi.graphe.niveaux.map((n, i) => <span key={n}><i className={`h${i + 1}`} />{n}</span>)}<span><i className="vide" />{suivi.calendrier.sansPoint}</span></div>
    </div>
  );
}

/** Sa semaine type : humeur moyenne par jour de la semaine, sur ses propres points (au moins 2 par jour). */
export function SemaineType({ jours }: { jours: readonly JourSerie[] }): React.JSX.Element {
  const somme = Array.from({ length: 7 }, () => ({ t: 0, n: 0 }));
  for (const j of jours) if (j.mood !== null) { const w = (new Date(`${j.day}T12:00:00Z`).getUTCDay() + 6) % 7; somme[w]!.t += j.mood; somme[w]!.n++; }
  return (
    <div className="suivi-semaine" role="img" aria-label={suivi.semaine.titre}>
      {somme.map((s, i) => { const v = s.n >= 2 ? s.t / s.n : null; return (
        <div key={i} className="s-col" title={v === null ? suivi.semaine.peu : `${suivi.semaine.jours[i]} · ${v.toLocaleString("fr-DZ", { maximumFractionDigits: 1 })} / 3 · ${s.n} points`}>
          <span className="s-piste"><i className={v === null ? "vide" : v >= 2.5 ? "h3" : v >= 1.75 ? "h2" : "h1"} style={{ height: v === null ? "6%" : `${((v - 1) / 2) * 88 + 12}%`, animationDelay: `${i * 50}ms` }} /></span>
          <small>{suivi.semaine.jours[i]?.slice(0, 1)}</small>
        </div>); })}
    </div>
  );
}

/** Émotions notées (ses mots, 30 derniers jours) : barres horizontales triées. */
export function Emotions({ jours }: { jours: readonly (JourSerie & { emotion?: string | null })[] }): React.JSX.Element | null {
  const c = new Map<string, number>();
  for (const j of jours.slice(-30)) if (j.emotion) c.set(j.emotion, (c.get(j.emotion) ?? 0) + 1);
  const l = [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6), max = l[0]?.[1] ?? 1;
  if (!l.length) return null;
  return <ul className="suivi-emotions">{l.map(([e, n], i) => <li key={e}><span>{suivi.emotions[e] ?? e}</span><b><i className={`e-${e}`} style={{ width: `${(n / max) * 100}%`, animationDelay: `${i * 60}ms` }} /></b><small>{n}</small></li>)}</ul>;
}
