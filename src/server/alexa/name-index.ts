import { phoneticKey } from "./patient-resolver";

/**
 * ENTITY_RESOLUTION §3–5: a heard name is compared with every patient name the caller may see, token by token, under
 * several keys (spelling, transliteration, French and Maghrebi sound, consonant skeleton). The identity score never uses
 * context; context only reorders candidates that already passed the identity floor. Names live in server memory only.
 */
export interface LexiconRow { readonly patient_id: string; readonly first_name: string; readonly last_name: string; readonly archived: boolean }
export interface Scored { readonly patientId: string; readonly label: string; readonly identity: number; readonly keys: string }

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z\s'-]/gu, " ");

/** Spellings of one name (data, not rules): each variant maps to the first form of its group. */
const VARIANTS: readonly (readonly string[])[] = [
  ["mohamed", "mohammed", "mouhamed", "muhammad", "mohamad", "mhamed", "mehamed", "mohammad", "mouhammed"],
  ["mehdi", "mahdi"], ["youcef", "youssef", "yousef", "yusuf", "youssouf"], ["fatima", "fatma", "fatime"],
  ["aicha", "aisha", "aycha"], ["khadidja", "khadija", "khedidja"], ["karim", "kerim", "karime"], ["said", "saied", "saeed"],
  ["mustapha", "mustafa", "moustapha", "mostefa", "mostapha"], ["abderrahmane", "abderahmane", "abdurrahman", "abderrahman"],
  ["abdelkader", "abdelkadir", "abdelqader", "abdelkadar"], ["zineb", "zaynab", "zeineb", "zainab"], ["yacine", "yassine", "yasin", "yassin"],
  ["ilyes", "ilyas", "elias", "ilias"], ["walid", "oualid"], ["hocine", "houcine", "hussein", "hossine"], ["lakhdar", "lakhder"],
  ["belkacem", "belkassem", "belgacem"], ["oussama", "ousama", "usama"], ["amine", "amin"], ["nassim", "nacim", "nasim"],
  ["sofiane", "sofian", "soufiane"], ["rachid", "rached", "rashid"], ["hamza", "hamsa"], ["ismail", "smail", "ismael"],
];
const CANONICAL = new Map(VARIANTS.flatMap((group) => group.map((v) => [v, group[0]!] as const)));

/** French sound key: é/è are folded already; ai/ei → e, ou → u, ch/sh → s, soft c → s, hard c/k/q → k, gu → g, mute h, doubles, silent finals. */
export function frenchKey(token: string): string {
  return token.replace(/tch|sch|ch|sh/gu, "S").replace(/ph/gu, "f").replace(/qu/gu, "k").replace(/ck/gu, "k")
    .replace(/c(?=[eiy])/gu, "s").replace(/[cq]/gu, "k").replace(/gu(?=[eiy])/gu, "g").replace(/ou/gu, "u").replace(/[ae]i/gu, "e")
    .replace(/eau|au/gu, "o").replace(/y/gu, "i").replace(/h/gu, "").replace(/(.)\1+/gu, "$1").replace(/(?<=...)e$/u, "").replace(/(?<=...)[stdx]$/u, "").toLowerCase();
}
const skeleton = (token: string) => frenchKey(token).replace(/[aeiou]/gu, "");

interface TokenKeys { readonly lex: string; readonly canon: string; readonly fr: string; readonly mag: string; readonly skel: string }
const keysOf = (token: string): TokenKeys => ({ lex: token, canon: CANONICAL.get(token) ?? token, fr: frenchKey(token), mag: phoneticKey(token), skel: skeleton(token) });

/** Name tokens, with compounds both split and joined (« ben ali » → ben, ali, benali; « ait-salem » → ait, salem, aitsalem). */
export function tokens(name: string): string[] {
  const parts = fold(name).split(/[\s'-]+/u).filter((w) => w.length >= 2);
  const joined = parts.slice(1).map((w, i) => parts[i]! + w);
  return [...new Set([...parts, ...joined])];
}

function similarity(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const kept = row[j]!; row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1)); diagonal = kept; }
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}

