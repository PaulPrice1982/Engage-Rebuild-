import {useEffect,useState} from 'react';
import {Loader2} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {formatDate} from '@/lib/format';

// Spec v3.1 MIG-01 to MIG-03. Detent only. Retires Suggested behaviour updates in stages:
//   Archived  customers no longer see or create them; adopted guidance still applies (no change for visitors).
//   Retired   only guidance classified as a safety rule still applies. Needs every record archived and a sign-off.
// Rollback returns to Archived or Off at any time; the archive keeps every original record.
const STAGE={off:'Off: the old feature is on',archived:'Archived: hidden from customers, adopted guidance still applies',retired:'Retired: only safety rules still apply'};
const CLASS={safety:'Safety rules (kept)',factual:'Facts (sent to knowledge for approval)',journey:'Journeys (sent to Suggested flows)',style:'Tone and wording (archived)',obsolete:'No current equivalent (archived)'};

export default function GuidanceRetirementPanel(){
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [by,setBy]=useState(''),[note,setNote]=useState(''),[confirm,setConfirm]=useState('');
 const call=(action,extra={})=>base44.functions.invoke('manageGuidanceRetirement',{action,...extra}).then(({data})=>data);
 const load=()=>call('status').then(setStatus).catch(err=>setError(err?.response?.data?.error||'Retirement status could not be loaded.'));
 useEffect(()=>{void load();},[]);
 // Each action shows its result only after the server has saved it.
 const run=async(action,extra,message)=>{setBusy(action);setError('');setNotice('');
  try{const data=await call(action,extra);setStatus(data.status||data);setNotice(typeof message==='function'?message(data):message);}
  catch(err){setError(err?.response?.data?.error||'That could not be completed. Nothing was changed.');}
  finally{setBusy('');}};
 if(!status)return error?<p role="alert" className="text-sm text-destructive">{error}</p>:<p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading behaviour update retirement…</p>;
 const working=!!busy;
 return <section aria-label="Retire behaviour updates" className="rounded-lg border p-5">
  <h3 className="font-semibold">Retire Suggested behaviour updates</h3>
  <p className="mt-1 text-xs text-muted-foreground">Replaced by Suggested quick replies and Suggested flows. Nothing is deleted: every record is copied to the archive first.</p>
  <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
   <div><dt className="text-muted-foreground">Stage</dt><dd className="font-medium">{STAGE[status.stage]||status.stage}{status.env_cap?' (held by ENGAGE_GUIDANCE_RETIREMENT='+status.env_cap+')':''}</dd></div>
   <div><dt className="text-muted-foreground">Archive</dt><dd className="font-medium">{status.archived} archived · {status.pending} waiting{status.pendingWorkspaces?.length?' in '+status.pendingWorkspaces.length+' customers':''}</dd></div>
   <div><dt className="text-muted-foreground">Adopted guidance</dt><dd className="font-medium">{status.adopted} · {status.enforcedSafetyRules} would stay as safety rules</dd></div>
   {status.signed_off_by&&<div><dt className="text-muted-foreground">Signed off</dt><dd className="font-medium">{status.signed_off_by}, {formatDate(status.signed_off_at)}</dd></div>}
  </dl>
  {Object.keys(status.byClass||{}).length>0&&<ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">{Object.entries(status.byClass).map(([key,count])=><li key={key} className="flex justify-between rounded border px-3 py-1.5"><span>{CLASS[key]||key}</span><span className="font-medium">{count}</span></li>)}</ul>}
  {notice&&<p role="status" className="mt-3 text-sm">{notice}</p>}
  {error&&<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
  <div className="mt-4 flex flex-wrap gap-2">
   {status.pending>0&&<Button size="sm" variant="outline" disabled={working} onClick={()=>run('archive',{},data=>data.queued+' archive jobs queued. Refresh in a minute to see progress.')}>Archive now</Button>}
   <Button size="sm" variant="outline" disabled={working} onClick={()=>load()}>Refresh</Button>
   {status.stage==='off'&&<Button size="sm" variant="outline" disabled={working} onClick={()=>run('set_archived',{},'Behaviour updates are hidden from customers again.')}>Hide from customers</Button>}
   {status.stage!=='off'&&<Button size="sm" variant="outline" disabled={working} onClick={()=>{if(window.confirm(status.stage==='retired'?'Roll back to Archived? Adopted guidance will apply again.':'Roll back to Off? Customers will see and create behaviour updates again.'))void run('rollback',{to:status.stage==='retired'?'archived':'off'},'Rolled back.');}}>Roll back one stage</Button>}
  </div>
  {status.stage==='archived'&&<fieldset disabled={working} className="mt-5 space-y-2 border-t pt-4 text-sm">
   <legend className="font-medium">Sign off retirement</legend>
   <p className="text-xs text-muted-foreground">After sign-off only safety rules are still given to the assistant. {status.readyForSignOff?'Every record is archived.':'Archive every record first.'}</p>
   <label className="block">Signed off by<input className="mt-1 w-full rounded border bg-background p-2" value={by} onChange={e=>setBy(e.target.value)} placeholder="Name and role"/></label>
   <label className="block">What was reviewed<textarea className="mt-1 w-full rounded border bg-background p-2" rows={3} value={note} onChange={e=>setNote(e.target.value)} placeholder="For example: classification report reviewed; safety rules confirmed"/></label>
   <label className="block">Type RETIRE to confirm<input className="mt-1 w-full rounded border bg-background p-2" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
   <Button size="sm" disabled={!status.readyForSignOff||confirm!=='RETIRE'||by.trim().length<2||note.trim().length<10} onClick={()=>run('sign_off',{by,note,confirm},'Retirement signed off. Only safety rules now apply.')}>Sign off and retire</Button>
  </fieldset>}
  {status.history?.length>0&&<details className="mt-4 text-xs"><summary className="cursor-pointer">History</summary><ul className="mt-2 space-y-1">{status.history.slice().reverse().map((item,index)=><li key={index}>{formatDate(item.at)} · {item.action.replaceAll('_',' ')} · {item.stage}{item.by?' · '+item.by:''}</li>)}</ul></details>}
 </section>;
}
