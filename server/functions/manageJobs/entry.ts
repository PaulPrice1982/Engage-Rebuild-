// Spec v3.1 UP-02, UP-03: the console's view of background jobs (uploads, conversation analysis).
//   get    { workspaceId, jobId }      one job, with per-file stages, counts and truthful progress
//   list   { workspaceId, active? }    the customer's recent jobs (active only when active is true)
//   cancel { workspaceId, jobId }      queued: cancelled now; processing: stops after the current step, removing
//                                      anything it had staged; finished jobs cannot be cancelled
//   retry  { workspaceId, jobId }      failed or partly failed: runs the failed files again
//   remove { workspaceId, jobId }      a finished job: hides it, removing anything a failed upload had staged
// v0.7 uploads: list with recent:true is the page's one status read for every upload of the workspace
// (shared/upload-status.ts): it applies the deadline, says what is in use, and returns poll_after_ms.
// Every action is limited to the caller's own workspace; a job of another workspace reads as not found.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {entity} from '../../runtime/store.ts';
import {publicJob,cancelJob,retryJob,dismissJob,failStuckJobs,ACTIVE,TERMINAL} from '../../shared/jobs.ts';
import {workspaceJobsView} from '../../shared/upload-status.ts';

export default async function(req:Request,{store=()=>entity('BackgroundJob'),cancel=cancelJob,retry=retryJob,remove=dismissJob,view=workspaceJobsView}:any={}){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Please sign in again.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  const auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const jobs=store(),workspaceId=auth.workspace.id;
  const own=async()=>{const job=typeof body.jobId==='string'?await jobs.get(body.jobId).catch(()=>null):null;return job&&job.workspace_id===workspaceId?job:null;};
  if(body.action==='list'&&body.recent===true){
   const types=Array.isArray(body.types)?body.types.map(String).slice(0,10):typeof body.type==='string'&&body.type?[body.type]:null;
   return Response.json(await view(workspaceId,{types}));
  }
  if(body.action==='list'){
   const rows=await jobs.filter(body.active===true?{workspace_id:workspaceId,status:{$in:ACTIVE}}:{workspace_id:workspaceId,...(body.type?{}:{type:{$ne:'handover'}})},'-created_date',Math.min(50,Math.max(1,Number(body.limit)||20)));
   return Response.json({jobs:rows.filter((row:any)=>!body.type||row.type===body.type).map((row:any)=>publicJob(row))});
  }
  if(!['get','cancel','retry','remove'].includes(body.action))return Response.json({error:'Unknown action.'},{status:400});
  // The deadline applies to every read, so a job no worker is running reads as failed, not as still working.
  if(body.action==='get')await failStuckJobs({workspaceId}).catch(()=>{});
  const job=await own();
  if(!job)return Response.json({error:'This job was not found.'},{status:404});
  if(body.action==='get')return Response.json({job:publicJob(job)});
  if(body.action==='cancel'){
   if(!['queued','processing','cancel_requested'].includes(job.status))return Response.json({error:'This job has already finished.',job:publicJob(job)},{status:409});
   return Response.json({job:publicJob(await cancel(job.id))});
  }
  if(body.action==='remove'){
   if(!TERMINAL.includes(job.status))return Response.json({error:'Cancel this upload before removing it.',job:publicJob(job)},{status:409});
   return Response.json({job:publicJob(await remove(job.id))});
  }
  if(!['failed','partially_failed'].includes(job.status)||job.dismissed===true)return Response.json({error:'Only a failed job can be retried.',job:publicJob(job)},{status:409});
  return Response.json({job:publicJob(await retry(job.id))});
 }catch{return Response.json({error:'The job could not be read. Try again.'},{status:500});}
}
