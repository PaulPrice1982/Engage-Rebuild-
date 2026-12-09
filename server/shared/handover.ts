// v0.7 handover stream: the conversation handover a business receives in place of a CRM (product owner decision,
// 07/12/2026). When a visitor's appointment, callback or enquiry is saved, or a visitor asked for a person and nobody
// was free, the handover is kept on the record (Leads in the Command Centre) and emailed to the business:
//  - a written handover brief, as the best salesperson would hand over to a colleague, generated with one model call
//    in the background job runner after the request is saved (never on the visitor's reply path). If the model
//    fails, a structured brief is built from the saved answers instead, so a handover is never lost;
//  - the prospect's details (name, email, phone, the booked slot or preferred time, every answer on the form);
//  - the full conversation history with timestamps (card numbers stay redacted);
//  - a link to the record in the Command Centre.
// It goes to the workspace's confirmed handover addresses (an address only receives handovers once someone clicked the
// link in its confirmation email); with none confirmed, to the existing chain (team member, host, contact, owner).
// Plain browsing chats are never emailed. Each handover is sent once: a BackgroundJob per record (request_id
// 'handover:<kind>:<id>') under the job lease, and per-recipient send states on the record, so retries and several
// instances never send it twice. Failures are retried with backoff and shown in Leads with a Resend button.
// Nothing here writes personal data to a log.
import {randomBytes,createHash} from 'node:crypto';
import {atomic,dbContext} from '../runtime/store.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {openAI,tenantAI,AI_CATALOG} from './ai.ts';
import {providerStubEnabled} from './provider-stub.ts';
// v0.7 threads: every interest the visitor raised, so the team sees both A and B (conversation-threads.ts).
import {topicsSummary} from './conversation-threads.ts';
import {recordModelUsage} from './usage.ts';
import {redactCardNumbers} from './card-data.ts';
import {ROUTES,DIMENSION_LABELS} from './qualification-criteria.ts';
import {enqueueJob} from './jobs.ts';
import {recordConversationAudit} from './conversation-audit.ts';
import {readState} from './conversation-state.ts';
import {isFormEvidence,formEvidenceText} from './form-evidence.ts';

export const MAX_RECIPIENTS=5;
export const CONFIRM_DAYS=7;
export const BACKOFF_MS=[60_000,300_000,900_000,3_600_000];// then the state is 'failed' and the team can Resend
export const BRIEF_WORDS={min:120,max:250};
const EMAIL=/^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]{2,}$/;
const clean=(value:any,max=500)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const nowIso=()=>new Date().toISOString();
export const SOURCES:Record<string,string>={CallbackRequest:'callback',LeadRequest:'enquiry',LiveHandover:'handover'};
export const KINDS:Record<string,string>={callback:'CallbackRequest',enquiry:'LeadRequest',handover:'LiveHandover'};
export const escapeHtml=(value:any)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
// No em or en dashes in anything a person reads (house style); a model sometimes writes them.
const noDashes=(text:string)=>text.replace(/\s*[—–]\s*/g,', ');

// ---------------------------------------------------------------- handover addresses

export function normaliseEmail(value:any){const email=String(value??'').trim().toLowerCase();return email.length<=254&&EMAIL.test(email)?email:'';}
export const publicRecipients=(workspace:any)=>(Array.isArray(workspace?.handover_recipients)?workspace.handover_recipients:[]).map((r:any)=>({email:r.email,state:r.state==='confirmed'?'confirmed':'pending',
 requested_at:r.requested_at||'',confirmed_at:r.confirmed_at||'',expired:r.state!=='confirmed'&&!!r.token_expires_at&&Date.parse(r.token_expires_at)<Date.now()}));
export const confirmedRecipients=(workspace:any)=>publicRecipients(workspace).filter((r:any)=>r.state==='confirmed').map((r:any)=>r.email);
// v0.7 RC2 blocker (product owner): a handover, with the visitor's contact details and the conversation, is emailed
// only to the handover addresses the customer confirmed in the Command Centre. The earlier unverified chain (team
// member, host, handoff contact, owner) is gone. With no confirmed address the handover is still kept and shown in
// Leads, and the owner's sign-in address gets a short notice with no visitor details (noticeTo).
export function noticeRecipient(workspace:any){return normaliseEmail(workspace?.owner_email);}
export function handoverRecipients(workspace:any,_row?:any){
 const confirmed=confirmedRecipients(workspace);
 if(confirmed.length)return {recipients:confirmed,fallback:false,noticeTo:''};
 return {recipients:[] as string[],fallback:true,noticeTo:noticeRecipient(workspace)};
}
export const NOTICE_FIRST='You have a new enquiry in Engage. Sign in to see it.';
export const NOTICE_LINE='A new enquiry is waiting in your Command Centre. Set up your confirmed handover address to receive the full brief by email.';
// The notice: no name, contact details, brief or conversation, only that something is waiting and where to set up
// the address. The link needs sign in.
export function handoverNotice(workspace:any,kind:string,id:string){
 const business=clean(workspace?.business_name||'your business',120),link=recordLink(workspace.id,kind,id);
 const settings=(process.env.PUBLIC_ORIGIN||'')+'/portal?workspace='+encodeURIComponent(workspace.id)+'&section=connections';
 const body=[NOTICE_FIRST,'',NOTICE_LINE,'','Open it in the Command Centre (sign in required): '+link,'',
  'To set up the address: Settings, Connections, Handover email addresses. Add the address, then click the link in the confirmation email it receives. Future handovers then arrive in full.','',
  'Sent by Detent Engage to the account owner of '+business+', because no handover address is confirmed yet.'].join('\n');
 const html='<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2933;max-width:720px">'+
  '<p><strong>'+escapeHtml(NOTICE_FIRST)+'</strong></p><p>'+escapeHtml(NOTICE_LINE)+'</p><p><a href="'+escapeHtml(link)+'">Open it in the Command Centre</a> (sign in required).</p>'+
  '<p>To set up the address: <a href="'+escapeHtml(settings)+'">Settings, Connections, Handover email addresses</a>. Add the address, then click the link in the confirmation email it receives. Future handovers then arrive in full.</p>'+
  '<p style="color:#52606d;font-size:12px">Sent by Detent Engage to the account owner of '+escapeHtml(business)+', because no handover address is confirmed yet.</p></div>';
 return {subject:'A new enquiry is waiting in your Command Centre ('+business+')',body,html};
}
const confirmLink=(workspaceId:string,token:string)=>(process.env.PUBLIC_ORIGIN||'')+'/api/handover-confirm?token='+encodeURIComponent(workspaceId+'.'+token);
function confirmationEmail(workspace:any,email:string,token:string){
 const business=clean(workspace.business_name||'your business',120),link=confirmLink(workspace.id,token);
 const body=['Hello,','',
  'This address was added to receive conversation handovers from the website assistant for '+business+'.',
  'A handover includes the visitor’s contact details and the conversation, so nothing is sent here until you confirm the address.','',
  'Confirm this address: '+link,'',
  'The link works for '+CONFIRM_DAYS+' days. If you did not expect this email, ignore it and nothing will be sent to you.','','Detent Engage'].join('\n');
 const html='<p>Hello,</p><p>This address was added to receive conversation handovers from the website assistant for '+escapeHtml(business)+'.</p>'+
  '<p>A handover includes the visitor’s contact details and the conversation, so nothing is sent here until you confirm the address.</p>'+
  '<p><a href="'+escapeHtml(link)+'">Confirm this address</a></p><p>The link works for '+CONFIRM_DAYS+' days. If you did not expect this email, ignore it and nothing will be sent to you.</p><p>Detent Engage</p>';
 return {to:email,subject:'Confirm your handover email address for '+business,body,html};
}
const newToken=()=>{const token=randomBytes(24).toString('hex');return {token,token_digest:digest(token),token_expires_at:new Date(Date.now()+CONFIRM_DAYS*86400000).toISOString()};};

