/**
 * WP-G2 — what the screen writes, said the way a French doctor says it, before speech synthesis (Kokoro or Piper).
 * Deterministic tables only; the meaning never changes: a dose, a date, a time and an amount keep their figures, which
 * espeak reads aloud. Applied once, in the voice-out route, so every engine hears the same text.
 */
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** Units after a number, longest first (« mg/ml » before « mg »). */
const UNITS: readonly (readonly [string, string])[] = [
  ["mg/ml", "milligrammes par millilitre"], ["mg/j", "milligrammes par jour"], ["mg/jour", "milligrammes par jour"], ["mg/day", "milligrammes par jour"],
  ["mcg", "microgrammes"], ["µg", "microgrammes"], ["mg", "milligrammes"], ["ml", "millilitres"], ["kg", "kilos"], ["cm", "centimètres"],
  ["mmHg", "millimètres de mercure"], ["g", "grammes"], ["DZD", "dinars"], ["DA", "dinars"], ["%", "pour cent"], ["UI", "unités"],
];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");
const UNIT_AFTER_NUMBER = new RegExp(`(\\d)\\s?(${UNITS.map(([u]) => escape(u)).join("|")})(?![\\p{L}\\d])`, "gu");
const UNIT_WORD = new Map(UNITS);

/** Field names a reader may still print (« weight_kg : 60 kg »). */
const FIELDS: Readonly<Record<string, string>> = { weight_kg: "poids", height_cm: "taille", bp_systolic: "tension systolique", bp_diastolic: "tension diastolique", bmi: "IMC" };

export function texteOral(text: string): string {
  let t = text
    // Lists and quotes: a dash that opens a line is a pause, not a word.
    .replace(/^\s*[-•·]\s+/gmu, "").replace(/([:;])\s*\n+\s*/gu, "$1 ").replace(/\s*\n+\s*/gu, ". ").replace(/[«»"]/gu, "")
    .replace(/\b(weight_kg|height_cm|bp_systolic|bp_diastolic|bmi)\b/gu, (f) => FIELDS[f] ?? f)
    // ISO dates: 2026-11-17 → 17 novembre 2026.
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/gu, (_, y: string, m: string, d: string) => `${Number(d) === 1 ? "1er" : Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}`)
    // Times: 09:00 → 9 heures, 12:20 → 12 heures 20, « 12 h 20 » the same.
    .replace(/\b(\d{1,2})(?::|\s?h\s?)(\d{2})\b/gu, (_, h: string, m: string) => `${Number(h)} heure${Number(h) > 1 ? "s" : ""}${m === "00" ? "" : ` ${Number(m)}`}`)
    // A range between numbers: 25–50 → 25 à 50.
    .replace(/(\d)\s?[–—-]\s?(\d)/gu, "$1 à $2")
    .replace(UNIT_AFTER_NUMBER, (_, n: string, u: string) => `${n} ${UNIT_WORD.get(u) ?? u}`)
    // A phone number is said in pairs: 0550117132 → 05 50 11 71 32.
    .replace(/\b0(\d{9})\b/gu, (n) => n.replace(/(\d{2})(?=\d)/gu, "$1 "))
    .replace(/\bp\.\s?(\d)/gu, "page $1").replace(/\bn°\s?/gu, "numéro ").replace(/≥/gu, " supérieur ou égal à ").replace(/≤/gu, " inférieur ou égal à ")
    .replace(/\s+([.,])/gu, "$1").replace(/\s{2,}/gu, " ").trim();
  if (!/[.!?]$/u.test(t)) t += ".";
  // The worker takes 2 000 characters at most: a text the expansion would push past it is said as written.
  return t.length <= 2000 ? t : text;
}
