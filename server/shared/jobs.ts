// Spec v3.1 UP-01..UP-03: durable background jobs (knowledge uploads first; conversation analysis uses the same queue).
//
// The request that starts a job only checks the input, saves it under STORAGE_PATH/jobs/<token>/ and records a
// BackgroundJob row; it answers at once with the job. A worker process (server/worker.ts, or the API process itself
// when ENGAGE_ROLE is 'all') claims queued jobs under a lease, works through them one file at a time with short
// per-source locks, saves a checkpoint after every file, and keeps the lease alive while it works. If the worker
// stops, the lease expires and another worker picks the job up again from its last checkpoint, up to max_attempts.
//
// Truthful progress: percent never reaches 100 before the job has finished, and "live" is only reported for sources
// that were activated. Sources from an upload stay in 'processing' (never used by the assistant) until every file
// has been indexed, then go live together. A cancelled job removes the sources it had staged; it never removes a
// source that was already live.
import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {entity,entities,atomic} from '../runtime/store.ts';
import {PROCESS_ID,casUpdate} from '../runtime/coordination.ts';

export const JOB_TYPES=['knowledge_upload','conversation_analysis','guidance_migration','journey_import','customer_export','seller_profile','instant_reply_import','handover'] as const;// v0.7 seller: seller_profile; knowledge: instant_reply_import; handover: handover
export const TERMINAL=['completed','partially_failed','failed','cancelled'];
export const ACTIVE=['queued','processing','cancel_requested'];
export const jobLimits=(env:any=process.env)=>({
 perTenant:Math.max(1,Math.floor(Number(env.ENGAGE_JOBS_PER_TENANT))||1),
 global:Math.max(1,Math.floor(Number(env.ENGAGE_JOBS_GLOBAL))||2),
 leaseMs:Math.max(5_000,Math.floor(Number(env.ENGAGE_JOB_LEASE_MS))||60_000),
 maxAttempts:Math.max(1,Math.floor(Number(env.ENGAGE_JOB_MAX_ATTEMPTS))||3),
 keepDays:Math.max(1,Math.floor(Number(env.ENGAGE_JOB_KEEP_DAYS))||7),
 // v0.7 uploads: a job whose lease has expired and that has not reported progress for stuckMs is stopped as failed
 // (no worker took it over), so the screen never spins for ever. A queued job waiting longer than queueWarnMs is
 // shown as "taking longer than usual" (it is still queued; nothing is invented).
 stuckMs:Math.max(10_000,Math.floor(Number(env.ENGAGE_JOB_STUCK_MS))||10*60_000),
 queueWarnMs:Math.max(10_000,Math.floor(Number(env.ENGAGE_JOB_QUEUE_WARN_MS))||5*60_000),
});

// v0.7 uploads: one status model for every upload and background save, shown the same way on every screen.
//   queued      the file is stored and waiting for a worker ("Uploaded, waiting to start")
//   processing  a worker is reading it, with percent and step ("Uploaded, processing")
//   cancelling  the business asked to stop; the worker stops after its current step
//   ready       finished; ready_detail on the console view says whether the assistant uses it now
//   partly_failed, failed, cancelled  finished with per-file reasons
// Each file has its own state: received (stored, not started), processing, ready (read, and the job finished),
// failed. A file that has been read but whose job has not finished is still 'processing': its sources go live
// together with the others, so nothing is reported ready before the assistant could use it.
export const JOB_STATE:Record<string,string>={queued:'queued',processing:'processing',cancel_requested:'cancelling',completed:'ready',partially_failed:'partly_failed',failed:'failed',cancelled:'cancelled'};
export function fileState(file:any,jobStatus:string){
 if(['failed','refused'].includes(file?.stage))return 'failed';
 if(file?.stage==='queued')return TERMINAL.includes(jobStatus)?'failed':'received';
 if(file?.stage==='indexed')return ['completed','partially_failed'].includes(jobStatus)?'ready':'processing';
 return TERMINAL.includes(jobStatus)?'failed':'processing';
}
const leaseExpired=(job:any,at:number)=>!(Date.parse(job.lease_expires_at||'')>at);
const lastSign=(job:any)=>Date.parse(job.heartbeat_at||job.started_at||job.updated_date||job.created_date||'')||0;
// True when a processing job has no live lease and has reported nothing for stuckMs.
export const isStuck=(job:any,at=Date.now(),env:any=process.env)=>['processing','cancel_requested'].includes(job?.status)&&leaseExpired(job,at)&&lastSign(job)+jobLimits(env).stuckMs<=at;
export const contentDigest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const digestsOf=(files:any[])=>(files||[]).map((f:any)=>String(f.sha256||'')).sort().join(',');
const jobRoot=()=>path.resolve(process.env.STORAGE_PATH||'var/uploads','jobs');
// Where a job's saved file is (spec v3.2 D2: journey imports read their files here).
export const jobFilePath=(job:any,index:number)=>path.join(jobRoot(),String(job?.payload?.dir||''),String(index));
const jobs=()=>entity('BackgroundJob');
const now=()=>new Date().toISOString();
// Errors shown to customers never carry internal detail (stack, SQL, paths).
export const safeError=(error:any,fallback='This file could not be processed. Try again, or upload it in smaller parts.')=>{
 const message=String(error?.message||'');
 return error?.safe===true||/^(Use a file|Upload a|Nothing in this zip|We could not read|This file|The zip|This zip)/.test(message)?message.slice(0,300):fallback;
};

