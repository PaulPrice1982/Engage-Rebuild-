import {runRetentionMaintenance,retentionEnabled,warnRetentionDisabled} from './retention.ts';
import {entities,atomic,exclusive} from './store.ts';
import {integrations} from './integrations.ts';
import {fetchWebsite} from '../shared/website.ts';
import {storeWebsitePage} from '../shared/website-refresh.ts';
import {sendUsageAlerts} from '../shared/usage-alerts.ts';
import {allRows} from '../shared/daily-maintenance.ts';
import {runDailyMaintenance} from '../shared/daily-maintenance.ts';
import {analyseWorkspace} from '../functions/manageLearning/entry.ts';
import {generateSectorDrafts} from '../functions/manageSectorLearning/entry.ts';
import {onlyOne} from './coordination.ts';
import {guidanceStage} from '../shared/guidance-retirement.ts';
import {enqueueJob} from '../shared/jobs.ts';
export function startDailyMaintenance(){
 // v0.7 security review: outside Dev only the retention job runs, and only when it is switched on (runtime/retention.ts).
 const devHost=process.env.PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk'&&process.env.SQL_DATABASE==='Detent-Engage-Dev'&&Number(process.env.PORT)===3003;
 // Go-live rehearsal R3: say so at start and at each run that would have happened (every 15 minutes), naming the
 // missing setting. Nothing else changes: the jobs stay off.
 if(!devHost&&!retentionEnabled()){
  if(!warnRetentionDisabled('start'))return ()=>{};
  const skipped=setInterval(()=>warnRetentionDisabled('scheduled_run'),15*60*1000);skipped.unref();
  return ()=>clearInterval(skipped);
 }
 const service={entities:entities('daily-maintenance'),integrations},client={asServiceRole:service};
 const jobs=[
  ['website_and_learning',()=>runDailyMaintenance({service,readPage:fetchWebsite,lock:atomic,commitWebsite:(ws,source,page,now)=>exclusive('website-pages:'+ws.id,()=>storeWebsitePage(client,ws,source,page,now)),// Build five: the website pages lock (shared/website-import.ts websitePagesLock)
// Spec v3.1 MIG-01: once retirement starts no new behaviour updates or shared sector guidance are generated; the
 // daily pass archives the workspace's records instead (a background job; repeating it is harmless).
 analyse:async ws=>(await guidanceStage(service))==='off'?analyseWorkspace(service,ws,'daily-maintenance'):(await enqueueJob({workspace:ws,type:'guidance_migration'}).catch(()=>null),Response.json({retired:true})),
 generate:async sector=>(await guidanceStage(service))==='off'?generateSectorDrafts(service,sector,'daily-maintenance'):Response.json({retired:true}),log:(event,id)=>console.error(JSON.stringify({event,id}))})],
  // Detent Memory: relearn from each active workspace's recent conversations; pre-answer newly learned questions.
  ['detent_memory',async()=>{const {refreshMemory}=await import('../shared/detent-memory.ts');const {activeConfig}=await import('../shared/bd.ts');const {scheduleAnswerWarm}=await import('../shared/speech-prewarm.ts');
   let refreshed=0,learned=0;
   for(const workspace of await allRows(service.entities.Workspace,{status:'active'})){try{const {memory,newQuestions}=await refreshMemory(service,workspace,{config:await activeConfig(service,workspace.id).catch(()=>null)});refreshed++;learned+=newQuestions;if(newQuestions)scheduleAnswerWarm(service,{...workspace,detent_memory:memory});}catch{}}
   return {refreshed,learned};}],
  ['retention',()=>runRetentionMaintenance()],
  // v0.7 billing: daily usage summaries (so dashboards never scan raw usage) and plan changes that have come into effect.
  ['billing',async()=>{const {maintainBilling}=await import('../shared/billing.ts');return maintainBilling({service,lock:atomic});}],
  ['usage_alerts',async()=>sendUsageAlerts({service,workspaces:await allRows(service.entities.Workspace,{}),lock:atomic,send:integrations.Core.SendEmail})],
  // v0.7 fix-staff (review finding 13): checkpoint the staff audit chain head outside the database (file, log, daily email).
  ['audit_anchor',async()=>{const {anchorStaffAudit}=await import('../shared/staff-audit.ts');const {chainOrder}=await import('../shared/staff-governance.ts');
   const events:any[]=[];for(let skip=0;skip<200_000;skip+=1000){const page=await service.entities.StaffAuditEvent.filter({},{sort:'created_date',limit:1000,skip});const list=Array.isArray(page)?page:(page as any)?.items||[];events.push(...list);if(list.length<1000)break;}
   const anchor=await anchorStaffAudit({ordered:chainOrder(events),send:integrations.Core.SendEmail});return {count:anchor.count,chain_ok:anchor.chain_ok,emailed:anchor.emailed};}],
 ];
 // v0.7 fix-staff: outside Dev, a server with retention switched on also runs billing (daily summaries and pending plan
 // changes), the plan usage alerts the Charges page promises, and the audit checkpoint. The rest stays Dev-only.
 const PRODUCTION_JOBS=['retention','billing','usage_alerts','audit_anchor'];
 const stops=(devHost?jobs:jobs.filter(([name])=>PRODUCTION_JOBS.includes(name as string))).map(([name,work])=>{let running=false,stopped=false;const tick=async()=>{if(running||stopped)return;running=true;try{// Spec v3.1 SCALE-02: one process runs each job, however many are serving.
 const {ran,result}=await onlyOne('maintenance:'+name,60*60*1000,work as any);if(!ran)return;console.log(JSON.stringify({event:'maintenance_complete',job:name,result}));}catch{console.error(JSON.stringify({event:'maintenance_failed',job:name}));}finally{running=false;}};const timer=setInterval(tick,15*60*1000),first=setTimeout(tick,30000);timer.unref();first.unref();return()=>{stopped=true;clearInterval(timer);clearTimeout(first);};});
 return()=>stops.forEach(stop=>stop());
}
