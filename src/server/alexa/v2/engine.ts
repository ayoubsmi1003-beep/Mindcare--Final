import { agentCopy } from "@/i18n/alexa-agent";
import { alexaIdentityCopy } from "@/i18n/alexa-practice-reads";
import { alexaV2Copy as copy } from "@/i18n/alexa-v2";
import { AgentReadError, type AgentTerminal } from "@/shared/alexa/agent";
import { turnInput, type AlexaEvent, type TurnInput } from "@/shared/alexa/turn";
import { understandTurn } from "@/shared/alexa/turn-understanding";
import type { DbPort } from "@/services/db/port";
import type { ClientSql } from "@/server/jarvis/client-sql";
import { withConsultationPatient } from "../consultation-context";
import { localModelFailureCode } from "../local-model-protocol";
import { asksForTheRest, asksWhy, compose, saidAs, shortCommand } from "./answer";
import type { Memory as TurnMemory } from "./resolve";
import { executePlan, type Execution } from "./execute";
import { gateReader } from "../readers/gates";
import { emptyMemory, nextMemory, readMemory } from "./memory";
import { splitClauses } from "./clauses";
import { cuedPlan, refusalFor } from "./cues";
import { recordingGates, type GateCall } from "./trace-gates";
import { alexaRecordCopy } from "@/i18n/alexa-records";
import { patientConditionsGrounded } from "@/shared/alexa/request-contract";
import { LINKED_ATTRIBUTES, unsupportedFor } from "./capabilities";
import { capabilityFor } from "./registry";
import { diagnosticPlan } from "./diagnostic";
import { describeCondition, groundedModelFilters, linkEntities, wordsNotNames } from "./entities";
import { chooseCandidate, chooseReading } from "./clarify";
import { naturalLead } from "./phrase";
import { planQuestion, type PlannerInfer } from "./planner";
import { routePlan, type Embed } from "./router";
import { resolvePlan, type Memory } from "./resolve";
import { planFor, patientSection, notesSection, phoneLookupPlan, documentKindIn, financeModeIn, unreadByFullList, asksAboutTheLast, asksChangeIn, numbersLeftOut, correctTypos, fold, nameIn, profileFieldsIn, asksAboutThePatient } from "./slots";
import { mentionsMedication } from "@/shared/alexa/medications";
import { mentionsBookTopic } from "@/shared/alexa/book-topics";

