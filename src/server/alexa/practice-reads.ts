import { z } from "zod";
import { practiceReadCopy as copy } from "@/i18n/alexa-practice-reads";
import { ajouterJours, aujourdHuiCabinet } from "@/services/finance-calendrier";

/**
 * Deterministic reads over existing gates. The gates decide scope and role, and return
 * NULL or no row to a caller outside it. No model reads or rewrites these facts.
 */
// Not z.coerce: it would turn a null from the gate into a measured zero.
const count = z.union([z.number(), z.string().regex(/^\d+$/u).transform(Number)]).pipe(z.number().int().nonnegative());
const date = z.preprocess(value => value instanceof Date ? value.toISOString() : value, z.string());
/** A timestamp is shown as the cabinet's day, never the UTC one. */
const cabinetDay = (value: string): string => aujourdHuiCabinet(new Date(value));
const DISPLAY_LIMIT = 20;

export interface PracticeRead { readonly text: string; readonly complete: boolean; readonly empty: boolean; readonly data: Readonly<Record<string, unknown>> }

const overview = z.object({
  periode: z.object({ du: z.string(), au: z.string(), precedente_du: z.string(), precedente_au: z.string() }).passthrough(),
  pulse: z.object({
    seances: count, patientes_vues: count, retours: count, nouveaux: count, absences: count, annulations: count, notes_signees: count, notes_manquantes: count, echelles: count, changements_traitement: count,
    patients_total: count, patients_suivis: count, rdv_a_venir: count, rdv_non_clotures: count, traitements_actifs: count,
  }).passthrough(),
  comparaison: z.object({ seances: count }).passthrough(),
  // ISO weekday (1 = Monday) with its closed sessions. Optional: an older gate may not return it.
  jours_semaine: z.array(z.object({ cle: z.union([z.number(), z.string()]), n: count }).passthrough()).max(7).optional(),
}).passthrough();

export function statisticsRead(raw: unknown): PracticeRead {
  const { periode, pulse, comparaison, jours_semaine } = overview.parse(raw), s = copy.statistics;
  const busiest = (jours_semaine ?? []).map(day => ({ name: s.weekdays[Number(day.cle) - 1] ?? "", n: day.n })).filter(day => day.name && day.n > 0).sort((a, b) => b.n - a.n).slice(0, 3);
  return {
    complete: true, empty: false,
    data: { du: periode.du, au: periode.au, seances: pulse.seances, absences: pulse.absences, nouveaux: pulse.nouveaux },
    text: [
      s.heading(periode.du, periode.au), s.sessions(pulse.seances), ...(busiest.length ? [s.busiestDays(busiest)] : []), s.patientsSeen(pulse.patientes_vues), s.returning(pulse.retours), s.newRecords(pulse.nouveaux), s.noShows(pulse.absences), s.cancellations(pulse.annulations),
      s.signedNotes(pulse.notes_signees), s.unsignedSessions(pulse.notes_manquantes), s.scales(pulse.echelles), s.treatmentChanges(pulse.changements_traitement), s.followed(pulse.patients_suivis), s.previous(periode.precedente_du, periode.precedente_au, comparaison.seances),
      s.currentHeading, s.totalRecords(pulse.patients_total), s.upcoming(pulse.rdv_a_venir), s.unclosed(pulse.rdv_non_clotures), s.activeTreatments(pulse.traitements_actifs),
    ].join("\n"),
  };
}

/** This month against the last full calendar month: two reads of the same gate, each over its own days; nothing is computed here but the gap. */
export function statisticsComparisonRead(currentRaw: unknown, previousRaw: unknown): PracticeRead {
  const current = overview.parse(currentRaw), previous = overview.parse(previousRaw), s = copy.statistics;
  const block = (read: z.infer<typeof overview>) => [s.heading(read.periode.du, read.periode.au), s.sessions(read.pulse.seances), s.patientsSeen(read.pulse.patientes_vues), s.newRecords(read.pulse.nouveaux), s.noShows(read.pulse.absences)];
  return {
    complete: true, empty: false,
    data: { du: current.periode.du, au: current.periode.au, seances: current.pulse.seances, precedente_du: previous.periode.du, precedente_au: previous.periode.au, precedente_seances: previous.pulse.seances },
    text: [s.compareHeading, ...block(current), ...block(previous), s.compareDifference(current.pulse.seances, previous.pulse.seances)].join("\n"),
  };
}

