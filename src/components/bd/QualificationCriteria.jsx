import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// LEAD-01 and LEAD-02 (Master Requirements v1.0): the customer chooses which criteria qualify an enquiry, which answers
// supply each one, and which are needed before it counts as ready to go ahead. Unknown answers stay unknown, and a
// visitor who prefers not to say is never refused: the enquiry is routed as research instead.
const keyList=value=>value.split(',').map(item=>item.trim().toLowerCase()).filter(Boolean);
// step: the card number when shown as step 3 of Enquiry setup (first look 08/12).
export default function QualificationCriteria({workspace,step=undefined}){
 const [view,setView]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
 useEffect(()=>{let active=true;base44.functions.invoke('manageCompliance',{action:'get',workspaceId:workspace.id}).then(({data})=>{if(active){setView(data);setDraft(structuredClone(data.criteria));}}).catch(err=>{if(active)setError(err?.response?.data?.error||'Qualification criteria could not be loaded. Refresh to retry.');});return()=>{active=false;};},[workspace.id]);
 if(!draft)return <section className="ep-card" aria-label="Qualification criteria"><p role={error?'alert':'status'} className="text-sm text-muted-foreground">{error||'Loading qualification criteria…'}</p></section>;
 const change=(key,patch)=>{setSaved('');setDraft(previous=>({...previous,dimensions:{...previous.dimensions,[key]:{...previous.dimensions[key],...patch}}}));};
 const save=async()=>{setBusy(true);setError('');setSaved('');try{const {data}=await base44.functions.invoke('manageCompliance',{action:'saveCriteria',workspaceId:workspace.id,criteria:draft});setView(data);setDraft(structuredClone(data.criteria));setSaved('Qualification criteria saved. New requests use them straight away.');}catch(err){setError(err?.response?.data?.error||'The criteria could not be saved. Please try again.');}finally{setBusy(false);}};
 return <section className="ep-card md:p-6" aria-label="Qualification criteria">
  {step?<h2 className="ep-step-title"><span className="ep-step-no" aria-hidden="true">{step}</span>Qualification criteria</h2>:<h2 className="text-xl font-semibold">Qualification criteria</h2>}
  <p className="mt-1 text-sm text-muted-foreground">Choose what tells you an enquiry is ready. Each saved callback or booking request gets a route with the reasons: Urgent, Ready to go ahead, or Researching. A missing answer stays unknown, and a visitor who prefers not to say is never refused.</p>
  <div className="mt-4 grid gap-3 lg:grid-cols-2">{view.dimensions.map(({key,label})=>{const d=draft.dimensions[key];return <fieldset key={key} className="rounded-md border bg-background p-3" aria-label={label}>
   <legend className="px-1 text-sm font-medium">{label}</legend>
   <div className="flex flex-wrap gap-4 text-sm">
    <label className="flex items-center gap-2"><input type="checkbox" aria-label={'Use '+label} checked={d.enabled} onChange={e=>change(key,{enabled:e.target.checked,...(!e.target.checked?{needed_for_ready:false}:{})})}/>Use this</label>
    <label className="flex items-center gap-2"><input type="checkbox" aria-label={label+' needed for ready'} disabled={!d.enabled} checked={d.needed_for_ready} onChange={e=>change(key,{needed_for_ready:e.target.checked})}/>Needed before an enquiry is ready</label>
   </div>
   <label className="mt-2 grid gap-1 text-xs">Answers that supply it (question keys, separated by commas)<input aria-label={label+' answers'} className="rounded-md border bg-background px-2 py-1.5 text-sm" disabled={!d.enabled} value={d.keys.join(', ')} onChange={e=>change(key,{keys:keyList(e.target.value)})}/></label>
   {key==='location'&&<label className="mt-2 grid gap-1 text-xs">Service area (optional, separated by commas). Outside it, the team is asked to check; the enquiry is never refused.<input aria-label="Service area" className="rounded-md border bg-background px-2 py-1.5 text-sm" disabled={!d.enabled} value={(d.service_area||[]).join(', ')} onChange={e=>change(key,{service_area:keyList(e.target.value)})}/></label>}
  </fieldset>;})}</div>
  <details className="mt-3 text-xs text-muted-foreground"><summary className="cursor-pointer">What each route means</summary><ul className="mt-2 space-y-1">{view.routes.map(route=><li key={route.key}><span className="font-medium text-foreground">{route.label}:</span> {route.teamAction} The visitor is told: “{route.visitorStep}”</li>)}</ul></details>
  {error&&<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}{saved&&<p role="status" className="mt-3 text-sm">{saved}</p>}
  <div className="ep-card-actions"><p className="ep-card-actions-note">Covers the criteria on this card. New requests use them as soon as they are saved.</p><Button disabled={busy} onClick={save}>{busy?'Saving…':'Save qualification criteria'}</Button></div>
 </section>;
}
