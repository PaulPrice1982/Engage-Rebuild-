// v0.7 cost (spec v3.2 B1): the daily import of actual OpenAI spend (shared/openai-costs.ts). Runs only when
// OPENAI_ADMIN_KEY is set in the environment. Checks hourly and imports once per UTC day (the last 7 days each time,
// as OpenAI revises recent days), one process at a time through the shared lease.
import {entities,atomic} from './store.ts';
import {onlyOne} from './coordination.ts';
import {adminKeyConfigured,importOpenAICosts} from '../shared/openai-costs.ts';
export async function importIfDue(service:any,now=new Date(),env:any=process.env,fetchImpl:typeof fetch=fetch){
 if(!adminKeyConfigured(env))return {ran:false,reason:'pending_key'};
 const today=now.toISOString().slice(0,10);
 const recent=await service.entities.ProviderCostImport.filter({provider:'openai',status:'ok'},'-created_date',1).catch(()=>[]);
 if(String(recent[0]?.finished_at||'').slice(0,10)===today)return {ran:false,reason:'done_today'};
 const run=await importOpenAICosts(service,{env,now,days:7,trigger:'schedule',lock:atomic,fetchImpl});
 return {ran:true,status:run?.status};
}
export function startProviderCostImport(){
 if(!adminKeyConfigured())return ()=>{};
 const service={entities:entities('provider-costs')};
 const run=()=>onlyOne('provider-costs-import',30*60*1000,()=>importIfDue(service)).then(({ran,result})=>{if(ran&&result?.ran)console.log(JSON.stringify({event:'provider_costs_import',status:result.status}));}).catch(()=>console.error(JSON.stringify({event:'provider_costs_import_failed'})));
 const first=setTimeout(run,120_000),timer=setInterval(run,60*60*1000);first.unref?.();timer.unref?.();
 return ()=>{clearTimeout(first);clearInterval(timer);};
}
