import { ajouterJours, aujourdHuiCabinet } from "@/services/finance-calendrier";

/** Whole civil days in Africa/Algiers (UTC+1, no daylight saving): `to` is excluded. */
export interface Period { readonly from: string; readonly to: string }

const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const NUMBERS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, vingt: 20, trente: 30 };
/** Start of « depuis le début » / « à ce jour »: before any record of the practice. */
const EARLIEST = "2000-01-01";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (day: string) => `${day}T00:00:00+01:00`;
/** Both days included. */
const days = (first: string, last: string): Period => ({ from: iso(first), to: iso(ajouterJours(last, 1)) });
const month = (year: number, index: number): Period => {
  const y = year + Math.floor(index / 12), m = ((index % 12) + 12) % 12;
  return { from: iso(`${y}-${pad(m + 1)}-01`), to: iso(m === 11 ? `${y + 1}-01-01` : `${y}-${pad(m + 2)}-01`) };
};

/** The period words the planner copied from the question. Null when unsure: the caller asks. */
export function resolvePeriod(phrase: string, asOf: string): Period | null {
  const t = phrase.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’']/gu, "'").replace(/[.,?!]/gu, "").trim()
    .replace(/^(?:pour|pendant|durant|sur|en|au cours de|dans)\s+/u, "");
  const today = aujourdHuiCabinet(new Date(asOf));
  const year = Number(today.slice(0, 4)), monthIndex = Number(today.slice(5, 7)) - 1;
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  // Algerian working week starts on Sunday.
  const weekStart = ajouterJours(today, -weekday);
  const week = (offset: number) => days(ajouterJours(weekStart, 7 * offset), ajouterJours(weekStart, 7 * offset + 6));
  const day = (offset: number) => days(ajouterJours(today, offset), ajouterJours(today, offset));

  // A bare « mois » or « semaine » is not a period: it needs « ce », « cette », « dernier »… so a leftover word can never silently become this month.
  const simple: Record<string, number> = { "aujourd'hui": 0, demain: 1, "apres-demain": 2, "apres demain": 2, hier: -1, "avant-hier": -2, "avant hier": -2 };
  if (t in simple) return day(simple[t]!);
  if (/^(?:cette semaine(?:-ci| ci)?|(?:la )?semaine (?:en cours|courante))$/u.test(t)) return week(0);
  if (/^(?:la )?semaine (?:derniere|passee|precedente|d'avant)$/u.test(t)) return week(-1);
  if (/^(?:la )?semaine (?:prochaine|suivante)$/u.test(t)) return week(1);
  if (/^(?:ce mois(?:-ci| ci)?|(?:le )?mois (?:en cours|courant))$/u.test(t)) return month(year, monthIndex);
  if (/^(?:le )?mois (?:dernier|passe|precedent|d'avant)$/u.test(t)) return month(year, monthIndex - 1);
  if (/^(?:le )?mois (?:prochain|suivant)$/u.test(t)) return month(year, monthIndex + 1);
  const wholeYear = (y: number): Period => ({ from: iso(`${y}-01-01`), to: iso(`${y + 1}-01-01`) });
  if (/^(?:cette annee|l'annee en cours)$/u.test(t)) return wholeYear(year);
  if (/^(?:l'an dernier|l'annee (?:derniere|passee|precedente|d'avant))$/u.test(t)) return wholeYear(year - 1);

  // Open ranges: up to now, from the start. They end tomorrow 00:00 so today is included.
  const upToNow: Period = { from: iso(EARLIEST), to: iso(ajouterJours(today, 1)) };
  if (/^(?:a ce jour|a date|jusqu'a (?:ce jour|present|maintenant|aujourd'hui|ce moment)|jusqu'ici|jusque-la|depuis (?:toujours|le debut|l'ouverture|le commencement|l'origine)|au total)$/u.test(t)) return upToNow;
  const before = /^avant (.+)$/u.exec(t), after = /^apres (.+)$/u.exec(t);
  if (before) { const inner = resolvePeriod(before[1]!, asOf); return inner && inner.from > iso(EARLIEST) ? { from: iso(EARLIEST), to: inner.from } : null; }
  if (after) { const inner = resolvePeriod(after[1]!, asOf); return inner && inner.to <= upToNow.to ? { from: inner.to, to: upToNow.to } : null; }
  const ago = /^il y a (\d{1,3}|[a-z]+) (jours?|semaines?|mois|ans?|annees?)$/u.exec(t);
  if (ago) {
    const n = Number(ago[1]) || NUMBERS[ago[1]!];
    if (!n || n > 400) return null;
    return ago[2]!.startsWith("jour") ? day(-n) : ago[2]!.startsWith("semaine") ? week(-n) : ago[2] === "mois" ? month(year, monthIndex - n) : wholeYear(year - n);
  }
  const onlyYear = /^(?:l'annee )?(20\d{2})$/u.exec(t);
  if (onlyYear) return wholeYear(Number(onlyYear[1]));

  const named = new RegExp(`^(?:ce )?(${DAYS.join("|")})(?: (prochain|dernier|passe))?$`, "u").exec(t);
  if (named) {
    const ahead = (DAYS.indexOf(named[1]!) - weekday + 7) % 7;
    return day(!named[2] ? ahead : named[2] === "prochain" ? ahead || 7 : ahead - 7);
  }

  const rolling = /^(?:les |ces )?(\d{1,3}|[a-z]+) (derniers?|dernieres?|prochains?|prochaines?) (jours|semaines|mois)$/u.exec(t);
  if (rolling) {
    const n = Number(rolling[1]) || NUMBERS[rolling[1]!];
    if (!n || n > 400) return null;
    const span = n * (rolling[3] === "jours" ? 1 : rolling[3] === "semaines" ? 7 : 30);
    return rolling[2]!.startsWith("dernier") || rolling[2]!.startsWith("derniere")
      ? days(ajouterJours(today, 1 - span), today) : days(today, ajouterJours(today, span - 1));
  }

  const since = /^depuis (?:le (?:debut|premier|1er) (?:de |d')?)?(.+)$/u.exec(t);
  if (since) {
    if (/^(?:le debut de )?(?:l'annee|cette annee)$/u.test(since[1]!)) return days(`${year}-01-01`, today);
    const start = resolvePeriod(since[1]!, asOf);
    return start && start.from.slice(0, 10) <= today ? days(start.from.slice(0, 10), today) : null;
  }

  const slash = /^(?:le )?(\d{1,2})[/-](\d{1,2})[/-](20\d{2})$/u.exec(t);
  const written = new RegExp(`^(?:le |au mois de |mois de |mois d')?(?:(\\d{1,2}|1er|premier) )?(${MONTHS.join("|")})(?: (20\\d{2}))?$`, "u").exec(t);
  if (slash || written) {
    const m = slash ? Number(slash[2]) - 1 : MONTHS.indexOf(written![2]!);
    const d = slash ? Number(slash[1]) : written![1] ? Number(written![1]) || 1 : null;
    // A month without a year is the latest one that has begun.
    const y = Number(slash ? slash[3] : written![3]) || (m <= monthIndex ? year : year - 1);
    if (m < 0 || m > 11) return null;
    if (d === null) return month(y, m);
    const date = `${y}-${pad(m + 1)}-${pad(d)}`;
    return new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) === date ? days(date, date) : null;
  }
  return null;
}
