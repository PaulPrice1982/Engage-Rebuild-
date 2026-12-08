import {assignHandover} from './team-handover.ts';
import {slotLabel} from './calendar.ts';
import {sendAppointmentConfirmation} from './appointment-mail.ts';
import {entity,atomic} from '../runtime/store.ts';
import {calendarClient,candidateSlots,freeSlots,overlaps,blockedTimes,spreadSlots} from './callback-calendar.ts';
import {hash,clean,contactInput,typedAnswers,appointmentConversation} from './callback-schema.ts';
import {fail} from '../runtime/errors.ts';
export async function audit(request:any,action:string,actor='visitor',detail=''){await entity('CallbackActivity').create({workspace_id:request.workspace_id,request_id:request.id,action,actor_id:actor,detail:clean(detail,400)});}
export async function activeHolds(host:string,exclude=''){
 const rows=await entity('CallbackRequest').filter({host_account_id:host,reservation_state:{$in:['processing','unknown','reserved','cancelling']}},'-created_date',10000);
 if(rows.length===10000)throw Error('Callback capacity requires review.');return rows.filter((r:any)=>r.id!==exclude&&r.start);
}
function appointmentEmailNotice(state:string){
 if(state==='sent'||state==='pending'||!state)return 'We\'ll send a confirmation by email.';
 if(state==='failed')return 'I couldn’t send a confirmation email to the email address you provided.';
 return 'I couldn’t verify delivery of a confirmation email to the email address you provided.';
}
// v0.7 booking reliability (L4): every time a visitor reads says its time zone ("UK time" for Europe/London).
const zoneWords=(timezone:any)=>{const zone=String(timezone||'Europe/London');return zone==='Europe/London'?'UK time':zone.replace(/_/g,' ')+' time';};
export function publicResult(row:any){const appointment=row.appointment_kind==='appointment';return {requestId:row.id,status:row.status,pending:['processing','unknown','cancelling'].includes(row.reservation_state),message:row.reservation_state==='reserved'?(appointment?'You\'re booked in for ':'Your callback is scheduled for ')+slotLabel(row.start,row.timezone,row.config?.time_format)+' '+zoneWords(row.timezone)+(appointment?'. '+appointmentEmailNotice(row.confirmation_email_state):'. This is a callback reservation.'):row.reservation_state==='none'?(appointment?'Your appointment is not booked. The team will contact you to arrange a time.':'Your callback request has been saved. The team will contact you to arrange a time.'):'Your request has been saved, but the calendar reservation is not yet confirmed. The team will check it and follow up. Please do not assume this time is scheduled.'};}
async function recordResult(row:any){await atomic('callback-create',async()=>{const fresh=await entity('CallbackRequest').get(row.id);if(fresh.notice_state===row.reservation_state)return;
 // Staff bookings: the result is shown to staff on the Calendar page, not posted into the visitor's old chat.
 if(fresh.source==='internal'||!fresh.conversation_id){await entity('CallbackRequest').update(row.id,{notice_state:row.reservation_state});return;}
 if(fresh.reservation_state!==row.reservation_state)return;const message=publicResult(fresh).message;await entity('Message').create({workspace_id:row.workspace_id,conversation_id:row.conversation_id,role:'agent',content:message,sources:[],grounded:false,callback_request_id:row.id});
 await entity('Conversation').update(row.conversation_id,{bd_state:'requested',callback_confirmation:message});await entity('CallbackRequest').update(row.id,{notice_state:row.reservation_state});});return row;}
export async function offerSlots(config:any,range:any=null){if(config.provider==='manual'||!config.host_account_id)return {slots:[],reason:'The team will arrange a callback time with you.'};
 const candidates=candidateSlots(config).filter(slot=>!range||(slot.start>=range.from&&slot.start<range.to));if(!candidates.length)return {slots:[],reason:'No callback windows are available. You can request manual follow-up.'};
 const client=await calendarClient(config),busy=await client.busy(candidates[0].start,candidates.at(-1).reserved_end),holds=await activeHolds(config.host_account_id);const free=freeSlots(candidates,[...busy,...await blockedTimes(config.host_workspace_id)],holds,range?1000:100000);return {slots:range?free:spreadSlots(free,config.timezone),...(range?{busy:[...busy,...holds.map(h=>({start:h.start,end:h.reserved_end}))].filter(b=>overlaps(b,{start:range.from,end:range.to})).map(b=>({start:b.start,end:b.end}))}:{}),reason:''};}
