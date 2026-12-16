// Spec v3.1 UP-01b: runs background jobs, in server/worker.ts (separate worker processes) or, when ENGAGE_ROLE is
// 'all' (one process, the pre-v3.1 layout), inside the API process. Bounded: ENGAGE_WORKER_CONCURRENCY jobs at once in
// this process (default 1), on top of the per-customer and global limits enforced when a job is claimed.
import {entities,exclusive} from './store.ts';
import {integrations,extractDocument} from './integrations.ts';
import {randomBytes} from 'node:crypto';
import {PROCESS_ID,onlyOne} from './coordination.ts';
import {claimNextJob,claimJob,runUploadJob,runCheckpointedJob,LeaseLost,mutateJob,failStuckJobs,enqueueJob} from '../shared/jobs.ts';
import {scheduleConversationAnalysis,analysisSchedule} from '../shared/analysis-schedule.ts';
import {invalidateAnswerCache} from '../shared/answer-cache.ts';
import {processHandover} from '../shared/handover.ts';
import {readUpload,noSourceMessage,sourceFields} from '../shared/knowledge-ingest.ts';
import {indexKnowledge,activateSources,createKnowledgeDraft} from '../shared/knowledge.ts';
import {archiveWorkspaceGuidance} from '../shared/guidance-retirement.ts';
import {runConversationAnalysis} from '../shared/conversation-analysis.ts';
import {analysisSources} from '../shared/proposals.ts';
import {runJourneyImport} from '../shared/journey-import.ts';
import {runCustomerExport} from '../shared/customer-export.ts';
// v0.7 seller START
import {runSellerJob} from '../shared/seller-import.ts';
// v0.7 seller END
import {runInstantReplyImport} from '../shared/instant-reply-import.ts';
import {runWebsiteImportJob} from '../shared/website-import.ts';

export type JobHandler=(job:any,context:{service:any,owner:string})=>Promise<any>;
const handlers=new Map<string,JobHandler>();
export const registerJobHandler=(type:string,handler:JobHandler)=>{handlers.set(type,handler);};
registerJobHandler('knowledge_upload',async(job,{service,owner})=>{
 const done=await runUploadJob(job,{service,owner,extract:extractDocument,readUpload,noSourceMessage,sourceFields,indexKnowledge,activateSources});
 // v0.7 uploads: the reply path finds new approved knowledge through the knowledge revision (read on every instance),
 // so nothing waits for this; clearing the stored answers only removes entries that could no longer be served.
 if(['completed','partially_failed'].includes(done?.status))invalidateAnswerCache(job.workspace_id);
 return done;
});
// Spec v3.1 MIG-02: copies one workspace's behaviour updates into GuidanceArchive and creates their replacements.
// Spec v3.1 ANA-03: the shared analysis behind Suggested quick replies and Suggested flows.
registerJobHandler('conversation_analysis',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'The conversations could not be analysed. Try again.',
 work:(workspace,context)=>runConversationAnalysis(service,workspace,{...context,payload:{...context.payload,run:job.queued_at}},analysisSources(service,workspace))}));
// Spec v3.2 D2: uploaded conversations become step-by-step draft journeys in the Conversation Web.
registerJobHandler('journey_import',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'The conversations could not be turned into journeys. Nothing was changed; try again.',
 work:(workspace,context)=>runJourneyImport(service,workspace,job,context)}));
registerJobHandler('guidance_migration',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'The behaviour updates could not be archived. Try again.',
 work:async(workspace,context)=>{await context.step('archiving',{done:0,total:1});const report=await archiveWorkspaceGuidance(service,workspace,{actor:job.requested_by||'guidance-migration',run:job.queued_at,createKnowledgeDraft});return {...report,counts:{archived:report.archived}};}}));

// v0.7 staff console: a platform owner's data export for one customer (shared/customer-export.ts).
registerJobHandler('customer_export',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'The data export could not be completed. Try again.',
 work:(workspace,context)=>runCustomerExport(service,workspace,context)}));

// v0.7 seller START: "Your best seller" uploads build a draft seller profile; 'evaluate' measures it (seller-import.ts).
registerJobHandler('seller_profile',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'Your best seller could not be learned from these files. Nothing was changed; try again.',
 work:(workspace,context)=>runSellerJob(service,workspace,job,context)}));
