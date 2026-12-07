// v0.7 uploads: one status model and one live feed for everything a workspace has uploaded that the server is still
// working on (knowledge files, Upload and go, Conversation Web journeys, conversation analysis, exports).
//
// Status model (the server's own words, from manageJobs list recent:true; see server/shared/upload-status.ts):
//   queued      "Uploaded. Waiting to start"         the file is stored, no worker has started it yet
//   processing  "Uploaded, processing" + percent and step
//   cancelling  "Cancelling…"
//   ready       "In use by your assistant" only when the server says the reply path uses it (ready_detail in_use);
//               otherwise "Added to your knowledge. Approve it…" or "Added to your draft. Not published yet"
//   partly_failed / failed  per-file reasons, with Retry and Remove
//   cancelled
// The page never decides a job is finished by itself: every label comes from the latest server read.
//
// jobsFeed(functions, workspaceId) is shared by every panel on a page, so a page makes ONE request for all of its
// workspace's jobs. It polls only while something is queued, processing or cancelling: every 2 seconds while things
// change (or the server's poll_after_ms), backing off by half again up to 15 seconds while nothing changes, and
// stopping when nothing is active. A failed read is retried with backoff and shows "Reconnecting".
import {journeySummary} from './conversationWebView.js';

export const ACTIVE_STATES=['queued','processing','cancelling'];
export const POLL_BASE_MS=2000,POLL_MAX_MS=15000;
const FROM_STATUS={queued:'queued',processing:'processing',cancel_requested:'cancelling',completed:'ready',partially_failed:'partly_failed',failed:'failed',cancelled:'cancelled'};
export const jobState=job=>job?.state||FROM_STATUS[job?.status]||String(job?.status||'');
export const isActive=job=>ACTIVE_STATES.includes(jobState(job));
const clock=iso=>{const d=new Date(iso);return Number.isNaN(d.getTime())?'':String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');};
const plural=(n,word)=>n+' '+word+(n===1?'':'s');

// The step a running job is on, in plain words.
export function stepText(stage){
 const value=String(stage||'');
 if(!value||value==='queued'||value==='starting')return 'Starting';
 if(value.startsWith('reading '))return 'Reading '+value.slice(8);
 if(value==='activating')return 'Putting it in place';
 return value.charAt(0).toUpperCase()+value.slice(1).replace(/_/g,' ');
}

// The one line that says where a job is.
export function statusLine(job,{autoApprove=false}={}){
 const state=jobState(job),files=job?.files||[];
 if(state==='queued')return job.waiting_long?'Uploaded. Waiting to start: this is taking longer than usual':'Uploaded. Waiting to start';
 if(state==='processing')return job.stalled?'Uploaded, processing. Paused while it is picked up again':'Uploaded, processing';
 if(state==='cancelling')return 'Cancelling…';
 if(state==='cancelled')return 'Cancelled. Nothing from it is in use';
 if(state==='failed')return 'Not added';
 if(state==='partly_failed'){const failed=files.filter(f=>['failed','refused'].includes(f.stage)).length;return 'Partly added: '+failed+' of '+plural(files.length,'file')+' could not be added';}
 if(state!=='ready')return state;
 if(job.type==='journey_import')return 'Added to your draft. Not published yet';
 // RC2: an instant reply import is a preview until Save, and live only once the server has saved it.
 if(job.type==='instant_reply_import'){
  if(job.ready_detail!=='saved')return 'File read. Nothing is saved until you check the preview and choose Save';
  const saved=Number(job.result?.saved)||0;
  return saved?saved+(saved===1?' instant reply':' instant replies')+' saved and live for visitors':'Saved. No replies were added';
 }
 if(job.type!=='knowledge_upload')return 'Finished';
 const detail=job.ready_detail||'';
 if(detail==='in_use')return 'In use by your assistant';
 if(detail==='partly_in_use')return 'Added. Some of it is in use by your assistant; the rest is awaiting your approval';
 if(detail==='nothing_added')return 'Finished. Nothing new was added';
 return autoApprove?'Added to your knowledge. Checking it is in use…':'Added to your knowledge. Approve it to put it in use';
}

// One file's line.
export function fileLine(file,job){
 const stage=String(file?.stage||'');
 if(stage==='refused')return 'Refused';
 if(stage==='failed')return 'Could not be added';
 if(stage==='queued')return TERMINAL_STATES.includes(jobState(job))?'Not started':'Received, waiting';
 if(stage==='reading')return 'Reading';
 if(stage==='indexing')return 'Reading and indexing'+(file.chunks_total>0?' ('+file.chunks_done+' of '+file.chunks_total+' passages)':'');
 if(stage==='indexed'){
  if(!['ready','partly_failed'].includes(jobState(job)))return 'Read. Goes in with the other files when they are done';
  const sources=(file.sources||[]).filter(s=>s.live&&!s.removed);
  if(!sources.length)return 'Added';
  const inUse=sources.filter(s=>s.in_use).length;
  return 'Added as '+plural(sources.length,'source')+(inUse===sources.length?', in use by your assistant':inUse?', '+inUse+' in use':', awaiting approval');
 }
 return stage;
}
export const TERMINAL_STATES=['ready','partly_failed','failed','cancelled'];

// What a finished job did, for the jobs that report a result of their own.
export function resultLine(job){
 if(job?.type==='journey_import'&&jobState(job)==='ready')return journeySummary(job);
 return '';
}
export function deadlineLine(job){
 if(!job?.stalled||!job.deadline_at)return '';
 const at=clock(job.deadline_at);
 return at?'No server is working on this just now. If it does not start again by '+at+' it is stopped as failed, so you can retry it.':'';
}

// Next wait between reads: the server's hint while things change, half again longer while nothing changes.
export function nextPollDelay({previous=POLL_BASE_MS,changed=true,hint=null,failed=false}={}){
 if(failed)return Math.min(POLL_MAX_MS,Math.max(POLL_BASE_MS,previous*2));
 const floor=Math.max(POLL_BASE_MS,Number(hint)||0);
 return changed?Math.min(POLL_MAX_MS,floor):Math.min(POLL_MAX_MS,Math.max(floor,Math.round(previous*1.5)));
}

const feeds=new WeakMap();
const signature=jobs=>JSON.stringify((jobs||[]).map(j=>[j.id,j.status,j.stage,j.progress?.percent,j.ready_detail||'',j.dismissed===true]));
export function jobsFeed(functions,workspaceId,{schedule=(fn,ms)=>{const t=/** @type {any} */(setTimeout(fn,ms));t?.unref?.();return t;},cancel=t=>clearTimeout(t)}={}){
 let byWorkspace=feeds.get(functions);if(!byWorkspace){byWorkspace=new Map();feeds.set(functions,byWorkspace);}
 const existing=byWorkspace.get(workspaceId);if(existing)return existing;
 const listeners=new Set();
 let state={jobs:[],offline:false,loaded:false},timer=null,delay=POLL_BASE_MS,inflight=null,last='',hint=null;
 const emit=()=>{for(const listener of [...listeners])listener(state);};
 const plan=()=>{
  if(timer){cancel(timer);timer=null;}
  if(!listeners.size||!(state.offline||state.jobs.some(isActive)))return;
  timer=schedule(()=>{timer=null;void read();},delay);
 };
 const read=()=>{
  if(inflight)return inflight;
  inflight=(async()=>{
   try{
    const response=await functions.invoke('manageJobs',{action:'list',recent:true,workspaceId});
    const data=response?.data??response,jobs=(data?.jobs||[]).filter(job=>job&&job.dismissed!==true);
    const now=signature(jobs),changed=now!==last;last=now;hint=data?.poll_after_ms??null;
    delay=nextPollDelay({previous:delay,changed,hint});
    state={jobs,offline:false,loaded:true};
   }catch{
    delay=nextPollDelay({previous:delay,failed:true});
    state={...state,offline:true};
   }finally{inflight=null;}
   emit();plan();
   return state;
  })();
  return inflight;
 };
 const feed={
  subscribe(listener){
   listeners.add(listener);if(state.loaded)listener(state);
   return ()=>{listeners.delete(listener);if(!listeners.size){if(timer)cancel(timer);timer=null;if(byWorkspace.get(workspaceId)===feed)byWorkspace.delete(workspaceId);}};
  },
  // Read now (a new upload, the page regaining focus, a parent asking), then carry on polling from the start.
  refresh(){delay=POLL_BASE_MS;return read();},
  // A server answer to an action (cancel, retry, remove, a new upload) shown at once, then confirmed by the next read.
  put(job){
   if(!job?.id)return;
   const jobs=state.jobs.some(j=>j.id===job.id)?state.jobs.map(j=>j.id===job.id?{...j,...job}:j):[job,...state.jobs];
   state={...state,jobs:jobs.filter(j=>j.dismissed!==true)};delay=POLL_BASE_MS;emit();plan();
  },
  get state(){return state;},
 };
 byWorkspace.set(workspaceId,feed);
 return feed;
}