// Adds addresses (pending until confirmed) and emails each a confirmation link. Returns {error} for invalid input.
export async function addRecipients(service:any,workspace:any,input:any,{actor='',send=sendEmail,lock=atomic}:{actor?:string,send?:(m:any)=>Promise<any>,lock?:(k:string,w:()=>Promise<any>)=>Promise<any>}={}){
 const raw=(Array.isArray(input)?input:String(input??'').split(/[\s,;]+/)).map((v:any)=>String(v??'').trim()).filter(Boolean);
 if(!raw.length)return {error:'Enter an email address.'};
 const invalid=raw.filter(v=>!normaliseEmail(v));
 if(invalid.length)return {error:'Check '+(invalid.length===1?'this address':'these addresses')+': '+invalid.slice(0,3).map(v=>clean(v,80)).join(', ')+'.'};
 const tokens:Record<string,string>={};
 const result=await lock('handover-recipients:'+workspace.id,async()=>{
  const fresh=await service.entities.Workspace.get(workspace.id);
  const current=Array.isArray(fresh.handover_recipients)?fresh.handover_recipients:[];
  const added=[...new Set(raw.map(normaliseEmail))].filter(e=>!current.some((r:any)=>r.email===e));
  if(!added.length)return {error:'That address is already on the list.'};
  if(current.length+added.length>MAX_RECIPIENTS)return {error:'Add up to '+MAX_RECIPIENTS+' handover email addresses.'};
  const rows=added.map(email=>{const t=newToken();tokens[email]=t.token;return {email,state:'pending',token_digest:t.token_digest,token_expires_at:t.token_expires_at,requested_at:nowIso(),added_by:clean(actor,254)};});
  const updated=await service.entities.Workspace.update(workspace.id,{handover_recipients:[...current,...rows]});
  return {before:publicRecipients(fresh),workspace:updated,added};
 });
 if(result.error)return result;
 const failed:string[]=[];
 for(const email of result.added){try{await send(confirmationEmail(result.workspace,email,tokens[email]));}catch{failed.push(email);}}
 return {...result,recipients:publicRecipients(result.workspace),failed};
}
export async function resendConfirmation(service:any,workspace:any,emailInput:any,{send=sendEmail,lock=atomic}:any={}){
 const email=normaliseEmail(emailInput);if(!email)return {error:'Choose an address.'};
 let token='';
 const result=await lock('handover-recipients:'+workspace.id,async()=>{
  const fresh=await service.entities.Workspace.get(workspace.id);
  const current=Array.isArray(fresh.handover_recipients)?fresh.handover_recipients:[];
  const row=current.find((r:any)=>r.email===email);
  if(!row)return {error:'That address is not on the list.'};
  if(row.state==='confirmed')return {error:'That address is already confirmed.'};
  const t=newToken();token=t.token;
  const updated=await service.entities.Workspace.update(workspace.id,{handover_recipients:current.map((r:any)=>r.email===email?{...r,token_digest:t.token_digest,token_expires_at:t.token_expires_at,requested_at:nowIso()}:r)});
  return {workspace:updated};
 });
 if(result.error)return result;
 try{await send(confirmationEmail(result.workspace,email,token));}catch{return {error:'The confirmation email could not be sent. Try again.',recipients:publicRecipients(result.workspace)};}
 return {recipients:publicRecipients(result.workspace)};
}
export async function removeRecipient(service:any,workspace:any,emailInput:any,{lock=atomic}:any={}){
 const email=normaliseEmail(emailInput);if(!email)return {error:'Choose an address.'};
 return lock('handover-recipients:'+workspace.id,async()=>{
  const fresh=await service.entities.Workspace.get(workspace.id);
  const current=Array.isArray(fresh.handover_recipients)?fresh.handover_recipients:[];
  if(!current.some((r:any)=>r.email===email))return {error:'That address is not on the list.'};
  const updated=await service.entities.Workspace.update(workspace.id,{handover_recipients:current.filter((r:any)=>r.email!==email)});
  return {before:publicRecipients(fresh),workspace:updated,recipients:publicRecipients(updated)};
 });
}
// The link in the confirmation email: '<workspace id>.<token>'. Only the token's SHA-256 digest is stored.
export async function confirmRecipient(service:any,value:any,{lock=atomic}:any={}){
 const match=/^([A-Za-z0-9_-]{1,80})\.([a-f0-9]{48})$/.exec(String(value??'').trim());
 if(!match)return {error:'This confirmation link is not valid.'};
 const [,workspaceId,token]=match;
 return lock('handover-recipients:'+workspaceId,async()=>{
  const workspace=await service.entities.Workspace.get(workspaceId).catch(()=>null);
  const current=Array.isArray(workspace?.handover_recipients)?workspace.handover_recipients:[];
  const row=current.find((r:any)=>r.token_digest&&r.token_digest===digest(token));
  if(!workspace||!row)return {error:'This confirmation link is not valid or has already been used.'};
  if(Date.parse(row.token_expires_at||'')<Date.now())return {error:'This confirmation link has expired. Ask your team to send a new one from the Command Centre.'};
  const updated=await service.entities.Workspace.update(workspace.id,{handover_recipients:current.map((r:any)=>r===row?{email:r.email,state:'confirmed',requested_at:r.requested_at||'',confirmed_at:nowIso(),added_by:r.added_by||''}:r)});
  return {email:row.email,business:clean(updated.business_name,120)};
 });
}

// ---------------------------------------------------------------- what the handover is about

const SAFEGUARDING_LABELS:Record<string,string>={distress:'the visitor may be in distress',minor:'the visitor may be under 18',exploitation:'possible exploitation or coercion',accessibility:'the visitor may need extra support'};
const valueText=(value:any)=>Array.isArray(value)?value.map(v=>clean(v,200)).filter(Boolean).join(', '):typeof value==='boolean'?(value?'Yes':'No'):value&&typeof value==='object'?Object.values(value).map(v=>clean(v,200)).filter(Boolean).join(', '):clean(value,600);
const labelFor=(key:string,labels:Record<string,string>)=>labels[key]||key.replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());
export function formatWhen(iso:string,timezone='Europe/London'){
 if(!iso||!Number.isFinite(Date.parse(iso)))return '';
 let tz=timezone;try{new Intl.DateTimeFormat('en-GB',{timeZone:tz});}catch{tz='Europe/London';}
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso)).map(p=>[p.type,p.value]));
 return parts.day+'/'+parts.month+'/'+parts.year+' '+parts.hour+':'+parts.minute;
}
// A time with its zone as a shop reads it: "Tue 08/12/2026 09:45 GMT" (BST in summer). Review L1.
export function formatSlot(iso:string,timezone='Europe/London'){
 if(!iso||!Number.isFinite(Date.parse(iso)))return '';
 let tz=timezone;try{new Intl.DateTimeFormat('en-GB',{timeZone:tz});}catch{tz='Europe/London';}
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,weekday:'short',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'}).formatToParts(new Date(iso)).map(p=>[p.type,p.value]));
 return parts.weekday+' '+parts.day+'/'+parts.month+'/'+parts.year+' '+parts.hour+':'+parts.minute+' '+parts.timeZoneName;
}
// v0.7 handover review H1: the one booking status used by the details, the fallback brief, the subject, the At a glance
// line and the model input. A time is confirmed only when the calendar confirmed the reservation.
export function bookingStatus(kind:string,r:any){
 if(kind!=='CallbackRequest'||!r?.start)return r?.preferred_time||(Array.isArray(r?.preferred_windows)&&r.preferred_windows.length)?'requested':'none';
 if(r.status==='Cancelled')return 'cancelled';
 return r.reservation_state==='reserved'?'confirmed':'unconfirmed';
}
const CALL_ME=/\bcall (?:me )?back\b|\bring me\b|\bcall me\b|\bphone me\b/i;
// What kind of handover a record is (review H2): a confirmed booking, an appointment request (time to confirm), a
// callback, an enquiry, or a person request. requested is the form the conversation opened ('callback' or
// 'appointment'), when known.
export function handoverKind(kind:string,row:any,requested=''){
 if(kind==='LiveHandover')return 'person';
 if(kind==='CallbackRequest')return row.appointment_kind==='appointment'?(row.reservation_state==='reserved'&&row.status!=='Cancelled'&&row.start?'booked':'appointment'):'callback';
 if(row.appointment_request===true)return 'appointment';
 if(requested==='callback'||/callback/i.test(String(row.request_type||''))||CALL_ME.test(String(row.details||'')))return 'callback';
 return row.request_type==='booking'?'appointment':'enquiry';
}
export const KIND_LABELS:Record<string,string>={booked:'New appointment booked',appointment:'New appointment request',callback:'New callback request',enquiry:'New enquiry',person:'Visitor asked for a person'};
const isAppointment=(type:string)=>type==='booked'||type==='appointment';
// v0.7 QA wording for a time the calendar confirmed (fix-qa); 'booked' above is the appointment one.
export const BOOKED_LABELS:Record<string,string>={appointment:'New appointment booked',callback:'New callback booked'};

