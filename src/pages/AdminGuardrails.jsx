import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

export default function AdminGuardrails(){
 const [record,setRecord]=useState(null),[draft,setDraft]=useState(null),[loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');

 useEffect(()=>{
  let active=true;
  base44.functions.invoke('manageGuardrails',{action:'get'}).then(({data})=>{
   if(active){setRecord(data);setDraft(data.settings);setLoading(false);}
  }).catch(err=>{
   if(active){setError(err?.response?.data?.error||'Guardrails could not be loaded. Refresh to try again.');setLoading(false);}
  });
  return()=>{active=false;};
 },[]);

 function edit(key,value){
  setDraft(current=>({...current,[key]:value}));
  setNotice('');
 }

 async function save(event){
  event.preventDefault();
  setSaving(true);setError('');setNotice('');
  try{
   const {data}=await base44.functions.invoke('manageGuardrails',{action:'save',revision:record.revision,settings:draft});
   setRecord(current=>({...current,...data}));setDraft(data.settings);setNotice('Guardrails saved.');
  }catch(err){setError(err?.response?.data?.error||'Guardrails could not be saved.');}
  finally{setSaving(false);}
 }

 return <div className="max-w-3xl space-y-5">
  <header><h1 className="font-display text-3xl">Guardrails</h1><p className="mt-2 text-sm text-muted-foreground">Platform rules for customer assistants in Engage Dev.</p></header>
  {loading&&<p role="status">Loading guardrails…</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {record&&<>
   <form onSubmit={save} className="space-y-4 rounded-lg border bg-card p-5">
    <h2 className="font-semibold">Response rules</h2>
    <label className="block space-y-1 text-sm">Maximum sentences in a checked answer
     <select className="block rounded-md border bg-background px-3 py-2" value={draft.maxSentences} disabled={saving} onChange={event=>edit('maxSentences',Number(event.target.value))}>
      {Array.from({length:7},(_,index)=><option key={index+1} value={index+1}>{index+1}</option>)}
     </select>
    </label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.allowExactQuotes} onChange={event=>edit('allowExactQuotes',event.target.checked)} disabled={saving}/>Allow exact quotations when asked</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.offerHandoffForMissingDetail} onChange={event=>edit('offerHandoffForMissingDetail',event.target.checked)} disabled={saving}/>Offer to arrange follow-up when an answer is missing for a verified service</label>
    <fieldset className="space-y-3 border-t pt-4">
     <legend className="font-semibold">Policy guidance</legend>
     <p className="text-sm text-muted-foreground">Engage enforces approved tenant knowledge, verified service scope and booking confirmation on every request.</p>
     <label className="block space-y-1 text-sm">Approved knowledge and booking scope
      <textarea className="block w-full rounded-md border bg-background p-3" rows={8} maxLength={6000} required value={draft.scopePolicy ?? record.policies.scope} disabled={saving} onChange={event=>edit('scopePolicy',event.target.value)}/>
     </label>
     <label className="block space-y-1 text-sm">Checked answers
      <textarea className="block w-full rounded-md border bg-background p-3" rows={8} maxLength={6000} required value={draft.responsePolicy ?? record.policies.response} disabled={saving} onChange={event=>edit('responsePolicy',event.target.value)}/>
     </label>
    </fieldset>
    <fieldset className="space-y-2 border-t pt-4">
     <legend className="font-semibold">Negative prompts</legend>
     <p id="negative-prompts-help" className="text-sm text-muted-foreground">Enter one phrase or behaviour to avoid per line. Applies to model-written replies in all Engage Dev workspaces.</p>
     <label className="sr-only" htmlFor="negative-prompts">Negative prompts</label>
     <textarea id="negative-prompts" aria-describedby="negative-prompts-help" className="block w-full rounded-md border bg-background p-3 text-sm" rows={8} maxLength={5000} value={draft.negativePrompts??''} disabled={saving} onChange={event=>edit('negativePrompts',event.target.value)}/>
    </fieldset>
    <div className="flex flex-wrap gap-2">
     <Button type="submit" disabled={saving||Object.keys(draft).every(key=>draft[key]===record.settings[key])}>{saving?'Saving…':'Save guardrails'}</Button>
     {record.defaults&&<Button type="button" variant="outline" disabled={saving} onClick={()=>{setDraft(record.defaults);setNotice('');}}>Restore defaults</Button>}
    </div>
    {notice&&<p role="status" className="text-sm">{notice}</p>}
    {record.updatedAt&&<p className="text-xs text-muted-foreground">Revision {record.revision} saved {new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London'}).format(new Date(record.updatedAt))} by {record.updatedBy}.</p>}
   </form>
  </>}
 </div>;
}
