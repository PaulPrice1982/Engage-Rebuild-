// v0.7 uploads: what the console is told about everything a business has uploaded or saved that the server is still
// working on, read from the database only (never from one server's memory), so a reload, a second browser, another
// member of staff or another server instance all see the same state.
//
// workspaceJobsView(workspaceId) is the one read a page makes for all of its workspace's uploads: active jobs, failed
// or partly failed jobs until they are retried or removed, and jobs that finished in the last 30 minutes. It first
// applies the deadline (failStuckJobs) for that workspace, then says for each finished knowledge upload whether the
// assistant uses its sources now ("in use": approved, ready and not archived, the same rule the reply path applies
// through the knowledge revision) or whether they wait for approval. poll_after_ms tells the page when to ask again,
// or null when nothing is running.
import {entity} from '../runtime/store.ts';
import {publicJob,failStuckJobs,ACTIVE,TERMINAL} from './jobs.ts';

export const RECENT_MS=30*60_000;
export const POLL={running:2000,queued:5000};

export async function workspaceJobsView(workspaceId:string,{at=Date.now(),env=process.env,types=null as string[]|null,limit=50}={}){
 await failStuckJobs({workspaceId,env,at});
 const rows=await entity('BackgroundJob').filter({workspace_id:workspaceId},'-created_date',Math.min(100,Math.max(1,limit)));
 const shown=rows.filter((job:any)=>job.workspace_id===workspaceId&&job.dismissed!==true&&(!types||types.includes(job.type))&&(
  ACTIVE.includes(job.status)||['failed','partially_failed'].includes(job.status)||
  (TERMINAL.includes(job.status)&&Date.parse(job.finished_at||job.updated_date||'')+RECENT_MS>at)));
 const views=shown.map((job:any)=>publicJob(job,{at,env}));
 // In use, from the knowledge rows themselves (one indexed read for all finished uploads on the page).
 const ids=[...new Set(views.filter((v:any)=>v.type==='knowledge_upload').flatMap((v:any)=>v.files.flatMap((f:any)=>f.sources.filter((s:any)=>s.live).map((s:any)=>s.id))))].slice(0,500);
 const sources=new Map<string,any>();
 if(ids.length)for(const row of await entity('KnowledgeSource').filter({workspace_id:workspaceId,id:{$in:ids}},'-created_date',500))sources.set(row.id,row);
 for(const view of views as any[]){
  if(view.type==='knowledge_upload'){
   for(const file of view.files)for(const source of file.sources){
    const row=sources.get(source.id);
    source.in_use=!!(source.live&&row&&row.approved===true&&row.status==='ready'&&row.archived!==true);
    source.removed=!!(source.live&&!row);
   }
   const live=view.files.flatMap((f:any)=>f.sources.filter((s:any)=>s.live&&!s.removed));
   view.ready_detail=!['ready','partly_failed'].includes(view.state)?'':!live.length?'nothing_added':live.every((s:any)=>s.in_use)?'in_use':live.some((s:any)=>s.in_use)?'partly_in_use':'awaiting_approval';
  }else if(view.type==='journey_import')view.ready_detail=view.state==='ready'?'draft_unpublished':'';
  // RC2: a read instant-reply CSV is only a preview until Save; it never reads as finished or live before that.
  else if(view.type==='instant_reply_import')view.ready_detail=view.state!=='ready'?'':view.result?.saved_at?'saved':'preview_ready';
  else view.ready_detail=view.state==='ready'?'finished':'';
 }
 const running=views.some((v:any)=>['processing','cancelling'].includes(v.state)),queued=views.some((v:any)=>v.state==='queued');
 return {jobs:views,poll_after_ms:running?POLL.running:queued?POLL.queued:null,checked_at:new Date(at).toISOString()};
}