// v0.7 seller END
// v0.7 knowledge stream: a CSV of instant replies is read and checked here, and its preview stored on the job.
registerJobHandler('instant_reply_import',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'The file could not be read. Nothing was changed; check it is a CSV file and try again.',
 work:(workspace,context)=>runInstantReplyImport(service,workspace,job,context)}));
// v0.7 handover: the brief and the handover email for one saved request (shared/handover.ts).
registerJobHandler('handover',(job,{service,owner})=>runCheckpointedJob(job,{service,owner,failure:'The handover could not be prepared. Use Resend in Leads.',
 work:(workspace)=>processHandover(service,{workspace,...(job.payload||{}),attempt:Number(job.attempts)||1})}));

// Build five website imports: a whole site, selected pages, or Check for updates, read politely in the background
// (shared/website-import.ts). The same workspace lock as the daily check guards each save.
// Each claim reads one page and gives the lane back (see runWebsiteImportJob), so crawls never block other jobs.
registerJobHandler('website_import',async(job,{service,owner})=>{
 const done=await runWebsiteImportJob(job,{service,owner,deps:{lock:(key,work)=>exclusive(key,work)}});
 if(done?.status==='completed'&&done.result?.approved_any)invalidateAnswerCache(job.workspace_id);
 return done;
});

// QA item Q-1: a lane stops waiting for a handler once the job is no longer its own: its lease has lapsed (the handler
// stopped heartbeating, as a provider, mail or extraction call that never answers would) or another worker holds it.
// The job is then claimed again from its last checkpoint, or stopped by the sweep, and the lane moves on to other
// jobs instead of waiting for ever. A handler that is still heartbeating is never abandoned, however long it runs.
// If an abandoned handler wakes up later, its next heartbeat throws LeaseLost (each claim has its own token, see
// claimToken) and nothing is written twice.
export const laneWatch=(env:any=process.env)=>({
 everyMs:Math.max(50,Math.floor(Number(env.ENGAGE_JOB_WATCH_MS))||15_000),
 graceMs:env.ENGAGE_JOB_LAPSE_GRACE_MS!=null&&env.ENGAGE_JOB_LAPSE_GRACE_MS!==''&&Number.isFinite(Number(env.ENGAGE_JOB_LAPSE_GRACE_MS))?Math.max(0,Math.floor(Number(env.ENGAGE_JOB_LAPSE_GRACE_MS))):30_000,
});
export class LaneReleased extends Error{constructor(readonly job:any,readonly reason:string){super('Job '+job?.id+' released by its lane: '+reason);}}
async function bounded<T>(job:any,owner:string,work:Promise<T>,env:any=process.env):Promise<T>{
 const {everyMs,graceMs}=laneWatch(env);
 work.catch(()=>{});// an abandoned handler that fails later must not become an unhandled rejection
 let timer:any,done=false;
 const watch=new Promise<never>((_,reject)=>{
  const check=async()=>{
   if(done)return;
   const row=await mutateJob(job.id,()=>null).catch(()=>undefined);
   if(done)return;
   if(row===null||(row&&row.lease_owner!==owner))return reject(new LaneReleased(job,'held by another worker'));
   if(row&&Date.parse(row.lease_expires_at||'')+graceMs<Date.now())return reject(new LaneReleased(job,'lease lapsed without a heartbeat'));
   timer=setTimeout(check,everyMs);timer.unref?.();
  };
  timer=setTimeout(check,everyMs);timer.unref?.();
 });
 try{return await Promise.race([work,watch]);}finally{done=true;clearTimeout(timer);}
}
const released=(error:unknown)=>{
 if(!(error instanceof LaneReleased))return false;
 console.error(JSON.stringify({event:'job_lane_released',job:error.job?.id,type:error.job?.type,reason:error.reason}));
 return true;
};

// RC2.1 audit H-RC21-1: every claim gets its own lease token, so a handler a lane let go of can never heartbeat a job
// that the same process has since claimed again (both would otherwise carry the same PROCESS_ID and run at once).
export const claimToken=(owner:string)=>owner+':'+randomBytes(4).toString('hex');

