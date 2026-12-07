import {useCallback,useEffect,useRef,useState} from 'react';
import {Loader2} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// Spec v3.1 UP-02/UP-03: uploads being read in the background, from the server's own record of each job.
// The list is read from the server, so it survives a reload, a second tab or a dropped connection; it is polled while
// any job is active. A job only shows "Added" once the server reports it finished; progress never shows 100% early.
// Cancel and Retry are sent to the server and the panel shows the result the server returns.
const STAGE={queued:'Waiting',starting:'Starting',reading:'Reading',indexing:'Indexing',indexed:'Added',failed:'Could not be added',refused:'Refused'};
const STATUS={queued:'Waiting to start',processing:'Reading',cancel_requested:'Cancelling…',completed:'Added',partially_failed:'Partly added',failed:'Not added',cancelled:'Cancelled'};
const ACTIVE=['queued','processing','cancel_requested'];
const RECENT_MS=30*60*1000;
// The "review and approve" line is hidden once every source the job added is approved on the Knowledge list (the job
// record keeps the live flag from when it finished, so the current list is the honest answer).
const awaitingNone=(job,approvedIds)=>{const ids=job.files.flatMap(f=>f.sources.map(s=>s.id)).filter(Boolean);return !!approvedIds&&ids.length>0&&ids.every(id=>approvedIds.has(id));};

export default function UploadJobs({workspace,onFinished,refreshKey=0,approvedIds=null}){
 const [jobs,setJobs]=useState([]),[error,setError]=useState(''),[pending,setPending]=useState({}),[offline,setOffline]=useState(false);
 const known=useRef(new Map());
 const load=useCallback(async()=>{
  try{
   const {data}=await base44.functions.invoke('manageJobs',{action:'list',workspaceId:workspace.id,type:'knowledge_upload',limit:20});
   const list=(data?.jobs||[]).filter(job=>ACTIVE.includes(job.status)||Date.now()-Date.parse(job.finished_at||job.updated_date||0)<RECENT_MS);
   // Tell the knowledge list to reload once a job this tab saw as active has finished.
   let finished=false;for(const job of list){const before=known.current.get(job.id);if(before&&ACTIVE.includes(before)&&!ACTIVE.includes(job.status))finished=true;known.current.set(job.id,job.status);}
   setJobs(list);setOffline(false);if(finished)onFinished?.();
  }catch{setOffline(true);}
 },[workspace.id,onFinished]);
 useEffect(()=>{load();},[load,refreshKey]);
 const active=jobs.some(job=>ACTIVE.includes(job.status));
 // Polled every second while a job is active, so a finished job never sits on "Waiting to start 0%" for long.
 useEffect(()=>{if(!active)return;const timer=setInterval(load,1000);return()=>clearInterval(timer);},[active,load]);
 useEffect(()=>{const onFocus=()=>load();window.addEventListener('focus',onFocus);return()=>window.removeEventListener('focus',onFocus);},[load]);
 const act=async(job,action)=>{
  setError('');setPending(p=>({...p,[job.id]:action}));
  try{const {data}=await base44.functions.invoke('manageJobs',{action,workspaceId:workspace.id,jobId:job.id});setJobs(list=>list.map(item=>item.id===job.id?data.job:item));known.current.set(job.id,data.job.status);}
  catch(err){const data=err?.response?.data;setError(data?.error||(action==='cancel'?'The upload could not be cancelled.':'The upload could not be retried.'));if(data?.job)setJobs(list=>list.map(item=>item.id===job.id?data.job:item));}
  finally{setPending(p=>{const next={...p};delete next[job.id];return next;});}
 };
 if(!jobs.length)return offline?<p role="status" className="ep-notice">Upload progress could not be checked. Retrying…</p>:null;
 return <section aria-label="Uploads in progress" className="ep-card mb-4 space-y-3">
  <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Uploads</h3>{offline&&<span role="status" className="text-xs text-muted-foreground">Reconnecting…</span>}</div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <ul className="space-y-3">{jobs.map(job=>{const busy=!!pending[job.id];return <li key={job.id} className="rounded border p-3" data-status={job.status}>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="text-sm"><strong>{job.files.map(f=>f.name).join(', ')}</strong> <span className="ml-1 text-muted-foreground">{STATUS[job.status]||job.status}</span></div>
    <div className="flex gap-2">
     {job.can_cancel&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act(job,'cancel')}>{pending[job.id]==='cancel'?'Cancelling…':'Cancel'}</Button>}
     {job.can_retry&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act(job,'retry')}>{pending[job.id]==='retry'?'Retrying…':'Retry failed files'}</Button>}
    </div>
   </div>
   {ACTIVE.includes(job.status)&&<div className="mt-2 flex items-center gap-2"><Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin"/><progress className="h-2 w-full" max={100} value={job.progress.percent} aria-label={'Progress for '+job.files.map(f=>f.name).join(', ')}/><span className="text-xs tabular-nums">{job.progress.percent}%</span></div>}
   <ul className="mt-2 space-y-1 text-xs">{job.files.map(file=><li key={file.index}>
    <span className="font-medium">{file.name}</span>: {STAGE[file.stage]||file.stage}
    {file.chunks_total>0&&file.stage==='indexing'?' ('+file.chunks_done+' of '+file.chunks_total+' passages)':''}
    {file.sources.length>0&&file.stage==='indexed'?' as '+file.sources.length+(file.sources.length===1?' source':' sources')+(file.sources.every(s=>s.live)?'':' (not yet live)'):''}
    {file.error&&<span className="block text-destructive">{file.error}</span>}
    {[...file.refused.map(r=>r.file+': '+r.message),...file.skipped.map(s=>s.file+': '+s.reason)].map(note=><span key={note} className="block text-muted-foreground">{note}</span>)}
   </li>)}</ul>
   {job.status==='completed'&&!awaitingNone(job,approvedIds)&&<p className="mt-2 text-xs text-muted-foreground">Review and approve the new knowledge below before your assistant uses it{workspace.auto_approve_sources?' (auto approve is on, so it is already approved)':''}.</p>}
  </li>;})}</ul>
 </section>;
}