// The view of a job the console sees. Progress is the share of steps done; it is 100 only once the job has ended.
export function publicJob(job:any,{at=Date.now(),env=process.env}:{at?:number,env?:any}={}){
 if(!job)return null;
 const total=Math.max(1,Number(job.progress?.total)||1),done=Math.min(total,Number(job.progress?.done)||0);
 const terminal=TERMINAL.includes(job.status),limits=jobLimits(env);
 return {id:job.id,type:job.type,status:job.status,state:JOB_STATE[job.status]||job.status,stage:job.stage||'',workspace_id:job.workspace_id,request_id:job.request_id||'',
  // stalled: no worker holds the job just now (it is picked up again, or stopped at deadline_at).
  stalled:['processing','cancel_requested'].includes(job.status)&&leaseExpired(job,at),
  waiting_long:job.status==='queued'&&Date.parse(job.queued_at||job.created_date||'')+limits.queueWarnMs<=at,
  deadline_at:['processing','cancel_requested'].includes(job.status)?new Date(lastSign(job)+limits.stuckMs).toISOString():'',
  dismissed:job.dismissed===true,requested_by:job.requested_by||'',
  files:(job.files||[]).map((f:any)=>({index:f.index,name:f.name,size:f.size,stage:f.stage,state:fileState(f,job.status),error:f.error||'',sources:(f.sources||[]).map((s:any)=>({id:s.id,title:s.title,chunk_count:s.chunk_count||0,live:!!s.live})),refused:f.refused||[],skipped:f.skipped||[],chunks_done:f.chunks_done||0,chunks_total:f.chunks_total||0})),
  counts:job.counts||{},progress:{done,total,percent:terminal?100:Math.min(99,Math.floor(done/total*100))},
  attempts:job.attempts||0,max_attempts:job.max_attempts||0,error:job.error||'',result:job.result||null,
  queued_at:job.queued_at||job.created_date,started_at:job.started_at||'',finished_at:job.finished_at||'',updated_date:job.updated_date,
  can_cancel:['queued','processing'].includes(job.status),can_retry:['failed','partially_failed'].includes(job.status)&&job.dismissed!==true&&job.retryable!==false,// retryable:false: nothing a retry could change (build five: website import with only refused pages)

  can_remove:TERMINAL.includes(job.status)&&job.dismissed!==true};
}

// Reads and changes one job under its own short lock, so the worker and a cancel request never overwrite each other.
export async function mutateJob(id:string,change:(job:any)=>any){
 return atomic('job:'+id,async()=>{
  const job=await jobs().get(id);
  const patch=change(job);
  if(!patch)return job;
  const {event,...fields}=patch;
  // rev advances on every change so a claim (casUpdate) never overwrites a change made after it read the job.
  return jobs().update(id,{...fields,rev:(Number(job.rev)||0)+1,...(event?{events:[...(job.events||[]).slice(-30),{at:now(),...event}]}:{})});
 });
}

