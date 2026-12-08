import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Input} from '@/components/ui/input';
// v0.7 handover: Settings > Connections. The addresses that receive conversation handovers (the brief, the visitor's
// details and the conversation). An address receives handovers only once someone clicks the link in its confirmation
// email. Detent staff see the same card in the staff view; their changes are recorded in the staff audit log.
const errorOf=(e,fallback)=>e?.response?.data?.error||e?.data?.error||fallback;
export default function HandoverEmailSettings({workspace}){
 const [data,setData]=useState(null),[value,setValue]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const call=useCallback(async(action,body={})=>(await base44.functions.invoke('manageHandover',{workspaceId:workspace.id,action,...body})).data,[workspace.id]);
 useEffect(()=>{let live=true;call('settings').then(d=>{if(live)setData(d);}).catch(e=>{if(live)setError(errorOf(e,'Handover email addresses could not be loaded.'));});return()=>{live=false;};},[call]);
 const run=async(action,body)=>{setBusy(true);setError('');setNotice('');try{const d=await call(action,body);setData(d);setNotice(d.notice||'');if(action==='add')setValue('');}catch(e){setError(errorOf(e,'The change could not be saved.'));}finally{setBusy(false);}};
 const confirmed=(data?.recipients||[]).filter(r=>r.state==='confirmed').length;
 return <section aria-label="Handover email addresses" className="mb-8 space-y-4 rounded-sm border border-border p-5">
  <div><h3 className="text-lg font-semibold">Handover email addresses</h3>
   <p className="mt-1 text-sm text-muted-foreground">When a visitor books, asks for a callback, leaves an enquiry or asks for a person, the assistant writes a handover brief and emails it here with the visitor’s details and the full conversation, so your team can pick up without asking again. Every handover is also kept in Leads.</p></div>
  {!data&&!error&&<p role="status" className="text-sm text-muted-foreground">Loading handover addresses…</p>}
  {data&&<>
   {data.recipients.length?<ul className="divide-y divide-border rounded-sm border border-border">{data.recipients.map(r=><li key={r.email} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm" data-handover-address={r.email} data-state={r.state}>
    <span className="break-all font-medium">{r.email}</span>
    <span className="flex flex-wrap items-center gap-2"><Badge variant={r.state==='confirmed'?'secondary':'outline'}>{r.state==='confirmed'?'Confirmed':r.expired?'Pending, link expired':'Pending confirmation'}</Badge>
     {r.state!=='confirmed'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>run('resendConfirmation',{email:r.email})}>Resend confirmation</Button>}
     <Button size="sm" variant="ghost" disabled={busy} onClick={()=>run('remove',{email:r.email})}>Remove</Button></span></li>)}</ul>
    :<p className="text-sm text-muted-foreground">No handover addresses yet.</p>}
   {confirmed===0&&<p role="status" className="rounded-sm border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><strong>No confirmed handover address.</strong> Handovers are not emailed until an address is confirmed. Each one is kept in Leads, and the account owner's sign-in address{data.noticeTo?' ('+data.noticeTo+')':''} gets a short notice (no visitor details) that a new enquiry is waiting.</p>}
   <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();run('add',{emails:value});}}>
    <label className="min-w-[240px] flex-1 text-sm">Add an address<Input aria-label="Handover email address" className="mt-1" type="text" inputMode="email" maxLength={600} value={value} placeholder="bookings@yourbusiness.co.uk" onChange={e=>setValue(e.target.value)}/></label>
    <Button type="submit" disabled={busy||!value.trim()}>Add and send confirmation</Button></form>
   <p className="text-xs text-muted-foreground">Add up to 5 addresses, separated by commas. Each one receives a confirmation email and gets handovers only after the link in it is clicked.</p>
  </>}
  {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </section>;
}