// Gathers everything a handover needs. Returns null when the record is missing or belongs to another workspace.
export async function gatherHandover(service:any,{workspace,kind,id}:{workspace:any,kind:string,id:string}){
 if(!KINDS[SOURCES[kind]||''])return null;
 const record=await service.entities[kind].get(String(id)).catch(()=>null);
 if(!record||record.workspace_id!==workspace.id)return null;
 const conversationIds=[...new Set([...(Array.isArray(record.conversation_ids)?record.conversation_ids:[]),record.conversation_id].filter(Boolean).map(String))];
 const conversations=(await Promise.all(conversationIds.map(cid=>service.entities.Conversation.get(cid).catch(()=>null)))).filter((c:any)=>c&&c.workspace_id===workspace.id);
 const messages:any[]=[];
 for(const c of conversations)messages.push(...await service.entities.Message.filter({workspace_id:workspace.id,conversation_id:c.id},'created_date',400).catch(()=>[]));
 messages.sort((a,b)=>String(a.created_date||'').localeCompare(String(b.created_date||'')));
 const questions=await service.entities.BDQuestion.filter({workspace_id:workspace.id},'-config_version',300).catch(()=>[]);
 const labels:Record<string,string>={};for(const q of questions||[])if(q.key&&q.label&&!labels[q.key])labels[q.key]=clean(q.label,120);
 for(const [key,label] of Object.entries(record.answer_labels||{}))labels[key]=clean(label,120);
 // Saved answers: the request's own answers, then confirmed answers recorded in the conversation (never inferred).
 const answers:Record<string,any>={};
 const answerRows=kind==='LeadRequest'?await service.entities.LeadAnswer.filter({workspace_id:workspace.id,lead_id:record.id,superseded:{$ne:true}},'answered_at',200).catch(()=>[])
  :conversations.length?await service.entities.LeadAnswer.filter({workspace_id:workspace.id,conversation_id:conversations[0].id,superseded:{$ne:true}},'answered_at',200).catch(()=>[]):[];
 for(const row of answerRows||[])if(row.confirmed!==false&&row.source!=='inferred'&&row.question_key)answers[row.question_key]=row.value;
 for(const [key,value] of Object.entries(record.answers||{}))if(valueText(value))answers[key]=value;
 const safeguarding=conversations.map((c:any)=>c.safeguarding?.category).find(Boolean)||(record.qualification_outcome?.route==='safe_escalation'?'unspecified':'');
 const timezone=clean(record.timezone||workspace.display_timezone||'Europe/London',60);
 const chatContact=kind==='LiveHandover'?contactFromChat(conversations,messages):{};
 const fullName=clean(record.name||chatContact.name,120),firstName=fullName.split(/\s+/)[0]||'';
 const requested=clean(conversations.map((c:any)=>c.guided_request_type).find(Boolean)||'',20);
 const earlier=await earlierRequests(service,{workspace,kind,record,timezone});
 return {workspace,kind,record,conversations,messages,labels,answers,safeguarding,timezone,fullName,firstName,chatContact,type:handoverKind(kind,record,requested),
  route:effectiveRoute(kind,record),earlier};
}
// v0.7 RC2.1 (review M5): a returning visitor is not handed over as a stranger. Earlier appointment, callback and
// enquiry requests saved in the same workspace with the same email address, within the workspace's conversation
// retention window, are listed by date, type and reference with a link to each in the Command Centre. The match is on
// an email address the visitor typed and nobody verified, so it is labelled as unverified and carries links and
// references only: never a transcript, a brief, an answer or a contact detail from the earlier request, so an
// address typed by someone else can never pull another person's conversation into this handover. Only requests with
// their own form email are matched (a person request's email typed in the chat is not used). Tenant-scoped: every
// query names this workspace and every row is checked against it.
export const EARLIER_LABEL='Earlier requests with this email (unverified match)';
export const EARLIER_MAX=5;
const EARLIER_TYPES:Record<string,string>={booked:'appointment booked',appointment:'appointment request',callback:'callback request',enquiry:'enquiry'};
export async function earlierRequests(service:any,{workspace,kind,record,timezone='Europe/London',now=new Date()}:{workspace:any,kind:string,record:any,timezone?:string,now?:Date}){
 if(!['LeadRequest','CallbackRequest'].includes(kind)||!workspace?.id)return [];
 const email=normaliseEmail(record?.email_normalized||record?.email);
 if(!email)return [];
 const days=Math.min(30,Math.max(1,Number(workspace.conversation_retention_days)||30));
 const since=new Date(now.getTime()-days*86400000).toISOString(),before=String(record.created_date||now.toISOString());
 const seen=new Set<string>([kind+':'+record.id]),found:any[]=[];
 // A booking made from an enquiry (lead_id) is the same request, not an earlier visit.
 const linked=(name:string,row:any)=>(name==='CallbackRequest'&&row.lead_id&&kind==='LeadRequest'&&row.lead_id===record.id)||(kind==='CallbackRequest'&&name==='LeadRequest'&&record.lead_id===row.id);
 for(const name of ['LeadRequest','CallbackRequest']){
  // Callback rows saved before email_normalized was recorded are matched on their (lower-case) email.
  const queries:any[]=[{workspace_id:workspace.id,email_normalized:email},...(name==='CallbackRequest'?[{workspace_id:workspace.id,email}]:[])];
  for(const query of queries)for(const row of await service.entities[name].filter(query,'-created_date',20).catch(()=>[])){
   if(!row||row.workspace_id!==workspace.id||seen.has(name+':'+row.id))continue;
   if(normaliseEmail(row.email_normalized||row.email)!==email)continue;
   const at=String(row.created_date||'');
   if(!at||at<since||at>=before||linked(name,row))continue;
   if(record.conversation_id&&row.conversation_id===record.conversation_id)continue;
   seen.add(name+':'+row.id);
   const ref=String(row.id).slice(-8).toUpperCase(),type=EARLIER_TYPES[handoverKind(name,row)]||'request';
   found.push({at,date:formatWhen(at,timezone).slice(0,10),type,ref,link:recordLink(workspace.id,name,row.id),text:formatWhen(at,timezone).slice(0,10)+' '+type+', ref '+ref});
  }
 }
 return found.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,EARLIER_MAX).map(({at:_at,...rest})=>rest);
}
// v0.7 QA D5: a booking the calendar confirmed gets the Booked next step in the brief, the fallback and the model
// input, even on a record routed before the Booked route existed (it said "No pressure to commit" for a booked bride).
export function effectiveRoute(kind:string,record:any){
 const stored=record?.qualification_outcome?.route;
 if(bookingStatus(kind,record)==='confirmed'&&(!stored||['research','ready_buyer'].includes(stored)))return ROUTES.booked;
 return ROUTES[stored]||null;
}
// Review H4: a person request has no form, so the contact details the visitor gave in the chat are shown, marked as
// not verified: the conversation's recorded facts first, then an address or number the visitor typed.
const CHAT_EMAIL=/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const CHAT_PHONE=/(?:\+44\s?|\b0)\d(?:[ -]?\d){8,9}\b/;
export function contactFromChat(conversations:any[],messages:any[]){
 const facts:Record<string,string>={};
 for(const c of conversations){const state=readState(c);for(const key of ['name','email','phone']){const fact=state.facts?.['contact.'+key];if(!facts[key]&&fact&&fact.status!=='declined'&&fact.value)facts[key]=clean(valueText(fact.value),200);}}
 for(const m of messages){
  if(m.role!=='visitor'||isSystemLine(m))continue;const text=redactCardNumbers(String(m.content||''));
  if(!facts.email){const e=CHAT_EMAIL.exec(text);if(e)facts.email=e[0].toLowerCase();}
  if(!facts.phone){const p=CHAT_PHONE.exec(text);if(p)facts.phone=p[0].trim();}
 }
 return facts;
}
// Lines the system saved as the visitor's (the form's consent record), shown as a notice, never as visitor speech
// (review M2); their JSON carries contact details and is never shown or sent to the model.
export const isSystemLine=(m:any)=>isFormEvidence(m);
export function transcriptLines(ctx:any){
 return ctx.messages.filter((m:any)=>String(m.content||'').trim()).map((m:any)=>{
  const voice=m.turn_trace?.channel==='voice'||m.channel==='voice'||m.input_mode==='voice';
  // v0.7 QA: the line saved when the visitor sent a form is shown as the form, not as something the visitor said.
  if(isFormEvidence(m))return {at:m.created_date||'',when:formatWhen(m.created_date,ctx.timezone),speaker:'Form',role:'form',voice:false,text:redactCardNumbers(formEvidenceText(m)).slice(0,4000)};
  const speaker=m.role==='visitor'?'Visitor'+(voice?' (voice, as transcribed)':''):m.author_kind==='person'?clean(m.live_author||'Team member',80)+' (team)':m.live_notice?'Notice':'Assistant'+(voice?' (voice)':'');
  return {at:m.created_date||'',when:formatWhen(m.created_date,ctx.timezone),speaker,role:m.role==='visitor'?'visitor':m.author_kind==='person'?'person':'assistant',voice,text:redactCardNumbers(String(m.content||'')).slice(0,4000)};
 });
}
// v0.7 booking reliability (M2): a time is only called booked when the calendar confirmed the reservation. A time the
// visitor chose that was not booked (taken in the meantime, the diary could not be reached) or is not yet confirmed is
// shown as requested, with what the team must do.
export function bookedTime(ctx:any){
 const r=ctx.record;if(!r?.start)return null;
 const when=formatSlot(r.start,ctx.timezone);
 const status=bookingStatus(ctx.kind,r);
 if(status==='cancelled')return {booked:false,label:'Cancelled time',value:when+'. The booking was cancelled.'};
 if(ctx.kind!=='CallbackRequest'||status==='confirmed')return {booked:true,label:isAppointment(ctx.type)?'Booked slot':'Callback time',value:when+', booked and confirmed'};
 const pending=['unknown','processing'].includes(r.reservation_state);
 return {booked:false,label:'Requested time (not booked)',value:when+'. '+(pending?'Not yet confirmed in the diary: check Leads before confirming it with the visitor.':'Not booked'+(r.failure_reason?' ('+clean(r.failure_reason,160).replace(/\.$/,'')+')':'')+'. Arrange a time with the visitor.')};
}
const DEFAULT_SERVICE='specialist callback';
// The prospect's details: everything on the form. Contact details are included by product owner decision (07/12/2026).
export function prospectDetails(ctx:any){
 const r=ctx.record,rows:[string,string][]=[];
 const add=(label:string,value:any)=>{const text=valueText(value);if(text)rows.push([label,redactCardNumbers(text)]);};
 add('Name',r.name);add('Email',r.email);add('Phone',r.phone);add('Company',r.company);
 const chat=ctx.chatContact||{};
 if(!r.name)add('Name (given in chat)',chat.name);if(!r.email)add('Email (typed in chat, not verified)',chat.email);if(!r.phone)add('Phone (typed in chat, not verified)',chat.phone);
 const slot=bookedTime(ctx);if(slot)add(slot.label,slot.value);
 add('Preferred time',r.preferred_time);
 if(Array.isArray(r.preferred_windows))add('Preferred windows',r.preferred_windows);
 if(r.service_label!==DEFAULT_SERVICE)add('Service',r.service_label);add('Need',r.need);add('Product',r.product);add('Timeframe',r.timeframe);
 add('Interests in this conversation',(ctx.conversations||[]).map((c:any)=>topicsSummary(c)).filter(Boolean).join('; '));
 const shown=new Set(['name','email','phone','company','preferred_time','need','product','timeframe','service_label','timezone']);
 for(const [key,value] of Object.entries(ctx.answers))if(!shown.has(key))add(labelFor(key,ctx.labels),value);
 add('Details',r.details);
 if(Array.isArray(ctx.earlier)&&ctx.earlier.length)add(EARLIER_LABEL,ctx.earlier.map((e:any)=>e.text).join('; '));
 if(r.team_handover)add('Assigned to',[r.team_handover.location,r.team_handover.department,r.team_handover.memberName].filter(Boolean).join(', '));
 if(ctx.kind==='LiveHandover')add('Page',r.page_url);
 if(r.consent_at)add('Consent',formatWhen(r.consent_at,ctx.timezone)+(r.marketing_opt_in===true?', marketing opt in: yes':', marketing opt in: no'));
 return rows;
}

// ---------------------------------------------------------------- at a glance