// Saves the files and records the job. A repeated request with the same request id returns the first job.
// type and payload let another file job (spec v3.2 D2 'journey_import') use the same saving and recovery.
// v0.7 uploads: the same files uploaded again (a second click, a second tab, another member of staff) return the job
// that already holds them instead of a second copy: while that job is waiting or running, and for a finished
// knowledge upload while any source it added is still on the Knowledge page. repeat:true skips this check.
async function sameContentJob(workspaceId:string,type:string,digests:string){
 const recent=await jobs().filter({workspace_id:workspaceId,type},'-created_date',50);
 for(const job of recent){
  if(job.dismissed===true||digestsOf(job.files)!==digests)continue;
  if(ACTIVE.includes(job.status))return job;
  if(type==='knowledge_upload'&&job.status==='completed'){
   const ids=(job.result?.sources||[]).map((s:any)=>s.id).filter(Boolean).slice(0,500);
   if(ids.length&&await entity('KnowledgeSource').count({workspace_id:workspaceId,id:{$in:ids}}))return job;
  }
 }
 return null;
}

export async function enqueueUpload({workspace,user,requestId='',files,type='knowledge_upload',payload={},repeat=false}:{workspace:any,user:any,requestId?:string,files:{name:string,title?:string,format?:string,bytes:Buffer}[],type?:string,payload?:any,repeat?:boolean}){
 const token=randomBytes(12).toString('hex'),dir=path.join(jobRoot(),token);
 const hashed=files.map(file=>({...file,sha256:contentDigest(file.bytes)}));
 await mkdir(dir,{recursive:true});
 try{
  for(const [index,file] of files.entries())await writeFile(path.join(dir,String(index)),file.bytes);
  return await atomic('job-enqueue:'+workspace.id,async()=>{
   if(requestId){
    const existing=(await jobs().filter({workspace_id:workspace.id,request_id:requestId},'-created_date',1))[0];
    if(existing){await rm(dir,{recursive:true,force:true});return {job:publicJob(existing),duplicate:true};}
   }
   if(!repeat){
    const same=await sameContentJob(workspace.id,type,digestsOf(hashed));
    if(same){await rm(dir,{recursive:true,force:true});return {job:publicJob(same),duplicate:true,same_content:true};}
   }
   const limits=jobLimits();
   const job=await jobs().create({workspace_id:workspace.id,type,status:'queued',stage:'queued',requested_by:String(user?.email||'').slice(0,254),
    request_id:requestId,idempotency_key:requestId?workspace.id+':'+requestId:'',queued_at:now(),attempts:0,max_attempts:limits.maxAttempts,
    files:hashed.map((file,index)=>({index,name:file.name,title:file.title||'',...(file.format?{format:file.format}:{}),size:file.bytes.length,sha256:file.sha256,stage:'queued',error:'',sources:[]})),
    counts:{files:files.length,files_done:0,files_failed:0,sources:0,chunks:0},progress:{done:0,total:files.length+1},
    payload:{...payload,dir:token},checkpoint:{},events:[{at:now(),kind:'queued'}]});
   return {job:publicJob(job),duplicate:false};
  });
 }catch(error){await rm(dir,{recursive:true,force:true}).catch(()=>{});throw error;}
}

// Generic enqueue for jobs that carry no files (conversation analysis).
// v0.7 handover: concurrent jobs (one per record, deduplicated by requestId) skip the one-active-per-type rule, and
// availableAt holds a queued job back until then (retry backoff).
export async function enqueueJob({workspace,user,type,requestId='',payload={},total=1,concurrent=false,availableAt=''}:{workspace:any,user?:any,type:string,requestId?:string,payload?:any,total?:number,concurrent?:boolean,availableAt?:string}){
 return atomic('job-enqueue:'+workspace.id,async()=>{
  const active=concurrent?null:(await jobs().filter({workspace_id:workspace.id,type,status:{$in:ACTIVE}},'-created_date',1))[0];
  if(active)return {job:publicJob(active),duplicate:true};
  if(requestId){const existing=(await jobs().filter({workspace_id:workspace.id,request_id:requestId},'-created_date',1))[0];if(existing)return {job:publicJob(existing),duplicate:true};}
  const job=await jobs().create({workspace_id:workspace.id,type,status:'queued',stage:'queued',requested_by:String(user?.email||'').slice(0,254),request_id:requestId,
   queued_at:now(),attempts:0,max_attempts:jobLimits().maxAttempts,files:[],counts:{},progress:{done:0,total},payload,checkpoint:{},events:[{at:now(),kind:'queued'}],...(availableAt?{available_at:availableAt}:{})});
  return {job:publicJob(job),duplicate:false};
 });
}

