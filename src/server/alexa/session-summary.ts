import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbPort } from "@/services/db/port";
import type { ClinicalConsultation, ClinicalContext } from "@/shared/alexa/clinical";
import { consultationNotesDigest, consultationNotesSnapshot, consultationNarrativeSources, NARRATIVE_HASH, NARRATIVE_VERSION, rewriteNoteClause, synthesizeClinicalNarrative, type NoteArea } from "./clinical-narrative";
import { ACTIVE_CONVERSATION_MODEL as ALEXA_CONVERSATION_MODEL } from "./model-policy";
import { sessionDetailsSchema,measureChanges } from '@/shared/alexa/session-details';
import { narrativeCopy } from '@/i18n/alexa-narrative';
import {dialogue} from '@/i18n/alexa-dialogue';
import {alexaRecordCopy} from '@/i18n/alexa-records';
import { buildClinicalContext } from './clinical-context';
import type { NarrativeSource } from './clinical-narrative';

const date = z.union([z.string(), z.date()]).transform(v => new Date(v).toISOString());
const rowSchema = z.object({ id: z.uuid(), patient_id: z.uuid(), started_at: date, ended_at: date.nullable(), raw_notes: z.string().nullable(), note_id: z.uuid().nullable(), note_status: z.enum(["signed", "draft"]).nullable(), subjective: z.string().nullable(), objective: z.string().nullable(), assessment: z.string().nullable(), plan: z.string().nullable() });
const amendmentSchema = z.object({ id: z.uuid(), body: z.string(), reason: z.string(), created_at: date });
export class SessionSummaryError extends Error { constructor(readonly code: "empty" | "changed" | "unavailable") { super(code); } }

const scaleHistorySchema = z.object({
  id: z.string(), scale_code: z.string(), scale_name: z.string(), consultation_id: z.string().nullable(),
  total: z.number().nullable(), interpretation: z.string().nullable(), administered_at: z.string(),
  responses: z.record(z.string(), z.unknown()),
  definition: z.object({
    code: z.string(), name_fr: z.string(),
    items: z.array(z.object({
      id: z.string(), texte: z.string(),
      options: z.array(z.object({ valeur: z.number().int().min(0).max(9), libelle: z.string().min(1) }).strict()).optional(),
      risque: z.boolean().optional(), alerte: z.string().optional(),
    }).strict()),
    scoring: z.object({ max: z.number() }).loose(),
  }).strict(),
}).strict();
const scaleDefinitionSchema = z.object({
  code: z.string(), name_fr: z.string(),
  items: z.array(z.object({
    id: z.string(), texte: z.string(),
    options: z.array(z.object({ valeur: z.number().int().min(0).max(9), libelle: z.string().min(1) }).strict()).optional(),
    risque: z.boolean().optional(), alerte: z.string().optional(),
  }).strict()),
  scoring: z.object({ max: z.number() }).loose(),
}).strict();
export interface SessionEvaluation {
  readonly scaleCode: string;
  readonly scaleName: string;
  readonly score: number | null;
  readonly max: number | null;
  readonly interpretation: string | null;
  readonly administeredAt: string;
  readonly risk: { readonly itemId: string; readonly itemText: string; readonly value: number; readonly message: string } | null;
  readonly risks: readonly { readonly itemId: string; readonly itemText: string; readonly value: number; readonly message: string }[];
}

