import { runAgentLoop, type AgentLoopDependencies } from "./agent-loop";
import { shownGoal, unresolvedPartSentence } from "./unresolved-wording";
import type { AgentCall } from "@/shared/alexa/agent";
import { agentExecutor } from "./agent-tools";
import type { DbPort } from "@/services/db/port";
import type { AlexaEvent, AlexaNavigation, TurnInput } from "@/shared/alexa/turn";
import { agentContinuationText, type AgentContinuationKind } from "./agent-continuation";
import {validAlexaSources} from '@/shared/alexa/turn';
import {validAnswerLinks} from '@/shared/alexa/answer-links';
import type { ClinicalContext } from "@/shared/alexa/clinical";
import { dialogue } from "@/i18n/alexa-dialogue";
import { ALEXA_GENERAL_SOURCE } from "@/i18n/alexa-general";
import { resolvePatient } from "./patient-resolver";
import { withConsultationPatient } from "./consultation-context";
import { firstNameMatches } from "./first-name-search";
import { patientCountPeriodFollowup, patientPeriod, patientQuestionFrame, patientQuestionParts, patientSwitchFollowup, reaskForSelectedPatient, renderPatientQuestion } from "@/shared/alexa/patient-question";
import { correctReadTypos } from "@/shared/alexa/read-typos";
import { agendaQuestionFrame, algiersTimestamp, periodFollowup, previousAgendaPeriod } from "@/shared/alexa/agenda-frame";
import { activityQuestionFrame, financePeriodFollowup, financeQuestionFrame } from "@/shared/alexa/practice-frame";
import { buildClinicalContext } from "./clinical-context";
import { conversationState, resolveListedReference, type TurnLease } from "./conversation-state";
import { splitAlexaQuestions } from "@/shared/alexa/questions";
import { questionCopy } from "@/i18n/alexa-questions";
import { agendaSelection } from "@/shared/alexa/agenda-plan";
import { planRequest, requestsCabinetWideScope, requestsPatientScope, type WorkingReference } from "./request-plan";
import { parsePatientMention } from "./patient-mention";
import { executeRead } from "./tool-executor";
import { contextSources, localDisplay, localResponse } from "./local-response";
import { inferGeneralAlexa, type inferAlexa } from "./model-gateway";
import { readKnowledge } from "./knowledge-adapter";
import { planKnowledgeQuery } from "./knowledge-query";
import { requestedMedicationNames } from "./knowledge-evidence-content";
import type { ClientSql } from "@/server/jarvis/client-sql";
import { readAgenda, readAgendaDay, requestsNextPatient } from "./agenda-adapter";
import { readDailyReceipts } from "./receipts-adapter";
import { buildConsultationNoteDetails, buildStructuredSummaryNarrative } from "./case-summary";
import { knowledgeResponseEvents } from "./knowledge-response";
import { synthesizeKnowledge } from "./knowledge-synthesis";
import type { SemanticPlan } from "./semantic-planner";
import { planLocalSemantic } from "./local-semantic-planner";
import { readPatientPage } from "./patient-search";
import { semanticCopy, appHelp } from "@/i18n/alexa-semantic";
import { readPatientRecords } from "./patient-records";
import { deterministicActionRequest, prepareActionProposal } from "./action-proposal";
import {readPatientFinance,patientFinanceSentence} from "./patient-finance";
import {agentCopy} from "@/i18n/alexa-agent";
import {alexaActions} from "@/i18n/alexa-actions";
import { alexaGoalCopy, alexaIdentityCopy, practiceReadCopy } from "@/i18n/alexa-practice-reads";
import { understandTurn, understandingCodes } from "@/shared/alexa/turn-understanding";
import { explicitFrenchCurrentMonthRange, frenchRequestAdmission, isClinicalKnowledgeQuestion, isPracticeManagementQuestion, questionConcernsAPerson } from "@/shared/alexa/request-contract";
import { chooseWithLocalModel, intentByMeaning, SEMANTIC_RECIPE, type Choose, type Embed } from "./semantic-intent";
import { intentByClassifier } from "./catalogue-classifier";
import { renderIntent } from "@/shared/alexa/intent-render";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import type { TurnTraceRecorder } from "./turn-trace";
import { isKnowledgeFollowup, knowledgeAppliedToPatient, knowledgeFollowupQuestion, namesTheOpenRecord, resolvePatientFollowup } from "./conversation-frame";
export { isKnowledgeFollowup, knowledgeFollowupQuestion };
import { z } from "zod";
// The frame already refused a period it cannot carry; here only its bounds are kept.
const periodOf = (period: ReturnType<typeof patientPeriod>) => (period && period !== "refuse" ? period : undefined);

/** Deterministic application aggregates that the local 1B router often misses. */
function deterministicAggregateCall(text: string, asOf: string): AgentCall | null {
  const plain = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  if (/^combien\b[^.!?]{0,80}\bconsultations?\b[^.!?]{0,40}\b(?:terminees?|closes?|faites?|realisees?)\b[^.!?]{0,40}\b(?:cette annee|annee en cours|annee civile)\b\s*[?.!]*$/u.test(plain)) {
    const year = Number(asOf.slice(0, 4)) || new Date().getUTCFullYear();
    return {
      id: "deterministic_consultations", name: "query_consultations",
      args: { partIds: ["deterministic"], mode: "count", status: "closed", dateAxis: "ended_at",
        from: `${year}-01-01T00:00:00+01:00`, to: `${year + 1}-01-01T00:00:00+01:00` },
    };
  }
  if (/^combien\b[^.!?]{0,80}\bnouveaux?\s+patients?\b[^.!?]{0,40}\b(?:ce mois|mois en cours|mois courant)\b\s*[?.!]*$/u.test(plain)) {
    const period = explicitFrenchCurrentMonthRange(text, asOf);
    if (period) return {
      id: "deterministic_new_patients", name: "query_patients",
      args: { partIds: ["deterministic"], mode: "count", population: "active", createdPeriod: period },
    };
  }
  return null;
}

export interface OrchestratorDependencies {
  db: Pick<DbPort, "rpc">;
  knowledge: ClientSql;
  actor: string;
  native?: boolean;
  agentInfer?: AgentLoopDependencies["infer"];
  agentObserve?: AgentLoopDependencies["observeCall"];
  agentObserveResult?: AgentLoopDependencies["observeResult"];
  agentObserveData?: AgentLoopDependencies["observeData"];
  agentAsOf?:string;
  contextKey?:string;
  trace?:TurnTraceRecorder;
  resumeCursor?:{cursorId:string;kind:AgentContinuationKind;patientId:string|null};
  /** Reading a request by meaning (semantic-intent.ts). null turns it off; absent means the local default when e5-base is configured. */
  semantic?:{embed:Embed;choose:Choose}|null;
  build?: typeof buildClinicalContext;
  infer?: typeof inferAlexa;
  general?: typeof inferGeneralAlexa;
}

