import { z } from "zod";
import type { DbPort } from "@/services/db/port";
import type { Plan } from "@/shared/alexa/v2/plan";
import { resolvePatient } from "../patient-resolver";
import { gateReader, patientResult } from "../readers/gates";
import { patientConditionsGrounded } from "@/shared/alexa/request-contract";
import { fold, nameIn } from "./slots";

/**
 * Entity linking against the cabinet's own records. The words no slot could read are put to the audited gates:
 *  - a surname: search_patients (the word must be a whole name word of a patient, not a fragment);
 *  - a diagnosis or a drug: app.alexa_link_entities (migration 239), which answers with the diagnoses and drugs that exist in the active dossiers
 *    and look like the phrase. A diagnosis or a drug nobody has in a dossier is never linked (« actives » must not become a drug).
 * No list of expressions lives in the code: a new diagnosis in the data is linkable the day it is entered. The gates return labels and counts, never a patient.
 */
const linkResult = z.object({
  diagnoses: z.array(z.object({ code: z.string().nullable(), label: z.string().min(2).max(300), patients: z.number().int().nonnegative() })).max(3),
  medications: z.array(z.object({ name: z.string().min(2).max(300), patients: z.number().int().nonnegative() })).max(3),
}).strict();

type Condition = NonNullable<Plan["filters"]>[number];
export interface Linked { readonly labels: readonly string[]; /** A patient surname linked, when it is the only thing linked. */ readonly surnameOnly?: string; /** The plan fields to add to the plan that was read. */ readonly plan: (base: Plan) => Pick<Plan, "filters" | "anyOf" | "query"> }

const clip = (text: string) => text.trim().slice(0, 80);

// Migration 243 fields are not here: only the deterministic reader writes them, never the model.
const ADMINISTRATIVE = new Set(["phone", "identity_card", "birth_date", "sex", "administrative_incomplete"]);
/**
 * A condition the model wrote is kept only when the question can carry it: an administrative gap or a sex needs no special word (« oublié de mettre homme ou femme »);
 * a number must be said in the question; money, diagnosis and treatment need their own words (patientConditionsGrounded). Whatever is kept is said back to the doctor.
 */
export function groundedModelFilters(filters: readonly Condition[], text: string): boolean {
  const said = fold(text);
  return filters.every((c) => {
    // A missing sex needs no word; « hommes » or « femmes » must be said (« combien de mineurs ? » holds neither).
    if (c.field === "sex" && c.op === "eq") return /\b(?:femmes?|hommes?|filles?|garcons?|feminin\w*|masculin\w*|dames?|messieurs?)\b/u.test(said);
    if (ADMINISTRATIVE.has(c.field)) return true;
    // « Mineurs » and « majeurs » say eighteen.
    if (c.field === "age" && c.value === 18 && /\b(?:mineure?s?|majeure?s?)\b/u.test(said)) return true;
    if (typeof c.value === "number" && ["age", "completed_consultations", "no_completed_days", "no_completed_months"].includes(c.field)) {
      const words: Record<number, string> = { 1: "un", 2: "deux", 3: "trois", 4: "quatre", 5: "cinq", 6: "six", 12: "douze", 18: "dix-huit", 30: "trente", 60: "soixante" };
      return new RegExp(`(?:^|[^0-9])${c.value}(?:[^0-9]|$)`, "u").test(said) || (words[c.value] ? said.includes(words[c.value]!) : false);
    }
    return patientConditionsGrounded([c], text);
  });
}

/** A condition in plain French, for the doctor to check. */
export function describeCondition(c: Condition): string {
  const v = c.value;
  if (c.field === "phone" && c.op === "missing") return "sans numéro de téléphone";
  if (c.field === "identity_card" && c.op === "missing") return "sans carte d'identité";
  if (c.field === "birth_date" && c.op === "missing") return "sans date de naissance";
  if (c.field === "sex" && c.op === "missing") return "sexe non renseigné";
  if (c.field === "sex" && c.op === "eq") return v === "F" ? "femmes" : "hommes";
  if (c.field === "administrative_incomplete") return "dossier administratif incomplet";
  if (c.field === "age" && typeof v === "number") return `âge ${c.op === "gt" ? "supérieur à" : c.op === "lt" ? "inférieur à" : c.op === "gte" ? "d'au moins" : c.op === "lte" ? "d'au plus" : "de"} ${v} ans`;
  if (c.field === "outstanding_balance") return "solde impayé";
  if (c.field === "address") return c.op === "contains" ? `adresse contenant « ${String(v)} »` : c.op === "missing" ? "sans adresse" : "avec adresse";
  if (c.field === "marital_status") return c.op === "eq" ? `situation familiale : ${({ celibataire: "célibataire", en_couple: "en couple", marie: "marié(e)", divorce: "divorcé(e)", veuf: "veuf ou veuve" } as Record<string, string>)[String(v)] ?? String(v)}` : c.op === "missing" ? "situation familiale non renseignée" : "situation familiale renseignée";
  if (c.field === "emergency_contact") return c.op === "missing" ? "sans contact d'urgence" : "avec contact d'urgence";
  if (c.field === "allergy") return c.op === "eq" ? `allergie à « ${String(v)} »` : "allergie connue";
  if (c.field === "medication" && c.op === "missing") return "sans traitement actif";
  if (c.field === "medication" && c.op === "present") return "sous traitement actif";
  if (c.field === "completed_consultations" && typeof v === "number") return `${c.op === "eq" ? "exactement" : c.op === "gt" ? "plus de" : c.op === "gte" ? "au moins" : c.op === "lt" ? "moins de" : "au plus"} ${v} consultation${v > 1 ? "s" : ""}`;
  if ((c.field === "no_completed_months" || c.field === "no_completed_days") && typeof v === "number") return `pas vus depuis ${v} ${c.field === "no_completed_months" ? "mois" : "jours"}`;
  return String(v ?? c.field);
}