/** « Livre · p. N » from a passage's source label (« Titre · Section › … · 5e éd. · p. 158 »). */
export function bookSourcesOf(sources: readonly { readonly type: string; readonly label: string }[]): string[] {
  return [...new Set(sources.filter((s) => s.type === "knowledge").map((s) => {
    const parts = s.label.split(" · "), page = parts.find((p) => /^p\. ?\S+/u.test(p.trim()));
    return `${parts[0]!.split(" — ")[0]!.trim()}${page ? `, ${page.trim().replace(/^p\. ?/u, "page ")}` : ""}`;
  }))].slice(0, 5);
}
/** « Sur quelle page ? », « c'est dans quel livre ? », « la référence ? » said alone, after a book answer. */
const WHICH_SOURCE = /^(?:et )?(?:c'est )?(?:(?:sur|a|en) )?(?:quelle page|quel livre|dans quel livre|quelle reference|quelle source|la reference|la source|d'ou (?:ca|cela) vient|tu (?:l'as )?trouve (?:ca )?ou)(?: (?:c'est|ca|exactement|precisement|stp|svp|s'il te plait))*[ ?!.]*$/u;
/** Words of a record question that are never the patient's name, even when some patient carries them. */
const NEVER_A_NAME = new Set("quel quelle quels quelles quoi quand comment combien qui pour avec dans depuis age ages telephone numero portable adresse habite traitement traitements diagnostic allergies allergique poids taille tension dossier fiche infos informations administratives rendez vous prochain prochaine dernier derniere consultation consultations seance notes note prend prends donne donnez montre dis moi elle lui son sa ses mon ma mes est sont avait fait patient patiente monsieur madame docteur".split(" "));
/**
 * The first word of the sentence that IS a whole word of a visible patient's first or last name (audited lexicon,
 * migration 244). Only ever handed to the resolver, which offers the names for confirmation.
 */
async function nameWordOf(db: V2Dependencies["db"], text: string, signal: AbortSignal): Promise<string | null> {
  const read = await gateReader(db).rpc("alexa_name_lexicon", {}, signal, true, true).catch(() => null);
  if (!Array.isArray(read)) return null;
  const names = new Set(read.flatMap((r) => (typeof r === "object" && r ? [(r as { first_name?: unknown }).first_name, (r as { last_name?: unknown }).last_name] : []))
    .flatMap((v) => (typeof v === "string" ? fold(v).split(/[^a-z']+/u) : [])).filter((w) => w.length >= 3));
  return fold(text).split(/[^a-z']+/u).find((w) => w.length >= 3 && !NEVER_A_NAME.has(w) && names.has(w)) ?? null;
}
/** « Non, l'autre », « pas lui, l'autre patiente », said alone. */
const OTHER_ONE = /^(?:non[ ,]+)?(?:pas (?:lui|elle|celui-la|celle-la)[ ,]+)?(?:c'est )?l'autre(?: patiente?| personne)?[ .!?]*$/u;
/** Words that ask for one person's record, not a list of patients. */
const ONE_RECORD = /\b(?:infos?|informations?|dossier|fiche|coordonnees|etat civil|administrati\w*|adresse|telephone|tel|portable|numero|age|diagnostic|traitements?|allergies?|resume|point sur|poids|taille|rdv|rendez-vous|revient|vient|quand|vue?|derniere fois)\b/u;
import { validatePlan } from "./validate";
import type { Plan } from "@/shared/alexa/v2/plan";

export interface V2Dependencies {
  readonly actor: string;
  readonly db: Pick<DbPort, "rpc">;
  readonly knowledge: ClientSql;
  readonly infer?: PlannerInfer;
  readonly embed?: Embed;
  readonly asOf?: string;
}

const SAFE_FOR_MODEL: ReadonlySet<string> = new Set(["book", "general", "navigate", "app", "clarify"]);

/** Practice-wide reads about nobody in particular: the model may plan them, the gate still answers them. */
const PRACTICE_READS: ReadonlySet<string> = new Set(["agenda", "finance", "consultations", "documents"]);

/** One v2 turn. Several questions in one sentence are answered one after the other, each by its own audited read, and the answers are said together. */
export async function runAlexaV2(rawInput: TurnInput, deps: V2Dependencies, emit: (event: AlexaEvent) => void, signal: AbortSignal): Promise<Memory> {
  const clauses = splitClauses(rawInput.text);
  // A refused request is refused whole: no part of it is carried out.
  if (clauses.length < 2 || refusalFor(rawInput.text)) return runOne(rawInput, deps, emit, signal);
  let carried: Memory | undefined, last: Extract<AlexaEvent, { type: "done" }> | undefined;
  const statuses: AgentTerminal[] = [];
  // « Son poids et sa tension » read the same measurements twice: a sentence already said (name prefix aside) is not said again.
  // Two different patients may get the same sentence: it is dropped only when no two different names lead it.
  const said = new Map<string, string>();
  const split = (text: string) => { const m = /^([^:\n]{1,80}) : /u.exec(text); return { who: m?.[1] ?? "", bare: m ? text.slice(m[0].length).trim() : text.trim() }; };
  for (const text of clauses) {
    carried = await runOne({ ...rawInput, text }, deps, (event) => {
      if (event.type === "sentence") {
        const { who, bare } = split(event.text), before = said.get(bare);
        if (before !== undefined && (!before || !who || before === who)) return;
        said.set(bare, who);
      }
      if (event.type !== "done") { emit(event); return; }
      last = event; if (event.status) statuses.push(event.status);
    }, signal, carried);
    if (signal.aborted) break;
  }
  const status: AgentTerminal = signal.aborted ? "cancelled" : statuses.every((s) => s === "completed") ? "completed"
    : statuses.includes("needs_confirmation") ? "needs_confirmation" : statuses.includes("needs_input") ? "needs_input" : statuses.includes("failed") ? "failed" : "completed";
  if (last) emit({ ...last, status, limited: status !== "completed" && status !== "needs_confirmation" });
  return carried ?? emptyMemory;
}

/** The last understood request, said in words: domain, subject, period, states and conditions. Never a name. */
function explain(plan: TurnMemory["lastPlan"]): string {
  if (!plan) return copy.nothingToExplain;
  const labels = alexaRecordCopy.fr.labels as Record<string, string>;
  return copy.understood([
    copy.domains[plan.intent], copy.subjects[plan.subject.ref],
    ...(plan.period ? [copy.periodSaid(plan.period)] : []),
    ...(plan.status ?? []).map((s) => labels[s] ?? s),
    ...(plan.filters ?? []).map(describeCondition),
  ]);
}

/** One question: plan, resolve, execute, say. Returns the memory the route stores with the answer. */
async function runOne(rawInput: TurnInput, given: V2Dependencies, emit: (event: AlexaEvent) => void, signal: AbortSignal, carried?: Memory): Promise<Memory> {
  // Harness only: each read is noted with its masked spec.
  const gates: GateCall[] = [];
  const deps = process.env["ALEXA_TRACE"] === "1" ? { ...given, db: recordingGates(given.db, gates), knowledge: recordingGates(given.knowledge, gates) } : given;
  const asOf = deps.asOf ?? new Date().toISOString();
  const stored = carried ? null : await deps.knowledge.rpc<unknown>("get_alexa_conversation_memory", { p_conversation_id: rawInput.conversationId });
  // A question asked back lasts one turn: it is answered now or forgotten.
  const { pending, ...restored } = carried ?? readMemory(stored && !stored.error ? stored.data : null);
  let memory = restored;
  const say = (text: string, kind: Execution["kind"] = "fact", sources: Execution["sources"] = []) => emit({ type: "sentence", text, kind, sources: [...sources] });
  // Evaluation harness only: which stage said what. Plans are reduced to their shape (no names, no query text).
  const trace: Record<string, unknown> = { q: rawInput.text };
  const shape = (p: Plan) => ({ ...p, subject: { ref: p.subject.ref }, query: p.query ? "[text]" : undefined, phone: p.phone ? "[text]" : undefined, book: p.book ? "[text]" : undefined, action: p.action ? { name: p.action.name } : undefined });
  const done = (status: AgentTerminal, extra: Partial<Extract<AlexaEvent, { type: "done" }>> = {}) => (process.env["ALEXA_TRACE"] === "1" ? emit({ type: "trace", data: { ...trace, gates, status } }) : undefined, emit({
    type: "done", patientId: null, patientScope: "preserve", sourceRevision: null, coverage: null,
    limited: status !== "completed" && status !== "needs_confirmation", status, speechAllowed: true, ...extra,
  }));

  // « Pourquoi cette réponse ? » says what was understood; it reads nothing.
  if (asksWhy(rawInput.text)) {
    say(explain(memory.lastPlan));
    done("completed");
    return memory;
  }

  const refusal = refusalFor(rawInput.text);
  if (refusal) {
    trace["verdict"] = `refused:${refusal}`;
    say(copy.refused[refusal]);
    done("completed", { outcome: "capability_unavailable" });
    return memory;
  }

  const command = shortCommand(rawInput.text);
  // « Sur quelle page ? »: the book and page of the passages just read, from memory; nothing is searched again.
  if (WHICH_SOURCE.test(fold(rawInput.text))) {
    say(memory.bookSources?.length ? copy.sourcesWere(memory.bookSources) : copy.noSourceYet);
    done("completed");
    return memory;
  }
  // « Stop »: nothing more is said and nothing waits for « la suite ». « On recommence »: the conversation is forgotten.
  if (command === "stop" || command === "reset") {
    say(command === "stop" ? copy.stopped : copy.reset);
    done("completed");
    return command === "stop" ? { ...memory, rest: [] } : emptyMemory;
  }
  if (command) {
    // The same screen only: an answer about one patient is not said again over another.
    const previous = memory.restPage === (rawInput.appContext.patientId ?? "") ? memory.said ?? [] : [];
    for (const line of previous.length ? command === "shorter" ? previous.slice(0, 1) : previous : [copy.nothingToRepeat]) say(line);
    done("completed");
    return memory;
  }

  if (asksForTheRest(rawInput.text)) {
    const rest = memory.restPage === (rawInput.appContext.patientId ?? "") ? memory.rest ?? [] : [];
    for (const line of rest.length ? rest : [copy.noMore]) say(line);
    done("completed");
    return { ...memory, rest: [] };
  }

  // After « De quel patient parlez-vous ? », a short reply with no question in it is the name: the question is asked again for it.
  const reply = rawInput.text.trim().replace(/[.!]+$/u, "");
  const forName = pending && !pending.labels && !pending.candidates && reply.split(/\s+/u).length <= 4 && !/[?]/u.test(reply)
    && !/\b(?:quel|quelle|quand|combien|qui|ou|comment|pourquoi|et)\b/u.test(fold(reply)) ? reply.replace(/^(?:c'est|pour|de|chez)\s+/iu, "") : null;
  if (forName) trace["dialogueAct"] = "name-for-pending";
  const parsed = turnInput.parse(forName && pending ? { ...rawInput, text: `${pending.question.trim().replace(/[?.!\s]+$/u, "")} — ${forName}` } : rawInput);
  // A consultation open on screen fixes whom « ce patient » means, and a stale patient id cannot override it.
  const { input: typed } = await withConsultationPatient(parsed, deps.db, signal, deps.actor);
  // « conbien de dosier san numéro » is read as the practice words it misspells; names are never touched.
  const seen = { ...typed, text: correctTypos(typed.text) };
  const picked = pending?.labels ? chooseReading(seen.text, { question: pending.question, labels: pending.labels as never }) : null;
  const chosen = pending?.candidates ? chooseCandidate(seen.text, pending.candidates) : null;
  // « Oui » to several names: ask which, and keep the question for the answer.
  if (chosen === "which" && pending?.candidates) {
    say(copy.didYouMean(pending.candidates.map((c) => c.label)));
    done("needs_input");
    return { ...memory, pending };
  }
  // « Voulez-vous dire X ? » then « Son diagnostic ? »: a pronoun about the one name offered takes that patient, and the new question is asked.
  if (!chosen && pending?.candidates?.length === 1 && !nameIn(seen.text) && /\b(?:son|sa|ses|il|elle|lui)\b/u.test(fold(seen.text))) {
    memory = { ...memory, focusPatientId: pending.candidates[0]!.patientId, focusPage: seen.appContext.patientId ?? "" };
  }
  const input = (picked || chosen) && pending ? { ...seen, text: pending.question } : seen;
  const pagePatientId = input.appContext.patientId ?? undefined;
  if (understandTurn(input.text, { selected: !!(pagePatientId ?? memory.focusPatientId) }).subject === "third_party") {
    say(alexaIdentityCopy.thirdParty);
    done("needs_input");
    return memory;
  }

  try {
    emit({ type: "stage", stage: "analysis" });
    // Words that look like a name but are nobody's in the records are read as words, so they cannot turn a question into « aucun patient à ce nom ».
    const vocabulary = await wordsNotNames(deps.db, input.text, asOf, signal).catch(() => new Set<string>());
    if (vocabulary.size) trace["notNames"] = vocabulary.size;
    const state = {
      page: input.appContext.page, pagePatient: !!pagePatientId, focusPatient: !!memory.focusPatientId,
      listSize: memory.listIds.length, lastPlan: memory.lastPlan, vocabulary,
    };
    // The classifier reads the question in a fraction of a second; the local model is asked only when it is unsure.
    // Diagnostic experiments only (harness with ALEXA_TRACE=1 and ALEXA_DIAG): a verified plan replaces the understanding stages. Never in a cabinet.
    const injected = diagnosticPlan(input.text);
    if (injected) trace["injected"] = true;
    // « Non, l'autre » after a choice between two names: the last question again, for the other one of the two.
    const otherAt = OTHER_ONE.test(fold(input.text)) && memory.lastPlan && memory.listIds.length === 2 && memory.focusPatientId ? memory.listIds.indexOf(memory.focusPatientId) : -1;
    const swapped: Plan | null = otherAt >= 0 && memory.lastPlan ? { ...memory.lastPlan, subject: { ref: "listItem", ordinal: otherAt === 0 ? 2 : 1 } } : null;
    if (swapped) trace["dialogueAct"] = "other-one";
    const routed = injected ? { plan: injected, sure: true } as const : swapped ? { plan: swapped, sure: true } as const : picked ? { plan: planFor(picked, input.text, state, asOf).plan, sure: true } as const : await routePlan(forName && pending ? pending.question : input.text, state, asOf, deps.embed).catch(() => null);
    const cued = injected || picked ? null : cuedPlan(input.text, routed?.plan, { pagePatient: !!pagePatientId });
    // A list condition no gate holds (allergies, emergency contact…) is said at once, even when the reading is unsure: linking or the model would answer another question.
    // A diagnosis or a drug is linked into a patient list below: only the other missing conditions are said at once.
    const earlyGap = !cued && !injected && routed ? unsupportedFor(routed.plan, input.text) : null;
    const early = earlyGap && !LINKED_ATTRIBUTES.has(earlyGap.attribute) ? earlyGap : null;
    if (early) {
      trace["verdict"] = `unsupported:${early.attribute}`;
      say(copy.cannotFilter(early.attribute, early.alternative));
      done("completed", { outcome: "capability_unavailable" });
      return memory;
    }
    let plan = cued ?? (routed?.sure || (forName && routed?.plan.intent === "patient") ? routed?.plan ?? null : null);
    // Words no slot read may name a diagnosis or a drug of the cabinet: ask the data, never a list of expressions. What was linked is said.
    let linkedLabels: readonly string[] = [];
    let modelStatus: readonly string[] = [];
    let modelFilters: NonNullable<Plan["filters"]> = [];
    // Unsure between readings, one of them the practice's patients: when the patient-list reader understood every word and
    // found a condition, that reading is complete and needs no model (an allergy, « pas vus depuis un an », an age range).
    if (!plan && routed && !routed.sure && "label" in routed && (routed.label === "patients" || routed.alt === "patients")) {
      const asPatients = planFor("patients", input.text, state, asOf);
      if (!asPatients.unread?.length && asPatients.plan.filters?.length) { plan = asPatients.plan; trace["readAsPatients"] = true; }
    }
    // Unsure, but the top reading read every word and holds a state or a filter: that reading. Measured (routeur.calib.ts):
    // with a period alone it was 73 % right on 11 gold turns, so a period alone does not count.
    if (!plan && routed && !routed.sure && !routed.unread?.length && routed.plan.intent !== "clarify" && routed.plan.intent !== "book"
      && (routed.plan.status?.length || routed.plan.filters?.length)) { plan = routed.plan; trace["readWhole"] = true; }
    if (!plan && routed && routed.unread?.length && (routed.plan.intent === "patients" || routed.plan.intent === "clarify" || routed.label === "unclear" || (routed.p ?? 1) < 0.5)) {
      // One retry: a read that fails under load (d6: 3 of 200 turns) would otherwise fall to the slow model and two readings.
      const link = () => linkEntities(deps.db, routed.unread!.join(" "), asOf, signal);
      const linked = await link().catch(() => { if (signal.aborted) return null; trace["linkRetry"] = true; return link(); }).catch(() => { trace["linkFailed"] = true; return null; });
      // « Les infos administratives de kouider »: one person's record asked by a surname alone. The resolver says which patients carry it.
      if (linked?.surnameOnly && ONE_RECORD.test(fold(input.text)) && !/\b(?:combien|nombre|liste|lesquels|tous|toutes)\b/u.test(fold(input.text))) {
        const said = fold(input.text), who = { ref: "named" as const, name: linked.surnameOnly };
        plan = /\b(?:rdv|rendez-vous|revient|vient)\b/u.test(said) ? { intent: "agenda", subject: who, output: "detail" }
          : /\bvue?\b|\bderniere fois\b/u.test(said) ? { intent: "patient", subject: who, section: "history" }
          : { intent: "patient", subject: who, section: profileFieldsIn(input.text).length || /administrati|coordonnees|etat civil/u.test(said) ? "profile" : "summary" };
      } else if (linked) {
        // « Et schizophrénie paranoïde ? » after a count of patients asks the same kind of answer.
        const carried = memory.lastPlan?.intent === "patients" && /^\s*(?:et|pas ça|non|plutôt)\b/iu.test(input.text) ? memory.lastPlan.output : undefined;
        const output = /\bcombien\b|\bnombre\b/iu.test(input.text) ? "count" as const : carried ?? "list";
        const listBase: Plan = routed.plan.intent === "patients" ? { ...routed.plan, output: routed.plan.output === "list" && carried ? carried : routed.plan.output } : { intent: "patients", subject: { ref: "none" }, output };
        plan = { ...listBase, ...linked.plan(listBase) }; linkedLabels = linked.labels;
      }
    }
    trace["route"] = { source: cued ? "cue" : picked ? "pending-choice" : routed?.sure ? (routed.p === undefined ? "follow-up" : "classifier") : routed ? "unsure" : "no-classifier", ...(routed && "label" in routed ? { label: routed.label, alt: routed.alt, p: routed.p } : {}) };
    if (!plan) {
      // The local model is only a second opinion; without it, or when it does not know, the two closest readings are offered.
      // E1 exam: the model's plans for patient, record and finance turns gave 43 wrong-patient and 65 invented answers. It may only
      // plan what holds no patient data; any other turn it plans is asked again (the two closest readings), never answered.
      plan = await planQuestion(input.text, state, signal, deps.infer).catch((error: unknown) => { if (signal.aborted) throw error; return null; });
      const modelPlan = plan;
      // The model says WHAT is asked (conditions, status, period, answer kind); WHO it is about stays what the classifier and the name linker found: the model never chooses a patient.
      const mine = modelPlan && routed && routed.plan.intent === modelPlan.intent && !modelPlan.anyOf?.length ? { ...modelPlan, subject: routed.plan.subject, period: routed.plan.period, compare: routed.plan.compare,
        // Nor which kind of document or money view: one nobody said would answer another question.
        kind: modelPlan.kind && documentKindIn(fold(input.text)),
        // « Le solde de ce patient » is his payments: a practice money view would drop him and answer for the whole cabinet.
        finance: routed.plan.subject.ref === "none" ? modelPlan.finance && financeModeIn(fold(input.text)) : undefined } : null;
      const agrees = !!mine && groundedModelFilters(mine.filters ?? [], input.text);
      trace["model"] = modelPlan ? { intent: modelPlan.intent, agrees, status: modelPlan.status } : null;
      if (mine && agrees) plan = mine;
      else if (plan && !SAFE_FOR_MODEL.has(plan.intent) && !(PRACTICE_READS.has(plan.intent) && plan.subject.ref === "none" && !plan.filters?.length)) plan = null;
      modelStatus = plan?.status ?? [];
      modelFilters = agrees ? mine!.filters ?? [] : [];
      if ((!plan || plan.intent === "clarify") && routed && "label" in routed && routed.label && routed.alt && routed.label !== "unclear") {
        trace["verdict"] = "two-readings";
        say(copy.chooseOne(copy.routeName[routed.label] ?? "", copy.routeName[routed.alt] ?? ""));
        done("needs_input");
        return { ...memory, pending: { question: input.text, labels: [routed.label, routed.alt] } };
      }
      plan ??= { intent: "clarify", subject: { ref: "none" } };
    }
    // An administrative field or a written number decides an administrative read, even when the planner filed the question elsewhere.
    plan = phoneLookupPlan(plan, input.text);
    plan = patientSection(plan, input.text);
    plan = notesSection(plan, input.text);
    // A record read about nobody (no name, nobody in view, no « son / il ») that names a drug or a disorder asks the books.
    if (plan.intent === "patient" && plan.subject.ref === "none" && !pagePatientId && !memory.focusPatientId && !forName && !nameIn(input.text, state.vocabulary)
      && (mentionsMedication(fold(input.text)) || mentionsBookTopic(input.text)) && !asksAboutThePatient(input.text)) {
      plan = { intent: "book", subject: { ref: "none" }, book: { question_fr: input.text.slice(0, 500), terms_en: [] } };
      trace["dialogueAct"] = "record-to-book";
    }
    if (forName && plan.subject.ref !== "list" && plan.subject.ref !== "listItem") plan = { ...plan, subject: { ref: "named", name: forName } };
    // « Le portable de zerbouti », « l'âge de karim »: one person's read with nobody in view. Before asking « de quel patient ? »,
    // the audited name list says whether a word of the sentence IS a patient's first or last name; the resolver then offers the names.
    else if (plan.intent === "patient" && plan.subject.ref !== "named" && plan.subject.ref !== "list" && plan.subject.ref !== "listItem" && !pagePatientId && !memory.focusPatientId) {
      const word = await nameWordOf(deps.db, input.text, signal);
      if (word) { plan = { ...plan, subject: { ref: "named", name: word } }; trace["nameFromData"] = true; }
    }
    // Whoever wrote the plan, the same deterministic gate checks it before anything is read.
    const checked = validatePlan(plan, { pagePatient: !!pagePatientId, focusPatient: !!memory.focusPatientId, listSize: memory.listIds.length }, input.text);
    if (!checked.ok) {
      trace["verdict"] = `validator:${checked.reason}`;
      say(checked.reason === "no-patient" ? copy.whichPatient : copy.rephrase);
      done("needs_input");
      // « De quel patient ? »: the question waits one turn for a name.
      return checked.reason === "no-patient" ? { ...memory, pending: { question: input.text } } : memory;
    }
    plan = checked.plan;
    trace["plan"] = shape(plan);
    // A condition no audited read can apply is said, never dropped and never answered by the nearest read.
    const gap = unsupportedFor(plan, input.text);
    if (gap) {
      trace["verdict"] = `unsupported:${gap.attribute}`;
      say(copy.cannotFilter(gap.attribute, gap.alternative));
      done("completed", { outcome: "capability_unavailable" });
      return memory;
    }
    // A read that would answer another question is not made.
    const instead = capabilityFor(plan, false).instead;
    if (instead) {
      trace["verdict"] = `unsupported:${instead}`;
      say(copy.cannotRead(...copy.notReadable[instead]));
      done("completed", { outcome: "capability_unavailable" });
      return memory;
    }
    const dropped = unreadByFullList(plan, input.text, state, asOf);
    if (dropped.length) {
      trace["verdict"] = "unread-full-list";
      say(copy.notRead(dropped.join(" ")));
      done("needs_input");
      return memory;
    }
    if (asksAboutTheLast(plan, memory.lastPlan, input.text)) {
      trace["verdict"] = "general-after-data";
      say(copy.rephrase);
      done("needs_input");
      return memory;
    }
    // An order to change something, or a number the data match did not carry: neither is answered by a list.
    const change = plan.intent !== "action" && asksChangeIn(input.text);
    const lost = linkedLabels.length ? numbersLeftOut(routed?.unread ?? [], linkedLabels) : [];
    if (change || lost.length) {
      trace["verdict"] = change ? "change-not-read" : "unread-number";
      say(change ? copy.changeNotRead : copy.notRead(lost.join(" ")));
      done("needs_input");
      return memory;
    }
    const resolved = await resolvePlan(deps.db, plan, { question: input.text, pagePatientId, memory, asOf, signal, chosen: chosen ?? undefined, onConsultation: !!input.appContext.consultationId });
    if (!resolved.ok) {
      say(resolved.ask);
      done("needs_input");
      // Offered names become the current list, so « le deuxième » picks one.
      return resolved.candidates ? { ...memory, listIds: resolved.candidates.map((c) => c.patientId), listSpec: undefined, listComplete: true, rest: [], pending: { question: input.text, candidates: resolved.candidates } }
        : resolved.ask === copy.whichPatient ? { ...memory, pending: { question: input.text } } : memory;
    }
    trace["resolution"] = { patient: !!resolved.patientId, patients: resolved.patientIds?.length, period: resolved.period, compare: resolved.compare };
    emit({ type: "stage", stage: "context" });
    const executed = await executePlan(plan, { db: deps.db, knowledge: deps.knowledge, input, resolved, memory, asOf, signal });
    // The gate's sentence, said the way a person would; figures are checked to come back unchanged.
    // A number is said with the period it was counted over, in the doctor's own words, once: the sentence then leaves it out.
    const scoped = plan.period && (plan.output === "count" || plan.output === "totals") && !plan.finance && executed.status === "completed" && executed.lead;
    const execution = executed.kind === "fact" && executed.status === "completed" && !executed.proposal && !executed.navigation
      ? { ...executed, lead: naturalLead(scoped ? { ...plan, period: undefined } : plan, executed.lead, `${input.conversationId}${input.text}`) } : executed;
    const answered = scoped ? { ...execution, lead: `${saidAs(input.text, plan.period!).replace(/^./u, (c) => c.toUpperCase())} : ${execution.lead}` } : execution;
    trace["linked"] = linkedLabels.length;
    trace["execution"] = { status: execution.status, kind: execution.kind, empty: !!execution.empty, lines: execution.lines.length, gates: execution.sources.filter((s) => s.type === "query").map((s) => s.label) };
    const { sentences, rest } = compose(answered, memory.listIds.length + input.text.length);
    if (execution.proposal) emit({ type: "proposal", ...execution.proposal });
    if (linkedLabels.length) say(copy.linked(linkedLabels));
    // A condition the model added is said, so the doctor can check it.
    // Conditions all hold together (« et »); states are any of them (« ou »).
    else if (modelStatus.length || modelFilters.length) say(copy.linked([[modelFilters.map(describeCondition).join(" et "), modelStatus.map((s) => (alexaRecordCopy.fr.labels as Record<string, string>)[s] ?? s).join(" ou ")].filter(Boolean).join(", ")]));
    // A patient the doctor did not name in this sentence and who is not on screen (the one remembered, « le deuxième »), or one read
    // after words were set aside as no name: their name is said first, so a wrong guess is heard at once.
    const unnamed = plan.subject.ref === "focus" || plan.subject.ref === "listItem" || plan.subject.ref === "none" && plan.intent !== "patients";
    const whose = resolved.patientId && (unnamed && resolved.patientId !== pagePatientId || vocabulary.size > 0 && plan.subject.ref !== "named")
      ? (await gateReader(deps.db).readPatientNames([resolved.patientId], asOf, signal).catch(() => null))?.names.get(resolved.patientId) : undefined;
    // Not twice: some answers already start with the name (« karima khelifi a 42 ans »).
    const other = whose && !fold(sentences[0] ?? "").includes(fold(whose)) ? whose : undefined;
    sentences.forEach((text, index) => say(index === 0 && other ? `${other} : ${text}` : text, execution.kind, index === 0 ? execution.sources : []));
    const status: AgentTerminal = execution.proposal ? "needs_confirmation" : execution.status;
    done(status, {
      patientId: execution.patientId ?? null, patientScope: execution.patientId ? "replace" : "preserve",
      porteIdentite: plan.intent !== "book" && plan.intent !== "general",
      ...(execution.navigation ? { navigation: execution.navigation } : {}),
    });
    const next = nextMemory(memory, { patientId: execution.patientId, listIds: execution.listIds?.length ? execution.listIds : undefined, listSpec: execution.listSpec, listComplete: execution.listComplete, plan, bookTopic: execution.bookTopic, bookSources: execution.kind === "knowledge" ? bookSourcesOf(execution.sources) : undefined, page: pagePatientId });
    return { ...next, said: sentences.slice(0, 10).map((s, i) => (i === 0 && other ? `${other} : ${s}` : s).slice(0, 4000)), rest: rest.slice(0, 100), restPage: rawInput.appContext.patientId ?? "" };
  } catch (error) {
    if (signal.aborted) { done("cancelled"); return memory; }
    const modelCode = localModelFailureCode(error);
    say(error instanceof AgentReadError && error.code === "permission" ? copy.noAccess : modelCode.startsWith("LocalModel") ? agentCopy.fr.modelUnavailable : copy.unavailable);
    // Codes only: never the question, a name or a value.
    console.error("[alexa-v2]", error instanceof AgentReadError ? error.code : modelCode);
    done("failed");
    return memory;
  }
}