function continuesPatientReference(text:string,previous:WorkingReference|null):boolean {
  if(!previous?.selectedPatientId||parsePatientMention(text).status!=='none'||requestsCabinetWideScope(text))return false;
  const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[’‘]/gu,"'").trim();
  return requestsPatientScope(text)
    || /^(?:et\s+)?(?:celle|celui|ceux|celles|avant|le\s+precedent|la\s+precedente|le\s+deuxieme|la\s+deuxieme|le\s+second|la\s+seconde|idem|pareil|pareille|la\s+meme\s+chose|imprime[- ]le|ouvre[- ]le|montre[- ]le\s+deuxieme)\b/u.test(plain)
    || previous.intent==='agenda'&&/^combien\s+(?:sont|sont-ils|restent)\b/u.test(plain)
    || ['treatments','treatment_changes'].includes(previous.intent)&&/\b(?:frequence|dose|horaire|moment|consigne|pause|reprends?|arrete)\b/u.test(plain);
}
function agendaStatusFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(previous?.intent!=='agenda'||requestsCabinetWideScope(text)||parsePatientMention(text).status!=='none')return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/['']/gu,"'").trim();
 const direct=/^(?:et\s+)?combien\s+(?:(?:sont|restent)\s+)?(?:sont-ils\s+)?(?:confirmes?|en attente|annules?|arrives?|termines?)\s*[?!.]*$/u.test(plain);
 // "Et parmi elles, combien ne sont toujours pas confirmées ?": the state may be said in the past or negated.
 const grouped=/^(?:et\s+)?parmi\s+(?:eux|elles|ces rendez-vous|cette liste|ceux-ci|ceux-la)\s*,?\s*combien\s+(?:(?:en\s+)?(?:sont|restent|etaient|ont ete|n'etaient|ne sont|n'ont ete)\s+)?(?:(?:pas|toujours|encore|deja)\s+)*(?:confirmes?|en attente|annules?|arrives?|termines?)\s*[?!.]*$/u.test(plain);
 if(!direct&&!grouped)return null;
 if(direct)return previous.agendaDay?`${text.trim().replace(/[?!.]+$/u,'')} pour les rendez-vous du ${previous.agendaDay}.`:null;
 const said=plain.match(/\b(confirmes?|en attente|annules?|arrives?|termines?)\b/u)?.[1];
 if(!said)return null;
 // In the words the agenda status reader takes: "en attente" alone, or "pas confirmés", are the requested ones.
 const status=/\bpas\b[^?]*\bconfirmes?\b/u.test(plain)||said==='en attente'?'à confirmer':said.replace(/e(s?)$/u,'é$1');
 // The previous closed question names its own period exactly ("le 25 octobre 2026", "du … au …").
 const named=previousAgendaPeriod(previous.lastRequest,asOf);
 if(named)return `Combien de rendez-vous ${status} ${named} ?`;
 if(!previous.agendaDay)return null;
 const prior=previous.lastRequest?.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr')??'';
 const period=prior.match(/\b(?:demain|apres-demain|aujourd'hui|cette semaine|la semaine prochaine|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/u)?.[0];
 const parts=previous.agendaDay.split('-').map(Number);
 const day=parts.length===3&&parts.every(Number.isInteger)?`${parts[2]} ${FRENCH_MONTHS[parts[1]!-1]} ${parts[0]}`:null;
 if(!period&&!day)return null;
 return `Combien de rendez-vous sont ${status} ${period??day} ?`;
}
function treatmentPauseFollowup(text:string,previous:WorkingReference|null):string|null {
 if(!previous?.selectedPatientId||!['treatments','treatment_changes'].includes(previous.intent))return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[’‘]/gu,"'").trim();
 if(!/^(?:(?:et|alors)\s+)?(?:quels?\s+sont\s+(?:ceux|celles)(?:\s+qui)?|lesquels|lesquelles)\s+(?:sont\s+)?en pause\s*[?!.]*$/u.test(plain))return null;
 return 'Quels traitements sont en pause pour le patient sélectionné ?';
}
function previousMonthFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[’‘]/gu,"'").trim();
 if(!/^(?:(?:et\s+)?(?:le\s+)?mois\s+(?:precedent|dernier)|(?:et\s+)?(?:celui|celle)\s+d['’]avant)\s*[?!.]*$/u.test(plain))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='query_finance'||!explicitFrenchCurrentMonthRange(previous.lastRequest,asOf))return null;
 const start=explicitFrenchCurrentMonthRange(previous.lastRequest,asOf)!.from,parts=/^(\d{4})-(\d{2})-01/u.exec(start);
 if(!parts)return null;
 const priorMonth=new Date(Date.UTC(Number(parts[1]),Number(parts[2])-2,15,12));
 const month=new Intl.DateTimeFormat('fr-FR',{month:'long',timeZone:'UTC'}).format(priorMonth),year=priorMonth.getUTCFullYear();
 return previous.lastRequest.replace(/\b(?:ce mois(?:-ci)?|mois courant|mois en cours)\b/iu,`en ${month} ${year}`);
}
function replacedPatientCountFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='query_consultations'||admission.consultationMode!=='count')return null;
 const priorMention=parsePatientMention(previous.lastRequest);if(priorMention.status!=='named')return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').trim();
 if(!/^(?:et\s+|combien\b)/u.test(plain)||/[;!?].*\S/u.test(plain.replace(/[?.!]+$/u,'')))return null;
 const nextMention=parsePatientMention(text);
 const leadName=text.match(/^\s*et\s+([\p{L}][\p{L}\p{M}'’-]*(?:\s+[\p{L}][\p{L}\p{M}'’-]*){1,2})\s*,/iu)?.[1]?.trim();
 const nextName=nextMention.status==='named'?nextMention.name:leadName;
 if(!nextName||nextName===priorMention.name)return null;
 return previous.lastRequest.replace(priorMention.name,nextName);
}
const FRENCH_MONTHS=["janvier","fevrier","mars","avril","mai","juin","juillet","aout","septembre","octobre","novembre","decembre"];
function agendaDayFollowup(text:string,previous:WorkingReference|null):string|null{
 if(!previous?.agendaDay)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').trim();
 if(/^(?:et\s+)?(?:celui|celle)\s+du\s+(?:jour\s+suivant|lendemain)\b/u.test(plain)){
  const parts=previous.agendaDay.split('-').map(Number);
  if(parts.length!==3||!parts.every(Number.isInteger))return null;
  const next=new Date(Date.UTC(parts[0]!,parts[1]!-1,parts[2]!+1));
  return `Quels rendez-vous du ${next.getUTCDate()} ${FRENCH_MONTHS[next.getUTCMonth()]} ${next.getUTCFullYear()} ?`;
 }
 if(/^correction\b[^.!?]{0,40}\baujourd/iu.test(plain))return "Quels rendez-vous aujourd'hui ?";
 return null;
}
function patientCorrectionFollowup(text:string,previous:WorkingReference|null):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[’‘]/gu,"'").trim();
 if(!/^(?:pardon|non|excusez?[- ]moi|je me suis tromp[ée]e?)\b[^.!?]{0,40}\b(?:c'est|je voulais|plut[oô]t|remplace(?:r)?\s+par)\b/u.test(plain))return null;
 const priorMention=parsePatientMention(previous.lastRequest),nextMention=parsePatientMention(text);
 if(priorMention.status!=='named'||nextMention.status!=='named'||!nextMention.name.includes(' '))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false);
 if(!admission.tools?.length)return null;
 return previous.lastRequest.replace(priorMention.name,nextMention.name);
}
function previousConsultationFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.selectedPatientId||!previous.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[\u2019']/gu,"'").trim();
 if(!/^(?:et\s+)?(?:de\s+)?(?:celle\s+d[\u2019']avant|celle\s+qui\s+la\s+precede|la\s+consultation\s+precedente|la\s+precedente)(?:\s*,\s*separement)?\s*[?!.]*$/u.test(plain))return null;
 const prior=previous.lastRequest.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
 if(!/\b(?:resum\w*|synthes\w*)\b/u.test(prior)||! /\b(?:derniere|plus recente)\s+(?:consultation|seance)\b/u.test(prior))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='get_patient_context'||admission.patientSection!=='summary')return null;
 return /celle\s+qui\s+la\s+precede/u.test(plain) ? 'Fais la synthèse des deux visites les plus récentes du patient sélectionné, séparément.' : 'Résume l\u2019avant-dernière consultation du patient sélectionné.';
}
function diagnosisStateFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').trim();
 if(!/^(?:et\s+)?lesquels?\s+sont\s+(resolus?|actifs?)\s*[?!.]*$/u.test(plain))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='get_patient_context'||admission.patientSection!=='diagnoses')return null;
 const state=/resolu/u.test(plain)?'résolus':'actifs';
 return 'Quels diagnostics '+state+' pour le patient sélectionné ?';
}
function consultationComparisonFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[\u2019']/gu,"'").trim();
 if(!/^(?:et\s+)?qu[' ]?est[- ]ce\s+qui\s+a\s+change\s+entre\s+(?:les\s+deux|elles|eux|ces\s+deux)\s*[?!.]*$/u.test(plain))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='get_patient_context'||admission.patientSection!=='summary')return null;
 return 'Compare les deux dernières consultations du patient sélectionné.';
}
function consultationStatusFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/['']/gu,"'").trim();
 const statusMatch=plain.match(/^(?:et\s+)?combien\s+(?:(?:en\s+)?(?:sont|restent)\s+)?(terminees?|closes?|ouvertes?|en cours)\s*[?!.]*$/u);
 if(!statusMatch)return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='query_consultations'||!admission.from)return null;
 const parts=/^(\d{4})-(\d{2})-/u.exec(admission.from);if(!parts)return null;
 const month=FRENCH_MONTHS[Number(parts[2])-1];if(!month)return null;
 const mention=parsePatientMention(previous.lastRequest),status=/^(?:terminees?|closes?)$/u.test(statusMatch[1]!)?'terminees':'ouvertes';
 return `Combien de consultations ${status}${mention.status==='named'?` de ${mention.name}`:''} en ${month} ${parts[1]} ?`;
}
function groupedMinorFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').trim();
 if(!/^(?:et\s+)?(?:combien\s+(?:de|des)\s+)?mineurs?\s+dans\s+(?:ce|cette)\s+(?:groupe|liste)\s*[?!.]*$/u.test(plain))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='query_patients')return null;
 const prior=previous.lastRequest.trim().replace(/[.!?]+$/u,'');
 const question=prior.replace(/^(?:compte|comptez|compter|montre|affiche|liste|donne)\s+(?:les\s+|le\s+nombre\s+de\s+)?/iu,'Combien de ');
 if(question===prior)return null;
 return `${question} sont mineurs ?`;
}
function monthlyChargesFollowup(text:string,previous:WorkingReference|null):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').trim();
 const prior=previous.lastRequest.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
 if(/\bquelles?\s+charges?\b[^.!?]{0,40}\b(?:entrent|composent?|constituent?)\b/u.test(plain)&&/\b(?:resultat|benefice|net)\b/u.test(prior))return 'Quelles charges sont mensuelles ?';
 if(!/^(?:et\s+)?(?:calcule|calculer|quel\s+est|donne)\b[^.!?]{0,40}\b(?:total|somme)\b[^.!?]{0,20}\b(?:mensuel|charge)/u.test(plain))return null;
 if(!/\bcharges?\b/u.test(prior)||!/\b(?:mensuel\w*|recurrent\w*)\b/u.test(prior))return null;
 return 'Quel est le total des charges mensuelles ?';
}
function ordinalPhoneFollowup(text:string,previous:WorkingReference|null):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').trim();
 if(!/^(?:le|la)?\s*(?:premier|deuxieme|second)\b[^.!?]{0,30}\bnumero\b[^.!?]{0,30}\bappartient\b/u.test(plain))return null;
 const match=previous.lastRequest.match(/t[ée]l[ée]phone de (.+?)(?:,)?\s+puis (?:celui|celle) de (.+?)[.!?]*$/iu);
 if(!match?.[1])return null;
 return `Affiche le profil du patient ${match[1].trim()}.`;
}
function treatmentFrequencyFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
 if(!/\bfrequence\b/u.test(plain)||!/\btraitement\b/u.test(plain))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='get_patient_context'||admission.patientSection!=='treatments')return null;
 return 'Quels traitements sont en cours pour le patient sélectionné ?';
}
function latestScaleFollowup(text:string,previous:WorkingReference|null,asOf:string):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
 if(!/\b(?:score|resultat)\b[^.!?]{0,30}\b(?:plus recent|dernier)\b/u.test(plain))return null;
 const admission=frenchRequestAdmission(previous.lastRequest,false,asOf);
 if(admission.tools?.length!==1||admission.tools[0]!=='get_patient_context'||admission.patientSection!=='scales')return null;
 return 'Montre les résultats d’échelles pour le patient sélectionné.';
}
function patientPaymentsTotalFollowup(text:string,previous:WorkingReference|null):string|null {
 if(!previous?.lastRequest)return null;
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
 if(!/\b(?:total|montant|somme)\b[^.!?]{0,20}\b(?:du|a payer|restant|impaye)/u.test(plain))return null;
 const prior=previous.lastRequest.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
 if(!/\b(?:reglements?|paiements?)\b/u.test(prior)||!/\b(?:attente|impaye|du)\b/u.test(prior))return null;
 return 'Quel est le solde à encaisser pour le patient sélectionné ?';
}
const patientListResultSchema=z.object({
 patientQuery:z.object({mode:z.literal('list')}).passthrough(),
 rows:z.array(z.object({id:z.uuid(),first_name:z.string().min(1).max(100),last_name:z.string().min(1).max(100)}).passthrough()).max(20),
}).passthrough();
function listedPatients(results:readonly {status:string;data?:unknown}[]):{patientId:string;label:string}[]|null {
 for(const result of [...results].reverse()){
  if(result.status!=='ok')continue;
  const parsed=patientListResultSchema.safeParse(result.data);if(!parsed.success)continue;
  return parsed.data.rows.map(row=>({patientId:row.id,label:`${row.first_name} ${row.last_name}`}));
 }
 return null;
}
function uniqueExactPatientSearchResult(results:readonly {status:string;data?:unknown}[],text:string):string|null {
 const mention=parsePatientMention(text);
 if(mention.status!=='named'||!/^\s*(?:alexa[, :]+)?(?:cherche|recherche|trouve|retrouve)\s+(?:plut[oô]t\s+)?(?:(?:le|la)\s+)?(?:(?:patient|patiente)\s+)?[\p{L}][\p{L}\p{M}'’-]*(?:\s+[\p{L}][\p{L}\p{M}'’-]*){1,2}\s*[.!?]*\s*$/iu.test(text))return null;
 const normalize=(value:string)=>value.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[’‘]/gu,"'").replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const schema=z.object({patientQuery:z.object({mode:z.literal('list'),query:z.string().min(2).max(160)}).passthrough(),total:z.number().int().min(0),rows:z.array(z.object({id:z.uuid(),first_name:z.string().min(1).max(100),last_name:z.string().min(1).max(100)}).passthrough()).max(20)}).passthrough();
 for(const result of [...results].reverse()){
  if(result.status!=='ok')continue;
  const parsed=schema.safeParse(result.data);if(!parsed.success)continue;
  if(parsed.data.total!==1||parsed.data.rows.length!==1||normalize(parsed.data.patientQuery.query)!==normalize(mention.name))return null;
  const row=parsed.data.rows[0]!;
  return normalize(`${row.first_name} ${row.last_name}`)===normalize(mention.name)?row.id:null;
 }
 return null;
}

