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
import {recordModelUsage} from './usage.ts';
import {redactCardNumbers} from './card-data.ts';
import {ROUTES,DIMENSION_LABELS} from './qualification-criteria.ts';
import {enqueueJob} from './jobs.ts';
import {recordConversationAudit} from './conversation-audit.ts';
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
// The existing chain (handoff-summary.ts handoffRecipient): the team member the team handover assigned, the host, the
// workspace's handoff contact, then the owner.
export function fallbackRecipient(workspace:any,row:any){
 const candidates=[row?.team_handover?.memberEmail,row?.owner_host,workspace?.handoff_email,workspace?.owner_email].map(normaliseEmail);
 return candidates.find(Boolean)||'';
}
export function handoverRecipients(workspace:any,row:any){
 const confirmed=confirmedRecipients(workspace);
 if(confirmed.length)return {recipients:confirmed,fallback:false};
 const fallback=fallbackRecipient(workspace,row);
 return {recipients:fallback?[fallback]:[],fallback:true};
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
// What kind of handover a record is: an appointment, a callback, an enquiry without a booking, or a person request.
export function handoverKind(kind:string,row:any){
 if(kind==='LiveHandover')return 'person';
 if(kind==='CallbackRequest')return row.appointment_kind==='appointment'?'appointment':'callback';
 if(row.appointment_request===true||/appointment|booking/i.test(String(row.request_type||'')))return 'appointment';
 if(/callback/i.test(String(row.request_type||''))||row.callback_state&&row.callback_state!=='none')return 'callback';
 return 'enquiry';
}
export const BOOKED_LABELS:Record<string,string>={appointment:'New appointment booked',callback:'New callback booked'};
export const KIND_LABELS:Record<string,string>={appointment:'New appointment request',callback:'New callback request',enquiry:'New enquiry',person:'Visitor asked for a person'};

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
 const fullName=clean(record.name,120),firstName=fullName.split(/\s+/)[0]||'';
 return {workspace,kind,record,conversations,messages,labels,answers,safeguarding,timezone,fullName,firstName,type:handoverKind(kind,record),
  route:ROUTES[record.qualification_outcome?.route]||null};
}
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
 const when=formatWhen(r.start,ctx.timezone)+' ('+ctx.timezone+')';
 if(ctx.kind!=='CallbackRequest'||r.reservation_state==='reserved')return {booked:true,label:ctx.type==='appointment'?'Booked slot':'Callback time',value:when};
 const pending=['unknown','processing'].includes(r.reservation_state);
 return {booked:false,label:'Requested time (not booked)',value:when+'. '+(pending?'Not yet confirmed in the diary: check Leads before confirming it with the visitor.':'Not booked'+(r.failure_reason?' ('+clean(r.failure_reason,160).replace(/\.$/,'')+')':'')+'. Arrange a time with the visitor.')};
}
// The prospect's details: everything on the form. Contact details are included by product owner decision (07/12/2026).
export function prospectDetails(ctx:any){
 const r=ctx.record,rows:[string,string][]=[];
 const add=(label:string,value:any)=>{const text=valueText(value);if(text)rows.push([label,redactCardNumbers(text)]);};
 add('Name',r.name);add('Email',r.email);add('Phone',r.phone);add('Company',r.company);
 const slot=bookedTime(ctx);if(slot)add(slot.label,slot.value);
 add('Preferred time',r.preferred_time);
 if(Array.isArray(r.preferred_windows))add('Preferred windows',r.preferred_windows);
 add('Service',ctx.type==='appointment'&&/callback/i.test(String(r.service_label||''))?'':r.service_label);// v0.7 QA: see handoverSubjectadd('Need',r.need);add('Product',r.product);add('Timeframe',r.timeframe);
 const shown=new Set(['name','email','phone','company','preferred_time','need','product','timeframe','service_label']);
 for(const [key,value] of Object.entries(ctx.answers))if(!shown.has(key))add(labelFor(key,ctx.labels),value);
 add('Details',r.details);
 if(r.team_handover)add('Assigned to',[r.team_handover.location,r.team_handover.department,r.team_handover.memberName].filter(Boolean).join(', '));
 if(ctx.kind==='LiveHandover')add('Page',r.page_url);
 if(r.consent_at)add('Consent',formatWhen(r.consent_at,ctx.timezone)+(r.marketing_opt_in===true?', marketing opt in: yes':', marketing opt in: no'));
 return rows;
}