/** How well one heard token matches one name token: exact > transliteration > sound > skeleton > close sound. */
function tokenMatch(heard: TokenKeys, name: TokenKeys): number {
  if (heard.lex === name.lex) return 1;
  if (heard.canon === name.canon) return 0.95;
  if (heard.fr === name.fr || heard.mag === name.mag) return 0.85;
  if (heard.skel.length >= 3 && heard.skel === name.skel) return 0.65;
  const close = similarity(heard.fr, name.fr);
  return close >= 0.75 && Math.min(heard.fr.length, name.fr.length) >= 4 ? 0.7 * close : 0;
}

/**
 * Identity of one patient for the heard name: each heard word takes its best name word (each name word used once);
 * the mean is halved when a heard word matches nothing, since every spoken word must align.
 */
export function identity(heard: string, first: string, last: string): number {
  const said = fold(heard).split(/[\s'-]+/u).filter((w) => w.length >= 2).map(keysOf);
  const own = tokens(`${first} ${last}`).map(keysOf);
  if (!said.length || !own.length) return 0;
  const used = new Set<number>();
  let sum = 0, missing = false;
  for (const word of said) {
    let best = 0, at = -1;
    own.forEach((name, i) => { if (used.has(i)) return; const m = tokenMatch(word, name); if (m > best) { best = m; at = i; } });
    if (at >= 0) used.add(at); else missing = true;
    sum += best;
  }
  const mean = sum / said.length;
  return missing ? mean / 2 : mean;
}

// shortcut: every name is scored (1 558 patients take a few ms); an n-gram index over the keys is for practices past ~20 000 names.
export function scoreAll(rows: readonly LexiconRow[], heard: string, floor = 0.6): Scored[] {
  return rows.filter((r) => !r.archived)
    .map((r) => ({ patientId: r.patient_id, label: `${r.first_name} ${r.last_name}`.trim(), identity: identity(heard, r.first_name, r.last_name),
      keys: tokens(`${r.first_name} ${r.last_name}`).map(frenchKey).sort().join(" ") }))
    .filter((s) => s.identity >= floor)
    .sort((a, b) => b.identity - a.identity || a.label.localeCompare(b.label, "fr") || a.patientId.localeCompare(b.patientId));
}

export type Decision = { readonly kind: "resolved"; readonly patientId: string; readonly rule: string } | { readonly kind: "ask"; readonly candidates: readonly Scored[]; readonly rule: string } | { readonly kind: "absent"; readonly rule: string };

/**
 * ENTITY_RESOLUTION §5. Resolved only when the best is above τ, ahead of the next by μ, and no other candidate shares its
 * full key set (homonyms are always asked). Context (page, focus, today's agenda) breaks a tie only among candidates ≥ τ.
 */
export function decide(scored: readonly Scored[], thresholds: { readonly tau: number; readonly margin: number }, context: ReadonlySet<string> = new Set()): Decision {
  if (!scored.length) return { kind: "absent", rule: "none-above-floor" };
  const top = scored[0]!, second = scored[1];
  const twin = scored.some((s) => s !== top && s.keys === top.keys);
  if (top.identity >= thresholds.tau && !twin && (!second || top.identity - second.identity >= thresholds.margin)) return { kind: "resolved", patientId: top.patientId, rule: "identity" };
  const strong = scored.filter((s) => s.identity >= thresholds.tau && top.identity - s.identity < thresholds.margin);
  const inView = strong.filter((s) => context.has(s.patientId));
  if (!twin && strong.length > 1 && inView.length === 1) return { kind: "resolved", patientId: inView[0]!.patientId, rule: "context-tie" };
  return { kind: "ask", candidates: scored.slice(0, 3), rule: twin ? "homonym" : "close" };
}
