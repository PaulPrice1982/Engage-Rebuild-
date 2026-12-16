import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
// Build six (audit P1): a date box shows its value in the browser's own format, so the date is also given in UK words.
import {dateWords} from '@/lib/dateWords';
// The details this form has a box for; server messages for these appear under the box.
const SHOWN=['name','email','phone'];
// The server records the shop's own time zone on the request (QA D14), so the visitor's browser time zone is not sent.
const box='w-full rounded border p-2';
// A bridal or wedding business is asked the wedding date (optional) unless its own questions already ask a date.
const WEDDING_DATE={key:'wedding_date',label:'Wedding date',type:'date',required:false,max_length:10};
// The business's own questions from its callback form (for example a wedding date) and its appointment types, so an
// enquiry-only request carries the same details as a booking (QA D14). Plain controls; no times are offered here.
// Called as a plain function (not a component) so each box sits directly in the form.
function extraField({field:f,value,onChange}){
 const label=f.label+(f.required?'':' (optional)');
 if(['single_select','multi_select'].includes(f.type))return <select key={f.key} aria-label={label} required={f.required} multiple={f.type==='multi_select'} className={box} value={value??(f.type==='multi_select'?[]:'')} onChange={e=>onChange(f.type==='multi_select'?Array.from(e.target.selectedOptions).map(o=>o.value):e.target.value)}>{f.type==='single_select'&&<option value="">{f.label}</option>}{(f.options||[]).map(o=><option key={o} value={o}>{o}</option>)}</select>;
 if(f.type==='yes_no')return <select key={f.key} aria-label={label} required={f.required} className={box} value={value===undefined?'':String(value)} onChange={e=>onChange(e.target.value===''?undefined:e.target.value==='true')}><option value="">{f.label}</option><option value="true">Yes</option><option value="false">No</option></select>;
 if(f.type==='long_text')return <textarea key={f.key} aria-label={label} required={f.required} rows={3} maxLength={f.max_length} placeholder={label} className={box} value={value||''} onChange={e=>onChange(e.target.value)}/>;
 return <label key={f.key} className="block space-y-1"><span>{label}</span><input aria-label={label} required={f.required} type={f.type==='email'?'email':f.type==='phone'?'tel':f.type==='date'?'date':'text'} maxLength={f.max_length} className={box} value={value||''} onChange={e=>onChange(e.target.value)}/>{f.type==='date'&&dateWords(value)&&<span data-date-words="" className="block text-xs text-muted-foreground">{dateWords(value)}</span>}</label>;
}
// RC2.1 (review H2): the visitor says which they want, an appointment or a callback. The choice starts from what they
// asked for in the chat (kind) and is sent as the request type, so the handover, its subject and Leads follow the
// visitor's own choice. No times are offered for either: this form is used when times are not offered (Enquiry form only,
// or no bookable diary). A callback needs a phone number; for a callback the appointment type is optional.
export const CHOICES=[{value:'appointment',label:'An appointment',help:'The team will confirm a time with you.'},{value:'callback',label:'A callback',help:'The team will phone you.'}];
export default function EnquiryForm({session,workspaceKey,hostOrigin,autoOpen=false,requestType='enquiry',onDone=undefined,prefill=null,appointment=true,kind='appointment'}){
 // Spec v3.2 D3: details the visitor already typed in the chat fill empty boxes for them to check.
 // Form-aware Live: a preferred time or what they need, said in the chat, fills those boxes the same way.
 const [contact,setContact]=useState(()=>({name:prefill?.name||'',email:prefill?.email||'',phone:prefill?.phone||'',preferredTime:prefill?.preferredTime||'',details:prefill?.details||''}));
 useEffect(()=>{setContact(c=>{const next={...c};let changed=false;for(const key of ['name','email','phone','preferredTime','details'])if(prefill?.[key]&&!c[key].trim()){next[key]=String(prefill[key]);changed=true;}return changed?next:c;});},[prefill?.name,prefill?.email,prefill?.phone,prefill?.preferredTime,prefill?.details]);
 const [open,setOpen]=useState(autoOpen),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[errors,setErrors]=useState({});
 const [extra,setExtra]=useState({fields:[],types:[]}),[answers,setAnswers]=useState({}),[appointmentType,setAppointmentType]=useState('');
 const [choice,setChoice]=useState(kind==='callback'?'callback':'appointment'),callback=autoOpen&&choice==='callback';
 useEffect(()=>{if(!autoOpen)return;let active=true;base44.functions.invoke('manageCallbacks',{action:'context',key:workspaceKey,hostOrigin,...session()}).then(r=>{const c=r?.data?.config;if(active&&c){const fields=Array.isArray(c.fields)?c.fields:[];setExtra({fields:c.wedding_date===true&&!fields.some(f=>f.type==='date')?[...fields,WEDDING_DATE]:fields,types:appointment&&Array.isArray(c.enquiry_types)?c.enquiry_types:[]});}}).catch(()=>{});return()=>{active=false;};},[autoOpen]);
 const visible=f=>!f.condition||String(answers[f.condition.key]??'')===String(f.condition.equals);
 const submit=async event=>{
  event.preventDefault();setBusy(true);setError('');setErrors({});
  const values=new FormData(event.currentTarget);
  try{const data=(await base44.functions.invoke('manageLeadRequest',{action:'submit',key:workspaceKey,hostOrigin,...session(),
   name:values.get('name'),email:values.get('email'),phone:values.get('phone'),details:values.get('details'),preferredTime:values.get('preferred'),...(extra.fields.length||extra.types.length?{answers:Object.fromEntries(Object.entries(answers).filter(([key])=>extra.fields.some(f=>f.key===key&&visible(f)))),...(appointmentType?{appointmentType}:{})}:{}),requestType:autoOpen?choice:values.get('type'),consent:values.get('consent')==='on'})).data;setMessage(data.message);setOpen(false);onDone?.(data.message,data.closing||null);}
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
   <p className="font-medium">{callback?'Callback request':'Appointment request'}</p><p>{callback?'Share your details and the team will phone you. Nothing is booked.':'Share your details for the team to confirm an appointment. Nothing is booked until confirmed.'}</p>
   {autoOpen&&<fieldset className="space-y-1"><legend className="font-medium">What would you like?</legend>{CHOICES.map(c=><label key={c.value} className="flex gap-2"><input type="radio" name="choice" value={c.value} checked={choice===c.value} onChange={()=>{setChoice(c.value);setErrors(e=>({...e,phone:undefined}));}}/><span>{c.label}. {c.help}</span></label>)}</fieldset>}
   {!autoOpen&&<select name="type" aria-label="Request type" className="w-full rounded border p-2"><option value="enquiry">Business enquiry</option><option value="booking">Booking request</option><option value="callback">Callback request</option></select>}
   {prefill&&Object.keys(prefill).length>0&&<p role="status">We have added the details you gave in the chat. Please check them.</p>}
   <input name="name" value={contact.name} onChange={e=>setContact(c=>({...c,name:e.target.value}))} aria-label="Your name" required maxLength={100} placeholder="Your name" className="w-full rounded border p-2" {...invalid('name')}/>{issue('name')}
   <input name="email" value={contact.email} onChange={e=>setContact(c=>({...c,email:e.target.value}))} required type="email" aria-label="Email address" maxLength={200} placeholder="Email address" className="w-full rounded border p-2" {...invalid('email')}/>{issue('email')}
   <input name="phone" value={contact.phone} onChange={e=>setContact(c=>({...c,phone:e.target.value}))} aria-label={callback?'Phone number':'Phone number (optional)'} required={callback} type={callback?'tel':undefined} maxLength={60} placeholder={callback?'Phone number (for the callback)':'Phone number (optional)'} className="w-full rounded border p-2" {...invalid('phone')}/>{issue('phone')}
   {extra.types.length>0&&<select aria-label={callback?'What is it about? (optional)':'Appointment type'} required={!callback} className={box} value={appointmentType} onChange={e=>setAppointmentType(e.target.value)}><option value="">{callback?'What is it about? (optional)':'Appointment type'}</option>{extra.types.map(t=><option key={t.label} value={t.label}>{t.label}</option>)}</select>}
   {extra.fields.filter(visible).map(f=>extraField({field:f,value:answers[f.key],onChange:value=>setAnswers(a=>({...a,[f.key]:value}))}))}
   <input name="preferred" value={contact.preferredTime} onChange={e=>setContact(c=>({...c,preferredTime:e.target.value}))} aria-label="Preferred time" maxLength={150} placeholder="Preferred day / time (optional)" className="w-full rounded border p-2"/>
   <textarea name="details" value={contact.details} onChange={e=>setContact(c=>({...c,details:e.target.value}))} aria-label="What you need" required maxLength={2000} placeholder="Briefly tell us what you need. Avoid confidential or sensitive details." className="w-full rounded border p-2"/>
   <label className="flex gap-2"><input type="checkbox" name="consent" required/>I agree to share these details and this conversation with this business’s team for follow-up.</label>
   {error&&<p role="alert">{error}</p>}<button disabled={busy} className="rounded bg-primary px-3 py-2 text-primary-foreground">{busy?'Sending…':'Send request'}</button>
  </form>}
 </section>;
}
