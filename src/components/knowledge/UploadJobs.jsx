import {useEffect,useMemo,useRef,useState} from 'react';
import {Loader2} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {jobsFeed,isActive,jobState,statusLine,fileLine,stepText,resultLine,deadlineLine} from '@/lib/workspaceJobs';

// Spec v3.1 UP-02/UP-03, v0.7 uploads: uploads being worked on in the background, from the server's own record of each
// job. Every panel on a page shares one feed (src/lib/workspaceJobs.js), so the page makes one request for all of the
// workspace's jobs, polls with backoff only while something is active, and stops when nothing is. The list survives a
// reload, a second tab, another member of staff and another server, because it is only ever the server's record.
// Nothing is called ready before the server says so, and "In use by your assistant" only when the server reports
// the assistant's reply path uses it. Cancel, Retry and Remove are sent to the server and the panel shows its answer.
// types: which job types this panel shows (default knowledge uploads).
const TERMINAL=state=>['ready','partly_failed','failed','cancelled'].includes(state);
const TYPE_TITLE={knowledge_upload:'Knowledge upload',journey_import:'Conversations to journeys',conversation_analysis:'Conversation analysis',customer_export:'Data export',instant_reply_import:'Instant reply import'};

export default function UploadJobs({workspace,onFinished,refreshKey=0,types=['knowledge_upload'],title='Uploads'}){
 const feed=useMemo(()=>jobsFeed(base44.functions,workspace.id),[workspace.id]);
 const [snapshot,setSnapshot]=useState(feed.state),[error,setError]=useState(''),[pending,setPending]=useState({});
 const known=useRef(new Map()),finishedRef=useRef(onFinished);
 finishedRef.current=onFinished;
 useEffect(()=>feed.subscribe(next=>{
  // Tell the page to reload its lists once a job this tab saw as active has finished.
  let finished=false;
  for(const job of next.jobs){const before=known.current.get(job.id);if(before&&!TERMINAL(before)&&TERMINAL(jobState(job)))finished=true;known.current.set(job.id,jobState(job));}
  setSnapshot(next);if(finished)finishedRef.current?.();
 }),[feed]);
 useEffect(()=>{void feed.refresh();},[feed,refreshKey]);
 useEffect(()=>{const onFocus=()=>{void feed.refresh();};window.addEventListener('focus',onFocus);return()=>window.removeEventListener('focus',onFocus);},[feed]);
 const jobs=(snapshot.jobs||[]).filter(job=>types.includes(job.type));
 const act=async(job,action)=>{
  setError('');setPending(p=>({...p,[job.id]:action}));
  try{const {data}=await base44.functions.invoke('manageJobs',{action,workspaceId:workspace.id,jobId:job.id});known.current.set(job.id,jobState(data.job));feed.put(data.job);}
  catch(err){const data=err?.response?.data;setError(data?.error||(action==='cancel'?'The upload could not be cancelled.':action==='remove'?'The upload could not be removed.':'The upload could not be retried.'));if(data?.job)feed.put(data.job);}
  finally{setPending(p=>{const next={...p};delete next[job.id];return next;});}
 };
 if(!jobs.length)return snapshot.offline?<p role="status" className="ep-notice">Upload progress could not be checked. Retrying…</p>:null;
 return <section aria-label={title} className="ep-card mb-4 space-y-3">
  <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{title}</h3>{snapshot.offline&&<span role="status" className="text-xs text-muted-foreground">Reconnecting… The last status from the server is shown.</span>}</div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <ul className="space-y-3">{jobs.map(job=>{const busy=!!pending[job.id],state=jobState(job),names=(job.files||[]).map(f=>f.name).join(', ')||TYPE_TITLE[job.type]||'Upload';
   const result=resultLine(job),deadline=deadlineLine(job);
   return <li key={job.id} className="rounded border p-3" data-status={job.status} data-state={state}>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="text-sm"><strong>{names}</strong> <span className="ml-1 text-muted-foreground" role="status">{statusLine(job,{autoApprove:workspace.auto_approve_sources===true})}</span></div>
    <div className="flex gap-2">
     {job.can_cancel&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act(job,'cancel')}>{pending[job.id]==='cancel'?'Cancelling…':'Cancel'}</Button>}
     {job.can_retry&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act(job,'retry')}>{pending[job.id]==='retry'?'Retrying…':'Retry failed files'}</Button>}
     {job.can_remove&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>act(job,'remove')}>{pending[job.id]==='remove'?'Removing…':state==='ready'?'Hide':'Remove'}</Button>}
    </div>
   </div>
   {isActive(job)&&state!=='cancelling'&&<div className="mt-2 flex items-center gap-2"><Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin"/><progress className="h-2 w-full" max={100} value={job.progress?.percent||0} aria-label={'Progress for '+names}/><span className="text-xs tabular-nums">{job.progress?.percent||0}%</span></div>}
   {state==='processing'&&<p className="mt-1 text-xs text-muted-foreground">Step: {stepText(job.stage)}</p>}
   {deadline&&<p className="mt-1 text-xs text-muted-foreground">{deadline}</p>}
   {job.error&&!isActive(job)&&<p className="mt-1 text-xs text-destructive">{job.error}</p>}
   {(job.files||[]).length>0&&<ul className="mt-2 space-y-1 text-xs">{job.files.map(file=><li key={file.index}>
    <span className="font-medium">{file.name}</span>: {fileLine(file,job)}
    {file.error&&<span className="block text-destructive">{file.error}</span>}
    {[...(file.refused||[]).map(r=>r.file+': '+r.message),...(file.skipped||[]).map(s=>s.file+': '+s.reason)].map(note=><span key={note} className="block text-muted-foreground">{note}</span>)}
   </li>)}</ul>}
   {result&&<p className="mt-2 text-xs">{result}</p>}
  </li>;})}</ul>
 </section>;
}
