// P2-02 evidence prefetch from partial speech. Once a partial transcript is clear enough (a few words), the
// tenant's approved knowledge index is loaded so retrieval is warm when the visitor finishes. It is read-only:
// nothing is answered, recorded or committed from partial speech. The index cache is keyed by tenant and checked
// against the approved-knowledge revision on every use, so a stale prefetch is discarded rather than served.
// Each prefetch is tagged with tenant, turn and a coarse intent for the trace; the wording itself is never kept.
import {classifyIntent} from './conversation-web.ts';
export const PREFETCH_MIN_WORDS=3;

export function createEvidencePrefetch({workspaceId,load,minWords=PREFETCH_MIN_WORDS,limit=200}:{workspaceId:string,load:()=>Promise<unknown>,minWords?:number,limit?:number}){
 const started=new Set<string>(),records:any[]=[];let failures=0;
 return {
  partial(turnKey:string,text:string){
   const words=String(text||'').trim().split(/\s+/).filter(Boolean);
   if(!turnKey||started.has(turnKey)||words.length<minWords)return false;
   started.add(turnKey);if(started.size>limit)started.delete(started.values().next().value);
   records.push({workspace_id:workspaceId,turn:turnKey,intent:classifyIntent(words.join(' '))||'',at:Date.now()});if(records.length>50)records.shift();
   void Promise.resolve().then(load).catch(()=>{failures++;});
   return true;
  },
  get records(){return records.slice();},get failures(){return failures;},
 };
}
