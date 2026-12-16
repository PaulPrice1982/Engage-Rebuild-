// 2026.12.16 gaps (build 6.1): the conversation analysis behind Suggested quick replies, Suggested flows and Knowledge
// suggestions used to run only when someone pressed Analyse conversations, so new conversations (typed and spoken)
// never reached the suggestions on their own. This queues it for every live workspace that has had a visitor message
// since its last analysis started. It runs from the job runner on a timer (ENGAGE_ANALYSIS_EVERY_MINUTES, default
// 60; ENGAGE_ANALYSIS_SCHEDULE=off switches it off) under a shared lease, so one process queues at a time.
// Cost: one indexed read per workspace when nothing is new; the analysis itself reads stored conversations only and
// calls no model. A workspace whose last analysis failed in the last few hours is left until that time has passed,
// so a job that keeps failing is not queued again every hour. Earlier finished scheduled runs are removed, keeping the
// latest. Workspaces are isolated: every read names one workspace.
import {scanRows} from './scan-rows.ts';

const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const ACTIVE=['queued','processing','cancel_requested'];
export const analysisSchedule=(env:any=process.env)=>({
 on:String(env.ENGAGE_ANALYSIS_SCHEDULE||'on').toLowerCase()!=='off',
 everyMs:Math.max(15,Math.floor(Number(env.ENGAGE_ANALYSIS_EVERY_MINUTES))||60)*60_000,
 failureBackoffMs:6*60*60_000,
});

export async function scheduleConversationAnalysis({service,enqueue,now=Date.now(),env=process.env}:{service:any,enqueue:(workspace:any)=>Promise<{duplicate?:boolean}>,now?:number,env?:any}){
 const settings=analysisSchedule(env);
 const report={checked:0,queued:0,running:0,idle:0,backing_off:0,failed:0};
 const workspaces=await scanRows(service.entities.Workspace,{customer_state:{$nin:['deleted','archived','suspended']}},{pageSize:500});
 for(const workspace of workspaces){
  report.checked++;
  try{
   const jobs=rows(await service.entities.BackgroundJob.filter({workspace_id:workspace.id,type:'conversation_analysis'},'-created_date',10));
   if(jobs.some((job:any)=>job.workspace_id===workspace.id&&ACTIVE.includes(job.status))){report.running++;continue;}
   const latest=jobs[0];
   if(latest&&latest.status==='failed'&&Date.parse(latest.finished_at||latest.updated_date||'')+settings.failureBackoffMs>now){report.backing_off++;continue;}
   const started=(job:any)=>String(job.queued_at||job.created_date||'');
   const last=jobs.filter((job:any)=>job.status==='completed').sort((a:any,b:any)=>started(b).localeCompare(started(a)))[0];
   const since=last?started(last):'';
   const fresh=rows(await service.entities.Message.filter({workspace_id:workspace.id,role:'visitor',...(since?{created_date:{$gt:since}}:{})},'-created_date',1))
    .filter((m:any)=>m.workspace_id===workspace.id);
   if(!fresh.length){report.idle++;continue;}
   const out=await enqueue(workspace);
   if(out?.duplicate){report.running++;continue;}
   report.queued++;
   // Earlier scheduled runs that have finished are removed, keeping the latest finished one (the Suggestions panel's
   // "Last analysed" and the next run's starting point), so hourly runs never crowd uploads out of the jobs list.
   for(const job of jobs)if(job!==last&&job.status==='completed'&&String(job.request_id||'').startsWith('scheduled:'))await service.entities.BackgroundJob.delete(job.id).catch(()=>{});
  }catch{report.failed++;}
 }
 return report;
}