// Claims the oldest job this worker may run: one at a time per customer (ENGAGE_JOBS_PER_TENANT) and at most
// ENGAGE_JOBS_GLOBAL across every worker. A 'processing' job whose lease has expired is claimed again (recovery).
export async function claimNextJob({owner=PROCESS_ID,types=JOB_TYPES as readonly string[],env=process.env,at=Date.now()}:{owner?:string,types?:readonly string[],env?:any,at?:number}={}){
 const limits=jobLimits(env);
 // v0.7 scale: every worker lane polls about once a second. When no job is queued or running (most polls) one indexed
 // read answers that, without taking the platform-wide claim lock.
 const pending=await jobs().filter({status:{$in:['queued','processing','cancel_requested']}},'created_date',1).catch(()=>null);
 if(Array.isArray(pending)&&!pending.length)return null;
 return atomic('job-claim',async()=>{
  const live=(job:any)=>Date.parse(job.lease_expires_at||'')>at;
  const working=await jobs().filter({status:{$in:['processing','cancel_requested']}},'created_date',500);
  const running=working.filter(live);
  if(running.length>=limits.global)return null;
  const perTenant=new Map<string,number>();for(const job of running)perTenant.set(job.workspace_id,(perTenant.get(job.workspace_id)||0)+1);
  const due=(job:any)=>!job.available_at||Date.parse(job.available_at)<=at;
  const candidates=[...working.filter(job=>!live(job)),...(await jobs().filter({status:'queued'},'created_date',100)).filter(due)].filter(job=>types.includes(job.type));
  for(const job of candidates){
   if((perTenant.get(job.workspace_id)||0)>=limits.perTenant)continue;
   const attempts=(Number(job.attempts)||0)+1,recovered=job.status!=='queued';
   if(attempts>(Number(job.max_attempts)||limits.maxAttempts)){
    await casUpdate('BackgroundJob',job,{status:'failed',stage:'stopped',finished_at:now(),error:'This job stopped after repeated attempts. Retry it, or upload the file again in smaller parts.',lease_owner:'',lease_expires_at:'',
     events:[...(job.events||[]).slice(-30),{at:now(),kind:'abandoned',attempts:attempts-1}]});
    continue;
   }
   // Compare-and-set: if another worker (or a cancel) changed the job since it was read, try the next one.
   const claimed=await casUpdate('BackgroundJob',job,{status:job.status==='cancel_requested'?'cancel_requested':'processing',stage:job.stage==='queued'?'starting':job.stage,lease_owner:owner,lease_expires_at:new Date(at+limits.leaseMs).toISOString(),
    heartbeat_at:now(),attempts,started_at:job.started_at||now(),events:[...(job.events||[]).slice(-30),{at:now(),kind:recovered?'recovered':'claimed',owner}]});
   if(claimed)return claimed;
  }
  return null;
 });
}

// v0.7 handover: claims one named queued job (the process that queued it starts it at once). Same lease as
// claimNextJob; returns null if another worker already has it or it is not due yet.
export async function claimJob(id:string,{owner=PROCESS_ID,env=process.env,at=Date.now()}:{owner?:string,env?:any,at?:number}={}){
 const limits=jobLimits(env);
 return atomic('job-claim',async()=>{
  const job=await jobs().get(id).catch(()=>null);
  if(!job||job.status!=='queued'||(job.available_at&&Date.parse(job.available_at)>at))return null;
  return casUpdate('BackgroundJob',job,{status:'processing',stage:'starting',lease_owner:owner,lease_expires_at:new Date(at+limits.leaseMs).toISOString(),
   heartbeat_at:now(),attempts:(Number(job.attempts)||0)+1,started_at:job.started_at||now(),events:[...(job.events||[]).slice(-30),{at:now(),kind:'claimed',owner}]});
 });
}

// Keeps the lease and returns the job's current state. Throws LeaseLost when another worker has taken the job over.
export class LeaseLost extends Error{}
export async function heartbeat(id:string,owner:string,patch:any={},env=process.env){
 const limits=jobLimits(env);
 const job=await mutateJob(id,(job:any)=>{
  if(job.lease_owner!==owner)throw new LeaseLost('lease lost');
  return {...patch,lease_expires_at:new Date(Date.now()+limits.leaseMs).toISOString(),heartbeat_at:now()};
 });
 return job;
}