const workload = z.object({
  total: count,
  resume: z.object({ patients: count, actifs: count, revue: count, changements: count }).passthrough(),
  rows: z.array(z.object({ first_name: z.string(), last_name: z.string(), active_count: count, has_missing_posology: z.boolean(), has_overdue_end_date: z.boolean(), next_end_date: z.string().nullable() }).passthrough()).max(100),
}).passthrough();

export type WorkloadAttention = "missing_dose" | "review" | null;

/** Filtered here: migration 211 defines p_attention, but the evaluation database's gate takes only three arguments. */
export function medicationWorkloadRead(raw: unknown, options: { readonly attention: WorkloadAttention; readonly today: string }): PracticeRead {
  const value = workload.parse(raw), w = copy.workload;
  if (!value.total) return { text: w.empty, complete: true, empty: true, data: { total: 0 } };
  // Same rule as the gate's `revue` count: incomplete dose, end date passed or within 14 days.
  const limit = ajouterJours(options.today, 14);
  const concerned = value.rows.filter(row => options.attention === "missing_dose" ? row.has_missing_posology : options.attention === "review" ? row.has_missing_posology || row.has_overdue_end_date || (row.next_end_date !== null && row.next_end_date.slice(0, 10) <= limit) : true);
  const allRead = value.total <= value.rows.length, shown = concerned.slice(0, DISPLAY_LIMIT), complete = allRead && concerned.length <= DISPLAY_LIMIT;
  return {
    complete, empty: false,
    data: { practiceList: true, total: value.total, read: value.rows.length, concerned: concerned.length, resume: value.resume, hasMore: !complete },
    text: [
      w.summary(value.resume.actifs, value.resume.patients, value.resume.revue, value.resume.changements),
      ...(options.attention === "missing_dose" ? [w.missingDoseHeading(concerned.length, allRead)] : options.attention === "review" ? [w.reviewHeading(concerned.length, allRead)] : []),
      ...shown.map(row => w.row(`${row.first_name} ${row.last_name}`.trim(), row.active_count, [...(row.has_missing_posology ? [w.missingDose] : []), ...(row.has_overdue_end_date ? [w.overdue] : []), ...(!row.has_overdue_end_date && row.next_end_date ? [w.nextEnd(row.next_end_date.slice(0, 10))] : [])])),
      ...(concerned.length > DISPLAY_LIMIT ? [w.more(shown.length, concerned.length)] : []),
      ...(!allRead ? [w.scanned(value.rows.length, value.total)] : []),
    ].join("\n"),
  };
}

const timelineEvent = z.object({ occurred_at: date, action: z.string(), medication_name: z.string().nullable(), reason: z.string().nullable(), document_number: z.string().nullable() }).passthrough();

export function medicationTimelineRead(rows: unknown): PracticeRead {
  const events = z.array(timelineEvent).max(DISPLAY_LIMIT + 1).parse(rows ?? []), t = copy.medicationTimeline, shown = events.slice(0, DISPLAY_LIMIT), complete = events.length <= DISPLAY_LIMIT;
  if (!events.length) return { text: t.empty, complete: true, empty: true, data: { rows: 0 } };
  return {
    complete, empty: false,
    data: { practiceList: true, rows: shown.length, hasMore: !complete },
    text: [
      t.heading(shown.length, !complete),
      ...shown.map(event => `- ${t.row(cabinetDay(event.occurred_at), t.actions[event.action] ?? t.otherAction, event.medication_name ?? event.document_number, event.reason)}`),
      ...(complete ? [] : [t.more]),
    ].join("\n"),
  };
}

const savedSummary = z.object({ version: z.coerce.number().int().positive(), genere_le: date, aJour: z.boolean() }).passthrough();

/** Only the summary's state: its content came from a model, so it isn't presented as a recorded fact. */
export function caseSummaryStatusRead(raw: unknown): PracticeRead {
  if (raw === null || raw === undefined) return { text: copy.caseSummary.none, complete: true, empty: true, data: { exists: false } };
  const value = savedSummary.parse(raw);
  return { text: copy.caseSummary.status(value.version, cabinetDay(value.genere_le), value.aJour), complete: true, empty: false, data: { exists: true, version: value.version, current: value.aJour } };
}