// ---------------------------------------------------------------- the brief

// The structured brief used when the model is unavailable: built only from the saved answers and the route.
export function structuredBrief(ctx:any){
 const name=ctx.firstName||'The visitor';
 const ask={appointment:'asked for an appointment',callback:'asked for a callback',enquiry:'left their details with an enquiry',person:'asked to speak to a person, but nobody from the team was free at the time'}[ctx.type as string];
 const r=ctx.record,facts=prospectDetails(ctx).filter(([label])=>!['Name','Email','Phone','Consent','Page','Details'].includes(label));
 const lines=[name+' '+ask+'.'];
 const want=clean(r.need||r.service_label||r.product||ctx.answers.need||ctx.answers.service||ctx.answers.appointment_type||'',200);
 lines.push(want?'What they are looking for: '+want+'.':'What they are looking for is not recorded in their saved answers; check the conversation history.');
 if(facts.length)lines.push('','Key details they gave:',...facts.map(([label,value])=>'- '+label+': '+value));
 if(r.details)lines.push('','In their own words: '+clean(r.details,600));
 const slot=bookedTime(ctx);
 const time=slot?(slot.booked?'They booked '+slot.value+'.':'They asked for '+slot.value):r.preferred_time?'They would prefer '+clean(r.preferred_time,120)+'. Agree a time with them.':'No time has been booked. Arrange one with them.';
 lines.push('',time);
 if(ctx.route)lines.push('Agreed next step for the team: '+ctx.route.teamAction);
 const known=Object.keys(ctx.answers).map(key=>labelFor(key,ctx.labels).toLowerCase());
 if(known.length)lines.push('Already answered, so please do not ask again: '+known.slice(0,12).join(', ')+'.');
 const missing=(ctx.record.qualification_outcome?.missing||[]).map((d:string)=>DIMENSION_LABELS[d as keyof typeof DIMENSION_LABELS]?.toLowerCase()).filter(Boolean);
 if(missing.length)lines.push('Not covered yet (uncertain): '+missing.join(', ')+'.');
 lines.push('','This brief was put together from the saved answers because the written summary was not available. Read the conversation history before you get in touch.');
 return lines.join('\n');
}
const BRIEF_INSTRUCTIONS=(ctx:any)=>['You write a handover brief for '+clean(ctx.workspace.business_name||'the business',120)+'’s team, as their best salesperson would hand a prospect over to a colleague.',
 'Write in plain UK English, in the business’s tone'+(ctx.workspace.tone?' ('+clean(ctx.workspace.tone,80)+')':'')+', in short paragraphs, '+BRIEF_WORDS.min+' to '+BRIEF_WORDS.max+' words. No headings, no bullet lists, no em dashes.',
 'Cover, where the conversation shows them: who the person is (first name only), what they are looking for and why, the key details (for a bridal shop, for example: wedding date or month, style, budget, size, who is coming, timescales), what was discussed and answered, any concerns or objections and how they were handled, what was promised to them (for example a call tomorrow afternoon), the agreed next step, and what the team must not ask again because it was already answered.',
 'Say a time is booked only when the saved details list a Booked slot or Callback time; a Requested time (not booked) is not booked, so say the team must arrange or confirm it.',
 'Use only what is in the conversation and the saved answers. Never invent a detail. If something is unclear or only implied, say it is uncertain. Do not include email addresses, phone numbers or card details.',
 ...(ctx.safeguarding?['This conversation included a safeguarding signal. Be factual and gentle, and say the team should contact them carefully, with no sales follow-up.']:[])].join(' ');
