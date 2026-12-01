// Fast first words: a per-workspace cache of checked answers to the questions visitors ask most often. A repeat of
// a cached question is answered at once, skipping retrieval, answer generation and answer checking, so the voice
// layer can start speaking almost immediately. The turn is otherwise handled exactly like a generated answer: the
// reply Message, turn trace, turn record and qualification run as normal.
//
// What may be stored: only a final reply that was grounded in approved knowledge (answerStatus 'answered'), with no
// handoff, booking, request form or human request, no contact details, and that did not depend on anything the
// conversation had built up (an open request form, a pending question, a Conversation Web route part-way through,
// recorded visitor facts, an earlier topic or a reference to earlier messages). A hit is served only under the same
// conditions.
//
// Staleness: every entry is keyed by the workspace, the channel, the normalised question, a digest of the answer
// context (assistant profile, platform guardrails, behaviour, model) and an evidence fingerprint (the approved
// knowledge sources with their approval and update times, and the published BD configuration version). Knowledge or
// publication changes alter the fingerprint, so an old entry can never be found, and the change hooks also purge the
// workspace's entries. An entry also expires after ANSWER_CACHE_TTL_MS.
//
// Privacy: entries hold approved-knowledge wording only. The visitor's question is never written: the file name and
// the question field are one-way hashes. Files live under STORAGE_PATH/answer-cache/<workspaceId>/ and are removed
// when the tenant is purged.
//
// This module must not import server/runtime/store.ts (see tests/guardrails.mjs).
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {allRows} from './daily-maintenance.ts';
import {activeSources} from './website-workflow.ts';
import {plainConversationText} from './conversation.ts';

export const ANSWER_CACHE_VERSION='1';
export const ANSWER_CACHE_CAP=500;
export const ANSWER_CACHE_TTL_MS=7*24*60*60*1000;
export const SPOKEN_ANSWER_LIMIT=20;
const ENTRY=/^([a-f0-9]{64})\.json$/;
const WORKSPACE=/^[A-Za-z0-9_-]{1,100}$/;
const HASH=/^[a-f0-9]{64}$/;
const MAX_BYTES=256*1024;

export type AnswerStore={read(workspaceId:string,name:string):Promise<Buffer|null>,write(workspaceId:string,name:string,bytes:Buffer):Promise<void>,remove(workspaceId:string,name?:string):Promise<void>,list(workspaceId:string):Promise<string[]>};
export type AnswerEntry={version:string,workspace_id:string,question:string,channel:'text'|'voice',evidence:string,stored_at:string,expires_at:string,answer:string,reply_mode:string,domain:string,sources:string[],knowledge_used:{sourceId:string,title:string,excerpt:string}[],handoff_source_id:string,handoff_scope_key:string,next_question:string};

const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const checkWorkspace=(workspaceId:string)=>{if(!WORKSPACE.test(workspaceId))throw Error('Invalid answer cache workspace.');return workspaceId;};
const checkName=(name:string)=>{if(!ENTRY.test(name))throw Error('Invalid answer cache file.');return name;};
const usableWorkspace=(workspaceId:any)=>typeof workspaceId==='string'&&WORKSPACE.test(workspaceId);

