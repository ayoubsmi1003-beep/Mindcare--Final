import {beforeEach,expect,it,vi} from "vitest";
import type {EtatConversationPublique} from "@/services/conversation";
import type {AlexaTurnResult,envoyerTourAlexa} from "@/services/alexa-turn";
import { alexa } from "@/i18n/alexa";

const boundary=vi.hoisted(()=>({
 ensure:vi.fn(),
 turn:vi.fn(),
 adopt:vi.fn(),
 clear:vi.fn(),
 propose:vi.fn(),
 confirm:vi.fn(),
 reject:vi.fn(),
 execute:vi.fn(),
 voix:Object.create(null) as {tour?:((t:{id:string;texte:string})=>void)|undefined;proposer?:((p:unknown,texte:string,patientId:string|null,signal:AbortSignal)=>Promise<{texte:string;lue:()=>void}|void>)|undefined;decider?:((d:"oui"|"non")=>Promise<string|null>)|undefined},
}));

vi.mock("@/services/alexa-turn",()=>({
 ensureAlexaConversation:boundary.ensure,
 envoyerTourAlexa:boundary.turn,
 adoptAlexaConversation:boundary.adopt,
 clearAlexaConversation:boundary.clear,
 AlexaTurnError:class extends Error{partial=false;},
}));
vi.mock("@/services/alexa-local",()=>({
 abonnerPropositionVoixLocale:(h:typeof boundary.voix.proposer)=>{boundary.voix.proposer=h;return ()=>{};},
 abonnerDecisionCarteVoix:(h:typeof boundary.voix.decider)=>{boundary.voix.decider=h;return ()=>{};},
 abonnerTourVoixLocale:(h:(t:{id:string;texte:string})=>void)=>{boundary.voix.tour=h;return ()=>{};},
 arreterVoixLocale:()=>{},
}));
vi.mock("@/services/db",()=>({db:()=>({rpc:async()=>({ok:true,data:"b1000000-0000-4000-8000-000000000001"})})}));
vi.mock("@/services/alexa-proposal",()=>({alexaProposalLabels:async()=>new Map()}));
vi.mock("@/services/jarvis-ecritures",()=>({
 capaciteEcriture:()=>({
  preparer:async(args:unknown)=>({ok:true,data:{args,titre:"Action prête",champs:[]}}),
  critique:false,
 }),
}));
vi.mock("@/services/jarvis-tools",async original=>({
 ...await original<typeof import("@/services/jarvis-tools")>(),
 proposerAction:boundary.propose,
 confirmerAction:boundary.confirm,
 refuserAction:boundary.reject,
}));
vi.mock("@/services/jarvis-execution",()=>({executerEcritureConfirmee:boundary.execute}));

type Callbacks=NonNullable<Parameters<typeof envoyerTourAlexa>[2]>;
const PATIENT_ID="22222222-2222-4222-8222-222222222222";
const ACTION_ID="c1000000-0000-4000-8000-000000000001";
const APPOINTMENT_ID="a1000000-0000-4000-8000-000000000001";
const completed=(proposal:NonNullable<AlexaTurnResult["proposal"]>):AlexaTurnResult=>({
 texte:"Je m’en occupe.",
 sources:[],
 patientId:PATIENT_ID,
 limited:false,
 persiste:true,
 status:"needs_confirmation",
 proposal,
});
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
beforeEach(()=>{
 vi.resetModules();
 vi.clearAllMocks();
 boundary.ensure.mockResolvedValue("b1000000-0000-4000-8000-000000000001");
 boundary.turn.mockReset();
 boundary.propose.mockResolvedValue({ok:true,data:ACTION_ID});
 boundary.confirm.mockResolvedValue({ok:true,data:"2026-10-27T12:00:00.000Z"});
 boundary.execute.mockResolvedValue({ok:true,issue:"ok",affecteId:APPOINTMENT_ID,dureeMs:12,tentatives:0});
});
async function setup(){
 const api=await import("@/services/conversation");
 let state:EtatConversationPublique|undefined;
 const stop=api.abonnerConversation(value=>{state=value;});
 return {api,get state(){return state;},stop};
}
function heldTurn(result:AlexaTurnResult){
 let finish!:(value:AlexaTurnResult)=>void;
 boundary.turn.mockImplementation((_text:string,_signal:AbortSignal,_callbacks:Callbacks)=>new Promise<AlexaTurnResult>(resolve=>{finish=resolve;}));
 return {finish:()=>finish(result)};
}

