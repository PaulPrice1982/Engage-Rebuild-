// v0.7 staff console (staff2 stream): the background schedule for customer care. Nothing here runs on a visitor's
// request. Every 15 minutes one process (shared lease) runs:
//  - the support SLA tick (marks breaches, emails the staff alert addresses once per breach);
//  - the operations view, at most once an hour (shared/operations.ts);
//  - customer health, once a UTC day (shared/customer-health.ts), after operations so it reads fresh figures;
//  - the go-live record for onboarding checklists.
// ENGAGE_CUSTOMER_CARE=off switches the schedule off (the rollback switch); the pages then show the last results.
import {entities} from './store.ts';
import {integrations} from './integrations.ts';
import {onlyOne,runShards} from './coordination.ts';
import {readCareSettings,readCareRuns,writeCareRuns} from '../shared/customer-care-settings.ts';
import {tickSupport} from '../shared/support-requests.ts';
import {runOperations} from '../shared/operations.ts';
import {runHealth} from '../shared/customer-health.ts';
import {recordGoLive,isLive} from '../shared/onboarding-checklist.ts';
import {readFields} from '../shared/scan-rows.ts';
// Emails each staff alert address; every send is written to the communications log as a staff alert.
export const staffNotifier=(service:any,settings:any,send=integrations.Core.SendEmail)=>async(subject:string,lines:string[],relatedId='')=>{
 for(const to of settings.alert_emails||[])await send({to,subject:(process.env.PUBLIC_ORIGIN?.includes('engage-dev')?'[Dev] ':'')+subject,body:lines.join('\n\n'),log:{template:'staff_alert',category:'staff_alert',related_id:relatedId}}).catch(()=>{});
};
export async function runCustomerCare(service:any,{now=new Date(),send=integrations.Core.SendEmail,health=true}:{now?:Date,send?:any,health?:boolean}={}){
 const settings=await readCareSettings(service),notify=staffNotifier(service,settings,send),runs=(await readCareRuns(service))?.runs||{},result:any={};
 result.support=await tickSupport(service,settings,{now,notify});
 if(!runs.operations||now.getTime()-Date.parse(runs.operations)>=55*60000){result.operations=await runOperations(service,settings,{now,notify});await writeCareRuns(service,{operations:now.toISOString()});}
 if(health&&runs.health_day!==now.toISOString().slice(0,10)){result.health=await runHealth(service,{now,settings});await writeCareRuns(service,{health_day:now.toISOString().slice(0,10)});}
 // v0.7 scale: only customers who are live and have no go-live date yet are read in full (usually none); the rest is
 // two paged reads of a few fields, instead of every whole workspace and one checklist lookup per live customer.
 const recorded=new Set((await readFields(service.entities.OnboardingChecklist,{},['workspace_id','went_live_at'])).filter((row:any)=>row.went_live_at).map((row:any)=>row.workspace_id));
 const pending=(await readFields(service.entities.Workspace,{},['status','onboarding'])).filter((ws:any)=>ws.onboarding&&isLive(ws)&&!recorded.has(ws.id));
 const full=[];for(const ws of pending){const row=await service.entities.Workspace.get(ws.id).catch(()=>null);if(row)full.push(row);}
 result.went_live=await recordGoLive(service,full,now);
 return result;
}
export function startCustomerCare(){
 if(String(process.env.ENGAGE_CUSTOMER_CARE||'on').toLowerCase()==='off')return ()=>{};
 const service={entities:entities('customer-care'),integrations};let running=false,stopped=false;
 // v0.7 scale: customer health is scored in shards of customers, each once a UTC day by whichever process claims it
 // (runtime/coordination.ts runShards), so the daily scoring is shared between processes instead of one doing it all.
 const tick=async()=>{if(running||stopped)return;running=true;try{const {ran,result}=await onlyOne('customer-care',30*60*1000,()=>runCustomerCare(service,{health:false}));if(ran)console.log(JSON.stringify({event:'customer_care_complete',result}));
  const settings=await readCareSettings(service),now=new Date();const health=await runShards('customer-health',{periodMs:24*60*60*1000,now:now.getTime(),work:(shard,shards)=>runHealth(service,{now,settings,shard,shards})});
  if(health.done.length)console.log(JSON.stringify({event:'customer_health_shards',done:health.done.length,computed:health.results.reduce((n:number,r:any)=>n+(r?.computed||0),0)}));}
  catch{console.error(JSON.stringify({event:'customer_care_failed'}));}finally{running=false;}};
 const first=setTimeout(tick,45_000),timer=setInterval(tick,15*60*1000);first.unref?.();timer.unref?.();
 return ()=>{stopped=true;clearTimeout(first);clearInterval(timer);};
}