// Today's date in the business's time zone, as YYYY-MM-DD.
function dayIn(timezone:string,now:Date){
 let tz=timezone;try{new Intl.DateTimeFormat('en-GB',{timeZone:tz});}catch{tz='Europe/London';}
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,day:'2-digit',month:'2-digit',year:'numeric'}).formatToParts(now).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
const ukDay=(iso:string)=>iso.slice(8,10)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4);
function parseDay(text:string){
 let m=/\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);if(m)return m[1]+'-'+m[2]+'-'+m[3];
 m=/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(text);
 if(m){const d=m[1].padStart(2,'0'),mo=m[2].padStart(2,'0');if(Number(mo)>=1&&Number(mo)<=12&&Number(d)>=1&&Number(d)<=31)return m[3]+'-'+mo+'-'+d;}
 return '';
}
const WEDDING=/wedding|getting married|big day|event/i;
// The wedding (or event) date: a saved answer first, then a full date the visitor wrote next to the word wedding.
export function weddingDate(ctx:any){
 const a=ctx.answers||{},labels=ctx.labels||{};
 const key=Object.keys(a).find(k=>WEDDING.test(k+' '+(labels[k]||''))&&/date|month|when/i.test(k+' '+(labels[k]||'')));
 if(key){const text=valueText(a[key]);if(text)return {text,iso:parseDay(text),source:'answer',label:/event/i.test(key+' '+(labels[key]||''))&&!/wedding/i.test(key+' '+(labels[key]||''))?'Event':'Wedding'};}
 for(const m of ctx.messages||[]){
  if(m.role!=='visitor'||isSystemLine(m))continue;const text=String(m.content||'');
  if(!/wedding|getting married|big day/i.test(text))continue;
  const iso=parseDay(text);if(iso)return {text:ukDay(iso),iso,source:'chat',label:'Wedding'};
 }
 return null;
}
export const URGENT_DAYS=56;
// Review M6: why a handover is urgent, first in the subject, the At a glance line and Leads. A wedding within 8 weeks
// ("Urgent: wedding on 18/01/2027"), a callback for today ("Urgent: callback today": a callback booked for today, or
// one asked for "today" on a request made today), or a conversation the policy marked urgent. Safeguarding wins: a
// handle-with-care handover is never marked urgent. until (YYYY-MM-DD) is when it stops being urgent in Leads.
const TODAY_WORDS=/\b(today|this (morning|afternoon|evening)|tonight|asap|as soon as possible|right away|straight away|urgently)\b/i;
export function urgency(ctx:any,now=new Date()){
 if(ctx.safeguarding)return {urgent:false,reason:'',text:'',until:''};
 const r=ctx.record,today=dayIn(ctx.timezone,now),wedding=weddingDate(ctx);
 if(wedding?.iso){const days=Math.round((Date.parse(wedding.iso+'T12:00:00Z')-Date.parse(today+'T12:00:00Z'))/86400000);
  if(days>=0&&days<=URGENT_DAYS)return {urgent:true,reason:'wedding',text:'Urgent: '+(wedding.label==='Event'?'event':'wedding')+' on '+ukDay(wedding.iso),until:wedding.iso};}
 const callback=ctx.type==='callback';
 const startToday=!!r.start&&bookingStatus(ctx.kind,r)!=='cancelled'&&dayIn(ctx.timezone,new Date(r.start))===today;
 const askedToday=!r.start&&TODAY_WORDS.test(String(r.preferred_time||''))&&!!r.created_date&&dayIn(ctx.timezone,new Date(r.created_date))===today;
 if(callback&&(startToday||askedToday))return {urgent:true,reason:'callback_today',text:'Urgent: callback today',until:today};
 if(r.qualification_outcome?.route==='urgent')return {urgent:true,reason:'route',text:'Urgent: they said it is urgent',until:''};
 return {urgent:false,reason:'',text:'',until:''};
}
// Review change 2: one deterministic block, built from the record (never the model), first in every email and in the
// Handover panel. It says what to do, when, and how to reach them; the subject uses the same status.
export function atAGlance(ctx:any,now=new Date()){
 const r=ctx.record,status=bookingStatus(ctx.kind,r),slot=r.start?formatSlot(r.start,ctx.timezone):'';
 const kindWord=isAppointment(ctx.type)?'Appointment':'Callback';
 const typeLabel=shortFact(ctx.answers?.appointment_type||'');
 const preferred=clean(r.preferred_time||(Array.isArray(r.preferred_windows)?r.preferred_windows.join(', '):''),120);
 let status_line='';
 if(status==='confirmed')status_line=kindWord+' booked: '+slot;
 else if(status==='unconfirmed')status_line=kindWord+' time chosen but NOT confirmed: '+slot+'. Check the diary, then confirm it with them';
 else if(status==='cancelled')status_line=kindWord+' cancelled: '+slot;
 else if(ctx.type==='person')status_line='Asked to speak to a person and nobody was free. Get in touch with them';
 else if(ctx.type==='enquiry')status_line='New enquiry'+(preferred?', preferred time: '+preferred:'')+'. Reply to them';
 else status_line=kindWord+' request'+(preferred?', preferred time: '+preferred:', no time given')+'. Agree a time with them';
 if(typeLabel&&isAppointment(ctx.type))status_line+=' ('+typeLabel+')';
 const wedding=weddingDate(ctx);
 let weddingLine='',days:number|null=null;
 if(wedding){
  if(wedding.iso){days=Math.round((Date.parse(wedding.iso+'T12:00:00Z')-Date.parse(dayIn(ctx.timezone,now)+'T12:00:00Z'))/86400000);}
  const away=days===null?'':days<0?'':days===0?' (today)':days<14?' ('+days+' day'+(days===1?'':'s')+' away)':' ('+Math.floor(days/7)+' weeks away)';
  weddingLine=wedding.label+': '+(wedding.iso?ukDay(wedding.iso):wedding.text)+away+(wedding.source==='chat'?', from the chat':'');
 }
 const soon=days!==null&&days>=0&&days<=URGENT_DAYS;
 const u=urgency(ctx,now),urgent=u.urgent;
 const chat=ctx.chatContact||{};
 const contact={name:clean(r.name||chat.name,120),phone:clean(r.phone||chat.phone,60),email:clean(r.email||chat.email,254),fromChat:!r.email&&!r.phone&&!!(chat.email||chat.phone)};
 const contactLine=[contact.name,contact.phone,contact.email].filter(Boolean).join(' | ')+(contact.fromChat?' (typed in chat, not verified)':'');
 const head=(urgent?u.text+'. ':'')+status_line+'.';
 return {status,urgent,urgency:u,soon,head,statusLine:status_line,contact,contactLine:contactLine||'No contact details were given.',weddingLine,slot,
  lines:[head,contactLine||'No contact details were given.',...(weddingLine?[weddingLine]:[])]};
}
const telHref=(phone:string)=>'tel:'+phone.replace(/[^\d+]/g,'');
function glanceHtml(g:any){
 const c=g.contact,parts:string[]=[];
 if(c.name)parts.push(escapeHtml(c.name));
 if(c.phone&&c.phone.replace(/[^\d]/g,'').length>=7)parts.push('<a href="'+escapeHtml(telHref(c.phone))+'">'+escapeHtml(c.phone)+'</a>');else if(c.phone)parts.push(escapeHtml(c.phone));
 if(c.email&&EMAIL.test(c.email))parts.push('<a href="mailto:'+escapeHtml(c.email)+'">'+escapeHtml(c.email)+'</a>');else if(c.email)parts.push(escapeHtml(c.email));
 return '<div style="border:1px solid #9aa5b1;background:#f5f7fa;padding:8px 12px;margin:0 0 12px">'+
  '<p style="margin:0 0 4px;font-size:15px"><strong>'+escapeHtml(g.head)+'</strong></p>'+
  '<p style="margin:0 0 4px">'+(parts.length?parts.join(' | ')+(c.fromChat?' (typed in chat, not verified)':''):'No contact details were given.')+'</p>'+
  (g.weddingLine?'<p style="margin:0">'+escapeHtml(g.weddingLine)+'</p>':'')+'</div>';
}

// ---------------------------------------------------------------- the brief

// The structured brief used when the model is unavailable: built only from the saved answers and the route.
export function structuredBrief(ctx:any,now=new Date()){
 const name=ctx.firstName||'The visitor';
 const ask={booked:'booked an appointment',appointment:'asked for an appointment',callback:'asked for a callback',enquiry:'left their details with an enquiry',person:'asked to speak to a person, but nobody from the team was free at the time'}[ctx.type as string];
 const r=ctx.record,facts=prospectDetails(ctx).filter(([label])=>!['Name','Email','Phone','Consent','Page','Details',EARLIER_LABEL].includes(label));
 const lines=[name+' '+ask+'.'];
 const want=clean(r.need||r.service_label||r.product||ctx.answers.need||ctx.answers.service||ctx.answers.appointment_type||'',200);
 lines.push(want?'What they are looking for: '+want+'.':'What they are looking for is not recorded in their saved answers; check the conversation history.');
 if(facts.length)lines.push('','Key details they gave:',...facts.map(([label,value])=>'- '+label+': '+value));
 if(r.details)lines.push('','In their own words: '+clean(r.details,600));
 const status=bookingStatus(ctx.kind,r),when=r.start?formatSlot(r.start,ctx.timezone):'';
 const time=status==='confirmed'?'They booked '+when+' (confirmed).':status==='unconfirmed'?'They chose '+when+' but the booking is not confirmed. Confirm it with them.'
  :status==='cancelled'?'The booking for '+when+' was cancelled.':r.preferred_time?'They would prefer '+clean(r.preferred_time,120)+'. Agree a time with them.':'No time has been booked. Arrange one with them.';
 const g=atAGlance(ctx,now);if(g.weddingLine&&!facts.some(([label])=>/wedding|event/i.test(label)))lines.push('',g.weddingLine+'.');
 // Review M4: the fallback is never thinner than the transcript; with no saved wedding date, their first words.
 if(!weddingDate(ctx)||weddingDate(ctx)?.source==='chat'){const own=transcriptLines(ctx).filter((t:any)=>t.role==='visitor').slice(0,3).map((t:any)=>'"'+clean(t.text,300)+'"');
  if(own.length&&!ctx.safeguarding)lines.push('','In their own words (from the chat): '+own.join(' '));}
 lines.push('',time);
 if(ctx.route)lines.push('Agreed next step for the team: '+ctx.route.teamAction);
 if(ctx.earlier?.length)lines.push('Returning visitor (unverified email match): earlier requests on '+ctx.earlier.map((e:any)=>e.date).join(', ')+'. See Prospect details.');
 const known=Object.keys(ctx.answers).map(key=>labelFor(key,ctx.labels).toLowerCase());
 if(known.length)lines.push('Already answered, so please do not ask again: '+known.slice(0,12).join(', ')+'.');
 const missing=(ctx.record.qualification_outcome?.missing||[]).map((d:string)=>DIMENSION_LABELS[d as keyof typeof DIMENSION_LABELS]?.toLowerCase()).filter(Boolean);
 if(missing.length)lines.push('Not covered yet (uncertain): '+missing.join(', ')+'.');
 lines.push('','This brief was put together from the saved answers because the written summary was not available. Read the conversation history before you get in touch.');
 return lines.join('\n');
}
// Review P1: the brief as a colleague would want it, with the booking status, today's date and the urgency rule.
const BRIEF_INSTRUCTIONS=(ctx:any)=>['You write a handover brief for '+clean(ctx.workspace.business_name||'the business',120)+'’s team, as their best salesperson would hand a customer over to a colleague who will phone them.',
 'Write in plain UK English, in the business’s tone'+(ctx.workspace.tone?' ('+clean(ctx.workspace.tone,80)+')':'')+', in short paragraphs, '+BRIEF_WORDS.min+' to '+BRIEF_WORDS.max+' words. No headings, no bullet lists, no dashes as punctuation.',
 'Start with one sentence that says who they are (first name only), what they want and the booking status exactly as given: "booked and confirmed for" the time given, "chose a time that is not yet confirmed", "asked for a callback" or "left an enquiry". Never say a time is booked unless the booking status says confirmed.',
 'Then cover, where the conversation shows them: the wedding date or month and how far away it is from today\'s date, the venue or season, the style they like, budget, size (only if they raised it), who is coming, what was answered and what was promised, any worry or objection, and the agreed next step.',
 'Write dates as DD/MM/YYYY and times as 24-hour with the time zone. If the wedding is within 8 weeks of today or they asked to be contacted today, say so in the first sentence.',
 'Use only what is in the conversation and the saved answers; never invent a detail; say "not mentioned" or "uncertain" where it is. Do not include email addresses, phone numbers or card details.',
 'End with one sentence: "Already answered, so do not ask again: " followed by what they already told you.',
 ...(ctx.safeguarding?['This conversation included a safeguarding signal. Do not repeat or summarise what the visitor disclosed about their safety, health, relationships or feelings. Say only that a safeguarding signal was recorded, what they asked the business to do, and that the team should contact them carefully, with no sales follow-up.']:[])].join(' ');
