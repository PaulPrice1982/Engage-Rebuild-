// v0.12: keeps every live workspace's instant replies and Detent Memory current in the API process, on any host.
// Shortly after the server starts (so a fresh deployment has pre-answered questions straight away), and then once a
// day: relearn each active workspace's memory from its own recent conversations, then pre-answer its likely questions
// (answer-warm.ts; each pre-answer gets the full AI check). The Dev-only daily maintenance job is unchanged.
// MEMORY_AND_WARM=off turns this off.
import {entities} from './store.ts';
import {integrations} from './integrations.ts';
import {allRows} from '../shared/daily-maintenance.ts';
import {onlyOne} from './coordination.ts';

export const START_DELAY_MS=60_000;
export const INTERVAL_MS=24*60*60*1000;

export async function refreshAll(service:any,{refresh,config,warm}:{refresh:any,config:any,warm:any}){
 let workspaces=0,failed=0;
 for(const workspace of await allRows(service.entities.Workspace,{status:'active'})){
  try{const {memory}=await refresh(service,workspace,{config:await config(service,workspace.id).catch(()=>null)});warm(service,{...workspace,detent_memory:memory});workspaces++;}
  catch{failed++;}
 }
 return {workspaces,failed};
}

export function startMemoryAndWarm(env:any=process.env){
 if(String(env.MEMORY_AND_WARM||'').toLowerCase()==='off')return ()=>{};
 const service={entities:entities('memory-and-warm'),integrations};
 let running=false;
 const run=async()=>{
  if(running)return;running=true;
  try{
   const [{refreshMemory},{activeConfig},{scheduleAnswerWarm}]=await Promise.all([import('../shared/detent-memory.ts'),import('../shared/bd.ts'),import('../shared/speech-prewarm.ts')]);
   // Spec v3.1 SCALE-02: with several serving processes, one of them refreshes for everyone.
   const {ran,result}=await onlyOne('memory-and-warm',6*60*60*1000,()=>refreshAll(service,{refresh:refreshMemory,config:activeConfig,warm:scheduleAnswerWarm}));
   if(ran)console.log(JSON.stringify({event:'memory_and_warm',...result}));
  }catch{console.error(JSON.stringify({event:'memory_and_warm_failed'}));}
  finally{running=false;}
 };
 const first=setTimeout(run,START_DELAY_MS);first.unref?.();
 const daily=setInterval(run,INTERVAL_MS);daily.unref?.();
 return ()=>{clearTimeout(first);clearInterval(daily);};
}
