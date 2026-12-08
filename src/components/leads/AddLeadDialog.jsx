import {randomId} from '@/lib/randomId';
import {useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
// Leads, Add lead: a callback request or an enquiry the business adds by hand. The product owner's definition: a lead is
// a form fill or the visitor asking for a call back, scheduled or simply a call back. Saved by manageCallbacks
// (action createLead, server/shared/manual-lead.ts) as the same record the visitor's form saves. A time the visitor asked
// for is kept as a requested time only: nothing is booked in the calendar and nobody is emailed.
const TYPES=[['callback','Callback request','They asked the team to call them back.'],['enquiry','Enquiry form','They sent an enquiry, for example by email or a paper form.']];
const WHEN=[['asap','As soon as possible','A simple callback. Shown as New in Leads.'],['time','At a time','The time they asked for. Shown in the Time column. Nothing is booked in the calendar.']];
export default function AddLeadDialog({workspace,onClose,onSaved}){
 const zone=workspace.display_timezone||'Europe/London',zoneLabel=zone==='Europe/London'?'UK time':zone.replaceAll('_',' ')+' time';
 // One request id for the life of the window, so pressing Add lead again after a lost reply never adds the lead twice.
 const [form,setForm]=useState(()=>({leadType:'callback',name:'',email:'',phone:'',request:'',when:'asap',date:'',time:'',note:'',clientRequestId:randomId()})),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const set=(key,value)=>setForm(values=>({...values,[key]:value}));
 const submit=async event=>{event.preventDefault();setError('');
  if(!form.email.trim()&&!form.phone.trim()){setError('Add an email address or a phone number, so the team can get back to them.');return;}
  if(form.when==='time'&&!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(form.date.trim())){setError('Enter the date as DD/MM/YYYY.');return;}
  if(form.when==='time'&&!/^\d{1,2}:\d{2}$/.test(form.time.trim())){setError('Enter the time as HH:MM, for example 14:30.');return;}
  setBusy(true);try{const {data}=await base44.functions.invoke('manageCallbacks',{workspaceId:workspace.id,action:'createLead',...form,...(form.when==='time'?{}:{date:'',time:''})});await onSaved(data.lead);}catch(e){setError(e?.response?.data?.error||'The lead could not be added. Please try again.');setBusy(false);}};
 const field='ep-field mt-1';
 return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent className="ep-add-lead max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Add lead</DialogTitle><DialogDescription>A callback request or an enquiry that reached you another way, for example by phone. It is listed in Leads. Nothing is booked in the calendar and nobody is emailed.</DialogDescription></DialogHeader>
  <form className="space-y-4" onSubmit={submit} aria-label="Add lead">
   <fieldset className="ep-choice"><legend>Lead type</legend>{TYPES.map(([value,label,hint])=><label key={value}><input type="radio" name="leadType" value={value} checked={form.leadType===value} disabled={busy} onChange={()=>set('leadType',value)}/><span><b>{label}</b><small>{hint}</small></span></label>)}</fieldset>
   <label className="block text-sm">Name<input className={field} required maxLength={100} autoComplete="off" value={form.name} disabled={busy} onChange={e=>set('name',e.target.value)}/></label>
   <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Email<input className={field} type="email" maxLength={254} autoComplete="off" value={form.email} disabled={busy} onChange={e=>set('email',e.target.value)}/></label><label className="block text-sm">Phone<input className={field} type="tel" maxLength={60} autoComplete="off" value={form.phone} disabled={busy} onChange={e=>set('phone',e.target.value)}/></label></div>
   <p className="text-xs text-muted-foreground">Add an email address, a phone number or both.</p>
   <label className="block text-sm">What they want<textarea className={field} required rows={3} maxLength={2000} placeholder="For example, a fitting for a wedding in June" value={form.request} disabled={busy} onChange={e=>set('request',e.target.value)}/></label>
   <fieldset className="ep-choice"><legend>When to call</legend>{WHEN.map(([value,label,hint])=><label key={value}><input type="radio" name="when" value={value} checked={form.when===value} disabled={busy} onChange={()=>set('when',value)}/><span><b>{label}</b><small>{hint}</small></span></label>)}</fieldset>
   {form.when==='time'&&<div className="grid grid-cols-2 gap-3"><label className="block text-sm">Date (DD/MM/YYYY)<input className={field} required inputMode="numeric" maxLength={10} placeholder="DD/MM/YYYY" value={form.date} disabled={busy} onChange={e=>set('date',e.target.value)}/></label><label className="block text-sm">Time (24-hour)<input className={field} required inputMode="numeric" maxLength={5} placeholder="14:30" value={form.time} disabled={busy} onChange={e=>set('time',e.target.value)}/></label><p className="col-span-2 text-xs text-muted-foreground">In {zoneLabel}. This is the time they asked for. Confirm it with them; it is not booked in the calendar.</p></div>}
   <label className="block text-sm">Note (optional)<textarea className={field} rows={2} maxLength={1000} value={form.note} disabled={busy} onChange={e=>set('note',e.target.value)}/></label>
   <p className="text-xs text-muted-foreground">Never type card numbers here. Any card number is removed when the lead is saved.</p>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy?'Adding…':'Add lead'}</Button></div>
  </form>
 </DialogContent></Dialog>;
}