// Commit an intent and contact before making an external calendar write. A lost response
// leaves a durable unknown state and a capacity hold until reconciliation proves the result.
export async function createCallback(workspace:any,conversation:any,config:any,body:any){
 const contact=contactInput(body),answers=typedAnswers(config,body.answers);
 const appointment=appointmentConversation(conversation,config);
 const errors={...contact.errors,...answers.errors};if(Object.keys(errors).length)return {errors};
 if(body.confirmed!==true||body.consent!==true)fail(400,'Review your details and agree to share them before confirming.');
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(String(body.idempotencyKey||'')))fail(400,'Refresh the callback form and try again.');
 const identity=hash(conversation.id+':'+body.idempotencyKey),start=clean(body.start,40),fingerprint=hash(JSON.stringify({...(appointment?{appointmentKind:'appointment'}:{}),name:contact.name,email:contact.email,phone:contact.phone,answers:answers.values,start,details:clean(body.details,2000),preferred:!start?clean(body.preferredTime,150):'',marketing:body.marketingOptIn===true}));
 const result=await atomic('callback-create',async()=>{
  const previous=(await entity('CallbackRequest').filter({workspace_id:workspace.id,idempotency_key:identity},undefined,1))[0];
  if(previous){if(previous.payload_hash!==fingerprint)fail(409,'This submission was already received with different details. Start a new request to change them.');return {row:previous,created:false};}
  if(await entity('CallbackRequest').count({workspace_id:workspace.id,conversation_id:conversation.id})>=10)fail(429,'Please contact the team directly for further callback requests.');
  let slot:any=null;
  if(start){
   const fresh=await entity('Conversation').get(conversation.id);
   slot=(fresh.callback_offers||[]).find((s:any)=>s.start===start);
   if(!slot||!(Date.parse(fresh.callback_offers_until||'')>Date.now())||Date.parse(start)<=Date.now()||config.provider==='manual')fail(409,'These times have expired. Refresh availability and select a time again.');
   // Times are offered for one appointment type's length; a different type needs its own times.
   if(String(slot.appointment_type||'')!==String(config.appointment_type||''))fail(409,'These times were for a different appointment type. Check times again.');
   if((await blockedTimes(workspace.id)).some(b=>overlaps({start:slot.start,end:slot.reserved_end},b)))fail(409,'That time is now unavailable. Refresh availability.');
   // v0.7 booking reliability (M3): with team calendars, the booking goes into the routed person's diary, so the time
   // must be inside that person's own working hours, whichever form offered it.
   if(config.assigned_person&&!candidateSlots(config).some((c:any)=>c.start===slot.start&&c.reserved_end===slot.reserved_end))fail(409,'That time is not available with the person who will see you. Check times again.');
   if((await activeHolds(config.host_account_id)).some(h=>overlaps({start:slot.start,end:slot.reserved_end},{start:h.start,end:h.reserved_end})))fail(409,'That time was just taken. Refresh availability to choose another.');
  }
  // Matching both contact channels avoids joining different people sharing an email or phone.
  // Identity stays unverified; no contact history is ever returned through the public API.
  const key=hash(contact.email+'|'+contact.phone);let person=(await entity('Contact').filter({workspace_id:workspace.id,identity_key:key},undefined,1))[0];
  if(person)await entity('Contact').update(person.id,{consent_at:new Date().toISOString(),...(contact.name?{name:contact.name}:{})});
  if(!person)person=await entity('Contact').create({workspace_id:workspace.id,identity_key:key,email:contact.email,phone:contact.phone,name:contact.name,identity_verified:false,consent_context:'Callback follow-up',consent_at:new Date().toISOString()});
  const row=await entity('CallbackRequest').create({workspace_id:workspace.id,website_id:workspace.id,contact_id:person.id,conversation_id:conversation.id,idempotency_key:identity,payload_hash:fingerprint,
   name:contact.name,email:contact.email,email_normalized:String(contact.email||'').trim().toLowerCase(),phone:contact.phone,...(appointment?{appointment_kind:'appointment'}:{}),answer_labels:Object.fromEntries(config.fields.map(f=>[f.key,f.label])),details:clean(body.details,2000),preferred_time:!start?clean(body.preferredTime,150):'',answers:answers.values,schema_version:config.schema_version,config_version:config.version,config,
   start:slot?.start||'',end:slot?.end||'',reserved_end:slot?.reserved_end||'',timezone:config.timezone,host_account_id:slot?config.host_account_id:'',provider:slot?config.provider:'manual',
   status:'New',reservation_state:slot?'processing':'none',attempts:slot?1:0,processing_until:new Date(Date.now()+600000).toISOString(),next_attempt_at:new Date(Date.now()+180000).toISOString(),consent_at:new Date().toISOString(),source:'widget',marketing_opt_in:body.marketingOptIn===true});
  await entity('Conversation').update(conversation.id,{callback_request_ids:[...new Set([...(conversation.callback_request_ids||[]),row.id])].slice(-10),bd_state:'requested'});
  await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'visitor',content:'Sent the '+(appointment?'appointment':'callback')+' form with their name, email address and phone number, and agreed to share them and this conversation with the team.',callback_request_id:row.id,sources:[],grounded:false});
  await audit(row,'Request received');return {row,created:true};
 });
 result.row=await assignHandover({entities:{Workspace:entity('Workspace'),CallbackRequest:entity('CallbackRequest')}},workspace.id,'CallbackRequest',result.row,config.team_handover,answers.values,atomic);
 if(!result.created||!start){await recordResult(result.row);return {row:result.row};}
 return {row:await reserveCallback(result.row)};
}
export async function reserveCallback(request:any,clientFactory=calendarClient){
 const began=Date.now();let stage='connect';
 try{
  const client=await clientFactory(request.config);stage='calendar';
  let event=await client.find(request);
  if(event&&(event.cancelled||event.status==='cancelled'||event.isCancelled))throw Error('Reservation was cancelled externally.');
  if(!event){
   if(Date.parse(request.start)<=Date.now())throw Error('The requested time passed before reconciliation.');
   const busy=await client.busy(request.start,request.reserved_end);
   if(busy.some((b:any)=>overlaps({start:request.start,end:request.reserved_end},b))){
    if(request.attempts>1)throw Error('Existing busy time requires host review.');
    const row=await atomic('callback-create',async()=>{const row=await entity('CallbackRequest').update(request.id,{status:'Needs follow-up',reservation_state:'none',processing_until:'',failure_reason:'Selected time is no longer available.'});await audit(row,'Availability conflict');return row;});return recordResult(row);
   }
   stage='write';event=await client.reserve(request);
  }
  if(!event?.id||event.start_utc!==request.start||event.end_utc!==request.reserved_end)throw Error('Calendar reservation time does not match the confirmed selection.');
  const row=await atomic('callback-create',async()=>{
   const updated=await entity('CallbackRequest').update(request.id,{event_id:event.id,status:'Scheduled',reservation_state:'reserved',processing_until:'',failure_reason:'',scheduled_at:new Date().toISOString()});
   // A request staff confirmed from Awaiting confirmation is confirmed only now that the diary has it (also on recovery).
   if(updated.lead_id&&updated.source==='internal')await entity('LeadRequest').update(updated.lead_id,{callback_state:'confirmed',appointment_id:updated.id,next_action:'Attend appointment',delivery_status:'Appointment confirmed in the connected calendar.'});
   await audit(updated,'Calendar reservation verified');return updated;
  });
  console.info(JSON.stringify({event:'callback_reserved',requestId:row.id,workspaceId:row.workspace_id,configVersion:row.config_version,latencyMs:Date.now()-began}));
  if(row.appointment_kind==='appointment'){
   const notified=await sendAppointmentConfirmation(row.id).catch(()=>row);
   return recordResult(notified);
  }
  await recordResult(row);
  return sendAppointmentConfirmation(row.id).catch(()=>row);
 }catch(error:any){
  // v0.7 booking reliability (H2): the diary needs reconnecting. On a first attempt nothing was written (the failure was
  // before any calendar call), so the hold is released and the visitor is told plainly that the time is not booked.
  if(error?.calendarReconnect){
   void import('./calendar-health.ts').then(m=>m.flagCalendarReconnect(request.workspace_id,{provider:request.provider||request.config?.provider,reason:'refresh_refused'})).catch(()=>{});
   if(stage==='connect'&&(Number(request.attempts)||0)<=1){
    const row=await atomic('callback-create',async()=>{const updated=await entity('CallbackRequest').update(request.id,{status:'Needs follow-up',reservation_state:'none',processing_until:'',failure_reason:'The diary needs reconnecting, so this time was not booked. Arrange a time with the visitor.'});await audit(updated,'Diary needs reconnecting; time not booked');return updated;});
    console.warn(JSON.stringify({event:'callback_not_booked_reconnect',requestId:row.id,workspaceId:row.workspace_id}));return recordResult(row);
   }
  }
  // Do not release the hold: provider success with a lost response is indistinguishable from failure. A provider that
  // asked for a longer wait (Retry-After) is not asked again before then (calendar-reconcile.ts retries it).
  const wait=Number(error?.retryAfterMs)>0?Math.min(Number(error.retryAfterMs),3600_000):0;
  const row=await atomic('callback-create',async()=>{const updated=await entity('CallbackRequest').update(request.id,{status:'Needs follow-up',reservation_state:'unknown',processing_until:'',failure_reason:'Calendar result requires reconciliation.',...(wait?{next_attempt_at:new Date(Date.now()+Math.max(wait,180000)).toISOString()}:{})});await audit(updated,'Calendar reconciliation queued');return updated;});
  console.warn(JSON.stringify({event:'callback_reconciliation_required',requestId:row.id,workspaceId:row.workspace_id,stage,status:Number(error?.providerStatus)||0,latencyMs:Date.now()-began}));return recordResult(row);
 }
}
export async function recoverCallback(id:string){
 const row=await atomic('callback-create',async()=>{const r=await entity('CallbackRequest').get(id);
  if(!['unknown','processing'].includes(r.reservation_state))return null;
  if(Date.parse(r.processing_until||'')>Date.now())fail(409,'This reservation is still being checked.');
  if((r.attempts||0)>=5)fail(409,'Automatic retry limit reached. Check the provider calendar and resolve this request with the host.');
  if(Date.parse(r.next_attempt_at||'')>Date.now())fail(409,'Recovery is waiting for its next retry window.');
  return entity('CallbackRequest').update(r.id,{attempts:(r.attempts||0)+1,reservation_state:'processing',processing_until:new Date(Date.now()+600000).toISOString(),next_attempt_at:new Date(Date.now()+Math.min(3600000,180000*2**(r.attempts||0))).toISOString()});
 });return row?reserveCallback(row):entity('CallbackRequest').get(id);
}