/** Each goal gets a full turn of its own. The turn is complete only when every goal is. */
async function runSequencedGoals(input:TurnInput,sequence:{goals:string[];dropped:string[]},dependencies:OrchestratorDependencies,emit:(event:AlexaEvent)=>void,signal:AbortSignal):Promise<void>{
  const parts:Extract<AlexaEvent,{type:"done"}>["parts"]=[],statuses:string[]=[];
  let patientId=input.appContext.patientId??null,replaced=false,limited=false,identite=false,stopped=false;
  for(const [index,goal] of sequence.goals.entries()){
    signal.throwIfAborted();
    // A question or a proposal is waiting for the person: later goals must not run on a patient left unresolved.
    if(stopped){emit({type:"sentence",text:alexaGoalCopy.notDone(goal),kind:"fact",sources:[]});parts.push({id:`goal_${index+1}`,goal,conditions:[],dependsOn:[],status:"budget_limited",resultRefs:[],reason:alexaGoalCopy.waiting});statuses.push("partial");continue;}
    let finished:Extract<AlexaEvent,{type:"done"}>|undefined,answered=false;
    emit({type:"sentence",text:alexaGoalCopy.heading(index+1,sequence.goals.length),kind:"fact",sources:[]});
    await runAlexa({...input,text:goal,clientTurnId:crypto.randomUUID(),appContext:{...input.appContext,patientId}},dependencies,event=>{
      if(event.type==="done"){finished=event;return;}
      if(event.type==="error"){emit({type:"sentence",text:alexaGoalCopy.notDone(goal),kind:"fact",sources:[]});answered=true;return;}
      if(event.type==="sentence"&&event.text.trim())answered=true;
      emit(event);
    },signal);
    const done=finished;
    if(!answered)emit({type:"sentence",text:alexaGoalCopy.notDone(goal),kind:"fact",sources:[]});
    statuses.push(done?.status??"failed");limited||=done?.limited??true;identite||=done?.porteIdentite!==false;
    stopped=done?.status==="needs_input"||done?.status==="needs_confirmation";
    if(done?.patientId){patientId=done.patientId;replaced=true;}
    parts.push({id:`goal_${index+1}`,goal,conditions:[],dependsOn:[],status:done?.status==="completed"?"answered":done?.status==="needs_input"?"needs_input":done?.status==="needs_confirmation"?"proposed":done?.status==="partial"?"budget_limited":"failed",resultRefs:[]});
  }
  for(const goal of sequence.dropped){
    emit({type:"sentence",text:alexaGoalCopy.notDone(goal),kind:"fact",sources:[]});
    parts.push({id:`goal_${parts.length+1}`,goal,conditions:[],dependsOn:[],status:"budget_limited",resultRefs:[],reason:alexaGoalCopy.tooMany});
    statuses.push("partial");
  }
  const status=statuses.includes("needs_confirmation")?"needs_confirmation":statuses.every(item=>item==="completed")?"completed":statuses.includes("needs_input")?"needs_input":statuses.some(item=>item==="completed"||item==="partial")?"partial":statuses.every(item=>item==="needs_input")?"needs_input":"failed";
  emit({type:"done",patientId:replaced?patientId:null,patientScope:replaced?"replace":"preserve",sourceRevision:null,coverage:null,limited:limited||status!=="completed",status,speechAllowed:true,porteIdentite:identite,parts});
}

/** The local meaning step: only with the vector space it was calibrated for, and only when switched on (ALEXA_MEANING=1) until the C270 campaign has measured it (docs/alexa/20). Off, every turn keeps its previous route. */
function defaultSemantic():{embed:Embed;choose:Choose}|null{
  return (process.env['ALEXA_MEANING']==='1'||process.env['ALEXA_MEANING']==='2')&&process.env['KNOWLEDGE_VECTOR_RECETTE']?.trim()===SEMANTIC_RECIPE?{embed:vecteurRequeteSecondaireProduction,choose:chooseWithLocalModel}:null;
}