// Lower case, punctuation and whitespace collapsed to single spaces. "What do you do?" and "what do you do" match.
export function normaliseQuestion(text:any){
 return String(text||'').normalize('NFKC').toLowerCase().replace(/['’`]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ').slice(0,600);
}

// The question as stored anywhere: a one-way hash scoped to the workspace.
export function questionDigest(workspaceId:string,normalised:string){return sha(['answer-question',ANSWER_CACHE_VERSION,String(workspaceId),String(normalised)]);}

// Approved knowledge sources with their approval and update times, and the published BD configuration (which also
// carries the published Conversation Web). Any approval, withdrawal, archive, restore, delete, edit or publication
// changes it.
export function evidenceFingerprint(sources:any[],published:any){
 const rows=(sources||[]).map((source:any)=>[String(source?.id||''),String(source?.approved_at||''),String(source?.updated_date||''),String(source?.replaces_source_id||'')]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 return sha(['answer-evidence',ANSWER_CACHE_VERSION,rows,published?[String(published.id||''),Number(published.version)||0,String(published.updated_date||'')]:null]);
}

// Reads what the evidence fingerprint covers. Two reads, issued together.
export async function readEvidence(service:any,workspaceId:string){
 const [rows,published]=await Promise.all([
  allRows(service.entities.KnowledgeSource,{workspace_id:workspaceId}),
  Promise.resolve(service.entities.BDConfigVersion.filter({workspace_id:workspaceId,status:'published'},'-version',1)).then((result:any)=>(Array.isArray(result)?result:result?.items||[])[0]||null),
 ]);
 const sources=activeSources(rows.filter((row:any)=>row.workspace_id===workspaceId));
 return {sources,published,fingerprint:evidenceFingerprint(sources,published)};
}

// Everything else that shapes the wording of an answer for this workspace and channel.
export function contextDigest(context:any){return sha(['answer-context',ANSWER_CACHE_VERSION,context]);}

export function answerCacheKey(workspaceId:string,channel:string,normalised:string,context:string,evidence:string){
 return sha(['answer-key',ANSWER_CACHE_VERSION,String(workspaceId),channel==='voice'?'voice':'text',String(normalised),String(context),String(evidence)]);
}

const EMAIL=/[^\s@]+@[^\s@]+\.[^\s@]+/;
const URL_TEXT=/\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:co\.uk|com|org|net|uk|io)\b/i;
const PHONE=/\+?\d[\d\s().-]{6,}\d/g;
// Contact details in a reply (an email address, a web address or a telephone number of nine digits or more) keep
// it out of the cache. Opening hours and prices are not telephone numbers.
export function hasContactDetails(text:any){
 const value=String(text||'');
 return EMAIL.test(value)||URL_TEXT.test(value)||[...value.matchAll(PHONE)].some(match=>match[0].replace(/\D/g,'').length>=9);
}

// Files under STORAGE_PATH/answer-cache/<workspaceId>/<key>.json, written through a temporary file.
export function answerCacheRoot(){return path.resolve(process.env.STORAGE_PATH||'var/uploads','answer-cache');}
export function fileAnswerStore(root:()=>string=answerCacheRoot):AnswerStore{
 const dir=(workspaceId:string)=>path.join(root(),checkWorkspace(workspaceId));
 return {
  async read(workspaceId,name){try{return await readFile(path.join(dir(workspaceId),checkName(name)));}catch(error:any){if(error?.code==='ENOENT')return null;throw error;}},
  async write(workspaceId,name,bytes){const folder=dir(workspaceId),target=path.join(folder,checkName(name)),temporary=target+'.'+process.pid+'.'+Date.now()+'.tmp';await mkdir(folder,{recursive:true});await writeFile(temporary,bytes);await rename(temporary,target);},
  async remove(workspaceId,name){if(name===undefined){await rm(dir(workspaceId),{recursive:true,force:true});return;}await unlink(path.join(dir(workspaceId),checkName(name))).catch((error:any)=>{if(error?.code!=='ENOENT')throw error;});},
  async list(workspaceId){try{return (await readdir(dir(workspaceId))).filter(name=>ENTRY.test(name));}catch(error:any){if(error?.code==='ENOENT')return [];throw error;}},
 };
}

// In-memory store with the same contract, for tests and tools.
export function memoryAnswerStore():AnswerStore&{folders:Map<string,Map<string,Buffer>>}{
 const folders=new Map<string,Map<string,Buffer>>();
 const folder=(workspaceId:string)=>{checkWorkspace(workspaceId);if(!folders.has(workspaceId))folders.set(workspaceId,new Map());return folders.get(workspaceId)!;};
 return {folders,
  async read(workspaceId,name){return folders.get(checkWorkspace(workspaceId))?.get(checkName(name))||null;},
  async write(workspaceId,name,bytes){folder(workspaceId).set(checkName(name),Buffer.from(bytes));},
  async remove(workspaceId,name){if(name===undefined)folders.delete(checkWorkspace(workspaceId));else folders.get(checkWorkspace(workspaceId))?.delete(checkName(name));},
  async list(workspaceId){return [...(folders.get(checkWorkspace(workspaceId))?.keys()||[])];},
 };
}

let defaultStore:AnswerStore|null=null;
// The cache is on unless ANSWER_CACHE=off. Callers that do not pass a store (tests, rehearsals) get no cache.
export const answerCacheEnabled=(env:any=process.env)=>env.ANSWER_CACHE!=='off';
export const defaultAnswerStore=()=>defaultStore||=fileAnswerStore();

// Background writes and purges are tracked so tests and shutdown can wait for them.
const pending=new Set<Promise<unknown>>();
export function track<T>(work:Promise<T>){const item=work.catch(()=>{}).finally(()=>pending.delete(item));pending.add(item);return item;}
export async function answerCacheIdle(){while(pending.size)await Promise.all([...pending]);}

const parse=(bytes:Buffer|null)=>{if(!bytes?.length||bytes.length>MAX_BYTES)return null;try{return JSON.parse(bytes.toString('utf8'));}catch{return null;}};
const validEntry=(entry:any,workspaceId:string,now:number)=>!!entry&&entry.version===ANSWER_CACHE_VERSION&&entry.workspace_id===workspaceId&&typeof entry.answer==='string'&&entry.answer.trim()!==''&&
 HASH.test(String(entry.question))&&HASH.test(String(entry.evidence))&&Number.isFinite(Date.parse(entry.expires_at))&&Date.parse(entry.expires_at)>now&&!hasContactDetails(entry.answer)&&!hasContactDetails(entry.next_question);

// A stored answer for this exact key, or null. The entry must belong to this workspace, carry this evidence
// fingerprint and not have expired; anything else is ignored.
export async function readAnswer(store:AnswerStore,workspaceId:string,key:string,{evidence,now=Date.now()}:{evidence:string,now?:number}){
 if(!usableWorkspace(workspaceId)||!HASH.test(key))return null;
 let bytes:Buffer|null=null;try{bytes=await store.read(workspaceId,key+'.json');}catch{console.error('Answer cache could not be read.');return null;}
 const entry=parse(bytes);
 return validEntry(entry,workspaceId,now)&&entry.evidence===evidence?entry as AnswerEntry:null;
}

// Stores one answer. The cap keeps the newest entries: when full, the oldest are removed first.
export async function writeAnswer(store:AnswerStore,workspaceId:string,key:string,entry:Omit<AnswerEntry,'version'|'workspace_id'|'stored_at'|'expires_at'>,{now=Date.now(),cap=ANSWER_CACHE_CAP}:{now?:number,cap?:number}={}){
 checkWorkspace(workspaceId);if(!HASH.test(key))throw Error('Invalid answer cache key.');
 if(hasContactDetails(entry.answer)||hasContactDetails(entry.next_question))return false;
 const record:AnswerEntry={version:ANSWER_CACHE_VERSION,workspace_id:workspaceId,...entry,stored_at:new Date(now).toISOString(),expires_at:new Date(now+ANSWER_CACHE_TTL_MS).toISOString()};
 const names=(await store.list(workspaceId)).filter(name=>name!==key+'.json');
 if(names.length>=cap){
  const dated=await Promise.all(names.map(async name=>({name,at:Date.parse(parse(await store.read(workspaceId,name).catch(()=>null))?.stored_at||'')||0})));
  dated.sort((a,b)=>a.at-b.at);
  for(const item of dated.slice(0,names.length-cap+1))await store.remove(workspaceId,item.name);
 }
 await store.write(workspaceId,key+'.json',Buffer.from(JSON.stringify(record)));
 return true;
}

// Every entry for a workspace (used to pick answers to pre-record). Invalid or expired entries are skipped.
export async function listAnswers(store:AnswerStore,workspaceId:string,{now=Date.now()}:{now?:number}={}){
 if(!usableWorkspace(workspaceId))return [];
 const out:AnswerEntry[]=[];
 for(const name of await store.list(workspaceId).catch(()=>[] as string[])){
  const entry=parse(await store.read(workspaceId,name).catch(()=>null));
  if(validEntry(entry,workspaceId,now))out.push(entry);
 }
 return out;
}

// Erasure and invalidation: remove every stored answer for a workspace.
export async function purgeAnswerCache(workspaceId:string,store:AnswerStore=defaultAnswerStore()){await store.remove(checkWorkspace(String(workspaceId)));}
// Fire and forget, for the knowledge, BD setup and Conversation Web change hooks.
export function invalidateAnswerCache(workspace:any,store:AnswerStore=defaultAnswerStore()){
 const workspaceId=String(typeof workspace==='string'?workspace:workspace?.id||'');
 if(!usableWorkspace(workspaceId))return;
 track(purgeAnswerCache(workspaceId,store).catch(()=>{console.error('Answer cache could not be cleared.');}));
}

// Question frequency over recent visitor messages: counts only, keyed by the hashed normalised question. A question
// containing digits or an @ (which may be a phone number, a postcode, a reference or an email address) is never
// counted. Nothing from the messages is kept.
export function questionCounts(workspaceId:string,messages:any[]){
 const counts=new Map<string,number>();
 for(const message of messages||[]){
  if(message?.role!=='visitor'||message?.workspace_id!==workspaceId)continue;
  const raw=String(message?.content||'');if(/[@\d]/.test(raw))continue;
  const normalised=normaliseQuestion(raw);if(!normalised||/\d/.test(normalised))continue;
  const digest=questionDigest(workspaceId,normalised);counts.set(digest,(counts.get(digest)||0)+1);
 }
 return counts;
}

// The spoken wording of the most-asked cached voice answers, in order of how often they are asked, for the speech
// prewarm. Only entries matching the current evidence are used; each is spoken as the early release speaks it.
export function spokenAnswers(entries:AnswerEntry[],counts:Map<string,number>,{evidence,limit=SPOKEN_ANSWER_LIMIT,minimum=2}:{evidence:string,limit?:number,minimum?:number}){
 const best=new Map<string,AnswerEntry>();
 for(const entry of entries){
  if(entry.channel!=='voice'||entry.evidence!==evidence||(counts.get(entry.question)||0)<minimum)continue;
  const current=best.get(entry.question);if(!current||Date.parse(entry.stored_at)>Date.parse(current.stored_at))best.set(entry.question,entry);
 }
 return [...best.values()].sort((a,b)=>(counts.get(b.question)||0)-(counts.get(a.question)||0)||(a.question<b.question?-1:1)).slice(0,limit)
  .map(entry=>entry.reply_mode==='quotation'?entry.answer:plainConversationText(entry.answer)).filter(Boolean);
}

// Recent visitor messages within the workspace's conversation retention (at most 30 days), newest first and capped.
export async function recentQuestionCounts(service:any,workspace:any,{now=Date.now(),limit=5000}:{now?:number,limit?:number}={}){
 const days=Math.min(30,Math.max(1,Number(workspace?.conversation_retention_days)||30));
 const since=new Date(now-days*24*60*60*1000).toISOString();
 const result=await service.entities.Message.filter({workspace_id:workspace.id,role:'visitor',created_date:{$gte:since}},{sort:'-created_date',limit});
 return questionCounts(workspace.id,Array.isArray(result)?result:result?.items||[]);
}

// Runtime wiring. The API process turns the cache on at start-up (server/index.ts); anything that does not, such
// as tests and tools, runs with no answer cache. onCached(workspace, service) is told about each cached voice answer.
let runtime:{store:AnswerStore,onCached?:(workspace:any,service:any)=>void}|null=null;
export function configureAnswerCache(config:{store:AnswerStore,onCached?:(workspace:any,service:any)=>void}|null){runtime=config;}
export function answerCacheOptions(){return runtime&&answerCacheEnabled()?{answerCache:runtime.store,onAnswerCached:runtime.onCached}:{};}