it("n'exécute un rendez-vous demandé qu'après la confirmation de la carte (T2.9)",async()=>{
 const held=heldTurn(completed({
  tool:"create_appointment",
  args:{patientId:PATIENT_ID,startsAt:"2026-10-28T10:30:00+01:00",durationMinutes:45},
  actionId:ACTION_ID,
 }));
 const h=await setup();
 try{
  const sending=h.api.envoyer("Planifie un rendez-vous pour Ayoub Salmi demain à 10 h 30.");
  await flush();
  held.finish();
  await sending;
  expect(boundary.confirm).not.toHaveBeenCalled();
  expect(boundary.execute).not.toHaveBeenCalled();
  expect(h.state?.carteEcriture).toMatchObject({actionId:ACTION_ID,outil:"create_appointment"});
  await Promise.all([h.api.accepterCarte(),h.api.accepterCarte()]);
  expect(boundary.confirm).toHaveBeenCalledTimes(1);
  expect(boundary.confirm).toHaveBeenCalledWith(ACTION_ID);
  expect(boundary.execute).toHaveBeenCalledWith(expect.objectContaining({actionId:ACTION_ID,outil:"create_appointment"}));
  expect(boundary.confirm.mock.invocationCallOrder[0]).toBeLessThan(boundary.execute.mock.invocationCallOrder[0]!);
  expect(h.state?.carteEcriture).toBeNull();
  expect(h.state?.tours.at(-1)?.role).toBe("jarvis");
 }finally{h.stop();}
});

it("garde la modification médicamenteuse en attente de confirmation clinique",async()=>{
 const held=heldTurn(completed({
  tool:"update_treatment",
  args:{patientId:PATIENT_ID,treatmentId:"d1000000-0000-4000-8000-000000000001",expectedVersion:2,changes:"{\"dose\":\"50 mg\"}"},
  actionId:ACTION_ID,
 }));
 const h=await setup();
 try{
  const sending=h.api.envoyer("Pour Ayoub Salmi, passe la dose de sertraline à 50 mg.");
  await flush();
  held.finish();
  await sending;
  expect(boundary.confirm).not.toHaveBeenCalled();
  expect(boundary.execute).not.toHaveBeenCalled();
  expect(h.state?.carteEcriture).toMatchObject({actionId:ACTION_ID,outil:"update_treatment"});
  await h.api.accepterCarte();
  expect(boundary.confirm).toHaveBeenCalledWith(ACTION_ID);
  expect(boundary.execute).toHaveBeenCalledWith(expect.objectContaining({actionId:ACTION_ID,outil:"update_treatment"}));
  expect(boundary.confirm.mock.invocationCallOrder[0]).toBeLessThan(boundary.execute.mock.invocationCallOrder[0]!);
  expect(h.state?.carteEcriture).toBeNull();
  expect(h.state?.tours.at(-1)?.role).toBe("jarvis");
 }finally{h.stop();}
});

const rdv={tool:"create_appointment",args:{patientId:PATIENT_ID,startsAt:"2026-10-28T10:30:00+01:00",durationMinutes:45},actionId:ACTION_ID} as const;
const traitement={tool:"update_treatment",args:{patientId:PATIENT_ID,treatmentId:"d1000000-0000-4000-8000-000000000001",expectedVersion:2,changes:"{\"dose\":\"50 mg\"}"},actionId:ACTION_ID} as const;
async function carteDite(proposition:typeof rdv|typeof traitement){
 const h=await setup();
 const annonce=await boundary.voix.proposer!(proposition,"Cale une séance d’essai.",PATIENT_ID,new AbortController().signal);
 if(annonce)annonce.lue();
 return {h,annonce:annonce?annonce.texte:undefined};
}