/** Native tool selection remains subject to server validation, identity and scope gates. */
export async function runAlexa(rawInput: TurnInput, dependencies: OrchestratorDependencies, emit: (event: AlexaEvent) => void, signal: AbortSignal): Promise<void> {
  // On a consultation screen the client reports only the consultation id. The patient comes from the audited gates,
  // so "ce patient" and "son traitement" refer to the person on screen, and a stale or forged patient id cannot override it.
  const {input,context:consultationContext}=await withConsultationPatient(rawInput,dependencies.db,signal,dependencies.actor);
  if(consultationContext.status!=="none")dependencies.trace?.code('consultation-context',consultationContext.status);
  // Before anything can read: a question about a relative or another patient must not be answered from the record in context.
  const understanding=understandTurn(input.text,{selected:!!(input.appContext.patientId??conversationState.read(dependencies.actor,input.conversationId,input.appContext.patientId,input.appContext.page,Date.now(),dependencies.contextKey??JSON.stringify(input.appContext))?.selectedPatientId),...(dependencies.agentAsOf?{asOf:dependencies.agentAsOf}:{})});
  for(const code of understandingCodes(understanding))dependencies.trace?.code('understanding',code);
  if(!dependencies.resumeCursor&&understanding.subject==="third_party"){
    dependencies.trace?.route('closed');
    emit({type:"sentence",text:alexaIdentityCopy.thirdParty,kind:"fact",sources:[]});
    emit({type:"done",patientId:null,patientScope:"preserve",sourceRevision:null,coverage:null,limited:true,status:"needs_input",speechAllowed:true,parts:[{id:"third_party",goal:input.text,conditions:[],dependsOn:[],status:"needs_input",resultRefs:[],reason:alexaIdentityCopy.thirdParty}]});
    return;
  }
  if(dependencies.native&&!dependencies.resumeCursor&&understanding.noChangeAction&&!deterministicActionRequest(input.text,input.appContext.documentId)){
    dependencies.trace?.route('closed');
    emit({type:"sentence",text:alexaGoalCopy.noSuchAction,kind:"fact",sources:[]});
    for(const goal of understanding.goals.slice(1))emit({type:"sentence",text:alexaGoalCopy.notDone(goal),kind:"fact",sources:[]});
    emit({type:"done",patientId:null,patientScope:"preserve",sourceRevision:null,coverage:null,limited:true,status:"failed",speechAllowed:true,parts:[{id:"no_action",goal:input.text,conditions:[],dependsOn:[],status:"unsupported",resultRefs:[],reason:alexaGoalCopy.noSuchAction}]});
    return;
  }
  const sequence=dependencies.native&&!dependencies.resumeCursor&&!understanding.contractOutputs&&understanding.goals.length>1?{goals:[...understanding.goals],dropped:[...understanding.dropped]}:null;
  // Splits when one goal has a known route and every other stands alone, so "puis vérifie la page" stays attached.
  const opensAScreen=(goal:string)=>!!frenchRequestAdmission(goal,false,dependencies.agentAsOf).tools?.includes('navigate'),admittedGoal=(goal:string)=>!!frenchRequestAdmission(goal,false,dependencies.agentAsOf).tools?.length,standsAlone=(goal:string)=>!/^(?:ne |n['’]|sans )/iu.test(goal)&&!/\b(?:sa|son|ses|leur|leurs|cette|celle|celui|cela)\b/iu.test(goal)&&(/\?\s*$/u.test(goal)||goal.split(/\s+/u).length>=4);
  if(sequence&&sequence.goals.some(admittedGoal)&&sequence.goals.every(goal=>!opensAScreen(goal)&&!deterministicActionRequest(goal,input.appContext.documentId)&&!frenchRequestAdmission(goal,false,dependencies.agentAsOf).preparationAction&&(admittedGoal(goal)||standsAlone(goal))))return runSequencedGoals(input,sequence,dependencies,emit,signal);
  // "Ses diagnostics et ses échelles ?": two sections of one record, each its own closed read, in turn (never one answered in silence by the other's read).
  const recordParts=dependencies.native&&!dependencies.resumeCursor&&!understanding.wantsChange?patientQuestionParts(correctReadTypos(input.text),{contextPatient:!!input.appContext.patientId,followup:false},dependencies.agentAsOf):null;
  if(recordParts)return runSequencedGoals(input,{goals:recordParts.map(part=>part.text),dropped:[]},dependencies,emit,signal);
  if (dependencies.native) {
    // Courtesies use the same closed dialogue grammar as the established UI.
    // A greeting never needs patient lookup or a model inference slot.
    const plannedIntent=planRequest(input.text, null, dependencies.agentAsOf);
    if (!dependencies.resumeCursor&&['dialogue','clock','safe_abstention'].includes(plannedIntent.intent)) dependencies.trace?.route('closed');
    if (!dependencies.resumeCursor&&plannedIntent.intent === 'dialogue') return runAlexaSingle(input, dependencies, emit, signal);
    if (!dependencies.resumeCursor&&plannedIntent.intent === 'clock') return runAlexaSingle(input, dependencies, emit, signal, undefined, { plan: plannedIntent });
    if (!dependencies.resumeCursor&&plannedIntent.intent === 'safe_abstention') return runAlexaSingle(input, dependencies, emit, signal, undefined, { plan: plannedIntent });
    // "Patient suivant": the next patient comes from the agenda gate and the patient gate (never recomputed here),
    // the screen opens, and the working patient changes only once that patient is verified.
    if (!dependencies.resumeCursor&&requestsNextPatient(input.text)&&plannedIntent.intent==='agenda'&&!/\b(?:heure|quand|horaire)\b/iu.test(input.text.normalize('NFKD').replace(/\p{M}/gu,''))) { dependencies.trace?.route('closed'); return runAlexaSingle(input, dependencies, emit, signal, undefined, { plan: plannedIntent }); }
    // Explicit document and internal-message requests remain reachable without
    // the local model. The model path still handles paraphrases and compounds.
    if (!dependencies.resumeCursor&&understanding.partlyWithoutAction) emit({type:"sentence",text:alexaGoalCopy.partWithoutAction,kind:"fact",sources:[]});
    if (!dependencies.resumeCursor&&deterministicActionRequest(input.text,input.appContext.documentId)) return runAlexaSingle(input, dependencies, emit, signal, undefined, { plan: { intent: "proposal", count: 1, language: "fr" } });
    const contextKey=dependencies.contextKey??JSON.stringify(input.appContext),asOf=dependencies.agentAsOf??algiersTimestamp(new Date());
    const previous=conversationState.read(dependencies.actor,input.conversationId,input.appContext.patientId,input.appContext.page,Date.now(),contextKey);
    const agentInput=dependencies.resumeCursor?{...input,text:agentContinuationText(dependencies.resumeCursor.kind)}:input;
    const listedReferenceText=agentInput.text.replace(/^\s*(?:montre|affiche|ouvre|présente|presente|sélectionne|selectionne)\s+/iu,'');
    const selectedListedPatient=previous?.patients?resolveListedReference(listedReferenceText,previous.patients):null;
    const inheritedPeriodText=dependencies.resumeCursor?null:financePeriodFollowup(agentInput.text,previous?.lastRequest,asOf)??periodFollowup(agentInput.text,previous?.lastRequest,previous?.agendaDay,asOf);
    const inheritedAgendaNextDayText=dependencies.resumeCursor?null:agendaDayFollowup(agentInput.text,previous),inheritedAgendaText=inheritedAgendaNextDayText??(dependencies.resumeCursor?null:agendaStatusFollowup(agentInput.text,previous,asOf)),inheritedTreatmentText=inheritedAgendaText||dependencies.resumeCursor?null:treatmentPauseFollowup(agentInput.text,previous),inheritedFinanceText=inheritedAgendaText||inheritedTreatmentText||dependencies.resumeCursor?null:previousMonthFollowup(agentInput.text,previous,asOf),inheritedPatientCountText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||dependencies.resumeCursor?null:replacedPatientCountFollowup(agentInput.text,previous,asOf),inheritedPatientCorrectionText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||dependencies.resumeCursor?null:patientCorrectionFollowup(agentInput.text,previous),inheritedPreviousConsultationText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||dependencies.resumeCursor?null:previousConsultationFollowup(agentInput.text,previous,asOf),inheritedConsultationStatusText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||dependencies.resumeCursor?null:consultationStatusFollowup(agentInput.text,previous,asOf),inheritedGroupedMinorText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||inheritedConsultationStatusText||dependencies.resumeCursor?null:groupedMinorFollowup(agentInput.text,previous,asOf),inheritedMonthlyChargesText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||inheritedConsultationStatusText||inheritedGroupedMinorText||dependencies.resumeCursor?null:monthlyChargesFollowup(agentInput.text,previous),inheritedOrdinalPhoneText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||inheritedConsultationStatusText||inheritedGroupedMinorText||inheritedMonthlyChargesText||dependencies.resumeCursor?null:ordinalPhoneFollowup(agentInput.text,previous),inheritedTreatmentFrequencyText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||inheritedConsultationStatusText||inheritedGroupedMinorText||inheritedMonthlyChargesText||inheritedOrdinalPhoneText||dependencies.resumeCursor?null:treatmentFrequencyFollowup(agentInput.text,previous,asOf),inheritedLatestScaleText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||inheritedConsultationStatusText||inheritedGroupedMinorText||inheritedMonthlyChargesText||inheritedOrdinalPhoneText||inheritedTreatmentFrequencyText||dependencies.resumeCursor?null:latestScaleFollowup(agentInput.text,previous,asOf),inheritedComparisonText=dependencies.resumeCursor?null:consultationComparisonFollowup(agentInput.text,previous,asOf),inheritedDiagnosisStateText=dependencies.resumeCursor?null:diagnosisStateFollowup(agentInput.text,previous,asOf),inheritedPaymentsTotalText=inheritedAgendaText||inheritedTreatmentText||inheritedFinanceText||inheritedPatientCountText||inheritedPatientCorrectionText||inheritedPreviousConsultationText||inheritedConsultationStatusText||inheritedGroupedMinorText||inheritedMonthlyChargesText||inheritedOrdinalPhoneText||inheritedTreatmentFrequencyText||inheritedLatestScaleText||dependencies.resumeCursor?null:patientPaymentsTotalFollowup(agentInput.text,previous),inheritedText=inheritedAgendaText??inheritedTreatmentText??inheritedFinanceText??inheritedPatientCountText??inheritedPatientCorrectionText??inheritedPreviousConsultationText??inheritedConsultationStatusText??inheritedGroupedMinorText??inheritedMonthlyChargesText??inheritedOrdinalPhoneText??inheritedTreatmentFrequencyText??inheritedLatestScaleText??inheritedComparisonText??inheritedDiagnosisStateText??inheritedPaymentsTotalText??(dependencies.resumeCursor?null:patientCountPeriodFollowup(agentInput.text,previous?.lastRequest,asOf))??inheritedPeriodText;
    const knowledgeFollowup=!dependencies.resumeCursor&&previous?.lastRequest&&isKnowledgeFollowup(previous.lastRequest,input.text,previous.intent==='knowledge',question=>planKnowledgeQuery(question)!==null)
      ?knowledgeFollowupQuestion(previous.lastRequest,input.text):null;
    // Short references to the working patient. Without an established patient these stay
    // unchanged, so the existing scope gate still asks which patient is meant.
    const workingPatient=!dependencies.resumeCursor&&!inheritedText&&!knowledgeFollowup&&!selectedListedPatient&&previous?.selectedPatientId?previous.selectedPatientId:null;
    const appliedToPatient=workingPatient&&previous?.intent==='knowledge'&&previous.lastRequest?knowledgeAppliedToPatient(previous.lastRequest,input.text):null;
    const patientFollowup=workingPatient&&!appliedToPatient?resolvePatientFollowup(input.text):{kind:'none' as const};
    // Everyday agenda questions ("Combien de patients aujourd'hui ?", "J'ai du monde ce matin ?"), read by meaning.
    // A frame only helps what the closed admission does not already understand: its own wording keeps its own routes (and follow-ups).
    // One slip in a read word ("traitemnt", "conslutations") is corrected for the word frames only: they write a closed read question,
    // so the doctor's text itself is never altered, stored or dictated corrected. A question asking a change keeps its own words.
    const readText=dependencies.resumeCursor||understanding.wantsChange?agentInput.text:correctReadTypos(agentInput.text);
    const admission=dependencies.resumeCursor?undefined:frenchRequestAdmission(agentInput.text,false,asOf),admittedTools=admission?.tools;
    const admittedAs=(tool:string)=>admittedTools?.length===1&&admittedTools[0]===tool&&(tool!=='query_app'||admission?.applicationView==='statistics');
    // A finance question counts as understood only when the gate has everything it needs (a period, or the all-time balance): otherwise the model would be asked to finish it.
    // Admitted is not enough: with no finance view chosen ("Combien a-t-on touché en juin ?"), the model would still have to pick the call.
    // An amount of expenses is the period's charges total, which the charge list never adds up: the frame restates it ("Quel montant de charges ce trimestre ?").
    const expensesAmount=admission?.financeMode==='charges'&&!/\b(?:recurrent\w*|ponctuel\w*|mensuel\w*|liste\w*|lesquel\w*|quelles charges)\b/u.test(agentInput.text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase());
    const financeClosed=admittedAs('query_finance')&&!!admission&&!!admission.financeMode&&!expensesAmount&&(!!(admission.from&&admission.to)||(admission.financeMode==='totals'&&(admission.financeState==='all'||admission.financeState==='pending')));
    // A request for a change keeps its own route (propose, confirm, write): no frame rewrites it into a read that could look carried out.
    const agendaFrame=dependencies.resumeCursor||understanding.wantsChange||inheritedText||knowledgeFollowup||selectedListedPatient?null:agendaQuestionFrame(readText,asOf);
    // Any other everyday question about a patient: read by meaning, restated as the closed question the gates answer.
    // Money and activity of the practice: "Combien avons-nous gagné hier ?", "Quels sont les jours les plus chargés ?".
    const practiceFrame=dependencies.resumeCursor||understanding.wantsChange||inheritedText||agendaFrame||knowledgeFollowup||selectedListedPatient?null:(()=>{const finance=financeClosed?null:financeQuestionFrame(readText,asOf);if(finance)return finance;const activity=admittedAs('query_app')?null:activityQuestionFrame(readText,asOf);return activity?{text:activity,cashOnlyNotice:false}:null;})();
    let switchFollowup=dependencies.resumeCursor||inheritedText||agendaFrame||practiceFrame||knowledgeFollowup||selectedListedPatient?null:patientSwitchFollowup(agentInput.text,previous?.lastRequest);
    // Words no vocabulary knows are taken for a name only when the patient search agrees; otherwise they are vocabulary the lists lack.
    if(switchFollowup&&(await resolvePatient(dependencies.db,{name:switchFollowup.name},signal,asOf)).status==='absent')switchFollowup=null;
    const frameOptions={contextPatient:!!input.appContext.patientId,followup:!!previous?.selectedPatientId};
    let patientFrame=dependencies.resumeCursor||understanding.wantsChange||inheritedText||agendaFrame||practiceFrame||switchFollowup||knowledgeFollowup||selectedListedPatient||appliedToPatient?null
      :patientQuestionFrame(readText,frameOptions,asOf);
    // One word that may be a first name: one patient reads, several are a question for the doctor, none is vocabulary.
    if(patientFrame?.subject.kind==='named'&&!/\s/u.test(patientFrame.subject.name)){
      const found=await firstNameMatches(dependencies.db,patientFrame.subject.name,signal);
      if(found&&found.matches.length===1&&!found.truncated){const match=found.matches[0]!,full=`${match.first} ${match.last}`;patientFrame={...patientFrame,subject:{kind:'named',name:full},text:renderPatientQuestion({section:patientFrame.section,n:3},{kind:'named',name:full},periodOf(patientPeriod(agentInput.text,patientFrame.section,asOf)))};}
      else if(found&&found.matches.length>=1&&(found.matches.length>1||found.truncated)){
        const choices=found.matches.slice(0,5).map(match=>({patientId:match.patientId,label:`${match.first} ${match.last}`}));
        dependencies.trace?.route('closed');dependencies.trace?.followup('first-name-choice');
        emit({type:"sentence",text:alexaIdentityCopy.whichPatient(choices.map(choice=>choice.label),found.truncated||found.matches.length>5),kind:"fact",sources:[]});
        const asking=conversationState.begin(dependencies.actor,input.conversationId,input.appContext.patientId,input.appContext.page,Date.now(),contextKey);
        conversationState.finish(asking,{intent:'clarify',count:1,patients:choices,lastRequest:agentInput.text,...(previous?.selectedPatientId?{selectedPatientId:previous.selectedPatientId}:{})});
        emit({type:"done",patientId:null,patientScope:"preserve",sourceRevision:null,coverage:null,limited:true,status:"needs_input",speechAllowed:true,parts:[{id:"which_patient",goal:input.text,conditions:[],dependsOn:[],status:"needs_input",resultRefs:[],reason:alexaIdentityCopy.whichPatient([],false)}]});
        return;
      }
      else if(found&&found.matches.length===0)patientFrame=patientQuestionFrame(agentInput.text,{...frameOptions,ignoreUnknownWords:true},asOf);
    }
    if(patientFrame?.subject.kind==='named'&&/\s/u.test(patientFrame.subject.name)&&(await resolvePatient(dependencies.db,{name:patientFrame.subject.name},signal,asOf)).status==='absent')patientFrame=patientQuestionFrame(agentInput.text,{...frameOptions,ignoreUnknownWords:true},asOf);
    const wordFrameText=appliedToPatient??patientFrame?.text??(patientFollowup.kind==='rewrite'?patientFollowup.text:null)??agendaFrame??practiceFrame?.text??switchFollowup?.text??null;
    // Wording no frame knows: which closed read it MEANS (semantic-intent.ts). Only a read with nothing else to go on: never a
    // change, never a book question, never what the closed admission already understood. The read itself stays on its gate.
    const semantic=dependencies.semantic===null?null:dependencies.semantic??defaultSemantic();
    const meaning=!wordFrameText&&semantic&&!dependencies.resumeCursor&&!inheritedText&&!knowledgeFollowup&&!selectedListedPatient&&!admittedTools?.length&&!understanding.wantsChange&&!isClinicalKnowledgeQuestion(agentInput.text)
      ?await (async()=>{const intent=process.env['ALEXA_MEANING']==='2'?await intentByClassifier(agentInput.text,semantic.embed):await intentByMeaning(agentInput.text,semantic.embed,semantic.choose,signal);let rendered=intent?renderIntent(intent,agentInput.text,frameOptions,asOf):null;
        // As for the word frames: unknown words are a name only when the patient search agrees ("j'avais mis", "le fasse entrer").
        if(intent&&rendered?.name&&(await resolvePatient(dependencies.db,{name:rendered.name},signal,asOf)).status==='absent')rendered=renderIntent(intent,agentInput.text,{...frameOptions,ignoreUnknownWords:true},asOf);if(intent)dependencies.trace?.code('meaning',`${intent.id}${rendered?'':':no-subject-or-period'}`);return rendered;})()
      :null;
    const frameText=wordFrameText??meaning?.text??null;

    const turnInput=dependencies.resumeCursor?agentInput:selectedListedPatient?{...agentInput,text:reaskForSelectedPatient(previous?.lastRequest)??'Affiche le profil du patient sélectionné.'}:inheritedText?{...agentInput,text:inheritedText}:knowledgeFollowup?{...agentInput,text:knowledgeFollowup}:frameText?{...agentInput,text:frameText}:agentInput;    if(selectedListedPatient)dependencies.trace?.followup('listed-patient');else if(inheritedText)dependencies.trace?.followup('rewritten');else if(knowledgeFollowup)dependencies.trace?.followup('knowledge');else if(appliedToPatient)dependencies.trace?.followup('knowledge-to-patient');else if(patientFollowup.kind!=='none')dependencies.trace?.followup('patient');else if(patientFrame)dependencies.trace?.followup('patient-frame');else if(agendaFrame)dependencies.trace?.followup('agenda-frame');else if(practiceFrame)dependencies.trace?.followup('practice-frame');else if(meaning)dependencies.trace?.followup('meaning-frame');
    // "Revenons à mon patient": the record on screen, even when the last turns read another patient.
    const backToScreen=!!input.appContext.patientId&&namesTheOpenRecord(input.text);
    const reusePatient=!backToScreen&&(continuesPatientReference(turnInput.text,previous)||!!appliedToPatient||patientFollowup.kind!=='none'||patientFrame?.subject.kind==='context'||!!meaning?.contextPatient);
    const scopedInput=selectedListedPatient?{...turnInput,appContext:{...turnInput.appContext,patientId:selectedListedPatient}}:reusePatient&&previous?.selectedPatientId?{...turnInput,appContext:{...turnInput.appContext,patientId:previous.selectedPatientId}}:turnInput;
    const lease=conversationState.begin(dependencies.actor,input.conversationId,input.appContext.patientId,input.appContext.page,Date.now(),contextKey);
    const deterministicAggregate=!dependencies.resumeCursor&&!input.appContext.patientId&&!input.patientName
      ?deterministicAggregateCall(turnInput.text,asOf):null;
    if(deterministicAggregate){
      const result=await agentExecutor(scopedInput,dependencies.db,dependencies.knowledge)(deterministicAggregate,asOf,[],signal,input.text);
      if(result.text&&["ok","empty","partial"].includes(result.status)){
        emit({type:"sentence",text:result.text,kind:"fact",sources:result.evidence});
        conversationState.finish(lease,{intent:deterministicAggregate.name==="query_consultations"?"history":"patient_search",count:1,lastRequest:turnInput.text,...(previous?.selectedPatientId?{selectedPatientId:previous.selectedPatientId}:{})});
        emit({type:"done",patientId:null,patientScope:"preserve",sourceRevision:null,coverage:null,
          limited:!result.complete,status:result.complete?"completed":"partial",speechAllowed:true,
          parts:[{id:"deterministic",goal:input.text,conditions:[],dependsOn:[],status:"answered",resultRefs:[]}]});
        return;
      }
    }
    const result=await runAgentLoop(scopedInput,{actor:dependencies.actor,...(dependencies.agentAsOf?{asOf:dependencies.agentAsOf}:{}),...(dependencies.agentInfer?{infer:dependencies.agentInfer}:{}),...(dependencies.agentObserve?{observeCall:dependencies.agentObserve}:{}),...(dependencies.agentObserveResult?{observeResult:dependencies.agentObserveResult}:{}),...(dependencies.agentObserveData?{observeData:dependencies.agentObserveData}:{}),...(dependencies.resumeCursor?{resumeCursor:dependencies.resumeCursor}:{}),execute:agentExecutor(scopedInput,dependencies.db,dependencies.knowledge),onStage:()=>emit({type:"stage",stage:"analysis"})},signal);
    if(!conversationState.isCurrent(lease)) {emit({type:"error",code:"stale",message:dialogue("fr").stale});return;}
    // The 1B router can fail a book question outright ("capacité non
    // disponible") while approved evidence exists. Fall back to the governed
    // reader + compact synthesis instead of refusing. This runs only when the
    // agent produced no usable part, so normal routing is untouched. A read that ran and failed is
    // not a routing miss: a refused or broken read must be reported, never replaced by book passages.
    const unrouted=!result.readFailed&&!understanding.wantsChange&&(result.status==="failed"||result.parts.every(part=>["unsupported","failed","cancelled"].includes(part.status)));
    if(unrouted&&!dependencies.resumeCursor&&!input.appContext.patientId&&!input.patientName
      &&parsePatientMention(input.text).status==="none"&&!questionConcernsAPerson(input.text)&&!isPracticeManagementQuestion(input.text)&&planKnowledgeQuery(turnInput.text)!==null){
      const found=await readKnowledge(dependencies.knowledge,turnInput.text,signal,undefined,{traceOrigin:"direct"});
      if(found.etat==="ok"&&found.preuves.length>0){
        dependencies.trace?.route('knowledge_fallback');
        emit({type:"stage",stage:"knowledge"});
        const events=await synthesizeKnowledge(found,turnInput.text,"fr",signal,{compact:true});
        for(const event of events)emit(event);
        conversationState.finish(lease,{intent:"knowledge",count:1,lastRequest:turnInput.text,...(previous?.selectedPatientId?{selectedPatientId:previous.selectedPatientId}:{})});
        emit({type:"done",patientId:null,patientScope:"preserve",sourceRevision:null,coverage:null,limited:true,
          status:"partial",speechAllowed:true,porteIdentite:parsePatientMention(input.text).status!=="none",
          parts:[{id:"knowledge_fallback",goal:input.text,conditions:[],dependsOn:[],status:"answered",resultRefs:[]}]});
        return;
      }
    }
    const responses=result.results.filter(r=>r.text),deferredNotices:string[]=[];
    if(!validAlexaSources(result.sources)||result.results.some(r=>!validAlexaSources(r.evidence)||r.links!==undefined&&!validAnswerLinks(r.text,r.links)))throw new Error('AlexaSourceEvidenceInvalid');
    const unresolved=new Set(result.parts.filter(p=>!p.resultRefs.length&&p.reason).map(p=>unresolvedPartSentence(p,result.parts.length,scopedInput.text)));
    // A change that was asked for and not even proposed must not read as done.
    // A sequence that couldn't be split must not lose a goal without saying so.
    if(sequence&&result.parts.length<sequence.goals.length&&result.status!=="needs_input"){const real=sequence.goals.filter(goal=>!/^(?:ne |n['’]|sans |bonjour|bonsoir|merci|s['’]il)/iu.test(goal));for(const lost of real.slice(Math.max(result.parts.length,1)))deferredNotices.push(alexaGoalCopy.notDone(lost));for(const lost of sequence.dropped)deferredNotices.push(alexaGoalCopy.notDone(lost));}
    if(understanding.wantsChange&&!result.proposal&&!["needs_confirmation","needs_input","cancelled"].includes(result.status))emit({type:"sentence",text:alexaGoalCopy.nothingChanged,kind:"fact",sources:[]});
    for(const [index,text] of result.sentences.entries()){
      const response=responses[index]?.text===text?responses[index]:undefined;
      const synthesis=!response&&text.startsWith(agentCopy.fr.synthesis+"\n");
      const kind=response?.presentation==="knowledge"?"knowledge":response?.presentation==="inference"||synthesis||(!response&&!unresolved.has(text)&&result.results.some(r=>r.presentation==="inference"))?"inference":"fact";
      emit({type:"sentence",text,kind,sources:response?response.evidence:!unresolved.has(text)?result.sources:[],...(response?.links?.length?{links:response.links}:{})});
    }
    for(const notice of deferredNotices)emit({type:"sentence",text:notice,kind:"fact",sources:[]});
    if(practiceFrame?.cashOnlyNotice)emit({type:"sentence",text:practiceReadCopy.cashOnly,kind:"fact",sources:[]});
    if(result.proposal)emit({type:"proposal",...result.proposal});
    const nextPlan=dependencies.resumeCursor&&previous?previous:inheritedAgendaText&&previous?.agendaDay?{intent:'agenda' as const,count:previous.count,agendaDay:previous.agendaDay,...(previous.agendaRequestedOnly!==undefined?{agendaRequestedOnly:previous.agendaRequestedOnly}:{})}:planRequest(turnInput.text,previous,asOf);
    // A restated question names its patient exactly; the raw wording may hold a word the parser mistakes for a name.
    const explicitMention=parsePatientMention(patientFrame||switchFollowup?turnInput.text:input.text);
    const exactSearchPatientId=uniqueExactPatientSearchResult(result.results,input.text);
    // A turn that names nobody keeps the working patient for later follow-ups: being
    // kept here grants no read, since each read is re-verified by its own gate. Naming
    // another patient clears it, so an unresolved name never falls back on the previous one.
    const selectedPatientId=result.patientId??exactSearchPatientId??(explicitMention.status==='none'?(previous?.selectedPatientId??input.appContext.patientId??undefined):undefined);
    const reference:WorkingReference={...(previous??{}),...nextPlan,lastRequest:dependencies.resumeCursor?previous?.lastRequest??input.text:turnInput.text};
    const newPatients=listedPatients(result.results);
    if(newPatients)reference.patients=newPatients;else if(selectedListedPatient&&previous?.patients)reference.patients=previous.patients;else if(!inheritedText)delete reference.patients;
    if(selectedPatientId)reference.selectedPatientId=selectedPatientId;else delete reference.selectedPatientId;
    conversationState.finish(lease,reference);
    emit({type:"done",patientId:result.patientId,patientScope:result.patientId?"replace":"preserve",sourceRevision:null,coverage:null,limited:result.status!=="completed",status:result.status,parts:result.parts.map(part=>({...part,goal:shownGoal(part.goal,input.text)})),tokensIn:result.tokensIn,tokensOut:result.tokensOut,speechAllowed:true,porteIdentite:parsePatientMention(input.text).status!=="none"||!(result.results.length>0&&result.results.every(r=>r.presentation==="knowledge")),...(result.navigation?{navigation:result.navigation}:{})});
    return;
  }
  if (signal.aborted) { emit({ type: "error", code: "cancelled", message: dialogue(planRequest(input.text, null).language).stale }); return; }
  const previous=conversationState.read(dependencies.actor,input.conversationId,input.appContext.patientId,input.appContext.page);
  const listed=previous?.patients?resolveListedReference(input.text,previous.patients):null;
  if(listed) {
    const plan={...(previous?.pendingPlan??{intent:"profile" as const,count:1,language:"fr" as const}),patients:previous!.patients!,selectedPatientId:listed};
    const selected={...input,appContext:{...input.appContext,patientId:listed}};
    delete selected.patientName;
    return runAlexaSingle(selected,dependencies,emit,signal,undefined,{plan});
  }
  const questions = splitAlexaQuestions(input.text);
  const wholePlan = planRequest(input.text, previous, dependencies.agentAsOf);
  const mention = parsePatientMention(input.text);
  const lease = conversationState.begin(dependencies.actor, input.conversationId, input.appContext.patientId, input.appContext.page);
  if (["clarify", "knowledge", "proposal"].includes(wholePlan.intent)) {
    const semantic = await planLocalSemantic(input.text, wholePlan,
      conversationState.read(dependencies.actor,input.conversationId,input.appContext.patientId,input.appContext.page), signal).catch(()=>null);
    if (signal.aborted || !conversationState.isCurrent(lease)) {
      emit({ type: "error", code: signal.aborted ? "cancelled" : "stale", message: dialogue(wholePlan.language).stale });
      return;
    }
    // One coherent model-selected public/administrative request precedes
    // lexical clause splitting; tool inputs and permissions stay local.
    if (semantic) {
      let selected=input.appContext.patientId;
      const reference=semantic.plan.patientReference;
      if(reference&&!semantic.patientName) {
        if(reference.kind==="ordinal")selected=previous?.patients?resolveListedReference(reference.value,previous.patients):null;
        else if(reference.kind!=="current") {
          const index=previous?.patients?.findIndex(p=>p.patientId===(previous.selectedPatientId??input.appContext.patientId))??-1;
          selected=index<0?null:previous?.patients?.[index+(reference.kind==="next"?1:-1)]?.patientId??null;
        }
        if(!selected)semantic.plan={...semantic.plan,intent:"clarify",clarification:"patient"};
        else if(previous?.patients)semantic.plan={...semantic.plan,patients:previous.patients,selectedPatientId:selected};
      }
      return runAlexaSingle({...input,appContext:{...input.appContext,patientId:selected},...(semantic.patientName?{patientName:semantic.patientName}:{})}, dependencies, emit, signal, lease, semantic);
    }
    // Delivery: an unclassified question with no patient scope is answered by the
    // LLM (open general admission, all content guards still run) instead of
    // failing on the dormant local semantic planner. Patient-scoped ambiguity
    // still asks for clarification — the local-unavailable dead end is gone.
    if(questions?.length === 1 && wholePlan.intent==="clarify"&&!wholePlan.clarification){
      if (mention.status === "none" && !input.patientName && !requestsPatientScope(input.text))
        return runAlexaSingle(input,dependencies,emit,signal,lease,{plan:{...wholePlan,intent:"general"},openGeneral:true});
      return runAlexaSingle(input,dependencies,emit,signal,lease,{plan:{...wholePlan}});
    }
  }
  // A rejected date applies to the compound agenda scope too. Do not let a
  // later date-less clause silently become a read of today's appointments.
  const invalidCompoundAgenda = wholePlan.intent === "clarify" && agendaSelection(input.text) === null
    && questions?.some(text => planRequest(text, null, dependencies.agentAsOf).intent === "clarify" && agendaSelection(text) === null)
    && questions?.some(text => planRequest(text, null, dependencies.agentAsOf).intent === "agenda")
    && !questions?.some(text => planRequest(text, null, dependencies.agentAsOf).intent === "clock");
  if (questions?.length === 1 || invalidCompoundAgenda || wholePlan.intent === "proposal" || wholePlan.intent === "navigation" || mention.status === "ambiguous") {
    return runAlexaSingle(input, dependencies, emit, signal, lease);
  }
  if (signal.aborted) { emit({ type: "error", code: "cancelled", message: dialogue(wholePlan.language).stale }); return; }
  const copy = questionCopy(wholePlan.language);
  if (!questions) {
    emit({ type: "sentence", text: copy.limit, kind: "fact", sources: [] });
    emit({ type: "done", patientId: null, patientScope: "preserve", sourceRevision: null, coverage: null, limited: true });
    return;
  }

  let selected = input.appContext.patientId;
  let limited = false, replaced = false, failed = false, published = false;
  let completion: Extract<AlexaEvent, { type: "done" }> | undefined;
  for (const [index, text] of questions.entries()) {
    if (signal.aborted || !conversationState.isCurrent(lease)) {
      if (!failed) emit({ type: "error", code: signal.aborted ? "cancelled" : "stale", message: dialogue(wholePlan.language).stale, partial: index > 0 });
      return;
    }
    const plan = planRequest(text, conversationState.read(dependencies.actor, input.conversationId, selected, input.appContext.page), dependencies.agentAsOf);
    const localScope = !["dialogue", "general", "knowledge", "agenda", "receipts", "clarify", "app_help", "clock", "patient_search"].includes(plan.intent);
    const name = input.patientName ?? (mention.status === "named" ? mention.name : undefined);
    emit({ type: "sentence", text: copy.heading(index + 1), kind: "fact", sources: [] });
    const part: TurnInput = { ...input, text, appContext: { ...input.appContext, patientId: selected } };
    delete part.patientName;
    if (localScope && name) part.patientName = name;
    await runAlexaSingle(part, dependencies, event => {
      if (event.type === "done") {
        completion = event;
        limited ||= event.limited;
        if (event.patientScope !== "preserve") { selected = event.patientId; replaced = true; }
      } else {
        if (event.type === "error") { failed = true; emit({ ...event, ...(published ? { partial: true } : {}) }); }
        else { if (event.type === "sentence") published = true; emit(event); }
      }
    }, signal, lease);
    if (failed) return;
    // A rejected identity clears the lease; do not reuse an older dossier.
    if (!conversationState.isCurrent(lease)) break;
  }
  if (completion && !signal.aborted) emit({ ...completion, ...(replaced ? { patientId: selected, patientScope: "replace" as const } : {}), limited });
}

async function runAlexaSingle(input: TurnInput, dependencies: OrchestratorDependencies, emit: (event: AlexaEvent) => void, signal: AbortSignal, sharedLease?: TurnLease, semantic?: SemanticPlan): Promise<void> {
  const { actor, db } = dependencies;
  // Native turns key the working reference on the full app context. Using another
  // key here would silently discard that reference on any turn routed through this path.
  const stateKey = dependencies.native ? dependencies.contextKey ?? JSON.stringify(input.appContext) : "";
  const previous = conversationState.read(actor, input.conversationId, input.appContext.patientId, input.appContext.page, Date.now(), stateKey);
  const plan = semantic?.plan ?? planRequest(input.text, previous, dependencies.agentAsOf);
  const mention = parsePatientMention(input.text);
  const copy = dialogue(plan.language);
  const lease = sharedLease ?? conversationState.begin(actor, input.conversationId, input.appContext.patientId, input.appContext.page, Date.now(), stateKey);
  const active = () => {
    signal.throwIfAborted();
    if (!conversationState.isCurrent(lease)) throw new Error("ScopeChanged");
  };
  const sentence = (text: string) => { active(); emit({ type: "sentence", text, kind: "fact", sources: [] }); };
  let patientId: string | null = null;
  let context: ClinicalContext | null = null;
  let limited = true;
  let terminalStatus: Extract<AlexaEvent, { type: "done" }>["status"];
  let publishedClinical = 0;
  let navigation: AlexaNavigation | undefined;
  let resultReference: import("./request-plan").WorkingReference|undefined;
  const rejectPatientSelection = (text: string) => {
    active();
    conversationState.clear(actor, input.conversationId);
    emit({ type: "sentence", text, kind: "fact", sources: [] });
    emit({ type: "done", patientId: null, patientScope: "replace", sourceRevision: null, coverage: null, limited: true });
  };
  try {
    active();
    if (plan.intent === "dialogue") { sentence(copy[plan.dialogueAct ?? "help"]); limited = false; }
    else if (plan.intent === "clock") {
      const at=new Date(dependencies.agentAsOf??Date.now());
      const asksDate=/\b(?:date|jour)\b/u.test(input.text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase());
      sentence(asksDate
        ?new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Algiers",year:"numeric",month:"2-digit",day:"2-digit"}).format(at)
        :new Intl.DateTimeFormat(plan.language==="fr"?"fr-DZ":"ar-DZ",{timeZone:"Africa/Algiers",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(at)); limited=false;
    }
    else if (plan.intent === "safe_abstention") {
      sentence(agentCopy[plan.language === "ar" ? "ar" : "fr"].unverifiableCurrentFact);
      limited = false;
    }
    else if (plan.intent === "app_help") {
      const key=plan.helpTopic as keyof typeof appHelp;
      sentence(Object.hasOwn(appHelp,key)?appHelp[key]:appHelp.current_section); limited=key==="current_section"||!Object.hasOwn(appHelp,key);
    }
    else if (plan.intent === "general") {
      if (input.patientName || mention.status !== "none" || requestsPatientScope(input.text)) { rejectPatientSelection(copy.clarify); return; }
      emit({ type: "stage", stage: "analysis" });
      const answer = await (dependencies.general ?? inferGeneralAlexa)(input.text, { signal, caller: actor,
        ...(semantic?.publicAdmission ? { publicAdmission: semantic.publicAdmission } : {}),
        ...(semantic?.openGeneral ? { openGeneral: true as const } : {}) });
      active();
      if (answer.ok) {
        sentence(ALEXA_GENERAL_SOURCE[plan.language === "fr" ? "fr" : "ar"]);
        emit({ type: "sentence", text: answer.text, kind: "inference", sources: [] });
        limited = false;
      } else sentence(answer.code === "privacy" ? questionCopy(plan.language).generalRestricted : answer.code === "quota-exhausted" ? questionCopy(plan.language).generalQuotaExhausted : answer.code === "rate-limited" ? questionCopy(plan.language).generalRateLimited : questionCopy(plan.language).generalUnavailable);
    }
    else if (plan.intent === "patient_search") {
      emit({ type: "stage", stage: "context" });
      const follow=/^(?:lesquels|et lesquels|la suite|suite|suivant|شكون|كمل)[?!.؟\s]*$/iu.test(input.text);
      const offset=follow&&previous?.listOffset!==undefined?previous.listOffset:0;
      const result = await readPatientPage(db, plan.patientFilter ?? previous?.patientFilter ?? "all",plan.outputShape==="count"?"count":"list",offset, signal);
      active();
      const searchCopy = semanticCopy[plan.language === "fr" ? "fr" : "ar"];
      if (result.state !== "complete") sentence(result.state==="unsupported"?searchCopy.unsupportedEmail:copy.stale);
      else {
        sentence(searchCopy.count(result.total,plan.patientFilter??"all"));
        for (const [index, patient] of result.patients.entries()) emit({ type: "sentence", text: `${index + 1}. ${patient.label}`, kind: "fact",
          sources: [{ id: patient.id, type: "patient", label: patient.label }] });
        if(result.hasMore)sentence(searchCopy.more);
        resultReference={intent:"patient_search",count:plan.count,patientFilter:plan.patientFilter??previous?.patientFilter??"all",outputShape:plan.outputShape??"list",
          patients:result.patients.map(p=>({patientId:p.id,label:p.label})),listTotal:result.total,listOffset:result.offset+result.patients.length};
        limited = false;
      }
    }
    else if (plan.intent === "clarify") {
      const slotCopy=semanticCopy[plan.language==="fr"?"fr":"ar"];
      sentence(plan.clarification === "agenda-period" ? copy.agendaClarify : plan.clarification === "next-patient-period" ? copy.nextPatientClarify : plan.clarification === "local-unavailable" ? slotCopy.localUnavailable : plan.clarification ? slotCopy[plan.clarification] : copy.clarify);
    }
    else if (plan.intent === "proposal") {
      const result=await prepareActionProposal(input,db,dependencies.knowledge,signal);active();
      if(result.state==="ready") {patientId=result.patientId;terminalStatus="needs_confirmation";limited=false;emit({type:"proposal",...result.proposal});sentence(copy.proposal);}
      else if(result.state==="print"){patientId=result.patientId;navigation={target:"document",patientId:result.patientId,documentId:result.documentId,print:true};terminalStatus="completed";limited=false;sentence(alexaActions.printOpening(result.label));}
      else {terminalStatus=result.state==="unavailable"?"failed":"needs_input";sentence(result.state==="unavailable"?copy.unavailable:result.message??semanticCopy[plan.language==="fr"?"fr":"ar"][result.slot]);}
    }
    else if (plan.intent === "navigation" && plan.navigationTarget !== "patient") {
      if (input.patientName || mention.status !== "none" || requestsPatientScope(input.text)) { rejectPatientSelection(copy.clarify); return; }
      if (!plan.navigationTarget) sentence(copy.clarify);
      else { navigation = { target: plan.navigationTarget }; sentence(copy.opening[plan.navigationTarget]); limited = false; }
    }
    else if (plan.intent === "receipts") {
      if (input.patientName) sentence(copy.clarify);
      else {
        emit({ type: "stage", stage: "context" });
        const receipts = await readDailyReceipts(dependencies.knowledge, signal);
        active();
        const locale = plan.language === "fr" ? "fr-DZ" : "ar-DZ";
        const date = new Intl.DateTimeFormat(locale, { timeZone: "Africa/Algiers", dateStyle: "short" }).format(new Date(`${receipts.day}T12:00:00+01:00`));
        sentence(copy.receipts(date, new Intl.NumberFormat(locale).format(receipts.montant_dzd), receipts.seances, receipts.perimetre));
        limited = false;
      }
    }
    else if (plan.intent === "agenda") {
      const next = requestsNextPatient(input.text);
      const name = input.patientName ?? (mention.status === "named" ? mention.name : undefined);
      if (mention.status === "ambiguous" || (next && name)) { rejectPatientSelection(copy.patient); return; }
      const patientSpecific = !!name || requestsPatientScope(input.text);
      if (!next && patientSpecific) {
        emit({ type: "stage", stage: "identity" });
        const resolution = await resolvePatient(db, name ? { name } : input.appContext.patientId ? { patientId: input.appContext.patientId } : {}, signal);
        active();
        if (resolution.status !== "resolved") { rejectPatientSelection(copy.patient); return; }
        patientId = resolution.patientId;
        if (patientId !== input.appContext.patientId) Object.assign(lease, conversationState.begin(actor, input.conversationId, patientId, input.appContext.page, Date.now(), stateKey));
      }
      emit({ type: "stage", stage: "context" });
      const agenda = next ? await readAgenda(dependencies.knowledge, signal)
        : { suivant: null, journee: await readAgendaDay(dependencies.knowledge, plan.agendaDay!, plan.agendaRequestedOnly === true, signal) };
      active();
      const appointments = next ? (agenda.suivant ? [agenda.suivant] : []) : patientId ? agenda.journee.filter(appointment => appointment.patient_id === patientId) : agenda.journee;
      if (!next) {
        const date = new Intl.DateTimeFormat(plan.language === "fr" ? "fr-DZ" : "ar-DZ", { timeZone: "Africa/Algiers", dateStyle: "short" }).format(new Date(`${plan.agendaDay}T12:00:00+01:00`));
        sentence(copy.agendaPeriod(date, plan.agendaRequestedOnly === true));
      }
      if (next && agenda.suivant?.patient_id) {
        const resolution = await resolvePatient(db, { patientId: agenda.suivant.patient_id }, signal);
        active();
        if (resolution.status === "resolved") { patientId = resolution.patientId; navigation = { target: "patient", patientId }; }
        else { sentence(copy.patient); emit({ type: "done", patientId: null, patientScope: "replace", sourceRevision: null, coverage: null, limited: true }); return; }
      }
      if (!appointments.length) sentence(copy.emptyAgenda);
      for (const appointment of appointments) {
        active();
        const time = new Intl.DateTimeFormat(plan.language === "fr" ? "fr-DZ" : "ar-DZ", { timeZone: "Africa/Algiers", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(appointment.starts_at));
        const name = "first_name" in appointment ? [appointment.first_name, appointment.last_name].filter(Boolean).join(" ") || null : null;
        emit({ type: "sentence", text: next ? (name ? copy.agendaEntry(name, time, appointment.status) : copy.appointment(time, appointment.status as "confirmed" | "arrived" | "in_session" | "completed" | "no_show")) : copy.agendaEntry(name, time, appointment.status), kind: "fact", sources: [{ id: appointment.id, type: "appointment", label: time }] });
      }
      limited = false;
    }
    else if (plan.intent === "knowledge") {
      emit({ type: "stage", stage: "knowledge" });
      const result = await readKnowledge(dependencies.knowledge, plan.knowledgeQuery??input.text, signal, undefined, { traceOrigin: "direct" });
      active();
      const events = await synthesizeKnowledge(result, input.text, plan.language, signal);
      active();
      for (const event of events) { active(); emit(event); }
    } else {
      emit({ type: "stage", stage: "identity" });
      if (mention.status === "ambiguous") {
        rejectPatientSelection(copy.patient);
        return;
      }
      const name = input.patientName ?? (mention.status === "named" ? mention.name : undefined);
      const resolution = await resolvePatient(db, name ? { name } : input.appContext.patientId ? { patientId: input.appContext.patientId } : {}, signal);
      active();
      if(resolution.status==="ambiguous"&&resolution.candidates.length>0) {
        const wording=semanticCopy[plan.language==="fr"?"fr":"ar"];
        sentence(wording.choose);
        for(const [index,candidate] of resolution.candidates.entries())sentence(`${index+1}. ${candidate.label}`);
        conversationState.clear(actor,input.conversationId);
        const pending=conversationState.begin(actor,input.conversationId,null,input.appContext.page,Date.now(),stateKey);
        conversationState.finish(pending,{intent:plan.intent,count:plan.count,patients:resolution.candidates,pendingPlan:{...plan}});
        emit({type:"done",patientId:null,patientScope:"replace",sourceRevision:null,coverage:null,limited:true});return;
      }
      if (resolution.status !== "resolved") {
        rejectPatientSelection(resolution.status==="absent"?semanticCopy[plan.language==="fr"?"fr":"ar"].absent:name?copy.unavailable:copy.patient);
        return;
      }
      patientId = resolution.patientId;
      if (plan.intent === "navigation") {
        sentence(copy.opening.patient);
        conversationState.clear(actor, input.conversationId);
        emit({ type: "done", patientId, patientScope: "replace", sourceRevision: null, coverage: null, limited: false, navigation: { target: "patient", patientId } });
        return;
      }
      // A name resolving to a different dossier gets a new lease and no old cursor.
      if (patientId !== lease.patientId) {
        const replacement = conversationState.begin(actor, input.conversationId, patientId, input.appContext.page, Date.now(), stateKey);
        Object.assign(lease, replacement);
        delete plan.before;
      }
      if (plan.intent === "profile" || plan.intent === "documents") {
        const events = await readPatientRecords(db, patientId, plan.intent, plan.language, signal);
        active();
        const freshEvents=await readPatientRecords(db,patientId,plan.intent,plan.language,signal);active();
        if(JSON.stringify(events)!==JSON.stringify(freshEvents))throw new Error("StaleContext");
        const revalidated = await resolvePatient(db, { patientId }, signal);
        active();
        if (revalidated.status !== "resolved") throw new Error("StaleContext");
        events.forEach(event => emit(event));
        conversationState.finish(lease, { intent: plan.intent, count: plan.count, ...(plan.patients?{patients:plan.patients,selectedPatientId:patientId}:{}) });
        emit({ type: "done", patientId, patientScope: "replace", sourceRevision: null, coverage: null, limited: plan.intent === "documents" });
        return;
      }
      if (plan.intent === "patient_finance") {
        const summary=await readPatientFinance(db,patientId,signal);active();
        const fresh=await readPatientFinance(db,patientId,signal);active();
        if(JSON.stringify(summary)!==JSON.stringify(fresh))throw new Error("StaleContext");
        emit(patientFinanceSentence(summary,plan.language));
        conversationState.finish(lease,{intent:plan.intent,count:10});
        emit({type:"done",patientId,patientScope:"replace",sourceRevision:null,coverage:null,limited:!summary.complete});return;
      }
      emit({ type: "stage", stage: "context" });
      const build = dependencies.build ?? buildClinicalContext;
      context = await executeRead("clinical_context", { patientId, count: plan.count, ...(plan.before ? { before: plan.before } : {}) }, patientId,
        (args, readSignal) => build(db, { patientId: args.patientId }, { count: args.count, ...(args.before ? { before: args.before } : {}), purpose: plan.intent === "longitudinal" ? "longitudinal" : plan.intent === "preparation" ? "preparation" : plan.intent === "history" ? "history" : "summary" }, readSignal), signal);
      active();
      const fresh = async () => {
        active();
        const latest = await build(db, { patientId: patientId! }, { count: 1 }, signal);
        active();
        if (latest.sourceRevision !== context!.sourceRevision) throw new Error("StaleContext");
      };
      const publishedSentences = new Set<string>();

      let output = localResponse(context, plan, resolution.identityTokens);
      const structuredSummary = plan.intent === "summary" || plan.intent === "preparation";
      if (structuredSummary) {
        const sources = contextSources(context);
        if (context.currentConsultation) sources.push({ id: context.currentConsultation.id, type: "consultation", label: copy.currentConsultation });
        const items = [...buildStructuredSummaryNarrative(context, resolution.identityTokens, plan.language), ...buildConsultationNoteDetails(context, resolution.identityTokens, plan.language)];
        output = items.map(item => ({
          type: "sentence", text: item.texte, kind: "fact", sources: item.sources.flatMap(ref => sources.filter(source => source.id === ref.id)),
        }));
      }
      if (plan.includeKnowledge) {
        emit({ type: "stage", stage: "knowledge" });
        const knowledge = await readKnowledge(dependencies.knowledge, input.text, signal, undefined, { traceOrigin: "patient_context" });
        active();
        output.push(...knowledgeResponseEvents(knowledge, plan.language, true, resolution.identityTokens, input.text));
        limited ||= knowledge.etat !== "ok";
      }
      emit({ type: "stage", stage: "validation" });
      await fresh();
      for (const event of output) {
        active();
        const key=JSON.stringify([event.text,event.kind,event.sources]);
        if(publishedSentences.has(key))continue;
        if (event.text) { publishedSentences.add(key);emit(event); if (event.kind !== "knowledge" && event.sources.length) publishedClinical++; }
      }
      const last = context.consultations.at(-1);
      const cursor = context.coverage.next ?? (last ? { startedAt: last.startedAt, id: last.id } : plan.before);
      conversationState.finish(lease, { intent: plan.intent, count: plan.count, ...(plan.patients?{patients:plan.patients,selectedPatientId:patientId}:{}), ...(cursor ? { cursor } : {}), ...(plan.before ? { selectionBefore: plan.before } : {}), ...(plan.operation ? { operation: plan.operation } : {}), ...(plan.focus ? { focus: plan.focus } : {}) });
    }
    active();
    // A courtesy, the time or an abstention says nothing about the working subject.
    const neutralTurn = dependencies.native && ["dialogue", "clock", "safe_abstention"].includes(plan.intent);
    if (neutralTurn && previous) conversationState.finish(lease, previous);
    else if (context === null) conversationState.finish(lease, resultReference??{ intent: plan.intent, count: plan.count,
      ...(previous?.patients && !input.patientName && mention.status==="none" ? {patients:previous.patients,...(previous.patientFilter?{patientFilter:previous.patientFilter}:{}),...(previous.listOffset!==undefined?{listOffset:previous.listOffset}:{}),...(previous.listTotal!==undefined?{listTotal:previous.listTotal}:{}),...(previous.pendingPlan?{pendingPlan:previous.pendingPlan}:{}),...(previous.selectedPatientId?{selectedPatientId:previous.selectedPatientId}:{})}:{}),
      ...(requestsNextPatient(input.text) && patientId ? { selectedPatientId: patientId } : {}),
      ...(plan.agendaDay ? { agendaDay: plan.agendaDay, agendaRequestedOnly: plan.agendaRequestedOnly } : {}) });
    // No patient used by a global answer does not mean the working dossier was
    // rejected. Explicit identity failures and next-patient reads replace scope.
    const patientScope = plan.intent === "dialogue" || (context === null && patientId === null && !input.patientName && !requestsNextPatient(input.text)) ? "preserve" : "replace";
    emit({ type: "done", patientId, patientScope, sourceRevision: context?.sourceRevision ?? null, coverage: context?.coverage ?? null, limited, ...(terminalStatus ? { status: terminalStatus } : {}), ...(navigation ? { navigation } : {}) });
  } catch (error) {
    const stale = error instanceof Error && ["ScopeChanged", "StaleContext"].includes(error.message);
    const partial = publishedClinical > 0;
    emit({ type: "error", code: signal.aborted ? "cancelled" : stale ? "stale" : "unavailable",
      message: stale ? copy.stale : partial ? copy.partialInterrupted : plan.intent === "receipts" ? copy.receiptsUnavailable : copy.unavailable, ...(partial ? { partial: true } : {}) });
  }
}