/** Deterministic scale paragraph. Scale responses never reach the model. */
export function buildSessionScaleFindings(
  consultationId: string,
  histories: readonly z.infer<typeof scaleHistorySchema>[],
  definitions: readonly z.infer<typeof scaleDefinitionSchema>[],
): { evaluations: readonly SessionEvaluation[]; paragraph: string | null } {
  const byCode = new Map(definitions.map((definition) => [definition.code, definition]));
  const rows = histories
    .filter((row) => row.consultation_id === consultationId)
    .sort((a, b) => a.administered_at.localeCompare(b.administered_at) || a.id.localeCompare(b.id));
  const evaluations: SessionEvaluation[] = rows.map((row) => {
    const definition = byCode.get(row.scale_code);
    const risks = definition?.items.filter((item) => item.risque === true && typeof row.responses[item.id] === "number" && Number(row.responses[item.id]) > 0).map((item) => ({
      itemId: item.id,
      itemText: item.texte,
      value: Number(row.responses[item.id]),
      message: item.alerte ?? `Réponse positive à « ${item.texte} » — à explorer cliniquement.`,
    })) ?? [];
    return {
      scaleCode: row.scale_code,
      scaleName: row.scale_name,
      score: row.total,
      max: definition?.scoring.max ?? null,
      interpretation: row.interpretation,
      administeredAt: row.administered_at,
      risk: risks[0] ?? null,
      risks,
    };
  });
  const scored = evaluations.filter((evaluation) => evaluation.score !== null).map((evaluation) => {
    const value = `${String(evaluation.score)}${evaluation.max === null ? "" : `/${String(evaluation.max)}`}`;
    const interpretation = evaluation.interpretation === null ? "" : ` (${evaluation.interpretation})`;
    return `${evaluation.scaleName} ${value}${interpretation}`;
  });
  const sentences: string[] = [];
  if (scored.length > 0) {
    sentences.push(`${scored.length === 1 ? "L'évaluation réalisée pendant la séance montre" : "Les évaluations réalisées pendant la séance montrent"} ${scored.join(" ; ")}.`);
  }
  const risks = evaluations.flatMap((evaluation) => evaluation.risks);
  if (risks.length === 1) {
    sentences.push(`Un item de risque positif a été relevé (${risks[0]!.itemText.toLocaleLowerCase("fr")}) ; il appelle une exploration clinique.`);
  } else if (risks.length > 1) {
    const items = risks.map((risk) => `« ${risk.itemText} »`).join(" ; ");
    sentences.push(`Des réponses positives ont été relevées à plusieurs items de risque (${items}) ; elles appellent une exploration clinique.`);
  }
  return { evaluations, paragraph: sentences.length === 0 ? null : sentences.join(" ") };
}

async function readSessionScales(
  db: Pick<DbPort, "rpc">,
  patientId: string,
  consultationId: string,
): Promise<{ evaluations: readonly SessionEvaluation[]; paragraph: string | null; sourceDigest: string }> {
  const history = await db.rpc("get_alexa_consultation_scales", { p_patient_id: patientId, p_consultation_id: consultationId });
  if (!history.ok) throw new SessionSummaryError("unavailable");
  const parsedHistory = z.array(scaleHistorySchema).safeParse(history.data);
  if (!parsedHistory.success) throw new SessionSummaryError("unavailable");
  const definitions = [...new Map(parsedHistory.data.map(row => [row.definition.code, row.definition])).values()];
  return { ...buildSessionScaleFindings(consultationId, parsedHistory.data, definitions), sourceDigest: createHash("sha256").update(JSON.stringify(parsedHistory.data)).digest("hex") };
}
function diagnostic(stage:string,details:Record<string,unknown>={}):void {
  if(process.env.ALEXA_DEBUG_NARRATIVE==='1')console.warn('[session-summary]',JSON.stringify({stage,...details}));
}
function treatmentState(state:{dose:string|null;doseUnit:string|null;frequency:string|null;status:string|null;timing?:string[];instructions?:string|null}|null):string {
  if(!state)return 'état non renseigné';
  const status=state.status==='active'||state.status==='paused'||state.status==='stopped'?dialogue('fr').states[state.status]:state.status??'non renseigné';
  return `${state.dose===null?'dose non renseignée':[state.dose,state.doseUnit].filter(Boolean).join(' ')}, ${state.frequency??'fréquence non renseignée'}, état ${status}${state.timing?.length?`, ${state.timing.join(', ')}`:''}${state.instructions?`, consignes « ${state.instructions} »`:''}`;
}
type TreatmentSnapshot=ClinicalContext['treatments']['history'][number]['previous'];
const treatmentFields=['dose','doseUnit','status','frequency','timing','instructions','startDate','endDate'] as const;
function changedTreatmentState(state:TreatmentSnapshot,fields:readonly (typeof treatmentFields[number])[]):string {
  if(!state)return 'état non renseigné';
  const labels={...alexaRecordCopy.fr.treatmentFields,...narrativeCopy.treatmentFields};
  return fields.map(field=>{
    const value=state[field];
    const text=field==='status'&&(value==='active'||value==='paused'||value==='stopped')?dialogue('fr').states[value]
      :Array.isArray(value)?value.join(', ')||'non renseigné':field==='instructions'&&value?`« ${value} »`:value??'non renseigné';
    return `${labels[field]} : ${text}`;
  }).join(' ; ');
}