const finite = z.union([z.number(), z.string()]).transform(Number).pipe(z.number().finite());
const radarRow = z.object({
  first_name: z.string(), last_name: z.string(), reasons: z.array(z.string()), attention: finite,
  difficult_recent: count, doses_missed: count, unread: count, days_silent: finite.nullable(), sleep_recent: finite.nullable(), sleep_baseline: finite.nullable(),
}).passthrough();
const RADAR_LIMIT = 8;
/** « Qui a besoin de moi ? » — the gate already compared each patient with their OWN weeks; this only words its reason codes. */
export function aftercareRadarRead(raw: unknown, options: { readonly days: number }): PracticeRead {
  const rows = z.array(radarRow).max(500).parse(raw ?? []), r = copy.radar, fmt = (n: number) => n.toLocaleString("fr-DZ");
  if (!rows.length) return { text: r.empty, complete: true, empty: true, data: { total: 0 } };
  const flagged = [...rows].sort((a, b) => b.attention - a.attention).filter(row => row.reasons.some(x => x !== "improving"));
  if (!flagged.length) return { text: [r.calm(rows.length, options.days), r.caveat].join("\n"), complete: true, empty: false, data: { total: rows.length, flagged: 0 } };
  const word = (row: z.infer<typeof radarRow>, x: string): string | null =>
    x === "difficult_days" ? r.reasons.difficult_days(row.difficult_recent)
    : x === "sleep_drop" && row.sleep_recent !== null && row.sleep_baseline !== null ? r.reasons.sleep_drop(fmt(row.sleep_recent), fmt(row.sleep_baseline))
    : x === "missed_doses" ? r.reasons.missed_doses(row.doses_missed)
    : x === "silence" && row.days_silent !== null ? r.reasons.silence(row.days_silent)
    : x === "unread" ? r.reasons.unread(row.unread)
    : x === "mood_drop" ? r.reasons.mood_drop : x === "effects" ? r.reasons.effects : x === "improving" ? r.reasons.improving : null;
  const name = (row: z.infer<typeof radarRow>) => `${row.first_name} ${row.last_name}`.trim();
  const shown = flagged.slice(0, RADAR_LIMIT);
  return {
    complete: flagged.length <= RADAR_LIMIT, empty: false,
    data: { practiceList: true, total: rows.length, flagged: flagged.length, patients: shown.map(name) },
    text: [r.heading(flagged.length, rows.length, options.days), ...shown.map((row, i) => r.row(i + 1, name(row), row.reasons.map(x => word(row, x)).filter((x): x is string => x !== null).join(", "))),
      ...(flagged.length > RADAR_LIMIT ? [r.more(flagged.length - RADAR_LIMIT)] : []), r.caveat].join("\n"),
  };
}

/** « Quels messages aftercare je n'ai pas lus ? » — names and counts only; the content stays behind the explicit read gate. */
export function aftercareUnreadRead(raw: unknown): PracticeRead {
  const rows = z.array(radarRow).max(500).parse(raw ?? []), r = copy.radar;
  const waiting = rows.filter(row => row.unread > 0).sort((a, b) => b.unread - a.unread);
  if (!waiting.length) return { text: r.noUnread, complete: true, empty: true, data: { total: 0 } };
  const total = waiting.reduce((sum, row) => sum + row.unread, 0);
  return {
    complete: true, empty: false,
    data: { practiceList: true, total, patients: waiting.map(row => `${row.first_name} ${row.last_name}`.trim()) },
    text: [r.unreadHeading(total, waiting.length), ...waiting.map(row => r.unreadRow(`${row.first_name} ${row.last_name}`.trim(), row.unread)), r.unreadHint].join("\n"),
  };
}