async function finish(id:string,owner:string,patch:any){
 const job=await mutateJob(id,(job:any)=>job.lease_owner===owner?{...patch,lease_owner:'',lease_expires_at:'',finished_at:now()}:null);
 if(TERMINAL.includes(job.status)&&['completed','cancelled'].includes(job.status)&&job.payload?.dir)await rm(path.join(jobRoot(),job.payload.dir),{recursive:true,force:true}).catch(()=>{});
 return job;
}

// Removes sources that a job staged but never made live (cancel, or a file restarted after a crash).
async function discardStaged(service:any,sources:any[]){
 for(const source of sources){
  if(source.live)continue;
  await atomic('knowledge-source:'+source.id,async()=>{
   await service.entities.KnowledgeChunk.deleteMany({source_id:source.id});
   const row=await service.entities.KnowledgeSource.get(source.id).catch(()=>null);
   if(row&&row.status!=='ready')await service.entities.KnowledgeSource.delete(source.id);
  });
 }
}

// Runs one claimed knowledge upload to the end (or until cancelled or the lease is lost).
export async function runUploadJob(claimed:any,{service,extract,owner=PROCESS_ID,readUpload,noSourceMessage,sourceFields,indexKnowledge,activateSources}:any){
 let job=claimed;
 const workspace=await service.entities.Workspace.get(job.workspace_id).catch(()=>null);
 if(!workspace)return finish(job.id,owner,{status:'failed',stage:'failed',error:'This customer no longer exists.'});
 const files=[...(job.files||[])];
 const save=async(patch:any={})=>{job=await heartbeat(job.id,owner,{files,...patch});return job;};
 const cancelled=()=>job.status==='cancel_requested';
 const doneCount=()=>files.filter(f=>['indexed','failed','refused'].includes(f.stage)).length;
 for(const file of files){
  if(['indexed','failed','refused'].includes(file.stage))continue;
  if(cancelled())break;
  // A file started by an earlier attempt that did not finish: drop what it staged and read it again.
  if(file.sources?.length){await discardStaged(service,file.sources);file.sources=[];}
  file.stage='reading';file.error='';await save({stage:'reading '+file.name});
  try{
   const bytes=await readFile(path.join(jobRoot(),job.payload.dir,String(file.index)));
   const outcome=await readUpload(file.name,bytes,{extract,title:file.title||''});
   file.refused=outcome.refused;file.skipped=outcome.skipped;
   const message=noSourceMessage(file.name,outcome);
   if(message){file.stage=outcome.refused.length?'refused':'failed';file.error=message;await save({progress:{done:doneCount(),total:files.length+1}});continue;}
   file.stage='indexing';file.chunks_total=0;file.chunks_done=0;
   for(const draft of outcome.sources){
    if(cancelled())break;
    const fields=sourceFields(draft);
    const source=await indexKnowledge({asServiceRole:service},workspace,fields,{activate:false,
     writeBatch:(source:any,run:any)=>atomic('knowledge-source:'+source.id,run),
     onCreated:async(source:any)=>{file.sources.push({id:source.id,title:source.title,chunk_count:source.chunk_count||0,live:false,done:0});file.chunks_total+=source.chunk_count||0;await save();},
     onBatch:async(done:number,_total:number,source:any)=>{
      const entry=file.sources.find((s:any)=>s.id===source.id);if(entry)entry.done=done;
      file.chunks_done=file.sources.reduce((n:number,s:any)=>n+(s.done||0),0);await save();
     }});
    const entry=file.sources.find((s:any)=>s.id===source.id);if(entry&&source.status==='failed')entry.failed=true;
   }
   if(cancelled())break;
   file.stage='indexed';
  }catch(error){
   if(error instanceof LeaseLost)throw error;
   await discardStaged(service,file.sources||[]).catch(()=>{});file.sources=[];
   file.stage='failed';file.error=safeError(error);
  }
  await save({progress:{done:doneCount(),total:files.length+1}});
 }
 if(cancelled()){
  for(const file of files)if(file.sources?.length){await discardStaged(service,file.sources);file.sources=file.sources.filter((s:any)=>s.live);}
  return finish(job.id,owner,{files,status:'cancelled',stage:'cancelled',event:{kind:'cancelled'}});
 }
 // Every file has been read: make this upload's new sources live together.
 const staged=files.flatMap(f=>f.stage==='indexed'?(f.sources||[]).filter((s:any)=>!s.live&&!s.failed):[]);
 await save({stage:'activating'});
 if(staged.length)await atomic('knowledge-activate:'+workspace.id,()=>activateSources({asServiceRole:service},workspace,staged.map((s:any)=>s.id)));
 for(const s of staged)s.live=true;
 const failed=files.filter(f=>f.stage!=='indexed').length,sources=files.reduce((n,f)=>n+(f.sources||[]).filter((s:any)=>s.live).length,0);
 const chunks=files.reduce((n,f)=>n+(f.sources||[]).filter((s:any)=>s.live).reduce((m:number,s:any)=>m+(s.chunk_count||0),0),0);
 const status=failed===0?'completed':failed===files.length?'failed':'partially_failed';
 return finish(job.id,owner,{files,status,stage:status,progress:{done:files.length+1,total:files.length+1},counts:{files:files.length,files_done:files.length-failed,files_failed:failed,sources,chunks},
  error:status==='failed'?(files[0]?.error||'Nothing in this upload could be added.'):'',result:{sources:files.flatMap(f=>(f.sources||[]).filter((s:any)=>s.live).map((s:any)=>({id:s.id,title:s.title,chunk_count:s.chunk_count})))},event:{kind:status}});
}