// AT47 and AT49: actions a visitor can take on their own booking from the same conversation. Identity is the verified
// conversation session (checked by the caller) plus the request's own workspace and conversation; the current state is
// read under the booking lock; only the actual outcome is reported.
export const CANCEL_BOOKING_REQUEST=/\b(?:cancel|call off)\b.{0,40}\b(?:booking|appointment|callback|call ?back|consultation|request|it)\b|^(?:i (?:need|want|would like) to cancel|please cancel|can (?:i|you) cancel)\b/i;
export const RESEND_CONFIRMATION_REQUEST=/\b(?:resend|re-send)\b.{0,40}\b(?:confirmation|email)\b|\bsend\b.{0,30}\b(?:confirmation|email)\b.{0,20}\bagain\b|\b(?:didn['’]?t|did not|never) (?:get|receive)\b.{0,30}\b(?:confirmation|email)\b/i;

export async function visitorBooking(workspace:any,conversation:any){
 const ids=Array.isArray(conversation?.callback_request_ids)?conversation.callback_request_ids:[];
 for(const id of [...ids].reverse()){
  const row=await entity('CallbackRequest').get(String(id)).catch(()=>null);
  if(row&&row.workspace_id===workspace.id&&row.conversation_id===conversation.id)return row;
 }
 return null;
}

const bookingLabel=(row:any)=>row.appointment_kind==='appointment'?'appointment':'callback';
const activity=(row:any,action:string)=>entity('CallbackActivity').create({workspace_id:row.workspace_id,request_id:row.id,action,actor_id:'visitor'});

// Cancels the visitor's own booking. A calendar reservation is released through the calendar first; only a verified
// release is reported as cancelled. Returns {outcome, message} where outcome is cancelled, already_cancelled,
// not_cancellable_yet, unverified or none.
export async function cancelVisitorBooking(workspace:any,conversation:any){
 const row=await visitorBooking(workspace,conversation);
 if(!row&&conversation?.lead_id)return {outcome:'not_supported',message:'Your request went to the team as an enquiry rather than a calendar booking, so I can’t cancel it here. The team will contact you, and you can let them know then.'};
 if(!row)return {outcome:'none',message:'I can’t find a booking from this conversation to cancel. The team can help if you booked another way.'};
 const label=bookingLabel(row),when=row.start?' on '+slotLabel(row.start,row.timezone,row.config?.time_format):'';
 if(row.status==='Cancelled')return {outcome:'already_cancelled',message:'That '+label+' is already cancelled.',row};
 const claimed:any=await atomic('callback-create',async()=>{
  const fresh=await entity('CallbackRequest').get(row.id);
  if(fresh.status==='Cancelled')return {done:'already_cancelled'};
  if(['processing','unknown'].includes(fresh.reservation_state)||(fresh.reservation_state==='cancelling'&&Date.parse(fresh.processing_until||'')>Date.now()))return {done:'not_cancellable_yet'};
  const reserved=['reserved','cancelling'].includes(fresh.reservation_state)&&(fresh.event_id||fresh.internal_reserved);
  if(!reserved){const saved=await entity('CallbackRequest').update(fresh.id,{status:'Cancelled',reservation_state:'none'});await activity(saved,'Cancelled by visitor');return {done:'cancelled',row:saved};}
  return {row:await entity('CallbackRequest').update(fresh.id,{reservation_state:'cancelling',processing_until:new Date(Date.now()+600000).toISOString()})};
 });
 if(claimed.done==='already_cancelled')return {outcome:'already_cancelled',message:'That '+label+' is already cancelled.',row};
 if(claimed.done==='not_cancellable_yet')return {outcome:'not_cancellable_yet',message:'Your '+label+' is still being confirmed, so I can’t cancel it yet. The team will check it; please ask me again shortly.',row};
 if(claimed.done==='cancelled')return {outcome:'cancelled',message:'Your '+label+' request has been cancelled.',row:claimed.row};
 try{await (await calendarClient(claimed.row.config)).cancel(claimed.row);}
 catch{
  await entity('CallbackRequest').update(row.id,{processing_until:''});await activity(row,'Visitor cancellation requires host review');
  return {outcome:'unverified',message:'I couldn’t confirm the cancellation with the calendar, so your '+label+when+' may still be booked. I’ve asked the team to check and confirm with you.',row};
 }
 const saved=await atomic('callback-create',async()=>{const updated=await entity('CallbackRequest').update(row.id,{status:'Cancelled',reservation_state:'none',processing_until:''});await activity(updated,'Cancelled by visitor');return updated;});
 return {outcome:'cancelled',message:'Your '+label+when+' has been cancelled.',row:saved};
}

// Resends only the confirmation email for the visitor's own booked appointment. It never creates or changes a booking.
export async function resendVisitorConfirmation(workspace:any,conversation:any){
 const row=await visitorBooking(workspace,conversation);
 if(!row||row.appointment_kind!=='appointment'||row.status!=='Scheduled'||row.reservation_state!=='reserved')return {outcome:'none',message:'There is no booked appointment from this conversation to send a confirmation for.'};
 if(row.confirmation_email_state==='sent')return {outcome:'already_sent',message:'Your confirmation email has already been sent to the email address you provided. Please check your junk folder.',row};
 const after=await sendAppointmentConfirmation(row.id).catch(()=>row);
 return after?.confirmation_email_state==='sent'?{outcome:'sent',message:'I’ve sent your confirmation email again. Your appointment is unchanged.',row:after}:{outcome:'failed',message:'I still couldn’t send the confirmation email. Your appointment is still booked; the team can confirm it with you.',row:after};
}