export const BOOKING_STATUS_WORDS:Record<string,string>={confirmed:'confirmed',unconfirmed:'not confirmed (a time was chosen but the calendar did not confirm it)',cancelled:'cancelled',requested:'not booked (a preferred time was given)',none:'not booked'};
// RC2.1: who is coming (the bridal form's guests question) is a fact in the brief's header, like the wedding date.
const GUESTS=/who is coming|guests/i;
export function briefInput(ctx:any,now=new Date()){
 const details=prospectDetails(ctx).filter(([label])=>!/^(Email|Phone|Consent)/.test(label)&&label!==EARLIER_LABEL).map(([l,v])=>l+': '+(/^\d{4}-\d{2}-\d{2}$/.test(v)?ukDay(v):v)).join('\n');
 const guestsKey=Object.keys(ctx.answers||{}).find(k=>GUESTS.test(k)||GUESTS.test(ctx.labels?.[k]||'')),guests=guestsKey?clean(valueText(ctx.answers[guestsKey]),200):'';
 let transcript=transcriptLines(ctx).filter((t:any)=>t.role!=='notice'&&t.role!=='form').map((t:any)=>'['+t.when+'] '+t.speaker+': '+t.text).join('\n');
 if(transcript.length>24000)transcript='(earlier messages omitted)\n'+transcript.slice(-24000);
 const g=atAGlance(ctx,now),route=ctx.route&&['safe_escalation','urgent'].includes(ctx.record.qualification_outcome?.route)?ctx.route:null;
 return 'Today: '+ukDay(dayIn(ctx.timezone,now))+' ('+ctx.timezone+')\nRequest: '+KIND_LABELS[ctx.type]+'\nBooking status: '+BOOKING_STATUS_WORDS[g.status]+(g.slot?'\nTime: '+g.slot:'')+
  (route?'\nRoute: '+route.label+'. Team action: '+route.teamAction:'')+(g.weddingLine?'\n'+g.weddingLine:'')+(guests?'\nComing with them: '+guests:'')+(g.urgent?'\n'+g.urgency.text:'')+'\nReturning visitor: '+(ctx.earlier?.length?'yes, unverified email match (earlier requests on '+ctx.earlier.map((e:any)=>e.date).join(', ')+')':'no')+'\nFirst name: '+(ctx.firstName||'not given')+
  '\n\nSaved details:\n'+(details||'none')+'\n\nConversation:\n'+(transcript||'(no messages kept)');
}
const textModel=(workspace:any)=>{const model=tenantAI(workspace||{}).answer_model;return AI_CATALOG.answer_models.openai.includes(model)?model:'gpt-4.1-mini';};
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
// Test and load-test stand-in for the model (ENGAGE_PROVIDER_STUB=on, never in production). PROVIDER_STUB_BRIEF=fail
// makes it fail (the fallback path); PROVIDER_STUB_BRIEF_MS adds a delay.
async function stubBrief(ctx:any){
 await wait(Math.max(0,Number(process.env.PROVIDER_STUB_BRIEF_MS)||5));
 if(String(process.env.PROVIDER_STUB_BRIEF||'')==='fail')throw new Error('stub failure');
 const visitor=transcriptLines(ctx).filter((t:any)=>t.role==='visitor').map((t:any)=>t.text);
 return [(ctx.firstName||'The visitor')+' got in touch through the website assistant and is ready for the team to pick things up. '+
  'From the conversation, they said: '+visitor.slice(0,4).map(v=>'“'+clean(v,160)+'”').join(' ')+'.',
  'They have already answered '+(Object.keys(ctx.answers).length||'none')+' of the enquiry questions, so the team should not ask those again. Anything not covered in the conversation is uncertain and worth checking gently.',
  'The agreed next step is for the team to '+(ctx.route?ctx.route.teamAction.toLowerCase():'get in touch about what they asked')+' This brief was written by the provider stub for testing, using only the saved answers and the conversation, and it marks anything it could not confirm as uncertain so that nobody has to qualify them again from the start.'].join('\n\n');
}
async function modelBrief(service:any,ctx:any){
 const model=textModel(ctx.workspace);
 const response=await openAI('responses',{method:'POST',body:JSON.stringify({model,store:false,max_output_tokens:900,
  input:[{role:'system',content:BRIEF_INSTRUCTIONS(ctx)},{role:'user',content:briefInput(ctx)}]}),signal:AbortSignal.timeout(45000)});
 const data:any=await response.json();
 await recordModelUsage(service,ctx.workspace,'openai',model,data);
 if(data.status!=='completed')throw new Error('incomplete');
 return {text:(data.output||[]).flatMap((x:any)=>x.content||[]).filter((x:any)=>x.type==='output_text').map((x:any)=>x.text).join(''),model};
}
// One model call; any failure (no key, timeout, refusal, an answer far outside the length) falls back to the
// structured brief. Returns {text,source:'ai'|'structured',model,generated_at}.
export async function generateBrief(service:any,ctx:any,{invoke}:{invoke?:(ctx:any)=>Promise<{text:string,model?:string}>}={}){
 const generated_at=nowIso();
 try{
  const result=invoke?await invoke(ctx):providerStubEnabled()?{text:await stubBrief(ctx),model:'provider-stub'}:await modelBrief(service,ctx);
  const text=noDashes(redactCardNumbers(String(result.text||'').replace(/\r/g,'').trim()));
  const words=text.split(/\s+/).filter(Boolean).length;
  if(words<60||words>400)throw new Error('length');
  return {text,source:'ai',model:result.model||'',generated_at,words};
 }catch(error){
  const text=structuredBrief(ctx);
  return {text,source:'structured',model:'',generated_at,words:text.split(/\s+/).filter(Boolean).length,fallback_reason:(error as Error)?.message==='length'?'length':'model_unavailable'};
 }
}

// ---------------------------------------------------------------- the email