// Spec v3.1 ANA-03 and MIG-02: a job that is not an upload (conversation analysis, guidance archive). work() gets the
// workspace and a context whose step() saves a checkpoint and progress under the lease (and throws LeaseLost if
// another worker took the job over); cancelled() is true once the business asked to cancel. A restart resumes from
// the last checkpoint. The result is stored on the job; a thrown error ends it as failed with a safe message.
export async function runCheckpointedJob(claimed:any,{service,owner=PROCESS_ID,work,failure='This job could not be completed. Try again.'}:{service:any,owner?:string,work:(workspace:any,context:any)=>Promise<any>,failure?:string}){
 let job=claimed;
 const workspace=await service.entities.Workspace.get(job.workspace_id).catch(()=>null);
 if(!workspace)return finish(job.id,owner,{status:'failed',stage:'failed',error:'This customer no longer exists.',event:{kind:'failed'}});
 const context={
  checkpoint:{...(job.checkpoint||{})},
  payload:job.payload||{},
  cancelled:()=>job.status==='cancel_requested',
  step:async(stage:string,{done,total,checkpoint}:{done?:number,total?:number,checkpoint?:any}={})=>{
   if(checkpoint)context.checkpoint={...context.checkpoint,...checkpoint};
   job=await heartbeat(job.id,owner,{stage,checkpoint:context.checkpoint,...(Number.isFinite(done)&&Number.isFinite(total)?{progress:{done,total}}:{})});
   return job;
  },
 };
 let result;
 try{result=await work(workspace,context);}
 catch(error){
  if(error instanceof LeaseLost)throw error;
  return finish(job.id,owner,{status:'failed',stage:'failed',error:safeError(error,failure),event:{kind:'failed'}});
 }
 if(context.cancelled())return finish(job.id,owner,{status:'cancelled',stage:'cancelled',event:{kind:'cancelled'}});
 const total=Math.max(1,Number(job.progress?.total)||1);
 return finish(job.id,owner,{status:'completed',stage:'completed',progress:{done:total,total},result:result??null,counts:result?.counts||job.counts||{},event:{kind:'completed'}});
}

// Customer actions on a job.
export async function cancelJob(id:string){
 return mutateJob(id,(job:any)=>{
  if(job.status==='queued')return {status:'cancelled',stage:'cancelled',finished_at:now(),event:{kind:'cancelled'}};
  if(job.status==='processing')return {status:'cancel_requested',event:{kind:'cancel_requested'}};
  return null;
 });
}
export async function retryJob(id:string){
 return mutateJob(id,(job:any)=>{
  if(!['failed','partially_failed'].includes(job.status)||job.dismissed===true||job.retryable===false)return null;
  const files=(job.files||[]).map((f:any)=>f.stage==='failed'?{...f,stage:'queued',error:''}:f);
  return {status:'queued',stage:'queued',attempts:0,error:'',finished_at:'',files,progress:{done:files.filter((f:any)=>f.stage!=='queued').length,total:files.length+1},event:{kind:'retried'}};
 });
}

