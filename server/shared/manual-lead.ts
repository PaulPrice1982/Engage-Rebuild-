// Leads, Add lead: a lead the business adds by hand (a call or a form that reached the team another way). The product
// owner's definition: a lead is a form fill or the visitor asking for a call back, and it can be scheduled or simply a
// call back. It is saved as the same CallbackRequest the visitor's form saves, so Leads lists it and its detail, status
// changes and activity work as for any other request.
// What it never does: reserve a calendar slot, write to a connected diary, email the visitor or queue a handover email.
// A time the visitor asked for is kept as a requested time only (no start, no host, reservation_state 'none'), so it
// takes no capacity and the calendar reconciler never sees it. Nothing here logs the visitor's details.
import {entity,atomic} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {clean,hash,emailValue,phoneValue,validPhone} from './callback-schema.ts';
import {zonedToUtc,zoneParts} from './calendar.ts';
import {redactCardNumbers} from './card-data.ts';

export const MANUAL_LEAD_KINDS:Record<string,string>={callback:'Callback request',enquiry:'Enquiry form'};
export const ASAP='As soon as possible';
const text=(value:any,max:number)=>redactCardNumbers(clean(value,max*2)).slice(0,max).trim();
const zoneWords=(zone:string)=>zone==='Europe/London'?'UK time':zone.replace(/_/g,' ')+' time';

// A date typed as DD/MM/YYYY and a 24-hour time (HH:MM) in the workspace's time zone, as a UTC instant. The day must
// exist, the local time must exist (not inside the spring clock change), and it must be in the future and within a year.
export function requestedTime(date:any,time:any,timezone:string,now=Date.now()){
 const d=String(date??'').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(!d)fail(400,'Enter the date as DD/MM/YYYY.');
 const t=String(time??'').trim().match(/^(\d{1,2}):(\d{2})$/);if(!t)fail(400,'Enter the time as HH:MM, for example 14:30.');
 const [day,month,year,hour,minute]=[d[1],d[2],d[3],t[1],t[2]].map(Number);
 if(month<1||month>12||day<1||day>31)fail(400,'That date does not exist. Enter the date as DD/MM/YYYY.');
 if(hour>23||minute>59)fail(400,'Enter a time between 00:00 and 23:59.');
 const key=year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0'),minutes=hour*60+minute;
 const instant=zonedToUtc({year,month,day,minutes},timezone),parts=zoneParts(instant,timezone);
 if(parts.date!==key)fail(400,'That date does not exist. Enter the date as DD/MM/YYYY.');
 if(parts.minutes!==minutes)fail(400,'That time does not exist on that day because the clocks change. Choose another time.');
 if(instant.getTime()<=now)fail(400,'Choose a time in the future, or choose As soon as possible.');
 if(instant.getTime()>now+366*86400000)fail(400,'Choose a time within the next year.');
 return {iso:instant.toISOString(),label:String(day).padStart(2,'0')+'/'+String(month).padStart(2,'0')+'/'+year+' at '+String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')+' '+zoneWords(timezone)};
}

// Checks every input on the server. A phone number may be written with spaces; a UK number starting 0 is stored as +44.
export function manualLeadInput(body:any,timezone:string,now=Date.now()){
 const kind=String(body?.leadType||'');if(!MANUAL_LEAD_KINDS[kind])fail(400,'Choose the lead type: Callback request or Enquiry form.');
 const rawName=String(body?.name??'');const name=text(rawName,100);if(!name||rawName.trim().length>100)fail(400,'Enter their name (up to 100 characters).');
 const email=emailValue(body?.email);if(email&&(String(body?.email).trim().length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))fail(400,'Enter a valid email address, or leave it blank.');
 let phone=phoneValue(body?.phone);if(phone.startsWith('00'))phone='+'+phone.slice(2);if(timezone==='Europe/London'&&/^0[1-9]\d{8,9}$/.test(phone))phone='+44'+phone.slice(1);
 if(phone&&!validPhone(phone))fail(400,'Enter a valid phone number, or leave it blank.');
 if(!email&&!phone)fail(400,'Add an email address or a phone number, so the team can get back to them.');
 const rawRequest=String(body?.request??'');const request=text(rawRequest,2000);if(!request)fail(400,'Say what they want.');if(rawRequest.trim().length>2000)fail(400,'Keep what they want to 2,000 characters.');
 const rawNote=String(body?.note??'');const note=text(rawNote,1000);if(rawNote.trim().length>1000)fail(400,'Keep the note to 1,000 characters.');
 const when=String(body?.when||'');if(!['asap','time'].includes(when))fail(400,'Choose when to call: As soon as possible, or At a time.');
 const at=when==='time'?requestedTime(body?.date,body?.time,timezone,now):null;
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(String(body?.clientRequestId||'')))fail(400,'Refresh the page and try again.');
 return {kind,name,email,phone,request,note,when,at,clientRequestId:String(body.clientRequestId)};
}

// Creates the lead once per client request id: a retry with the same details returns the same lead; the same id with
// different details is refused. actor is the signed-in user's email (staff), recorded on the lead and in its activity.
export async function createManualLead(workspace:any,body:any,actor:string,now=Date.now()){
 const timezone=String(workspace?.display_timezone||'Europe/London');
 const input=manualLeadInput(body,timezone,now),by=clean(actor,254)||'your team';
 const identity=hash(workspace.id+':manual:'+input.clientRequestId);
 const fingerprint=hash(JSON.stringify({kind:input.kind,name:input.name,email:input.email,phone:input.phone,request:input.request,note:input.note,when:input.when,at:input.at?.iso||''}));
 return atomic('manual-lead:'+workspace.id,async()=>{
  const previous=(await entity('CallbackRequest').filter({workspace_id:workspace.id,idempotency_key:identity},undefined,1))[0];
  if(previous){if(previous.payload_hash!==fingerprint)fail(409,'This lead was already added with different details. Close the window and add it again.');return {row:previous,created:false};}
  // The same contact record as the visitor's form when both channels match; added by staff, so no visitor consent is recorded.
  const key=hash(input.email+'|'+input.phone);let person=(await entity('Contact').filter({workspace_id:workspace.id,identity_key:key},undefined,1))[0];
  if(!person)person=await entity('Contact').create({workspace_id:workspace.id,identity_key:key,email:input.email,phone:input.phone,name:input.name,identity_verified:false,consent_context:'Added by the business in Leads'});
  const row=await entity('CallbackRequest').create({workspace_id:workspace.id,website_id:workspace.id,contact_id:person.id,conversation_id:'',idempotency_key:identity,payload_hash:fingerprint,
   source:'manual',added_by:by,request_type:input.kind,call_when:input.when,name:input.name,email:input.email,email_normalized:input.email,phone:input.phone,details:input.request,
   answers:input.note?{staff_note:input.note}:{},answer_labels:input.note?{staff_note:'Note from your team'}:{},
   preferred_time:input.at?input.at.label:ASAP,requested_start:input.at?.iso||'',
   start:'',end:'',reserved_end:'',timezone,host_account_id:'',provider:'manual',status:'New',reservation_state:'none',attempts:0,notice_state:'none',marketing_opt_in:false});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,actor_id:by,action:'Added in Leads by '+by+' as a '+MANUAL_LEAD_KINDS[input.kind].toLowerCase()+(input.at?', call requested for '+input.at.label:', call as soon as possible'),detail:''});
  return {row,created:true};
 });
}
