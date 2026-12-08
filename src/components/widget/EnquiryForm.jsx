import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
// The visitor's own time zone travels with the request (as the booking review does), so a business whose questions
// require a time zone can still accept this form, which has no time zone box.
// The details this form has a box for; server messages for these appear under the box.
const SHOWN=['name','email','phone'];
const browserTimezone=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}};
export default function EnquiryForm({session,workspaceKey,hostOrigin,autoOpen=false,requestType='enquiry',onDone=undefined,prefill=null}){
 // Spec v3.2 D3: details the visitor already typed in the chat fill empty boxes for them to check.
 // Form-aware Live: a preferred time or what they need, said in the chat, fills those boxes the same way.
 const [contact,setContact]=useState(()=>({name:prefill?.name||'',email:prefill?.email||'',phone:prefill?.phone||'',preferredTime:prefill?.preferredTime||'',details:prefill?.details||''}));
 useEffect(()=>{setContact(c=>{const next={...c};let changed=false;for(const key of ['name','email','phone','preferredTime','details'])if(prefill?.[key]&&!c[key].trim()){next[key]=String(prefill[key]);changed=true;}return changed?next:c;});},[prefill?.name,prefill?.email,prefill?.phone,prefill?.preferredTime,prefill?.details]);
 const [open,setOpen]=useState(autoOpen),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[errors,setErrors]=useState({});
 const submit=async event=>{
  event.preventDefault();setBusy(true);setError('');setErrors({});
  const values=new FormData(event.currentTarget);
  try{const data=(await base44.functions.invoke('manageLeadRequest',{action:'submit',key:workspaceKey,hostOrigin,...session(),
   name:values.get('name'),email:values.get('email'),phone:values.get('phone'),details:values.get('details'),preferredTime:values.get('preferred'),timezone:browserTimezone(),requestType:autoOpen?requestType:values.get('type'),consent:values.get('consent')==='on'})).data;setMessage(data.message);setOpen(false);onDone?.(data.message);}
  // The server names each detail it could not accept; each message is shown under its own box. A detail this form has
  // no box for (for example the time zone) is added to the message at the bottom so it is never lost.
  catch(e){const fields=e?.response?.data?.fields||{};setErrors(fields);const other=Object.entries(fields).filter(([key])=>!SHOWN.includes(key)).map(([,text])=>text);setError([e?.response?.data?.error||'Could not save your request. Please retry.',...other].join(' '));}finally{setBusy(false);}
 };
 const issue=key=>errors[key]?<p id={'eq-error-'+key} role="alert" className="text-destructive">{errors[key]}</p>:null;
 const invalid=key=>({'aria-invalid':!!errors[key],'aria-describedby':errors[key]?'eq-error-'+key:undefined});
 return <section className="border-t px-4 py-2 text-xs">
  {!autoOpen&&<button type="button" className="underline" onClick={()=>setOpen(!open)}>Contact the team / request a booking</button>}
  {message&&<p role="status" className="py-2">{message}</p>}
  {open&&<form className="my-3 space-y-2" onSubmit={submit}>
   <p className="font-medium">Appointment request</p><p>Share your details for the team to confirm an appointment. Nothing is booked until confirmed.</p>
   {!autoOpen&&<select name="type" aria-label="Request type" className="w-full rounded border p-2"><option value="enquiry">Business enquiry</option><option value="booking">Booking request</option></select>}
   {prefill&&Object.keys(prefill).length>0&&<p role="status">We have added the details you gave in the chat. Please check them.</p>}
   <input name="name" value={contact.name} onChange={e=>setContact(c=>({...c,name:e.target.value}))} aria-label="Your name" required maxLength={100} placeholder="Your name" className="w-full rounded border p-2" {...invalid('name')}/>{issue('name')}
   <input name="email" value={contact.email} onChange={e=>setContact(c=>({...c,email:e.target.value}))} required type="email" aria-label="Email address" maxLength={200} placeholder="Email address" className="w-full rounded border p-2" {...invalid('email')}/>{issue('email')}
   <input name="phone" value={contact.phone} onChange={e=>setContact(c=>({...c,phone:e.target.value}))} aria-label="Phone number (optional)" maxLength={60} placeholder="Phone number (optional)" className="w-full rounded border p-2" {...invalid('phone')}/>{issue('phone')}
   <input name="preferred" value={contact.preferredTime} onChange={e=>setContact(c=>({...c,preferredTime:e.target.value}))} aria-label="Preferred time" maxLength={150} placeholder="Preferred day / time (optional)" className="w-full rounded border p-2"/>
   <textarea name="details" value={contact.details} onChange={e=>setContact(c=>({...c,details:e.target.value}))} aria-label="What you need" required maxLength={2000} placeholder="Briefly tell us what you need. Avoid confidential or sensitive details." className="w-full rounded border p-2"/>
   <label className="flex gap-2"><input type="checkbox" name="consent" required/>I agree to share these details and this conversation with this business’s team for follow-up.</label>
   {error&&<p role="alert">{error}</p>}<button disabled={busy} className="rounded bg-primary px-3 py-2 text-primary-foreground">{busy?'Sending…':'Send request'}</button>
  </form>}
 </section>;
}