function minusculeInitiale(value: string): string {
  return value === "" ? value : value.charAt(0).toLocaleLowerCase("fr") + value.slice(1);
}

function assemblerLignes(value: string | null | undefined): string {
  const lignes = (value ?? "")
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((ligne) => ligne.replace(/^[\s•·▪◦\-–—]+/u, "").trim())
    .filter((ligne) => ligne !== "");
  let texte = "";
  for (const ligne of lignes) {
    if (texte === "") {
      texte = ligne;
      continue;
    }
    texte += `${/[;.!?…]$/u.test(texte) ? " " : " ; "}${ligne}`;
  }
  return texte.replace(/\s{2,}/gu, " ").trim();
}

/** A recorded field whole, or cut at a sentence end within `max`; never an ellipsis inside a sentence. */
function champEntier(value: string | null | undefined, max = 600): { text: string; cut: boolean } {
  const text = assemblerLignes(value);
  if (text.length <= max) return { text: text === "" || /[.!?…]$/u.test(text) ? text : `${text}.`, cut: false };
  const sentences = text.split(/(?<=[.!?…])\s+/u);
  let kept = "";
  for (const sentence of sentences) { if ((kept + " " + sentence).trim().length > max) break; kept = (kept + " " + sentence).trim(); }
  return { text: kept, cut: true };
}

type SeanceArea = "subjective" | "objective" | "assessment" | "plan";
export type ClauseRewriter = (area: NoteArea, text: string, signal: AbortSignal) => Promise<string | null>;

/**
 * The consultation told as one paragraph, in clinical order. Each note field is one sentence: the local
 * model's rewrite when the checker proves it, otherwise the field as recorded behind a plain lead.
 * Scales and treatment changes come from structured data; corrections are quoted, never rewritten.
 */
export async function composeSeanceResume(
  consultation: ClinicalConsultation,
  scaleParagraph: string | null,
  changes: readonly { readonly text: string; readonly resume?: string }[],
  signal: AbortSignal,
  rewrite: ClauseRewriter = rewriteNoteClause,
): Promise<{ text: string; rewritten: number; cut: boolean }> {
  const note = consultation.notes[0];
  const parties: string[] = [];
  let rewritten = 0, cut = false;
  const focus = [...new Set([...(consultation.sessionDetails?.focus ?? []), consultation.sessionDetails?.focusLibre ?? ""]
    .map((entry) => entry.trim()).filter((entry) => entry !== ""))];
  if (focus.length > 0) parties.push(narrativeCopy.seanceFocus(focus.map((theme) => theme.toLocaleLowerCase("fr")).join(", ")));
  const field = async (area: SeanceArea) => {
    const recorded = champEntier(note?.[area]);
    if (recorded.text === "") return;
    const told = recorded.cut ? null : await rewrite(area, recorded.text, signal);
    if (told) { rewritten++; parties.push(told); return; }
    cut ||= recorded.cut;
    parties.push(`${narrativeCopy.seanceLeads[area]}${minusculeInitiale(recorded.text)}`);
  };
  await field("subjective");
  await field("objective");
  await field("assessment");
  if (scaleParagraph !== null && scaleParagraph.trim() !== "") parties.push(scaleParagraph.trim());
  const changement = changes.at(-1);
  if (changement) {
    const told = champEntier(changement.resume ?? changement.text, 260).text;
    if (told !== "") parties.push(told.charAt(0).toLocaleUpperCase("fr") + told.slice(1));
  }
  await field("plan");
  for (const amendment of note?.amendments ?? []) {
    const body = champEntier(amendment.body, 300);
    if (body.text !== "") { parties.push(narrativeCopy.seanceAmendment(body.text)); cut ||= body.cut; }
  }
  return { text: parties.join(" ").replace(/\s{2,}/gu, " ").trim(), rewritten, cut };
}