export function recordLink(workspaceId:string,kind:string,id:string){
 return (process.env.PUBLIC_ORIGIN||'')+'/portal?workspace='+encodeURIComponent(workspaceId)+'&section=leads&lead='+encodeURIComponent(SOURCES[kind]+':'+id);
}
const shortFact=(value:any)=>clean(valueText(value),40).replace(/[.,;:]+$/,'');
// now is injectable so tests can pin the clock (urgency depends on today's date).
export function handoverSubject(ctx:any,now=new Date()){
 const r=ctx.record,a=ctx.answers;
 const facts:string[]=[];
 const service=shortFact((r.service_label!==DEFAULT_SERVICE&&r.service_label)||(isAppointment(ctx.type)&&a.appointment_type)||a.service||r.need||r.product||a.need||'');
 if(service)facts.push(service.charAt(0).toLowerCase()===service.charAt(0)?service:service.charAt(0).toLowerCase()+service.slice(1));
 const dateKey=Object.keys(a).find(k=>/wedding|event/i.test(k+' '+(ctx.labels[k]||''))&&/date|month|when/i.test(k+' '+(ctx.labels[k]||'')));
 const wedding=weddingDate(ctx);
 if(dateKey&&shortFact(a[dateKey]))facts.push(shortFact(a[dateKey])+(/wedding/i.test(dateKey+' '+(ctx.labels[dateKey]||''))?' wedding':''));
 else if(wedding?.iso)facts.push('wedding '+ukDay(wedding.iso));
 const ref=String(r.id).slice(-8).toUpperCase();
 // Review change 2: the subject leads with the same status as the At a glance line.
 const g=atAGlance(ctx,now);
 if(g.slot)facts.unshift(g.status==='confirmed'?g.slot:g.status==='unconfirmed'?g.slot+' NOT confirmed':g.slot+' cancelled');
 else if(r.preferred_time&&shortFact(r.preferred_time))facts.unshift('preferred '+shortFact(r.preferred_time));
 // Review H3: no bracketed tag (lock-screen previews read normally) and never the category.
 // Review M6: "Urgent: wedding on <date>" or "Urgent: callback today" first; safeguarding wins over urgency.
 const prefix=ctx.safeguarding?'Handle with care: ':g.urgent?g.urgency.text+'. ':'';
 if(g.urgency.reason==='wedding')for(let i=facts.length-1;i>=0;i--)if(/wedding|event/i.test(facts[i])&&/\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2}/.test(facts[i]))facts.splice(i,1);
 // The label follows the record's booking status (H1): booked only when the calendar confirmed the time.
 const label=g.status==='confirmed'?BOOKED_LABELS[isAppointment(ctx.type)?'appointment':'callback']:ctx.type==='booked'?KIND_LABELS.appointment:KIND_LABELS[ctx.type];
 return prefix+label+': '+[ctx.firstName||'Visitor',...facts].join(', ')+' ('+clean(ctx.workspace.business_name||'your website',80)+', ref '+ref+')';
}
export const SAFEGUARDING_EMAIL_NOTE='The written brief and the conversation are in the Command Centre (sign in required). They are not included in this email because they contain personal information shared in confidence.';
export function handoverEmail(ctx:any,brief:any,now=new Date()){
 const details=prospectDetails(ctx),lines=transcriptLines(ctx),link=recordLink(ctx.workspace.id,ctx.kind,ctx.record.id),g=atAGlance(ctx,now);
 const care=ctx.safeguarding?'Handle with care: this conversation included a safeguarding signal ('+(SAFEGUARDING_LABELS[ctx.safeguarding]||'see the conversation')+'). Contact the visitor carefully, with no sales follow-up.':'';
 // Review H3: a safeguarding handover is emailed with the care note, the contact details and what they asked for
 // (their own Details text) only. The brief and the transcript stay in the Command Centre (signed in, audited).
 const confidential=!!ctx.safeguarding;
 const source=brief.source==='ai'?'Written by the AI assistant from the conversation and the saved answers. Anything marked uncertain needs checking.':'Prepared from the saved answers, because the written summary was not available.';
 const glance=['AT A GLANCE','',...g.lines,''];
 const text=[...(care?[care,'']:[]),...glance,...(confidential?[SAFEGUARDING_EMAIL_NOTE,'']:['HANDOVER BRIEF','',brief.text,'',source,'']),'PROSPECT DETAILS','',...(details.length?details.map(([l,v])=>l===EARLIER_LABEL&&ctx.earlier?.length?l+': '+ctx.earlier.map((e:any)=>e.text+' ('+e.link+')').join('; '):l+': '+v):['No contact details were given.']),'',
  ...(confidential?[]:['CONVERSATION HISTORY ('+lines.length+' message'+(lines.length===1?'':'s')+', times in '+ctx.timezone+')','',...(lines.length?lines.map((t:any)=>'['+t.when+'] '+t.speaker+': '+t.text):['No messages were kept for this conversation.']),'']),
  'Open this handover in the Command Centre (sign in required): '+link,'','Sent by Detent Engage only to the handover addresses confirmed in the Command Centre for '+clean(ctx.workspace.business_name||'your business',120)+'.'].join('\n');
 const cell='padding:4px 12px 4px 0;vertical-align:top;';
 // Review M2: long unbroken text (a pasted link) wraps, so the email fits a 375px phone screen.
 const wrap='word-break:break-word;overflow-wrap:anywhere;';
 const valueHtml=(l:string,v:string)=>l===EARLIER_LABEL&&ctx.earlier?.length?ctx.earlier.map((e:any)=>'<a href="'+escapeHtml(e.link)+'">'+escapeHtml(e.text)+'</a>').join('<br>'):/^Phone/.test(l)&&v.replace(/[^\d]/g,'').length>=7?'<a href="'+escapeHtml(telHref(v))+'">'+escapeHtml(v)+'</a>':/^Email/.test(l)&&EMAIL.test(v)?'<a href="mailto:'+escapeHtml(v)+'">'+escapeHtml(v)+'</a>':escapeHtml(v);
 const html='<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2933;max-width:720px;'+wrap+'">'+
  (care?'<p style="border:1px solid #b91c1c;background:#fef2f2;padding:8px 12px"><strong>'+escapeHtml(care)+'</strong></p>':'')+glanceHtml(g)+
  (confidential?'<p>'+escapeHtml(SAFEGUARDING_EMAIL_NOTE)+'</p>':'<h2 style="font-size:18px">Handover brief</h2>'+brief.text.split(/\n{2,}/).map((p:string)=>'<p style="'+wrap+'">'+escapeHtml(p).replace(/\n/g,'<br>')+'</p>').join('')+'<p style="color:#52606d;font-size:12px">'+escapeHtml(source)+'</p>')+
  '<h2 style="font-size:18px">Prospect details</h2>'+(details.length?'<table style="table-layout:fixed;width:100%">'+details.map(([l,v])=>'<tr><th style="'+cell+'text-align:left;width:35%">'+escapeHtml(l)+'</th><td style="'+cell+wrap+'">'+valueHtml(l,v)+'</td></tr>').join('')+'</table>':'<p>No contact details were given.</p>')+
  (confidential?'':'<h2 style="font-size:18px">Conversation history</h2><p style="color:#52606d;font-size:12px">Times in '+escapeHtml(ctx.timezone)+'.</p>'+
  (lines.length?lines.map((t:any)=>'<p style="'+wrap+'"><span style="color:#52606d">['+escapeHtml(t.when)+']</span> <strong>'+escapeHtml(t.speaker)+':</strong> '+escapeHtml(t.text).replace(/\n/g,'<br>')+'</p>').join(''):'<p>No messages were kept for this conversation.</p>'))+
  '<p><a href="'+escapeHtml(link)+'">Open this handover in the Command Centre</a> (sign in required).</p></div>';
 return {subject:handoverSubject(ctx,now),body:text,html};
}

// ---------------------------------------------------------------- the background job

// Queues the handover job for a saved record. Never throws and never runs on the caller's transaction: the job row is
// written from a fresh context, and the job is started at once in this process (and picked up by any worker if this
// process stops). delayMs holds a person request back so a booking made straight after it is sent instead.
const running=new Set<Promise<any>>();
export const settleHandovers=async()=>{while(running.size)await Promise.allSettled([...running]);};
export function queueHandover({workspaceId,kind,id,delayMs=0,regenerate=false,resend=false,requestId='',actor=''}:{workspaceId:string,kind:string,id:string,delayMs?:number,regenerate?:boolean,resend?:boolean,requestId?:string,actor?:string}){
 const task=new Promise<any>(resolve=>dbContext.exit(()=>setImmediate(async()=>{
  try{
   const availableAt=delayMs>0?new Date(Date.now()+delayMs).toISOString():'';
   const {job,duplicate}=await enqueueJob({workspace:{id:workspaceId},user:{email:actor},type:'handover',concurrent:true,availableAt,
    requestId:requestId||'handover:'+kind+':'+id,payload:{kind,id,regenerate,resend}});
   if(!duplicate&&!availableAt){const {runJobById}=await import('../runtime/job-runner.ts');await runJobById(job.id);}
   resolve(job);
  }catch{resolve(null);}
 })));
 running.add(task);task.finally(()=>running.delete(task));
 return task;
}
// A visitor asked for a person and nobody was free (unavailable, or nobody accepted in time). Kept as a LiveHandover
// row (handover_kind 'person'; Live conversations and Leads both show it) and emailed after a short wait
// (HANDOVER_PERSON_DELAY_MS, default 10 minutes) unless the visitor booked or left details in the meantime. Never
// awaited by the reply path; one per conversation per hour.
export const personDelayMs=()=>{const n=Number(process.env.HANDOVER_PERSON_DELAY_MS);return Number.isFinite(n)&&n>=0?n:600_000;};
export function recordPersonRequest({workspace,conversationId,channel='text',handoverId='',reason='nobody_available'}:{workspace:any,conversationId:string,channel?:string,handoverId?:string,reason?:string}){
 const task=new Promise<any>(resolve=>dbContext.exit(()=>setImmediate(async()=>{
  try{
   const {entity}=await import('../runtime/store.ts');
   let id=handoverId;
   if(id)await entity('LiveHandover').update(id,{handover_kind:'person'});
   else{
    const since=new Date(Date.now()-3600_000).toISOString();
    const recent=(await entity('LiveHandover').filter({workspace_id:workspace.id,conversation_id:String(conversationId),handover_kind:'person'},'-created_date',1))[0];
    if(recent&&String(recent.created_date||'')>=since)return resolve(null);
    const at=nowIso();
    id=(await entity('LiveHandover').create({workspace_id:workspace.id,conversation_id:String(conversationId),status:'unavailable',channel:clean(channel,10),reason:'visitor_request',requested_at:at,ended_at:at,end_reason:clean(reason,40),handover_kind:'person',alerts:[],person_message_count:0})).id;
   }
   resolve(await queueHandover({workspaceId:workspace.id,kind:'LiveHandover',id,delayMs:personDelayMs()}));
  }catch{resolve(null);}
 })));
 running.add(task);task.finally(()=>running.delete(task));
 return task;
}
const STATES=['queued','sending','sent','retrying','failed','no_recipient','covered','notice_sent'];
// Runs one handover: the brief (once, or again when asked) then the email to each recipient not yet sent.
export async function processHandover(service:any,{workspace,kind,id,regenerate=false,resend=false,send=sendEmail,lock=atomic,invoke,attempt=0}:any){
 const ctx=await gatherHandover(service,{workspace,kind,id});
 if(!ctx)return {skipped:'missing'};
 const save=(patch:(h:any)=>any)=>lock('handover:'+kind+':'+id,async()=>{
  const fresh=await service.entities[kind].get(id);const current=fresh.handover||{};
  const next={...current,...patch(current)};
  const row=await service.entities[kind].update(id,{handover:next});ctx.record=row;return next;
 });
 // A visitor who asked for a person and then booked or left details: that request's handover covers it.
 if(kind==='LiveHandover'){
  const since=ctx.record.requested_at||ctx.record.created_date||'';
  let later:any=null;
  for(const name of ['CallbackRequest','LeadRequest']){const row=(await service.entities[name].filter({workspace_id:workspace.id,conversation_id:ctx.record.conversation_id},'-created_date',5).catch(()=>[])).find((r:any)=>String(r.created_date||'')>=since);if(row){later={kind:name,id:row.id};break;}}
  if(later&&!resend){await save(()=>({kind:'person',email:{state:'covered',covered_by:SOURCES[later.kind]+':'+later.id,recipients:[],attempts:[]}}));return {skipped:'covered'};}
 }
 let handover=ctx.record.handover||{};
 if(!handover.brief||regenerate){
  const brief=await generateBrief(service,ctx,{invoke});
  handover=await save(h=>{const version=(Number(h.brief?.version)||0)+1;const u=urgency(ctx);return {kind:ctx.type,safeguarding:ctx.safeguarding||'',urgent:u.urgent?{reason:u.reason,text:u.text,until:u.until}:null,brief:{...brief,version},brief_versions:[...(h.brief_versions||[]),...(h.brief?[h.brief]:[])].slice(-5)};});
  if(regenerate&&!resend)return {brief:handover.brief};
 }
 const email=handover.email||{};
 if(email.state==='sent'&&!resend)return {email};
 if(email.state==='covered'&&!resend)return {email};
 const {recipients,fallback,noticeTo}=handoverRecipients(workspace,ctx.record);
 // No confirmed address: the handover stays in Leads; the owner gets the short notice once (again on Resend).
 if(!recipients.length&&noticeTo&&(email.state!=='notice_sent'||resend)){
  let ok=false;try{await send({to:noticeTo,...handoverNotice(workspace,kind,id)});ok=true;}catch{/* never logged with content */}
  await save(h=>({email:{...(h.email||{}),state:ok?'notice_sent':'no_recipient',fallback:true,recipients:[],notice:{to:noticeTo,at:nowIso(),result:ok?'sent':'failed'},
   attempts:[...(h.email?.attempts||[]),{at:nowIso(),to:noticeTo,result:ok?'notice_sent':'failed',reason:'No confirmed handover address'}].slice(-30)}}));
  await activity(service,ctx,ok?'notice_sent':'no_recipient',[noticeTo]).catch(()=>null);
  return {state:ok?'notice_sent':'no_recipient'};
 }
 if(!recipients.length&&email.state==='notice_sent')return {email};
 if(!recipients.length){await save(h=>({email:{...(h.email||{}),state:'no_recipient',recipients:[],attempts:[...(h.email?.attempts||[]),{at:nowIso(),to:'',result:'failed',reason:'No handover address'}].slice(-30)}}));return {state:'no_recipient'};}
 // A new round on Resend; otherwise only recipients not yet sent. A recipient left 'sending' by a stopped attempt is
 // never sent again automatically (it may have arrived): it is marked unconfirmed so the team can Resend.
 const round=resend?(Number(email.round)||1)+1:(Number(email.round)||1);
 const previous=resend?[]:(email.recipients||[]);
 const states:any[]=recipients.map(to=>{const was=previous.find((r:any)=>r.email===to);return was?{...was,state:was.state==='sending'?'unconfirmed':was.state}:{email:to,state:'pending'};});
 await save(h=>({email:{...(h.email||{}),state:'sending',round,fallback,recipients:states,next_attempt_at:'',failures:resend?0:(Number(h.email?.failures)||0)}}));
 const message=handoverEmail(ctx,handover.brief);
 const attempts:any[]=[];
 for(const row of states){
  if(['sent','unconfirmed'].includes(row.state))continue;
  row.state='sending';await save(h=>({email:{...h.email,recipients:states}}));
  let ok=false;
  try{await send({to:row.email,...message});ok=true;}catch{/* SMTP errors are never logged with content */}
  row.state=ok?'sent':'failed';row.at=nowIso();
  attempts.push({at:row.at,to:row.email,result:ok?'sent':'failed',round,attempt});
  await save(h=>({email:{...h.email,recipients:states,attempts:[...(h.email?.attempts||[]),attempts[attempts.length-1]].slice(-30)}}));
 }
 const failed=states.filter(r=>r.state==='failed').length,unconfirmed=states.filter(r=>r.state==='unconfirmed').length;
 const failures=(Number(handover.email?.failures)||0)*(resend?0:1)+(failed?1:0);
 let state='sent',next='';
 if(failed){if(failures<=BACKOFF_MS.length){state='retrying';next=new Date(Date.now()+BACKOFF_MS[failures-1]).toISOString();}else state='failed';}
 else if(unconfirmed)state='failed';
 const final=await save(h=>({email:{...h.email,state,failures,next_attempt_at:next,...(state==='sent'?{sent_at:nowIso()}:{}),
  attempts:state==='retrying'?[...(h.email?.attempts||[]),{at:nowIso(),to:'',result:'retrying',round,next_attempt_at:next}].slice(-30):h.email?.attempts||[]}}));
 if(state==='retrying')queueHandover({workspaceId:workspace.id,kind,id,delayMs:BACKOFF_MS[failures-1],requestId:'handover:'+kind+':'+id+':r'+round+':'+failures});
 await activity(service,ctx,state,recipients).catch(()=>null);
 return {email:final.email};
}
async function activity(service:any,ctx:any,state:string,recipients:string[]){
 const text=state==='sent'?'Handover emailed to '+recipients.join(', '):state==='notice_sent'?'No confirmed handover address: the account owner was told a new enquiry is waiting':state==='no_recipient'?'Handover not emailed: no confirmed handover address':state==='retrying'?'Handover email failed; it will be retried':'Handover email could not be sent';
 if(ctx.kind==='CallbackRequest')await service.entities.CallbackActivity.create({workspace_id:ctx.workspace.id,request_id:ctx.record.id,action:text,actor_id:'system',detail:''});
 else if(ctx.kind==='LeadRequest')await service.entities.LeadActivity.create({workspace_id:ctx.workspace.id,owner_email:ctx.workspace.owner_email,lead_id:ctx.record.id,actor:'assistant',action:state==='sent'?'Handover emailed':state==='notice_sent'?'Owner notified, no confirmed handover address':'Handover email failed',detail:state==='sent'?recipients.join(', '):'',at:nowIso()});
 if(ctx.record.conversation_id)await recordConversationAudit(service,{workspaceId:ctx.workspace.id,conversationId:ctx.record.conversation_id,kind:'handoff',action:state==='sent'?'summary_sent':'summary_failed',reason:ctx.record.qualification_outcome?.route||ctx.type,outcome:state==='sent'?'Handover emailed to the team.':'Team must follow up from Leads.'}).catch(()=>null);
}