const nextSlot = z.object({ patient_id: z.string(), first_name: z.string(), last_name: z.string(), starts_at: date }).passthrough();
/** « Prépare-moi ma prochaine patiente » — who, when, and what their OWN last weeks say. A shared brief is announced, never read. */
export function aftercareBriefRead(slotRaw: unknown, radarRaw: unknown, options: { readonly tomorrow: boolean }): PracticeRead {
  const r = copy.radar;
  if (slotRaw === null || slotRaw === undefined) return { text: r.briefNone, complete: true, empty: true, data: { total: 0 } };
  const slot = nextSlot.parse(slotRaw), name = `${slot.first_name} ${slot.last_name}`.trim();
  const hour = new Intl.DateTimeFormat("fr-DZ", { timeZone: "Africa/Algiers", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(slot.starts_at));
  const row = z.array(radarRow).max(500).parse(radarRaw ?? []).find(x => (x as { patient_id?: string }).patient_id === slot.patient_id);
  const fmt = (n: number) => n.toLocaleString("fr-DZ");
  const lines = [r.briefHeading(name, hour, options.tomorrow)];
  if (!row) lines.push(r.briefNotLinked);
  else {
    const said = row.reasons.map(x => x === "difficult_days" ? r.reasons.difficult_days(row.difficult_recent) : x === "sleep_drop" && row.sleep_recent !== null && row.sleep_baseline !== null ? r.reasons.sleep_drop(fmt(row.sleep_recent), fmt(row.sleep_baseline)) : x === "missed_doses" ? r.reasons.missed_doses(row.doses_missed) : x === "silence" && row.days_silent !== null ? r.reasons.silence(row.days_silent) : x === "mood_drop" ? r.reasons.mood_drop : x === "effects" ? r.reasons.effects : x === "improving" ? r.reasons.improving : null).filter((x): x is string => x !== null);
    lines.push(said.length ? r.briefSignals(said.join(", ")) : r.briefCalm);
    if (row.unread > 0) lines.push(r.briefShared(row.unread));
  }
  lines.push(r.caveat);
  return { complete: true, empty: false, data: { patients: [name], linked: Boolean(row) }, text: lines.join("\n") };
}

const LISTED = 8;
/** « Mon briefing du matin » — today's appointments in order, each with that patient's own-baseline signals, then
 * flagged linked patients who are not booked today. Shared content is never read here. */
export function aftercareBriefingRead(slotsRaw: unknown, radarRaw: unknown): PracticeRead {
  const r = copy.radar, slots = z.array(nextSlot).max(200).parse(slotsRaw ?? []), rows = z.array(radarRow).max(500).parse(radarRaw ?? []);
  const id = (x: z.infer<typeof radarRow>) => (x as { patient_id?: string }).patient_id;
  const hour = (iso: string) => new Intl.DateTimeFormat("fr-DZ", { timeZone: "Africa/Algiers", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  const short = (row: z.infer<typeof radarRow>) => row.reasons.map(x => x === "missed_doses" ? r.reasons.missed_doses(row.doses_missed) : x === "unread" ? r.reasons.unread(row.unread) : x === "difficult_days" ? r.reasons.difficult_days(row.difficult_recent) : x === "silence" && row.days_silent !== null ? r.reasons.silence(row.days_silent) : x === "mood_drop" ? r.reasons.mood_drop : x === "sleep_drop" ? r.briefingSleep : x === "effects" ? r.reasons.effects : x === "improving" ? r.reasons.improving : null).filter((x): x is string => x !== null).join(", ");
  const lines = [slots.length ? r.briefingHeading(slots.length) : r.briefingNoAgenda];
  for (const slot of slots.slice(0, LISTED)) {
    const row = rows.find(x => id(x) === slot.patient_id), name = `${slot.first_name} ${slot.last_name}`.trim();
    lines.push(r.briefingRow(hour(slot.starts_at), name, row ? (short(row) || r.briefingCalm) : r.briefingNotLinked));
  }
  if (slots.length > LISTED) lines.push(r.briefingMore(slots.length - LISTED));
  const booked = new Set(slots.map(s => s.patient_id));
  const outside = [...rows].sort((a, b) => b.attention - a.attention).filter(x => !booked.has(id(x) ?? "") && x.reasons.some(c => c !== "improving" && c !== "unread"));
  if (outside.length) lines.push(r.briefingOutside(outside.slice(0, 3).map(x => `${x.first_name} ${x.last_name}`.trim()).join(", "), outside.length));
  lines.push(r.caveat);
  return { complete: slots.length <= LISTED, empty: !slots.length && !outside.length, data: { appointments: slots.length, outside: outside.length }, text: lines.join("\n") };
}