async function readSession(db: Pick<DbPort, "rpc">, consultationId: string, signal: AbortSignal): Promise<ClinicalConsultation> {
  signal.throwIfAborted();
  const r = await db.rpc("get_consultation", { p_id: consultationId });
  if (!r.ok) throw new SessionSummaryError("unavailable");
  const parsed = rowSchema.safeParse(r.data[0]);
  if (!parsed.success || parsed.data.id !== consultationId) throw new SessionSummaryError("unavailable");
  const row = parsed.data;
  const patient = await db.rpc<{ id: string }>("get_patient", { p_id: row.patient_id });
  if (!patient.ok || patient.data[0]?.id !== row.patient_id) throw new SessionSummaryError("unavailable");
  const corrections = row.note_id ? await db.rpc("list_amendments", { p_note_id: row.note_id }) : { ok: true as const, data: [] };
  if (!corrections.ok) throw new SessionSummaryError("unavailable");
  const amendments = z.array(amendmentSchema).parse(corrections.data).map(a => ({ id: a.id, body: a.body, reason: a.reason, createdAt: a.created_at }));
  const details=await db.rpc('get_session_details',{p_id:consultationId});
  if(!details.ok)throw new SessionSummaryError('unavailable');
  const parsedDetails=sessionDetailsSchema.nullable().safeParse(details.data[0]??null);
  if(!parsedDetails.success)throw new SessionSummaryError('unavailable');
  signal.throwIfAborted();
  return { id: row.id, startedAt: row.started_at, endedAt: row.ended_at, rawNotes: row.raw_notes,sessionDetails:parsedDetails.data,
    notes: row.note_id && row.note_status ? [{ id: row.note_id, version: "saved", status: row.note_status, subjective: row.subjective, objective: row.objective, assessment: row.assessment, plan: row.plan, amendments }] : [] };
}