// ---------------------------------------------------------------- cancellation update (review L5)

// When a booked appointment or callback is cancelled (by the shop in Leads or the calendar page, by the visitor, or by
// a calendar check), the confirmed handover addresses get one short update, so the email they acted on is not left
// stale. Only confirmed addresses, never the owner notice or an unconfirmed address. Sent once: the state is kept on
// the request (handover.cancellation) under the same lock as the handover, so two triggers or several instances never
// send it twice. Not sent when the team was never emailed the booking (the handover itself then shows the
// cancellation) or when no address is confirmed. Nothing here writes personal data to a log.
export const CANCEL_STATES=['sending','sent','failed','covered','no_recipient'];
export const CANCEL_MAX_ATTEMPTS=3;
const CANCELLED_BY:Record<string,string>={shop:'Cancelled by your team in the Command Centre.',visitor:'The visitor cancelled it through the website assistant.',calendar:'Cancelled after a calendar check.'};
export function cancellationEmail(ctx:any,by='shop'){
 const r=ctx.record,business=clean(ctx.workspace.business_name||'your website',80),ref=String(r.id).slice(-8).toUpperCase();
 const type=shortFact((r.appointment_kind==='appointment'&&ctx.answers?.appointment_type)||'')||(r.appointment_kind==='appointment'?'appointment':'callback');
 const when=r.start?formatSlot(r.start,ctx.timezone):'';
 const name=clean(r.name,120)||'Visitor';
 const line='Cancelled: '+[name,type.charAt(0).toLowerCase()+type.slice(1),when].filter(Boolean).join(', ');
 const link=recordLink(ctx.workspace.id,ctx.kind,r.id);
 const body=[line+'.','',CANCELLED_BY[by]||CANCELLED_BY.shop,'The time is free again in the diary.','',
  'Open it in the Command Centre (sign in required): '+link,'','Sent by Detent Engage only to the handover addresses confirmed in the Command Centre for '+business+'.'].join('\n');
 const html='<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2933;max-width:720px;word-break:break-word;overflow-wrap:anywhere">'+
  '<p><strong>'+escapeHtml(line)+'.</strong></p><p>'+escapeHtml(CANCELLED_BY[by]||CANCELLED_BY.shop)+' The time is free again in the diary.</p>'+
  '<p><a href="'+escapeHtml(link)+'">Open it in the Command Centre</a> (sign in required).</p>'+
  '<p style="color:#52606d;font-size:12px">Sent by Detent Engage only to the handover addresses confirmed in the Command Centre for '+escapeHtml(business)+'.</p></div>';
 return {subject:noDashes(line+' ('+business+', ref '+ref+')'),body:noDashes(body),html};
}
export async function notifyCancellation(service:any,{workspaceId,id,by='shop',send=sendEmail,lock=atomic}:{workspaceId:string,id:string,by?:string,send?:(m:any)=>Promise<any>,lock?:(k:string,w:()=>Promise<any>)=>Promise<any>}){
 const workspace=await service.entities.Workspace.get(String(workspaceId)).catch(()=>null);
 if(!workspace)return {skipped:'missing'};
 const ctx=await gatherHandover(service,{workspace,kind:'CallbackRequest',id});
 if(!ctx)return {skipped:'missing'};
 if(ctx.record.status!=='Cancelled')return {skipped:'not_cancelled'};
 const key='handover:CallbackRequest:'+id;
 const claim=await lock(key,async()=>{
  const fresh=await service.entities.CallbackRequest.get(id);const h=fresh.handover||{},c=h.cancellation||{};
  if(fresh.status!=='Cancelled')return {skip:'not_cancelled'};
  if(['sent','sending','covered','no_recipient'].includes(c.state))return {skip:c.state};
  if(c.state==='failed'&&(Number(c.attempts)||0)>=CANCEL_MAX_ATTEMPTS)return {skip:'failed'};
  const write=async(cancellation:any)=>{await service.entities.CallbackRequest.update(id,{handover:{...h,cancellation:{...c,...cancellation}}});};
  // The team was never emailed this booking: the handover (sent later, or kept in Leads) already shows it cancelled.
  if(h.email?.state!=='sent'){await write({state:'covered',by,at:nowIso()});return {skip:'covered'};}
  const recipients=confirmedRecipients(workspace);
  if(!recipients.length){await write({state:'no_recipient',by,at:nowIso()});return {skip:'no_recipient'};}
  await write({state:'sending',by,at:c.at||nowIso(),recipients,attempts:(Number(c.attempts)||0)+1});
  return {recipients};
 });
 if(claim.skip)return {skipped:claim.skip};
 const message=cancellationEmail(ctx,by);
 const sent:string[]=[],failed:string[]=[];
 for(const to of claim.recipients){try{await send({to,...message});sent.push(to);}catch{failed.push(to);}}
 const state=failed.length?'failed':'sent';
 await lock(key,async()=>{
  const fresh=await service.entities.CallbackRequest.get(id);const h=fresh.handover||{},c=h.cancellation||{};
  await service.entities.CallbackRequest.update(id,{handover:{...h,cancellation:{...c,state,sent_to:[...new Set([...(c.sent_to||[]),...sent])],...(state==='sent'?{sent_at:nowIso()}:{failed_to:failed})}}});
 });
 await service.entities.CallbackActivity.create({workspace_id:workspace.id,request_id:id,action:state==='sent'?'Cancellation emailed to '+sent.join(', '):'Cancellation email failed',actor_id:'system',detail:''}).catch(()=>null);
 return {state,sent:sent.length};
}
// Called (never awaited) right after a cancellation is saved. Runs outside the caller's transaction.
export function queueCancellationNotice({workspaceId,id,by='shop'}:{workspaceId:string,id:string,by?:string}){
 const task=new Promise<any>(resolve=>dbContext.exit(()=>setImmediate(async()=>{
  try{const {entity}=await import('../runtime/store.ts');const service={entities:new Proxy({},{get:(_t,name:string)=>entity(name)})};
   resolve(await notifyCancellation(service,{workspaceId,id,by}));}catch{resolve(null);}
 })));
 running.add(task);task.finally(()=>running.delete(task));
 return task;
}

