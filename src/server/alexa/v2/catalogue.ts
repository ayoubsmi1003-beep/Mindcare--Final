import { cabinetFinanceModes, metricSchema } from "@/shared/alexa/agent";
import { INTENT_CATALOGUE } from "@/shared/alexa/intent-catalogue";
import { planSchema } from "@/shared/alexa/v2/plan";

/** French description of the plan, part of the planner's byte-identical system prompt. Labels only, no example sentence. */
export function planCatalogue(): string {
  const s = planSchema.shape;
  return [
    `intent: ${s.intent.options.join("|")}`,
    "intent patients = trouver ou compter des patients selon des critères ; patient = lire le dossier d'un seul patient (section) ; book = question sur les livres de référence ; action = préparer une action à confirmer ; clarify = demande incompréhensible ou incomplète.",
    "subject.ref: named (nom écrit dans la question, recopié dans subject.name) | page (patient affiché) | focus (patient dont on parlait) | listItem (rang dans la dernière liste, subject.ordinal, -1 = dernier) | list (parmi la dernière liste) | none",
    `output: ${s.output.unwrap().options.join("|")}`,
    `section (intent patient): ${s.section.unwrap().options.join("|")}`,
    "filters (intent patients): {field,op,value}. field: age|sex|phone|identity_card|birth_date|completed_consultations|outstanding_balance|no_completed_days|no_completed_months|administrative_incomplete. op: missing|present|eq|gte|gt|lt|lte. anyOf = groupes reliés par « ou ».",
    `metrics: ${metricSchema.options.join("|")}`,
    "status: agenda requested|confirmed|arrived|in_session|completed|no_show|cancelled ; consultations open|closed|unsigned ; paiements pending|collected ; documents issued|voided|draft",
    `finance (cabinet): ${cabinetFinanceModes.join("|")}`,
    `view (intent app): ${s.view.unwrap().options.join("|")}`,
    "period et compare: recopier les mots de la période tels qu'ils sont dans la question. periodAxis created = date de création du dossier.",
    "book: question_fr = question autonome en français ; terms_en = mots-clés anglais.",
    `action.name: ${s.action.unwrap().shape.name.options.join("|")}`,
    "Lectures connues :",
    ...INTENT_CATALOGUE.map((entry) => `- ${entry.label}`),
  ].join("\n");
}