// v0.7 uploads: the deadline. A processing job with no live lease that has reported nothing for stuckMs is stopped
// here, under the job's own lock (a worker that takes it over first renews the lease, and the check then fails).
// Files that had not finished are marked failed with a plain reason, anything they had staged is removed (it was
// never used by the assistant), and the business can retry or remove the job. Called by the console's status read
// for one workspace and by every worker for all of them, so it works with or without a worker running.
export async function failStuckJobs({workspaceId='',env=process.env,at=Date.now()}:{workspaceId?:string,env?:any,at?:number}={}){
 const filter:any={status:{$in:['processing','cancel_requested']}};if(workspaceId)filter.workspace_id=workspaceId;
 const stopped:any[]=[];
 for(const row of await jobs().filter(filter,'created_date',200)){
  if(!isStuck(row,at,env))continue;
  let staged:any[]=[];
  const job=await mutateJob(row.id,(job:any)=>{
   if(!isStuck(job,at,env))return null;
   if(job.status==='cancel_requested'){staged=(job.files||[]).flatMap((f:any)=>(f.sources||[]).filter((s:any)=>!s.live));return {status:'cancelled',stage:'cancelled',lease_owner:'',lease_expires_at:'',finished_at:now(),event:{kind:'cancelled',reason:'deadline'}};}
   const files=(job.files||[]).map((f:any)=>{
    const live=(f.sources||[]).length>0&&(f.sources||[]).every((s:any)=>s.live);
    if(['failed','refused'].includes(f.stage)||live)return f;
    staged.push(...(f.sources||[]).filter((s:any)=>!s.live));
    return {...f,stage:'failed',sources:[],error:'Processing stopped before this file finished. Nothing from it is in use. Retry it, or remove it.'};
   });
   const failed=files.filter((f:any)=>f.stage!=='indexed').length;
   const status=files.length&&failed<files.length?'partially_failed':'failed';
   return {files,status,stage:status,lease_owner:'',lease_expires_at:'',finished_at:now(),
    error:'This stopped responding and was stopped after '+Math.round(jobLimits(env).stuckMs/60_000)+' minutes without progress. Retry it, or remove it.',event:{kind:'deadline'}};
  });
  if(staged.length&&job.type==='knowledge_upload')await discardStaged({entities:entities('jobs')},staged).catch(()=>{});
  if(TERMINAL.includes(job.status))stopped.push(job);
 }
 return stopped;
}

// v0.7 uploads: Remove on a finished job hides it from the console. Anything a failed or cancelled upload had staged is
// removed with its saved files; knowledge that went live stays on the Knowledge page (delete it there).
export async function dismissJob(id:string){
 let staged:any[]=[];
 const job=await mutateJob(id,(job:any)=>{
  if(!TERMINAL.includes(job.status)||job.dismissed===true)return null;
  staged=(job.files||[]).flatMap((f:any)=>(f.sources||[]).filter((s:any)=>!s.live));
  return {dismissed:true,event:{kind:'removed'}};
 });
 if(job.dismissed===true){
  if(staged.length&&job.type==='knowledge_upload')await discardStaged({entities:entities('jobs')},staged).catch(()=>{});
  if(job.payload?.dir)await rm(path.join(jobRoot(),job.payload.dir),{recursive:true,force:true}).catch(()=>{});
 }
 return job;
}

// Removes the saved files of jobs that ended long ago, and the job rows themselves after the keep period.
export async function pruneJobs(env=process.env){
 const cutoff=new Date(Date.now()-jobLimits(env).keepDays*86_400_000).toISOString();
 let removed=0;
 for(const job of (await jobs().filter({status:{$in:TERMINAL}},'created_date',500)).filter((job:any)=>String(job.finished_at||job.updated_date||'')<cutoff)){
  if(job.payload?.dir)await rm(path.join(jobRoot(),job.payload.dir),{recursive:true,force:true}).catch(()=>{});
  await jobs().delete(job.id);removed++;
 }
 return removed;
}