function briefInput(ctx:any){
 const details=prospectDetails(ctx).filter(([label])=>!['Email','Phone','Consent'].includes(label)).map(([l,v])=>l+': '+v).join('\n');
 let transcript=transcriptLines(ctx).map((t:any)=>'['+t.when+'] '+t.speaker+': '+t.text).join('\n');
 if(transcript.length>24000)transcript='(earlier messages omitted)\n'+transcript.slice(-24000);
 return 'Request: '+KIND_LABELS[ctx.type]+(ctx.route?'\nRoute: '+ctx.route.label+'. Team action: '+ctx.route.teamAction:'')+'\nFirst name: '+(ctx.firstName||'not given')+'\n\nSaved details:\n'+(details||'none')+'\n\nConversation:\n'+(transcript||'(no messages kept)');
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
export function handoverSubject(ctx:any){
 const r=ctx.record,a=ctx.answers;
 const facts:string[]=[];
 // v0.7 QA: the default service label ("specialist callback") never describes an appointment, so the appointment
 // type the visitor chose is used instead.
 const label=ctx.type==='appointment'&&/callback/i.test(String(r.service_label||''))?'':r.service_label;
 const service=shortFact(label||a.appointment_type||a.service||r.need||r.product||a.need||'');
 if(service)facts.push(service.charAt(0).toLowerCase()===service.charAt(0)?service:service.charAt(0).toLowerCase()+service.slice(1));
 const dateKey=Object.keys(a).find(k=>/wedding|event/i.test(k+' '+(ctx.labels[k]||''))&&/date|month|when/i.test(k+' '+(ctx.labels[k]||'')));
 if(dateKey&&shortFact(a[dateKey]))facts.push(shortFact(a[dateKey])+(/wedding/i.test(dateKey+' '+(ctx.labels[dateKey]||''))?' wedding':''));
 const ref=String(r.id).slice(-8).toUpperCase();
 // v0.7 QA: a time already reserved in the calendar is a booking, not a request.
 const booked=ctx.kind==='CallbackRequest'&&!!r.start&&r.status==='Scheduled'&&(ctx.type==='appointment'||ctx.type==='callback');
 return (ctx.safeguarding?'[Handle with care] ':'')+(booked?BOOKED_LABELS[ctx.type]:KIND_LABELS[ctx.type])+': '+[ctx.firstName||'Visitor',...facts].join(', ')+' ('+clean(ctx.workspace.business_name||'your website',80)+', ref '+ref+')';
}
export function handoverEmail(ctx:any,brief:any){
 const details=prospectDetails(ctx),lines=transcriptLines(ctx),link=recordLink(ctx.workspace.id,ctx.kind,ctx.record.id);
 const care=ctx.safeguarding?'Handle with care: this conversation included a safeguarding signal ('+(SAFEGUARDING_LABELS[ctx.safeguarding]||'see the conversation')+'). Contact the visitor carefully, with no sales follow-up.':'';
 const source=brief.source==='ai'?'Written by the AI assistant from the conversation and the saved answers. Anything marked uncertain needs checking.':'Prepared from the saved answers, because the written summary was not available.';
 const text=[...(care?[care,'']:[]),'HANDOVER BRIEF','',brief.text,'',source,'','PROSPECT DETAILS','',...(details.length?details.map(([l,v])=>l+': '+v):['No contact details were given.']),'',
  'CONVERSATION HISTORY ('+lines.length+' message'+(lines.length===1?'':'s')+', times in '+ctx.timezone+')','',...(lines.length?lines.map((t:any)=>'['+t.when+'] '+t.speaker+': '+t.text):['No messages were kept for this conversation.']),'',
  'Open this handover in the Command Centre (sign in required): '+link,'','Sent by Detent Engage to the handover addresses confirmed for '+clean(ctx.workspace.business_name||'your business',120)+'.'].join('\n');
 const cell='padding:4px 12px 4px 0;vertical-align:top;';
 const html='<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1f2933;max-width:720px">'+
  (care?'<p style="border:1px solid #b91c1c;background:#fef2f2;padding:8px 12px"><strong>'+escapeHtml(care)+'</strong></p>':'')+
  '<h2 style="font-size:18px">Handover brief</h2>'+brief.text.split(/\n{2,}/).map((p:string)=>'<p>'+escapeHtml(p).replace(/\n/g,'<br>')+'</p>').join('')+'<p style="color:#52606d;font-size:12px">'+escapeHtml(source)+'</p>'+
  '<h2 style="font-size:18px">Prospect details</h2>'+(details.length?'<table>'+details.map(([l,v])=>'<tr><th style="'+cell+'text-align:left">'+escapeHtml(l)+'</th><td style="'+cell+'">'+escapeHtml(v)+'</td></tr>').join('')+'</table>':'<p>No contact details were given.</p>')+
  '<h2 style="font-size:18px">Conversation history</h2><p style="color:#52606d;font-size:12px">Times in '+escapeHtml(ctx.timezone)+'.</p>'+
  (lines.length?lines.map((t:any)=>'<p><span style="color:#52606d">['+escapeHtml(t.when)+']</span> <strong>'+escapeHtml(t.speaker)+':</strong> '+escapeHtml(t.text).replace(/\n/g,'<br>')+'</p>').join(''):'<p>No messages were kept for this conversation.</p>')+
  '<p><a href="'+escapeHtml(link)+'">Open this handover in the Command Centre</a> (sign in required).</p></div>';
 return {subject:handoverSubject(ctx),body:text,html};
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
const STATES=['queued','sending','sent','retrying','failed','no_recipient','covered'];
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
  handover=await save(h=>{const version=(Number(h.brief?.version)||0)+1;return {kind:ctx.type,safeguarding:ctx.safeguarding||'',brief:{...brief,version},brief_versions:[...(h.brief_versions||[]),...(h.brief?[h.brief]:[])].slice(-5)};});
  if(regenerate&&!resend)return {brief:handover.brief};
 }
 const email=handover.email||{};
 if(email.state==='sent'&&!resend)return {email};
 if(email.state==='covered'&&!resend)return {email};
 const {recipients,fallback}=handoverRecipients(workspace,ctx.record);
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
 const text=state==='sent'?'Handover emailed to '+recipients.join(', '):state==='retrying'?'Handover email failed; it will be retried':'Handover email could not be sent';
 if(ctx.kind==='CallbackRequest')await service.entities.CallbackActivity.create({workspace_id:ctx.workspace.id,request_id:ctx.record.id,action:text,actor_id:'system',detail:''});
 else if(ctx.kind==='LeadRequest')await service.entities.LeadActivity.create({workspace_id:ctx.workspace.id,owner_email:ctx.workspace.owner_email,lead_id:ctx.record.id,actor:'assistant',action:state==='sent'?'Handover emailed':'Handover email failed',detail:state==='sent'?recipients.join(', '):'',at:nowIso()});
 if(ctx.record.conversation_id)await recordConversationAudit(service,{workspaceId:ctx.workspace.id,conversationId:ctx.record.conversation_id,kind:'handoff',action:state==='sent'?'summary_sent':'summary_failed',reason:ctx.record.qualification_outcome?.route||ctx.type,outcome:state==='sent'?'Handover emailed to the team.':'Team must follow up from Leads.'}).catch(()=>null);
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
 const {recipients,fallback}=handoverRecipients(workspace,ctx.record);
 return {source,id:ctx.record.id,kind:ctx.type,label:KIND_LABELS[ctx.type],subject:handoverSubject(ctx),safeguarding:ctx.safeguarding?SAFEGUARDING_LABELS[ctx.safeguarding]||'safeguarding signal':'',
  brief:h.brief?{text:h.brief.text,source:h.brief.source,version:h.brief.version||1,generated_at:h.brief.generated_at||''}:null,versions:(h.brief_versions||[]).length+(h.brief?1:0),
  details:prospectDetails(ctx).map(([label,value])=>({label,value})),transcript:transcriptLines(ctx),conversation_id:ctx.record.conversation_id||'',
  email:{state:STATES.includes(email.state)?email.state:'queued',recipients:(email.recipients||[]).map((r:any)=>({email:r.email,state:r.state,at:r.at||''})),attempts:(email.attempts||[]).slice(-10),
   sent_at:email.sent_at||'',next_attempt_at:email.next_attempt_at||'',covered_by:email.covered_by||'',fallback:email.fallback===true},
  would_send_to:recipients,would_use_fallback:fallback,can_resend:!['sending','queued'].includes(email.state||'queued')||!h.brief};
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
