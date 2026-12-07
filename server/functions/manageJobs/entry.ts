// Spec v3.1 UP-02, UP-03: the console's view of background jobs (uploads, conversation analysis).
//   get    { workspaceId, jobId }      one job, with per-file stages, counts and truthful progress
//   list   { workspaceId, active? }    the customer's recent jobs (active only when active is true)
//   cancel { workspaceId, jobId }      queued: cancelled now; processing: stops after the current step, removing
//                                      anything it had staged; finished jobs cannot be cancelled
//   retry  { workspaceId, jobId }      failed or partly failed: runs the failed files again
// Every action is limited to the caller's own workspace; a job of another workspace reads as not found.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {entity} from '../../runtime/store.ts';
import {publicJob,cancelJob,retryJob,ACTIVE} from '../../shared/jobs.ts';

export default async function(req:Request,{store=()=>entity('BackgroundJob'),cancel=cancelJob,retry=retryJob}:any={}){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Please sign in again.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  const auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const jobs=store(),workspaceId=auth.workspace.id;
  const own=async()=>{const job=typeof body.jobId==='string'?await jobs.get(body.jobId).catch(()=>null):null;return job&&job.workspace_id===workspaceId?job:null;};
  if(body.action==='list'){
   const rows=await jobs.filter(body.active===true?{workspace_id:workspaceId,status:{$in:ACTIVE}}:{workspace_id:workspaceId,...(body.type?{}:{type:{$ne:'handover'}})},'-created_date',Math.min(50,Math.max(1,Number(body.limit)||20)));
   return Response.json({jobs:rows.filter((row:any)=>!body.type||row.type===body.type).map(publicJob)});
  }
  if(!['get','cancel','retry'].includes(body.action))return Response.json({error:'Unknown action.'},{status:400});
  const job=await own();
  if(!job)return Response.json({error:'This job was not found.'},{status:404});
  if(body.action==='get')return Response.json({job:publicJob(job)});
  if(body.action==='cancel'){
   if(!['queued','processing','cancel_requested'].includes(job.status))return Response.json({error:'This job has already finished.',job:publicJob(job)},{status:409});
   return Response.json({job:publicJob(await cancel(job.id))});
  }
  if(!['failed','partially_failed'].includes(job.status))return Response.json({error:'Only a failed job can be retried.',job:publicJob(job)},{status:409});
  return Response.json({job:publicJob(await retry(job.id))});
 }catch{return Response.json({error:'The job could not be read. Try again.'},{status:500});}
}
