// Recommendation 7: start answering before the visitor finishes. When the provider hears the end of speech, the chat turn
// is rehearsed on the words heard so far in a mode that writes nothing (rehearsalClient). Its model calls are remembered
// for a few seconds per conversation (memoGenerate); when the real turn arrives with the same words, its identical
// model calls reuse those results instead of waiting again. A different final transcript simply misses. Usage of the
// model is still recorded, because the rehearsal's cost is real.
import {createHash} from 'node:crypto';

export const MEMO_TTL_MS=20_000,MEMO_LIMIT=400;
const memo=new Map<string,{at:number,promise:Promise<any>}>();
const stats=new Map<string,{hits:number,misses:number}>();

// scope is the conversation id; nothing is shared across conversations or workspaces.
export function memoGenerate(scope:string,request:any,run:()=>Promise<any>,now=Date.now()){
 if(!scope)return run();
 const key=scope+':'+createHash('sha256').update(JSON.stringify({p:request?.prompt,s:request?.response_json_schema,m:request?.model||''})).digest('hex');
 for(const [k,entry] of memo)if(now-entry.at>MEMO_TTL_MS)memo.delete(k);
 const counted=stats.get(scope)||{hits:0,misses:0};stats.set(scope,counted);if(stats.size>MEMO_LIMIT)stats.delete(stats.keys().next().value);
 const existing=memo.get(key);
 if(existing){counted.hits++;return existing.promise;}
 counted.misses++;
 const promise=Promise.resolve().then(run).then(result=>{if(result===null||result===undefined)memo.delete(key);return result;},error=>{memo.delete(key);throw error;});
 memo.set(key,{at:now,promise});while(memo.size>MEMO_LIMIT)memo.delete(memo.keys().next().value);
 return promise;
}
// The memo scope: one conversation and its session, so nothing is reused across visitors even if an id recurs.
export const memoScope=(conversationId:any,sessionToken:any)=>conversationId&&sessionToken?String(conversationId)+':'+createHash('sha256').update(String(sessionToken)).digest('hex').slice(0,16):'';
export const memoStats=(scope:string)=>({...(stats.get(scope)||{hits:0,misses:0})});
export const clearMemo=()=>{memo.clear();stats.clear();};

// Reads pass through; every write is answered in memory and never reaches the database. Model usage records pass
// through so the rehearsal's cost is counted.
const PASS_THROUGH=new Set(['AgentUsage']);
export function rehearsalEntities(entities:any){
 let serial=0;const stamp=()=>new Date().toISOString();
 return new Proxy({},{get(_target,name:string){
  const real=entities[name];if(PASS_THROUGH.has(name))return real;
  return {
   get:(...args:any[])=>real.get(...args),filter:(...args:any[])=>real.filter(...args),list:(...args:any[])=>real.list?.(...args),count:(...args:any[])=>real.count?.(...args),
   create:async(values:any)=>({...structuredClone(values),id:'rehearsal-'+(++serial),created_date:stamp(),updated_date:stamp()}),
   bulkCreate:async(rows:any[])=>rows.map(values=>({...structuredClone(values),id:'rehearsal-'+(++serial),created_date:stamp(),updated_date:stamp()})),
   update:async(id:string,values:any)=>({...(await Promise.resolve().then(()=>real.get(id)).catch(()=>({id}))),...structuredClone(values),updated_date:stamp()}),
   replace:async(id:string,values:any)=>({...structuredClone(values),id,updated_date:stamp()}),
   delete:async(id:string)=>({id}),deleteMany:async()=>({deleted_count:0}),updateMany:async()=>({modified_count:0}),
  };
 }});
}
export function rehearsalClient(client:any){
 const service=client.asServiceRole;
 const rehearsalService={...service,entities:rehearsalEntities(service.entities)};
 return new Proxy(client,{get(target,name){if(name==='asServiceRole')return rehearsalService;if(name==='entities')return rehearsalEntities(target.entities);return target[name];}});
}
