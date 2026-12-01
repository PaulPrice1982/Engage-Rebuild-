import {useState} from 'react';
import {base44} from '@/api/base44Client';
export default function EnquiryForm({session,workspaceKey,hostOrigin,autoOpen=false,requestType='enquiry',onDone=undefined}){
 const [open,setOpen]=useState(autoOpen),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const submit=async event=>{
  event.preventDefault();setBusy(true);setError('');
  const values=new FormData(event.currentTarget);
  try{const data=(await base44.functions.invoke('manageLeadRequest',{action:'submit',key:workspaceKey,hostOrigin,...session(),
   name:values.get('name'),email:values.get('email'),phone:values.get('phone'),details:values.get('details'),preferredTime:values.get('preferred'),requestType:autoOpen?requestType:values.get('type'),consent:values.get('consent')==='on'})).data;setMessage(data.message);setOpen(false);onDone?.(data.message);}
  catch(e){setError(e?.response?.data?.error||'Could not save your request. Please retry.');}finally{setBusy(false);}
 };
 return <section className="border-t px-4 py-2 text-xs">
  {!autoOpen&&<button type="button" className="underline" onClick={()=>setOpen(!open)}>Contact the team / request a booking</button>}
  {message&&<p role="status" className="py-2">{message}</p>}
  {open&&<form className="my-3 space-y-2" onSubmit={submit}>
   <p className="font-medium">Appointment request</p><p>Share your details for the team to confirm an appointment. Nothing is booked until confirmed.</p>
   {!autoOpen&&<select name="type" aria-label="Request type" className="w-full rounded border p-2"><option value="enquiry">Business enquiry</option><option value="booking">Booking request</option></select>}
   <input name="name" aria-label="Your name" required maxLength={100} placeholder="Your name" className="w-full rounded border p-2"/>
   <input name="email" required type="email" aria-label="Email address" maxLength={200} placeholder="Email address" className="w-full rounded border p-2"/>
   <input name="phone" required aria-label="Phone number" maxLength={60} placeholder="Phone number" className="w-full rounded border p-2"/>
   <input name="preferred" aria-label="Preferred time" maxLength={150} placeholder="Preferred day / time (optional)" className="w-full rounded border p-2"/>
   <textarea name="details" aria-label="What you need" required maxLength={2000} placeholder="Briefly tell us what you need. Avoid confidential or sensitive details." className="w-full rounded border p-2"/>
   <label className="flex gap-2"><input type="checkbox" name="consent" required/>I agree to share these details and this conversation with this business for follow-up.</label>
   {error&&<p role="alert">{error}</p>}<button disabled={busy} className="rounded bg-primary px-3 py-2 text-primary-foreground">{busy?'Sending…':'Send request'}</button>
  </form>}
 </section>;
}
