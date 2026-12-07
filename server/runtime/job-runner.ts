// Spec v3.1 UP-01b: runs background jobs, in server/worker.ts (separate worker processes) or, when ENGAGE_ROLE is
// 'all' (one process, the pre-v3.1 layout), inside the API process. Bounded: ENGAGE_WORKER_CONCURRENCY jobs at once in
// this process (default 1), on top of the per-customer and global limits enforced when a job is claimed.
import {entities} from './store.ts';
import {integrations,extractDocument} from './integrations.ts';
import {PROCESS_ID} from './coordination.ts';
import {claimNextJob,runUploadJob,LeaseLost,mutateJob} from '../shared/jobs.ts';
import {readUpload,noSourceMessage,sourceFields} from '../shared/knowledge-ingest.ts';
import {indexKnowledge,activateSources} from '../shared/knowledge.ts';

export type JobHandler=(job:any,context:{service:any,owner:string})=>Promise<any>;
const handlers=new Map<string,JobHandler>();
export const registerJobHandler=(type:string,handler:JobHandler)=>{handlers.set(type,handler);};
registerJobHandler('knowledge_upload',(job,{service,owner})=>runUploadJob(job,{service,owner,extract:extractDocument,readUpload,noSourceMessage,sourceFields,indexKnowledge,activateSources}));

export async function runOneJob({owner=PROCESS_ID,service={entities:entities('worker'),integrations}}:{owner?:string,service?:any}={}){
 const job=await claimNextJob({owner,types:[...handlers.keys()]});
 if(!job)return null;
 const handler=handlers.get(job.type)!;
 try{return await handler(job,{service,owner});}
 catch(error){
  if(error instanceof LeaseLost)return null;// another worker took the job over after this one stalled
  console.error(JSON.stringify({event:'job_failed',job:job.id,type:job.type,message:error instanceof Error?error.message.slice(0,200):'unknown'}));
  // Released for another attempt (attempts are capped when it is claimed again).
  await mutateJob(job.id,(row:any)=>row.lease_owner===owner?{status:row.status==='cancel_requested'?'cancel_requested':'processing',lease_owner:'',lease_expires_at:'',event:{kind:'attempt_failed'}}:null).catch(()=>{});
  return null;
 }
}

export function startJobRunner({concurrency=Math.max(1,Math.floor(Number(process.env.ENGAGE_WORKER_CONCURRENCY))||1),pollMs=Math.max(200,Number(process.env.ENGAGE_WORKER_POLL_MS)||1000)}:{concurrency?:number,pollMs?:number}={}){
 let stopped=false,active=0;const idle:(()=>void)[]=[];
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
 return async()=>{stopped=true;if(active)await new Promise<void>(resolve=>idle.push(resolve));};
}
