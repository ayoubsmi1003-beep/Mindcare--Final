import { z } from "zod";
import type { DbPort, RpcArgs } from "@/services/db/port";
import { AgentReadError, agentSchemas } from "@/shared/alexa/agent";

// Typed access to the audited gates. No sentence reading here: v1 and v2 both use it.
export const count = z.number().int().nonnegative().safe();
export const patientRow = z.object({id:z.uuid(),first_name:z.string().max(200),last_name:z.string().max(200),missing:z.array(z.enum(["phone","identity_card","birth_date","sex"])),completed_consultations:count.nullable(),outstanding_balance:count.nullable()}).strict();
export const patientResult = z.object({total:count,rows:z.array(patientRow).max(20),metrics:z.record(z.string(),count),unknownAge:count,revision:z.string().regex(/^[a-f0-9]{32}$/),asOf:z.string(),conditions:z.array(agentSchemas.declare_request.shape.parts.element.shape.conditions.element),complete:z.literal(true),offset:count,appliedSpec:z.record(z.string(),z.unknown()).optional()}).strict();
export const recordRow = z.object({id:z.uuid(),patientId:z.uuid().nullable(),label:z.string().max(500),at:z.string().nullable(),status:z.string().max(50),amount:count.nullable()}).strict();
export const phoneCandidates = z.array(z.object({patientId:z.uuid(),libelle:z.string().trim().min(1).max(320)}).strict()).max(10);
export const recordResult = z.object({total:count,rows:z.array(recordRow).max(20),totals:z.record(z.string(),count),complete:z.literal(true),offset:count}).strict();
export const actionChargeRow=z.object({id:z.uuid(),intitule:z.string().trim().min(2).max(160),categorie:z.enum(["local","personnel","outils","assurance","autre"]),montant:z.number().int().positive(),type:z.enum(["recurrente","ponctuelle"]),frequence:z.enum(["mensuelle","trimestrielle","annuelle"]).nullable(),date_charge:z.iso.date(),date_prochaine_echeance:z.iso.date().nullable(),updated_at:z.iso.datetime({offset:true})}).strict();
export const actionCharges=z.object({lignes:z.array(actionChargeRow),total_recurrent_mensuel:count,total_ponctuel_periode:count}).passthrough();

export function gateReader(db:Pick<DbPort,"rpc">) {
 async function rpc(name:string,args:RpcArgs,signal:AbortSignal,allowEmpty=false,rows=false):Promise<unknown>{
  signal.throwIfAborted(); let result=await db.rpc<unknown>(name,args); signal.throwIfAborted();
  if(!result.ok&&["40001","40P01","08006","08003"].includes(result.error.technical??"")&&!signal.aborted){result=await db.rpc<unknown>(name,args);signal.throwIfAborted();}
  if(!result.ok)throw new AgentReadError(result.error.technical==="42501"?"permission":result.error.technical==="57014"?"timeout":result.error.technical==="40001"?"changed":"database");
  if(rows)return result.data;
  if(allowEmpty&&result.data.length===0)return null;
  if(result.data.length!==1)throw new AgentReadError("malformed");
  return result.data[0];
 }
 async function readPatientNames(patientIds:readonly string[],asOf:string,signal:AbortSignal):Promise<{names:Map<string,string>;complete:boolean}>{
  const ids=[...new Set(patientIds)];if(!ids.length)return {names:new Map(),complete:true};
  // The gate reads at most twenty patients per call; a longer list is read page by page, never sent whole.
  const names=new Map<string,string>();let complete=true;
  for(let offset=0;offset<ids.length;offset+=20){
   const chunk=ids.slice(offset,offset+20);
   const spec={mode:'list',population:'all',patientIds:chunk,sort:'name',limit:chunk.length,offset:0};
   const value=patientResult.parse(await rpc('search_patients',{p_spec:JSON.stringify(spec),p_as_of:asOf},signal));
   if(value.rows.some(row=>!chunk.includes(row.id))||new Set(value.rows.map(row=>row.id)).size!==value.rows.length)throw new AgentReadError('malformed');
   for(const row of value.rows)if(row.first_name.trim()&&row.last_name.trim())names.set(row.id,`${row.first_name.trim()} ${row.last_name.trim()}`);
   complete&&=value.total===chunk.length&&value.rows.length===chunk.length;
  }
  return {names,complete:complete&&names.size===ids.length};
 }
 return {rpc,readPatientNames};
}