/** A word of the question that is a whole name word of at least one patient. */
async function linkSurname(db: Pick<DbPort, "rpc">, words: readonly string[], asOf: string, signal: AbortSignal): Promise<string | null> {
  for (const word of words.filter((w) => w.length >= 4).slice(0, 3)) {
    const spec = { mode: "list", population: "all", query: word, sort: "name", limit: 20, offset: 0 };
    const found = patientResult.parse(await gateReader(db).rpc("search_patients", { p_spec: JSON.stringify(spec), p_as_of: asOf }, signal));
    const tokens = found.rows.flatMap((r) => fold(`${r.first_name} ${r.last_name}`).split(/[^a-z0-9]+/u));
    if (tokens.includes(word)) return word;
  }
  return null;
}

/**
 * Words taken for a name that the records show are nobody's (« j'avais mis », « tenir décidée », « trouble neurocognitif frontotemporal »):
 * no patient is close to the whole name and no patient has any of its words. They are then read as words.
 * A capital inside the sentence is a name by every reading, so it is kept and the resolver says nobody has it.
 */
export async function wordsNotNames(db: Pick<DbPort, "rpc">, question: string, asOf: string, signal: AbortSignal): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const opening = question.trim().split(/[\s,;:?!.]+/u)[0];
  for (let i = 0; i < 2; i++) {
    const name = nameIn(question, found);
    if (!name || name.split(" ").some((w) => /^\p{Lu}/u.test(w) && w !== opening)) break;
    const heard = await resolvePatient(db, { name }, signal, asOf);
    if (heard.status !== "absent") break;
    const words = fold(name).split(/[^a-z0-9]+/u).filter(Boolean);
    if (await linkSurname(db, words.filter((w) => w.length >= 3), asOf, signal)) break;
    // Whole words as the name reader sees them (« avais-je »), and their parts.
    for (const w of [...fold(name).split(" "), ...words]) found.add(w);
  }
  return found;
}

const ACRONYMS: Readonly<Record<string, string>> = {
  toc: "trouble obsessionnel compulsif", tspt: "stress post traumatique", espt: "stress post traumatique", ptsd: "stress post traumatique",
  tag: "anxiete generalisee", tdah: "deficit de l'attention hyperactivite", tca: "trouble des conduites alimentaires", edm: "episode depressif",
};
export async function linkEntities(db: Pick<DbPort, "rpc">, phrase: string, asOf: string, signal: AbortSignal): Promise<Linked | null> {
  const text = phrase.trim().slice(0, 120);
  if (text.length < 3) return null;
  const surname = await linkSurname(db, fold(text).split(/[^a-z0-9]+/u), asOf, signal).catch(() => null);
  const withoutName = surname ? fold(text).split(/[^a-z0-9]+/u).filter((w) => w !== surname).join(" ") : text;
  // Acronyms a psychiatrist says for a diagnosis the records spell out (data, not rules): linked only if the data has it.
  const rest = fold(withoutName).replace(/\b[a-z]{2,5}\b/gu, (w) => ACRONYMS[w] ?? w);
  const found = rest.trim().length >= 3 ? linkResult.parse(await gateReader(db).rpc("alexa_link_entities", { p_phrase: rest, p_as_of: asOf }, signal)) : { diagnoses: [], medications: [] };
  // Something nobody has in a dossier is not a condition of the practice: it is a word that was not understood.
  const diagnoses = found.diagnoses.filter((d) => d.patients > 0), medications = found.medications.filter((m) => m.patients > 0);
  if (!surname && !diagnoses.length && !medications.length) return null;
  const mk = (field: "diagnosis" | "medication", value: string): Condition => ({ field, op: "eq", value: clip(value) });
  const dConds = diagnoses.map((d) => mk("diagnosis", d.label)), mConds = medications.map((m) => mk("medication", m.name));
  // Both a diagnosis and a drug were named: both must hold. Several close readings of one kind: any of them.
  const both = dConds.length > 0 && mConds.length > 0;
  const all = [...(both ? dConds.slice(0, 1) : dConds), ...(both ? mConds.slice(0, 1) : mConds)];
  // Said back « X ou Y » only for alternatives; a diagnosis and a drug that must both hold are one label, « X et Y ».
  const said = all.map((c) => String(c.value));
  const labels = [...(surname ? [surname] : []), ...(both ? [said.join(" et ")] : said)];
  return {
    labels,
    ...(surname && all.length === 0 ? { surnameOnly: surname } : {}),
    plan: (base) => {
      const shared = base.filters ?? [], query = surname ? { query: surname } : {};
      if (all.length === 0) return query;
      if (all.length === 1 || both) return { ...query, filters: [...shared, ...all] };
      // Several readings of one kind: any of them (groups of at most 4 conditions, up to 4 groups).
      return { ...query, anyOf: all.slice(0, 4).map((c) => [c, ...shared]) };
    },
  };
}