it("lit la carte à voix haute ; sans carte, « oui » reste une phrase ordinaire",async()=>{
 const h=await setup();
 try{
  expect(await boundary.voix.decider!("oui")).toBeNull();
  const annonce=await boundary.voix.proposer!(rdv,"Cale une séance d’essai.",PATIENT_ID,new AbortController().signal);
  expect(annonce).toMatchObject({texte:`Action prête. ${alexa.carteQuestion}`});
  // Carte pas encore entendue (lecture coupée ou en échec) : « oui » ne confirme rien.
  expect(await boundary.voix.decider!("oui")).toBe(alexa.carteConfirmerEcran);
  expect(boundary.confirm).not.toHaveBeenCalled();
 }finally{h.stop();}
});

it("« oui » dit sur la carte confirme puis exécute, une seule fois",async()=>{
 const {h}=await carteDite(rdv);
 try{
  expect(await boundary.voix.decider!("oui")).toContain("Action prête");
  expect(boundary.confirm).toHaveBeenCalledWith(ACTION_ID);
  expect(boundary.confirm.mock.invocationCallOrder[0]).toBeLessThan(boundary.execute.mock.invocationCallOrder[0]!);
  expect(await boundary.voix.decider!("oui")).toBeNull();
  expect(boundary.execute).toHaveBeenCalledTimes(1);
 }finally{h.stop();}
});

it("un « oui » dit après une autre demande ne confirme plus la carte",async()=>{
 const {h}=await carteDite(rdv);
 try{
  boundary.voix.tour!({id:"e1000000-0000-4000-8000-000000000001",texte:"Autre question d’essai."});
  expect(await boundary.voix.decider!("oui")).toBe(alexa.carteConfirmerEcran);
  expect(boundary.confirm).not.toHaveBeenCalled();
 }finally{h.stop();}
});

it("un « oui » ne confirme pas la carte lue pour un autre patient",async()=>{
 const {h}=await carteDite(rdv);
 try{
  h.api.definirContextePatient({id:"33333333-3333-4333-8333-333333333333",nom:"Essai Fictif",numero:"X-1",etablieA:Date.now()});
  expect(await boundary.voix.decider!("oui")).toBe(alexa.carteConfirmerEcran);
  expect(boundary.confirm).not.toHaveBeenCalled();
 }finally{h.api.definirContextePatient(null);h.stop();}
});

it("« non » dit pendant que la confirmation part ne prétend pas annuler",async()=>{
 const {h}=await carteDite(rdv);
 let finir!:()=>void;
 boundary.confirm.mockImplementation(()=>new Promise(resolve=>{finir=()=>resolve({ok:true,data:"2026-10-27T12:00:00.000Z"});}));
 try{
  const confirmation=h.api.accepterCarte();
  expect(await boundary.voix.decider!("non")).toBe(alexa.carteConfirmerEcran);
  expect(boundary.reject).not.toHaveBeenCalled();
  finir(); await confirmation;
  expect(boundary.execute).toHaveBeenCalledTimes(1);
 }finally{h.stop();}
});

it("« non » refuse sans rien exécuter",async()=>{
 const {h}=await carteDite(rdv);
 try{
  expect(await boundary.voix.decider!("non")).toBe(alexa.carteAnnulee);
  expect(boundary.reject).toHaveBeenCalledWith(ACTION_ID);
  expect(boundary.confirm).not.toHaveBeenCalled();
  expect(boundary.execute).not.toHaveBeenCalled();
 }finally{h.stop();}
});

it("une modification de traitement ne se confirme pas à la voix",async()=>{
 const {h,annonce}=await carteDite(traitement);
 try{
  expect(annonce).toContain(alexa.carteConfirmerEcran);
  expect(await boundary.voix.decider!("oui")).toBe(alexa.carteConfirmerEcran);
  expect(boundary.confirm).not.toHaveBeenCalled();
  expect(h.state?.carteEcriture).toMatchObject({actionId:ACTION_ID});
 }finally{h.stop();}
});

it("un « oui » dit plus de deux minutes après la carte ne confirme rien",async()=>{
 const {h}=await carteDite(rdv);
 try{
  vi.spyOn(Date,"now").mockReturnValue(Date.now()+121_000);
  expect(await boundary.voix.decider!("oui")).toBe(alexa.carteConfirmerEcran);
  expect(boundary.confirm).not.toHaveBeenCalled();
 }finally{vi.restoreAllMocks();h.stop();}
});