export async function runOneJob({owner:base=PROCESS_ID,service={entities:entities('worker'),integrations}}:{owner?:string,service?:any}={}){
 const owner=claimToken(base);
 const job=await claimNextJob({owner,types:[...handlers.keys()]});
 if(!job)return null;
 const handler=handlers.get(job.type)!;
 try{return await bounded(job,owner,handler(job,{service,owner}));}
 catch(error){
  if(released(error))return null;// the job is not ours any more: another lane or the sweep deals with it
  if(error instanceof LeaseLost)return null;// another worker took the job over after this one stalled
  console.error(JSON.stringify({event:'job_failed',job:job.id,type:job.type,message:error instanceof Error?error.message.slice(0,200):'unknown'}));
  // Released for another attempt (attempts are capped when it is claimed again).
  await mutateJob(job.id,(row:any)=>row.lease_owner===owner?{status:row.status==='cancel_requested'?'cancel_requested':'processing',lease_owner:'',lease_expires_at:'',event:{kind:'attempt_failed'}}:null).catch(()=>{});
  return null;
 }
}

// Runs one named job now if it is still queued (the process that queued it); otherwise a worker has it or will.
export async function runJobById(id:string,{owner:base=PROCESS_ID,service={entities:entities('worker'),integrations}}:{owner?:string,service?:any}={}){
 const owner=claimToken(base);
 const job=await claimJob(id,{owner});
 if(!job)return null;
 const handler=handlers.get(job.type);
 if(!handler)return null;
 try{return await bounded(job,owner,handler(job,{service,owner}));}
 catch(error){
  if(released(error))return null;
  if(error instanceof LeaseLost)return null;
  await mutateJob(job.id,(row:any)=>row.lease_owner===owner?{status:'processing',lease_owner:'',lease_expires_at:'',event:{kind:'attempt_failed'}}:null).catch(()=>{});
  return null;
 }
}

export function startJobRunner({concurrency=Math.max(1,Math.floor(Number(process.env.ENGAGE_WORKER_CONCURRENCY))||1),pollMs=Math.max(200,Number(process.env.ENGAGE_WORKER_POLL_MS)||1000)}:{concurrency?:number,pollMs?:number}={}){
 let stopped=false,active=0;const idle:(()=>void)[]=[];
 // v0.7 uploads: once a minute, stop jobs that are past their deadline in any workspace (shared/jobs.ts failStuckJobs).
 // Q-1: on its own timer, not inside a lane, so the sweep still runs while every lane is busy with a long job.
 const sweep=()=>{void failStuckJobs().catch(()=>{});};
 sweep();
 const sweeper=setInterval(sweep,60_000);sweeper.unref?.();
 // 2026.12.16 gaps: new conversations feed the suggestions without anyone pressing Analyse conversations
 // (shared/analysis-schedule.ts). One process queues at a time (shared lease); each run only queues workspaces with a
 // visitor message since their last analysis started.
 const schedule=analysisSchedule();
 const analyse=()=>{if(stopped)return;void onlyOne('conversation-analysis-schedule',30*60_000,()=>scheduleConversationAnalysis({service:{entities:entities('worker')},
  enqueue:workspace=>enqueueJob({workspace,type:'conversation_analysis',requestId:'scheduled:'+workspace.id+':'+new Date().toISOString().slice(0,16)})}))
  .then(({ran,result})=>{if(ran&&result?.queued)console.log(JSON.stringify({event:'conversation_analysis_scheduled',...result}));})
  .catch(()=>console.error(JSON.stringify({event:'conversation_analysis_schedule_failed'})));};
 const analysisFirst=schedule.on?setTimeout(analyse,120_000):null,analysisTimer=schedule.on?setInterval(analyse,schedule.everyMs):null;
 analysisFirst?.unref?.();analysisTimer?.unref?.();
 const lane=async()=>{
  while(!stopped){
   active++;let ran=null;
   try{ran=await runOneJob();}catch{ran=null;}finally{active--;}
   if(!active)idle.splice(0).forEach(resolve=>resolve());
   if(!ran&&!stopped)await new Promise(resolve=>setTimeout(resolve,pollMs).unref?.());
  }
 };
 for(let i=0;i<concurrency;i++)lane();
 // Stops claiming new jobs; resolves when the jobs in hand have finished (their leases would otherwise expire and
 // another worker would resume them from their last checkpoint).
 return async()=>{stopped=true;clearInterval(sweeper);if(analysisFirst)clearTimeout(analysisFirst);if(analysisTimer)clearInterval(analysisTimer);if(active)await new Promise<void>(resolve=>idle.push(resolve));};
}