// ---------------------------------------------------------------- move update (booking move audit)

// When a booked appointment or callback is moved to another time (booking-move.ts), the confirmed handover addresses
// that were emailed the booking get one short update, like the cancellation update above: only when the team was
// emailed the booking, only confirmed addresses, and once per move (the move number is kept with the state under the
// handover lock). The person who made the move is left out, as in the owner's email. finishMove marks the update
// "pending" with the move; a "pending" or "failed" one is sent again by the booking sweep, a "failed" one only to the
// addresses that failed and at most MOVE_NOTICE_TRIES times in all. One left "sending" by a stopped process is not
// repeated (never doubled). The times are passed in already worded in the calendar's time zone. Nothing personal is
// logged.
export function moveNoticeRecipients(workspace:any,row:any){
 if(row?.handover?.email?.state!=='sent')return [];
 const mover=String(row?.moved_by||'').trim().toLowerCase();
 return [...new Set(confirmedRecipients(workspace).map((e:string)=>String(e||'').trim().toLowerCase()).filter(Boolean))].filter(email=>email!==mover);
}
export const MOVE_NOTICE_TRIES=3;
export function moveEmail(ctx:any,{newTime,oldTime,visitor}:{newTime:string,oldTime:string,visitor:string}){
 const r=ctx.record,business=clean(ctx.workspace.business_name||'your website',80),ref=String(r.id).slice(-8).toUpperCase();
 const type=r.appointment_kind==='appointment'?'appointment':'callback';
 const name=clean(r.name,120)||'Visitor';
 const line='Moved: '+name+', '+type+', now '+clean(newTime,120);
 const told=visitor==='sent'?'The visitor has been emailed the new time.':visitor==='unknown'?'The visitor may not have been emailed the new time, so please check with them.':'The visitor could not be emailed, so please tell them.';
 const link=recordLink(ctx.workspace.id,ctx.kind,r.id);
 const body=[line+'.','','It was '+clean(oldTime,120)+'.',told,'','Open it in the Command Centre (sign in required): '+link,'','Sent by Detent Engage only to the handover addresses confirmed in the Command Centre for '+business+'.'].join('\n');
 const html='<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2933;max-width:720px;word-break:break-word;overflow-wrap:anywhere">'+
  '<p><strong>'+escapeHtml(line)+'.</strong></p><p>It was '+escapeHtml(clean(oldTime,120))+'. '+escapeHtml(told)+'</p>'+
  '<p><a href="'+escapeHtml(link)+'">Open it in the Command Centre</a> (sign in required).</p>'+
  '<p style="color:#52606d;font-size:12px">Sent by Detent Engage only to the handover addresses confirmed in the Command Centre for '+escapeHtml(business)+'.</p></div>';
 return {subject:noDashes(line+' ('+business+', ref '+ref+')'),body:noDashes(body),html};
}
export async function notifyMove(service:any,{workspaceId,id,newTime,oldTime,visitor='sent',send=sendEmail,lock=atomic}:{workspaceId:string,id:string,newTime:string,oldTime:string,visitor?:string,send?:(m:any)=>Promise<any>,lock?:(k:string,w:()=>Promise<any>)=>Promise<any>}){
 const workspace=await service.entities.Workspace.get(String(workspaceId)).catch(()=>null);
 if(!workspace)return {skipped:'missing'};
 const ctx=await gatherHandover(service,{workspace,kind:'CallbackRequest',id});
 if(!ctx)return {skipped:'missing'};
 const key='handover:CallbackRequest:'+id;
 const claim=await lock(key,async()=>{
  const fresh=await service.entities.CallbackRequest.get(id);const h=fresh.handover||{},m=h.move||{},count=Number(fresh.move_count)||0;
  const stop=async(skip:string)=>{if(fresh.move_team_notice)await service.entities.CallbackRequest.update(id,{move_team_notice:''});return {skip};};
  if(fresh.status==='Cancelled'||!count)return stop('not_moved');
  const same=m.count===count,tries=same?Number(m.tries)||0:0;
  if(same&&['sending','sent'].includes(m.state))return {skip:m.state};
  if(same&&m.state==='failed'&&tries>=MOVE_NOTICE_TRIES)return stop('gave_up');
  // A failed send goes again only to the addresses that failed, so nobody gets the update twice.
  const confirmed=moveNoticeRecipients(workspace,fresh);
  const recipients=same&&m.state==='failed'&&Array.isArray(m.failed_to)?confirmed.filter((e:string)=>m.failed_to.includes(e)):confirmed;
  if(!recipients.length)return stop('no_recipient');
  await service.entities.CallbackRequest.update(id,{move_team_notice:'sending',handover:{...h,move:{count,state:'sending',at:nowIso(),recipients,tries:tries+1,sent_to:same&&Array.isArray(m.sent_to)?m.sent_to:[]}}});
  return {recipients,count,before:same&&Array.isArray(m.sent_to)?m.sent_to:[]};
 });
 if(claim.skip)return {skipped:claim.skip};
 const message=moveEmail(ctx,{newTime,oldTime,visitor});
 const sent:string[]=[],failed:string[]=[];
 for(const to of claim.recipients){try{await send({to,...message,log:{workspace_id:workspace.id,template:'booking_moved_team',category:'booking',related_id:id}});sent.push(to);}catch{failed.push(to);}}
 const state=failed.length?'failed':'sent';
 await lock(key,async()=>{
  const fresh=await service.entities.CallbackRequest.get(id);const h=fresh.handover||{};
  // A newer move has its own update: this result is not written over it.
  if((Number(fresh.move_count)||0)!==claim.count)return;
  await service.entities.CallbackRequest.update(id,{move_team_notice:state,handover:{...h,move:{...(h.move||{}),count:claim.count,state,sent_to:[...new Set([...claim.before,...sent])],...(state==='sent'?{sent_at:nowIso(),failed_to:[]}:{failed_to:failed})}}});
 });
 await service.entities.CallbackActivity.create({workspace_id:workspace.id,request_id:id,action:state==='sent'?'Move emailed to '+sent.join(', '):'Move email to the team failed',actor_id:'system',detail:''}).catch(()=>null);
 return {state,sent:sent.length};
}
// Called (never awaited) once a move's own emails have gone. Runs outside the caller's transaction.
export function queueMoveNotice(input:{workspaceId:string,id:string,newTime:string,oldTime:string,visitor?:string}){
 const task=new Promise<any>(resolve=>dbContext.exit(()=>setImmediate(async()=>{
  try{const {entity}=await import('../runtime/store.ts');const service={entities:new Proxy({},{get:(_t,name:string)=>entity(name)})};
   resolve(await notifyMove(service,input));}catch{resolve(null);}
 })));
 running.add(task);task.finally(()=>running.delete(task));
 return task;
}

// ---------------------------------------------------------------- Command Centre view

export function handoverSummary(row:any){
 const h=row?.handover;if(!h)return null;
 return {state:STATES.includes(h.email?.state)?h.email.state:h.brief?'queued':'queued',brief:!!h.brief,safeguarding:!!h.safeguarding};
}
export async function handoverView(service:any,workspace:any,{source,id}:{source:string,id:string}){
 const kind=KINDS[source];if(!kind)return null;
 const ctx=await gatherHandover(service,{workspace,kind,id});
 if(!ctx)return null;
 const h=ctx.record.handover||{},email=h.email||{};
 const {recipients,fallback,noticeTo}=handoverRecipients(workspace,ctx.record);
 return {source,id:ctx.record.id,followup:ctx.record.followup_state==='closed'?'closed':'open',kind:ctx.type,label:KIND_LABELS[ctx.type],subject:handoverSubject(ctx),safeguarding:ctx.safeguarding?SAFEGUARDING_LABELS[ctx.safeguarding]||'safeguarding signal':'',
  brief:h.brief?{text:h.brief.text,source:h.brief.source,version:h.brief.version||1,generated_at:h.brief.generated_at||''}:null,versions:(h.brief_versions||[]).length+(h.brief?1:0),
  glance:(({lines,urgent,status,contact})=>({lines,urgent,status,contact}))(atAGlance(ctx)),
  details:prospectDetails(ctx).map(([label,value])=>({label,value})),earlier:(ctx.earlier||[]).map((e:any)=>({date:e.date,type:e.type,ref:e.ref,text:e.text,lead:e.link.split('&lead=')[1]?decodeURIComponent(e.link.split('&lead=')[1]):''})),transcript:transcriptLines(ctx),conversation_id:ctx.record.conversation_id||'',
  email:{state:STATES.includes(email.state)?email.state:'queued',recipients:(email.recipients||[]).map((r:any)=>({email:r.email,state:r.state,at:r.at||''})),attempts:(email.attempts||[]).slice(-10),
   sent_at:email.sent_at||'',next_attempt_at:email.next_attempt_at||'',covered_by:email.covered_by||'',fallback:email.fallback===true},
  cancellation:h.cancellation?{state:h.cancellation.state,by:h.cancellation.by||'',sent_at:h.cancellation.sent_at||'',sent_to:h.cancellation.sent_to||[]}:null,
  would_send_to:recipients,would_use_fallback:fallback,notice_to:noticeTo,notice:email.notice||null,can_resend:!['sending','queued'].includes(email.state||'queued')||!h.brief};
}
// Finds the handover for a conversation (the request saved from it, or a person request), for the Conversations view.
export async function handoverForConversation(service:any,workspace:any,conversationId:string){
 for(const kind of ['CallbackRequest','LeadRequest','LiveHandover']){
  const rows=await service.entities[kind].filter({workspace_id:workspace.id,conversation_id:String(conversationId)},'-created_date',5).catch(()=>[]);
  const row=rows.find((r:any)=>r.handover||kind!=='LiveHandover');
  if(row)return {source:SOURCES[kind],id:row.id,state:row.handover?.email?.state||'queued'};
 }
 return null;
}
