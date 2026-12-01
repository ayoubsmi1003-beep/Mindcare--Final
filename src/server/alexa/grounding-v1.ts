import { z } from "zod";
import { parsePatientMention } from "./patient-mention";

// v1 only: checks that read the raw sentence. The v2 engine must not import this file.
export function foldActionText(value:string):string{return value.normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase("fr").replace(/\s+/gu," ").trim();}
export function exactNamedPatientSearch(requestText:string,spec:{mode:string;query?:string|undefined;population?:string|undefined}):boolean {
 const mention=parsePatientMention(requestText);
 if(spec.mode!=='list'||spec.population!=='all'||mention.status!=='named'||!spec.query)return false;
 const direct=/^\s*(?:alexa[, :]+)?(?:cherche|recherche|trouve|retrouve)\s+(?:plut[oô]t\s+)?(?:(?:le|la)\s+)?(?:(?:patient|patiente)\s+)?[\p{L}][\p{L}\p{M}'’-]*(?:\s+[\p{L}][\p{L}\p{M}'’-]*){1,2}(?:\s+par\s+son\s+nom\s+complet)?\s*[.!?]*\s*$/iu.test(requestText);
 return direct&&foldActionText(spec.query)===foldActionText(mention.name);
}
export function requestedChargeAmount(text:string):number|undefined{
 const match=/\b(\d[\d \u00a0\u202f.,]*\d|\d+)\s*(?:dzd|dinars?|da)\b/u.exec(foldActionText(text));
 if(!match)return undefined;
 const token=match[1]!.replace(/[ \u00a0\u202f]/gu,"");
 if(/[.,]/u.test(token)&&! /^\d{1,3}(?:[.,]\d{3})+$/u.test(token))return undefined;
 const amount=Number(token.replace(/[.,]/gu,""));
 return Number.isSafeInteger(amount)&&amount>0?amount:undefined;
}
export function requestedChargeDate(text:string):string|undefined{
 const match=/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{4})\b/u.exec(foldActionText(text));
 if(!match)return undefined;
 const raw=match[1]!;
 const iso=/^\d{4}-/u.test(raw)?raw:(()=>{const [day,month,year]=raw.split(/[/.]/u);return String(year)+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");})();
 return z.iso.date().safeParse(iso).success?iso:undefined;
}
export function requestedChargeCategory(text:string):"local"|"personnel"|"outils"|"assurance"|"autre"|undefined{
 const match=/\bcategorie\s+(?:est\s+)?(local|locaux|personnel|outils|materiel|equipement|assurance|autre)\b/u.exec(foldActionText(text));
 if(!match)return undefined;
 return match[1]==="locaux"?"local":match[1]==="materiel"||match[1]==="equipement"?"outils":match[1] as "local"|"personnel"|"outils"|"assurance"|"autre";
}
export function requestedChargeType(text:string):"recurrente"|"ponctuelle"|undefined{
 const plain=foldActionText(text);
 if(/\bponctuell\w*\b/u.test(plain))return "ponctuelle";
 if(/\brecurrent\w*\b/u.test(plain))return "recurrente";
 return undefined;
}
export function requestedChargeFrequency(text:string):"mensuelle"|"trimestrielle"|"annuelle"|undefined{
 const plain=foldActionText(text);
 if(/\bmensuell\w*\b|\bchaque mois\b/u.test(plain))return "mensuelle";
 if(/\btrimestriell\w*\b|\bchaque trimestre\b/u.test(plain))return "trimestrielle";
 if(/\bannuell\w*\b|\bchaque annee\b/u.test(plain))return "annuelle";
 return undefined;
}
export function containsLiteralActionValue(text:string,value:string):boolean{return foldActionText(text).includes(foldActionText(value));}
export function requestedAgendaPageSize(text:string):number|undefined {
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase(),match=/\b(?:les?\s+)?(\d{1,2}|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+premier(?:s|es)?\b/u.exec(plain);
 if(!match)return;
 const word=match[1]!,limit=/^\d+$/u.test(word)?Number(word):({un:1,une:1,deux:2,trois:3,quatre:4,cinq:5,six:6,sept:7,huit:8,neuf:9,dix:10} as const)[word as 'un'|'une'|'deux'|'trois'|'quatre'|'cinq'|'six'|'sept'|'huit'|'neuf'|'dix'];
 return typeof limit==='number'&&limit>=1&&limit<=20?limit:undefined;
}
export function requestsDocumentOpen(text:string):boolean {
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
 const document=/\b(?:documents?|ordonn?ances?|certificats?|justifications?|justificatifs?|suivi medical)\b/u.test(plain);
 if(!document)return false;
 const directOpen=/\b(?:ouvre|ouvrir|affiche|afficher|montre|montrer|consulte|consulter|visualise|visualiser|creer|cree|redige|rediger)\b/u.test(plain);
 const patientLinked=parsePatientMention(text).status==='named'||/\b(?:pour|de|du|concernant)\s+[\p{L}]/u.test(plain);
 const namedWorkspace=patientLinked&&!/\b(?:liste|cherche|recherche|trouve|combien|nombre|quel(?:le)?s?|est-ce|y a-t-il)\b/u.test(plain);
 return directOpen||namedWorkspace;
}
export function requestsCurrentDocument(text:string):boolean {
 const plain=text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
 return /\b(?:document|ordonnance|certificat|justificatif)\b/u.test(plain)&&/\b(?:actuellement|en ce moment|ouvert)\b/u.test(plain);
}