/** Explicit Analyse gesture writes only a versioned derived artifact, never SOAP. */
export async function generateSessionSummary(db: Pick<DbPort, "rpc">, consultationId: string, signal: AbortSignal) {
  diagnostic('read-session');
  const consultation = await readSession(db, consultationId, signal);
  const input = consultationNarrativeSources(consultation);
  diagnostic('read-identity');
  const identity=await db.rpc<{patient_id:string}>('get_consultation',{p_id:consultationId});
  const patientId=identity.ok?identity.data[0]?.patient_id:undefined;
  if(!patientId)throw new SessionSummaryError('unavailable');
  const scaleData = await readSessionScales(db, patientId, consultationId);
  const scaleDigest = scaleData.sourceDigest;
  if (!input.sources.length && scaleData.evaluations.length === 0) throw new SessionSummaryError("empty");
  diagnostic('read-comparison');
  const context=await buildClinicalContext(db,{patientId},{count:1,before:{startedAt:consultation.startedAt,id:consultation.id}},signal);
  const previous=context.consultations[0];
  const trends=measureChanges(previous?.sessionDetails,consultation.sessionDetails).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).map((m,i)=>({id:`${consultation.id}:trend-${i}`,consultationId:consultation.id,text:narrativeCopy.measureSentence(narrativeCopy.measureLabels[m.key],m.previous,m.current,m.delta)}));
  const previousSources=previous?consultationNarrativeSources(previous).sources:[];
  const comparison:NarrativeSource[]=previous?[{id:previous.id,text:`Consultation précédente du ${previous.startedAt.slice(0,10)} : ${previousSources.map(s=>s.text).join(' ')}`,originalText:previousSources.map(s=>s.originalText??s.text).join(' ')}]:[];
  const at=Date.parse(consultation.endedAt??new Date().toISOString());
  const medications:NarrativeSource[]=context.treatments.current.filter(t=>Date.parse(t.startDate)<=at).map(t=>{
    const later=context.treatments.history.filter(h=>h.treatmentId===t.id&&Date.parse(h.occurredAt)>at).sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt))[0];
    const state=later?.previous??t;
    return {id:t.id,text:`Traitement documenté pour cette séance : ${t.medication}, ${treatmentState(state)}.`};
  });
  const changes=context.treatments.history.filter(h=>Date.parse(h.occurredAt)<=at&&(!previous||Date.parse(h.occurredAt)>Date.parse(previous.startedAt))).map(h=>{
    const medication=context.treatments.current.find(t=>t.id===h.treatmentId)?.medication??'médicament non renseigné';
    const before=h.previous,after=h.next;
    const changed=treatmentFields.filter(field=>JSON.stringify(before?.[field])!==JSON.stringify(after?.[field]));
    const doseOnly=before?.dose!=null&&after?.dose!=null&&(before.dose!==after.dose||before.doseUnit!==after.doseUnit)
      &&(['status','frequency','timing','instructions','startDate','endDate'] as const).every(key=>JSON.stringify(before[key])===JSON.stringify(after[key]));
    const transition=doseOnly?narrativeCopy.doseChangeSentence(medication,[before.dose,before.doseUnit].filter(Boolean).join(' '),[after.dose,after.doseUnit].filter(Boolean).join(' '))
      :!before||!after?`Changement documenté de ${medication} : état précédent ${treatmentState(before)} ; nouvel état ${treatmentState(after)}.`
      :`Changement documenté de ${medication} : état précédent ${changedTreatmentState(before,changed.length?changed:treatmentFields)} ; nouvel état ${changedTreatmentState(after,changed.length?changed:treatmentFields)}.`;
    return {id:h.id,originalText:transition,text:`${transition}${h.reason?` Motif consigné : ${h.reason}`:''}${h.notes?` Notes : ${h.notes}`:''}`};
  });
  const contextDigest=createHash('sha256').update(JSON.stringify({previous:previous?consultationNotesSnapshot(previous):null,medications,changes,scaleDigest,prompt:NARRATIVE_HASH})).digest('hex');
  // Put historical context before the current visit, with explicit temporal scope.
  input.sources=[...comparison.map(s=>({...s,scope:'previous' as const})),...input.sources.map(s=>({...s,scope:'current' as const})),...trends.map(s=>({...s,scope:'change' as const})),...medications.map(s=>({...s,scope:'current' as const})),...changes.map(s=>({...s,scope:'change' as const}))];
  input.complete&&=context.treatments.historyComplete;
  const soap = consultation.notes[0];
  const recordedFields = !!soap && [soap.subjective, soap.objective, soap.assessment, soap.plan].some((value) => (value ?? "").trim() !== "");
  // A note with fields is told field by field; the whole-note pass only serves visits with raw notes alone.
  const composed = recordedFields ? await composeSeanceResume(consultation, scaleData.paragraph, changes, signal) : null;
  let narrative = composed
    ? { text: composed.text, complete: !composed.cut, generated: true as const, method: composed.rewritten > 0 ? "reformulated" as const : "structured" as const, sourceIds: [] as string[] }
    : input.sources.length === 0
      ? { text: "", complete: true, generated: true as const, method: "structured" as const, sourceIds: [] as string[] }
      : await synthesizeClinicalNarrative(input.sources, signal);
  diagnostic('model-return',{generated:narrative.generated,complete:narrative.complete,method:narrative.method,words:narrative.text.trim().split(/\s+/u).length});
  let structuredFallback = narrative.method === "structured";
  if (!composed && (!narrative.generated || narrative.method === "source_selection")) {
    if (scaleData.paragraph === null) throw new SessionSummaryError("unavailable");
    narrative = { text: "", complete: false, generated: true, method: "structured", sourceIds: [] };
    structuredFallback = true;
  }
  const digest = consultationNotesDigest(consultation);
  diagnostic('verify-notes');
  if (consultationNotesDigest(await readSession(db, consultationId, signal)) !== digest) throw new SessionSummaryError("changed");
  diagnostic('verify-scales');
  const currentScales=await readSessionScales(db,patientId,consultationId);
  if(currentScales.sourceDigest!==scaleDigest)throw new SessionSummaryError('changed');
  diagnostic('verify-context');
  if((await buildClinicalContext(db,{patientId},{count:1},signal)).sourceRevision!==context.sourceRevision)throw new SessionSummaryError('changed');
  const resume = composed ? composed.text : [narrative.text.trim(), scaleData.paragraph ?? ""].filter((part) => part !== "").join(" ").trim();
  const content = { resume, resumeNarratif: resume, resumeNotes: narrative.text, method: narrative.method ?? "reformulated", notesDigest: digest, complete: input.complete && narrative.complete, generated: true,
    evaluations: scaleData.evaluations,
    noteStructuree: { subjective: soap?.subjective ?? "", objective: soap?.objective ?? "", assessment: soap?.assessment ?? "", plan: soap?.plan ?? "" }, evolution: [], pointsNonExplores: [] };
  diagnostic('persist');
  const saved = await db.rpc<{ id: string; version: number; content: unknown }>("save_session_analysis", {
    p_consultation_id: consultationId, p_content: JSON.stringify(content),
    p_source_state: JSON.stringify({ notes_hash: createHash("sha256").update(consultation.rawNotes ?? "").digest("hex"), notes_digest: digest, notes_snapshot: consultationNotesSnapshot(consultation), context_digest:contextDigest,scale_digest:scaleDigest,previous_consultation_id:previous?.id??null,previous_raw_notes_hash:previous?createHash('sha256').update(previous.rawNotes??'').digest('hex'):null, source_revision:context.sourceRevision, note_areas: 5, historique_notes: previous?1:0, complete: content.complete, scale_results: scaleData.evaluations.length, structured_fallback: structuredFallback }),
    p_model: ALEXA_CONVERSATION_MODEL, p_prompt_version: NARRATIVE_VERSION, p_prompt_hash: structuredFallback ? createHash("sha256").update(`${NARRATIVE_HASH}:structured`).digest("hex") : NARRATIVE_HASH,
  });
  const row = saved.ok ? saved.data[0] : undefined;
  if (saved.ok && !row) throw new SessionSummaryError("changed");
  let persisted = false; let persistedResume = content.resume; let persistedComplete = content.complete; let persistedMethod: typeof content.method | undefined = content.method;
  if (row) {
    const readback = await db.rpc<{ id: string; content: { notesDigest?: string; resume?: string; complete?: boolean; method?: "reformulated" | "extractive" | "source_selection" | "structured" } }>("get_consultation_analysis", { p_consultation_id: consultationId });
    const stored = readback.ok ? readback.data[0] : undefined;
    if (stored?.id === row.id && stored.content.notesDigest === digest && typeof stored.content.resume === "string" && (stored.content.method === "reformulated" || stored.content.method === "extractive" || stored.content.method === "structured")) {
      persisted = true; persistedResume = stored.content.resume; persistedComplete = stored.content.complete === true; persistedMethod = stored.content.method;
    }
  }

  return { ...content, method: persistedMethod, resume: persistedResume, complete: persistedComplete, analyseId: persisted ? row!.id : null, version: persisted ? row!.version : null, persistee: persisted, sources: { historiqueNotes: previous?1:0 } };
}
