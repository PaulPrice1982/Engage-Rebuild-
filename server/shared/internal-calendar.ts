import {blockedTimes,overlaps} from './callback-calendar.ts';
import {entity,atomic} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {contactInput,phoneValue,clean,hash} from './callback-schema.ts';
import {zonedToUtc,zoneParts} from './calendar.ts';
import {sendAppointmentConfirmation} from './appointment-mail.ts';
// What staff are told when the connected calendar did not take a confirmed appointment. The request stays under
// Awaiting confirmation in every case, so nothing is lost.
const diaryName=(provider:string)=>provider==='google-calendar'?'Google Calendar':'Outlook';
export function staffOutcome(row:any){
 if(!row||row.provider==='internal'||row.reservation_state==='reserved')return '';
 const diary=diaryName(row.provider);
 if(row.reservation_state==='none')return diary+' shows that time as busy, so nothing was booked. The request is still awaiting confirmation. Choose another time.';
 return diary+' did not confirm this booking, so it is not confirmed yet. The request is still awaiting confirmation and nothing is lost. Engage checks '+diary+' again in a few minutes (or use Recover in Leads). Do not offer this time to anyone else until it is resolved.';
}
export function appointmentTime(value:string,timezone:string){
 const match=String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);if(!match)fail(400,'Choose a date and time.');
 const [,y,m,d,h,n]=match,day=y+'-'+m+'-'+d,minutes=Number(h)*60+Number(n);
 if(Number(h)>23||Number(n)>59)fail(400,'Choose a valid time.');
 const date=zonedToUtc({year:+y,month:+m,day:+d,minutes},timezone),parts=zoneParts(date,timezone);
 if(parts.date!==day||parts.minutes!==minutes)fail(400,'That local time does not exist. Choose another time.');
 return date.toISOString();
}
// Staff confirm an appointment request (or add a booking). With a connected Outlook or Google calendar published as the
// diary, the booking is written there through the same path as a visitor's booking (reserveCallback): busy time is
// checked first, the event carries a transactionId so a lost response is found again rather than booked twice, and a
// failure leaves the request awaiting confirmation with a message for staff. Otherwise it is an internal booking.
export async function confirmInternalAppointment(workspace:any,body:any,actor:string){
 // The published calendar settings (read here rather than through callback-config.ts so this module keeps one store).
 const published=(await entity('CallbackConfig').filter({workspace_id:workspace.id,kind:'published'},'-version',1))[0]||null;
 const config={version:published?.version||0,...(published?.config||{}),host_workspace_id:workspace.id};
 const external=['outlook','google-calendar'].includes(config.provider)&&!!config.host_account_id&&Number(config.version)>0;
 const result=await atomic('callback-create',async()=>{
  const lead=body.leadId?await entity('LeadRequest').get(String(body.leadId)).catch(()=>null):null;
  if(body.leadId&&(!lead||lead.workspace_id!==workspace.id||!lead.appointment_request))fail(403,'Appointment request unavailable.');
  const input=lead?{name:lead.name,email:lead.email,phone:lead.phone}:body;let phone=phoneValue(input.phone);if(phone.startsWith('00'))phone='+'+phone.slice(2);if((body.timezone||'Europe/London')==='Europe/London'&&/^0[1-9]\d{8,9}$/.test(phone))phone='+44'+phone.slice(1);
  const contact=contactInput({...input,phone});
  if(Object.keys(contact.errors).length)fail(400,Object.values(contact.errors).join(' '));
  if(!lead&&body.consent!==true)fail(400,'Confirm that the customer has agreed to this booking.');
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(String(body.idempotencyKey||'')))fail(400,'Refresh the booking form and try again.');
  const timezone=String(body.timezone||'Europe/London');try{new Intl.DateTimeFormat('en',{timeZone:timezone});}catch{fail(400,'Choose a valid timezone.');}
  const start=appointmentTime(body.localStart,timezone),duration=Number(body.duration),buffer=Number(body.buffer||0);
  if(!Number.isInteger(duration)||duration<5||duration>240||!Number.isInteger(buffer)||buffer<0||buffer>120)fail(400,'Check the duration and buffer.');
  if(Date.parse(start)<=Date.now())fail(400,'Choose a future appointment time.');
  const end=new Date(Date.parse(start)+duration*60000).toISOString(),reserved_end=new Date(Date.parse(end)+buffer*60000).toISOString();
  const idempotency=hash(workspace.id+':internal:'+(lead?.id||body.idempotencyKey)),fingerprint=hash(JSON.stringify({contact,start,end,reserved_end,timezone}));
  const previous=(await entity('CallbackRequest').filter({workspace_id:workspace.id,idempotency_key:idempotency},undefined,1))[0];
  if(previous){
   // An earlier attempt the connected calendar refused (that time was busy there) is kept as a record; the new time is tried.
   const refused=previous.provider!=='internal'&&previous.status==='Needs follow-up'&&previous.reservation_state==='none';
   if(refused)await entity('CallbackRequest').update(previous.id,{idempotency_key:previous.idempotency_key+':refused:'+previous.id,status:'Cancelled'});
   else{
    if(previous.status==='Cancelled')fail(409,'This appointment was cancelled. Start a new booking.');
    if(previous.payload_hash===fingerprint)return previous;
    if(['processing','unknown','cancelling'].includes(previous.reservation_state))fail(409,diaryName(previous.provider)+' has not confirmed the earlier attempt yet. Wait a few minutes, or use Recover in Leads, before choosing another time.');
    fail(409,'This appointment was already confirmed. Open its existing booking.');
   }
  }
  const host=external?config.host_account_id:'internal:'+workspace.id,holds=await entity('CallbackRequest').filter({workspace_id:workspace.id,host_account_id:host,reservation_state:{$in:['processing','unknown','reserved','cancelling']}},undefined,10000);
  if(holds.length===10000)fail(409,'Calendar capacity needs review.');
  if(holds.some(r=>Date.parse(r.start)<Date.parse(reserved_end)&&Date.parse(start)<Date.parse(r.reserved_end)))fail(409,'That time is already reserved. Choose another time.');
  if((await blockedTimes(workspace.id)).some(block=>overlaps({start,end:reserved_end},block)))fail(409,'That time is marked unavailable. Choose another time.');
  const type=clean(body.service||lead?.appointment_type||'',80);
  const common={workspace_id:workspace.id,conversation_id:lead?.conversation_id||'',lead_id:lead?.id||'',name:contact.name,email:contact.email,email_normalized:String(contact.email||'').trim().toLowerCase(),phone:contact.phone,source:'internal',appointment_kind:'appointment',host_account_id:host,idempotency_key:idempotency,payload_hash:fingerprint,start,end,reserved_end,timezone,consent_at:lead?.consent_at||new Date().toISOString(),confirmation_email_state:'pending',details:clean(body.details||lead?.details,2000),service_label:clean(body.service||lead?.service_label,80),answers:type?{appointment_type:type}:{}};
  const row=external
   ?await entity('CallbackRequest').create({...common,provider:config.provider,config:{...config,duration,buffer},status:'New',reservation_state:'processing',attempts:1,processing_until:new Date(Date.now()+600000).toISOString(),next_attempt_at:new Date(Date.now()+180000).toISOString()})
   :await entity('CallbackRequest').create({...common,provider:'internal',status:'Scheduled',reservation_state:'reserved',internal_reserved:true});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,actor_id:actor,action:external?'Appointment confirmation sent to '+diaryName(config.provider):'Appointment confirmed'});
  if(lead&&!external)await entity('LeadRequest').update(lead.id,{callback_state:'confirmed',appointment_id:row.id,next_action:'Attend appointment',delivery_status:'Appointment confirmed in the internal calendar.'});
  return {row,created:true};
 });
 const row=result.row||result;
 const answer=(done:any)=>{const message=staffOutcome(done);return message?{...done,staff_message:message}:done;};
 if(!external||!result.created)return answer(row.provider==='internal'?await sendAppointmentConfirmation(row.id):row);
 // The calendar write, outside the lock. reserveCallback records the outcome; on success it confirms the lead and sends
 // the visitor's confirmation email.
 const {reserveCallback}=await import('./callback-service.ts');
 const booked=await reserveCallback(row).catch(()=>null);
 return answer(await entity('CallbackRequest').get(row.id).catch(()=>booked||row));
}
