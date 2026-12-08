// v0.7 handoff stream: live handover of a visitor conversation to a person.
//
// Entry point for the chat path: liveHandoverTurn(). It is the one function the merge wires into the reply path,
// next to the masterreq stream's "talk to a person" option (callback or booking route) and stop-on-request:
//  - while a person is in control (or the visitor is waiting for one) the assistant stays silent;
//  - a visitor who asks for a person is offered a live handover only inside opening hours with at least one team
//    member available; otherwise the reply says so plainly (prefix) and the existing callback or booking route runs.
// offerLiveHandover() and startLiveHandover() are exported separately so a "talk to a person" button can call them.
//
// Opening hours are the published callback calendar's working hours and time zone (the same data the Calendar page
// uses), and its unavailable blocks are closed days. Team members are the workspace's users: owner, admins, members.
// Webhook URLs (Microsoft Teams, Slack) are stored encrypted, never returned to a browser and never logged.
import {entity,atomic} from '../runtime/store.ts';
import {zoneParts,normaliseHours,validTimezone,zonedToUtc,WEEKDAY_NAMES} from './calendar.ts';
import {callbackSnapshot} from './callback-config.ts';
import {blockedTimes} from './callback-calendar.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {encrypt,decrypt} from '../runtime/oauth.ts';
import {fail} from '../runtime/errors.ts';
import {recordPersonRequest} from './handover.ts';
import {featureEntitled} from './entitlements.ts';

export const DEFAULT_TIMEOUT_SECONDS=60;
export const PRESENCE_MS=5*60000;
const clean=(value:any,max=200)=>String(value??'').trim().slice(0,max);
const emailOf=(value:any)=>clean(value,254).toLowerCase();
const pad=(n:number)=>String(n).padStart(2,'0');

// ---------------------------------------------------------------- intent

// A visitor asking for a live person, by text or voice. "Call me" style callback requests are not a live handover
// request; they keep the existing callback route.
export function asksForPerson(text:string){
 const value=String(text||'').toLowerCase();
 if(/\b(?:don['’]?t|do not|no need to|not)\s+(?:want|need)\b.{0,20}\b(?:human|person|someone|team)\b/.test(value))return false;
 return /\b(?:speak|talk|chat)\s+(?:to|with)\s+(?:a\s+|an\s+|the\s+|someone\s+from\s+the\s+|somebody\s+from\s+the\s+)?(?:real\s+|actual\s+|live\s+)?(?:human|person|someone|somebody|team|member of (?:the )?(?:staff|team)|agent|adviser|advisor|staff)\b|\b(?:real|live)\s+(?:human|person|agent)\b|\bhuman\s+please\b|\b(?:can|could)\s+i\s+(?:get|have)\s+(?:a\s+)?(?:human|person)\b/.test(value);
}
export const AFFIRM=/^(?:y|yes|yeah|yep|sure|ok|okay|please|go ahead|please do|connect me|bring them in|text|continue in text|yes please)\b/i;
export const DECLINE=/^(?:no|nope|not now|no thanks|no thank you|maybe later|never mind)\b/i;

// ---------------------------------------------------------------- opening hours

// Pure: is the business open at `now`? hours are "weekday:HH:MM-HH:MM" rows (0 is Sunday) in `timezone`; blocks are
// unavailable periods {start,end,allDay} in UTC (closed days and other blocked time).
export function openingDecision({hours,timezone,blocks=[],now=new Date()}:{hours:any[],timezone:string,blocks?:any[],now?:Date}){
 const tz=validTimezone(timezone)||'Europe/London',windows=normaliseHours(hours),t=now.getTime();
 const blocked=(stamp:number)=>blocks.find((b:any)=>Date.parse(b.start)<=stamp&&stamp<Date.parse(b.end));
 const parts=zoneParts(now,tz),today=windows.filter(w=>w.weekday===parts.weekday);
 const block=blocked(t),inWindow=today.some(w=>parts.minutes>=w.start&&parts.minutes<w.end);
 const next=nextOpening(windows,tz,blocked,now);
 if(block)return {open:false,reason:block.allDay?'closed_day':'unavailable',timezone:tz,next};
 if(inWindow)return {open:true,reason:'open',timezone:tz,next:null};
 return {open:false,reason:today.length?'outside_hours':'closed_today',timezone:tz,next};
}
function nextOpening(windows:any[],tz:string,blocked:(stamp:number)=>any,now:Date){
 for(let offset=0;offset<=14;offset++){
  const parts=zoneParts(new Date(now.getTime()+offset*86400000),tz);
  for(const w of windows.filter(row=>row.weekday===parts.weekday).sort((a,b)=>a.start-b.start)){
   const start=zonedToUtc({...parts,minutes:w.start},tz).getTime(),end=zonedToUtc({...parts,minutes:w.end},tz).getTime();
   for(let stamp=Math.max(start,now.getTime()+60000);stamp<end;stamp+=15*60000){
    if(blocked(stamp))continue;
    const at=zoneParts(new Date(stamp),tz);
    return {at:new Date(stamp).toISOString(),label:(offset===0?'today':offset===1?'tomorrow':WEEKDAY_NAMES[at.weekday])+' at '+pad(at.hour)+':'+pad(at.minute)};
   }
  }
 }
 return null;
}
export async function workspaceHours(workspace:any){
 const config=await callbackSnapshot(workspace.id);
 return {hours:config.hours||[],timezone:validTimezone(config.timezone)||validTimezone(workspace.display_timezone)||'Europe/London',blocks:await blockedTimes(workspace.id)};
}

// ---------------------------------------------------------------- settings

const settingsRow=async(workspaceId:string)=>(await entity('LiveHandoverSettings').filter({workspace_id:workspaceId},'-created_date',1))[0]||null;
export function publicSettings(row:any){
 return {enabled:row?.enabled===true,timeout_seconds:timeoutOf(row),email_alerts:row?.email_alerts!==false,sound:row?.sound!==false,
  teams_webhook:row?.teams_webhook_secret?{saved:true,host:row.teams_webhook_hint||''}:{saved:false,host:''},
  slack_webhook:row?.slack_webhook_secret?{saved:true,host:row.slack_webhook_hint||''}:{saved:false,host:''}};
}
export const timeoutOf=(row:any)=>{const n=Number(row?.timeout_seconds);return Number.isFinite(n)?Math.min(600,Math.max(20,Math.round(n))):DEFAULT_TIMEOUT_SECONDS;};
export const TEAMS_WEBHOOK=/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:webhook\.office\.com|logic\.azure\.com|api\.powerplatform\.com)\/\S+$/i;
export const SLACK_WEBHOOK=/^https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/\S+$/;
function webhookChange(value:any,pattern:RegExp,label:string){
 if(value===undefined)return undefined;
 const url=String(value||'').trim();
 if(!url)return {secret:'',hint:''};
 if(url.length>600||!pattern.test(url))fail(400,'Enter a valid '+label+' incoming webhook URL.');
 return {secret:encrypt(url),hint:new URL(url).host};
}
export async function liveSettings(workspaceId:string){return publicSettings(await settingsRow(workspaceId));}
export async function saveLiveSettings(workspace:any,input:any,actor:string){
 return atomic('live-handover-settings:'+workspace.id,async()=>{
  const before=await settingsRow(workspace.id);
  const teams=webhookChange(input.teamsWebhook,TEAMS_WEBHOOK,'Microsoft Teams'),slack=webhookChange(input.slackWebhook,SLACK_WEBHOOK,'Slack');
  const values:any={workspace_id:workspace.id,updated_by:clean(actor,254),
   ...(input.enabled!==undefined?{enabled:input.enabled===true}:{}),...(input.timeoutSeconds!==undefined?{timeout_seconds:timeoutOf({timeout_seconds:input.timeoutSeconds})}:{}),
   ...(input.emailAlerts!==undefined?{email_alerts:input.emailAlerts!==false}:{}),...(input.sound!==undefined?{sound:input.sound!==false}:{}),
   ...(teams?{teams_webhook_secret:teams.secret,teams_webhook_hint:teams.hint}:{}),...(slack?{slack_webhook_secret:slack.secret,slack_webhook_hint:slack.hint}:{})};
  const row=before?await entity('LiveHandoverSettings').update(before.id,values):await entity('LiveHandoverSettings').create({enabled:false,timeout_seconds:DEFAULT_TIMEOUT_SECONDS,email_alerts:true,sound:true,...values});
  return {before:publicSettings(before),after:publicSettings(row)};
 });
}

// ---------------------------------------------------------------- team and availability

export function teamEmails(workspace:any){
 const owner=emailOf(workspace.owner_email);
 return [...new Set([owner,...(workspace.admin_emails||[]).map(emailOf),...(workspace.member_emails||[]).map(emailOf)].filter(Boolean))];
}
export const isTeamMember=(workspace:any,user:any)=>!!user?.email&&teamEmails(workspace).includes(emailOf(user.email));
export async function teamRoster(workspace:any,now=Date.now()){
 const emails=teamEmails(workspace),rows=await entity('TeamAvailability').filter({workspace_id:workspace.id},'-updated_date',200);
 const users=emails.length?await entity('AuthAccount').filter({email:{$in:emails}},undefined,200).catch(()=>[]):[];
 return emails.map(email=>{const row=rows.find((r:any)=>r.email===email),user=users.find((u:any)=>emailOf(u.email)===email);
  const present=Date.parse(row?.last_seen_at||'')>now-PRESENCE_MS;
  return {email,name:clean(row?.name||user?.full_name||email.split('@')[0],120),status:row?.status==='available'?'available':'away',present,available:row?.status==='available'&&present};});
}
export async function setAvailability(workspace:any,user:any,status:string,now=new Date()){
 if(!isTeamMember(workspace,user))fail(403,'Only team members of this workspace can change availability.');
 if(!['available','away'].includes(status))fail(400,'Choose Available or Away.');
 return atomic('team-availability:'+workspace.id+':'+emailOf(user.email),async()=>{
  const row=(await entity('TeamAvailability').filter({workspace_id:workspace.id,email:emailOf(user.email)},undefined,1))[0];
  const values={workspace_id:workspace.id,email:emailOf(user.email),name:clean(user.full_name||'',120),status,updated_at:now.toISOString(),last_seen_at:now.toISOString()};
  return row?entity('TeamAvailability').update(row.id,values):entity('TeamAvailability').create(values);
 });
}
// The Live conversations page reports presence while it is open (throttled to one write a minute).
export async function touchPresence(workspace:any,user:any,now=new Date()){
 if(!isTeamMember(workspace,user))return;
 const row=(await entity('TeamAvailability').filter({workspace_id:workspace.id,email:emailOf(user.email)},undefined,1))[0];
 if(row&&Date.parse(row.last_seen_at||'')>now.getTime()-60000)return;
 if(row)await entity('TeamAvailability').update(row.id,{last_seen_at:now.toISOString()});
 else await entity('TeamAvailability').create({workspace_id:workspace.id,email:emailOf(user.email),name:clean(user.full_name||'',120),status:'away',updated_at:now.toISOString(),last_seen_at:now.toISOString()});
}

// ---------------------------------------------------------------- decision

export async function handoverDecision(workspace:any,{now=new Date()}:{now?:Date}={}){
 // v0.7 day-one gating: no live handover for a customer Detent staff have not given Live conversations.
 if(!featureEntitled(workspace,'live_handover_v1'))return {enabled:false,possible:false,reason:'not_entitled',opening:null,available:[]};
 const settings=await settingsRow(workspace.id);
 if(settings?.enabled!==true)return {enabled:false,possible:false,reason:'disabled',opening:null,available:[]};
 const opening=openingDecision({...await workspaceHours(workspace),now});
 const available=(await teamRoster(workspace,now.getTime())).filter(member=>member.available);
 const possible=opening.open&&available.length>0;
 return {enabled:true,possible,reason:!opening.open?opening.reason:available.length?'open':'nobody_available',opening,available,timeoutSeconds:timeoutOf(settings)};
}
const FALLBACK='I can arrange for the team to call you back, or you can book a time instead. Just say which you would prefer.';
export function unavailableMessage(decision:any,channel='text'){
 const voice=channel==='voice'?'I can’t put you through to a person by voice. ':'';
 const next=decision.opening?.next?.label?' We’re next open '+decision.opening.next.label+'.':'';
 if(decision.reason==='closed_day'||decision.reason==='closed_today')return voice+'Our team isn’t available for a live chat today because we’re closed.'+next+' '+FALLBACK;
 if(['outside_hours','unavailable'].includes(decision.reason))return voice+'Our team isn’t available for a live chat right now because we’re outside opening hours.'+next+' '+FALLBACK;
 return voice+'Nobody from the team is free to join a live chat right now. '+FALLBACK;
}
export const offerMessage=(channel:string)=>channel==='voice'
 ?'I can’t put you through to a person by voice, but a member of the team can continue with you in text chat here now, or I can arrange a callback. Would you like to continue in text with the team?'
 :'A member of the team is available to chat with you here now. Would you like me to bring them in?';
export const MISSED_MESSAGE='Sorry, nobody from the team was able to join just now. '+FALLBACK;

// ---------------------------------------------------------------- lifecycle

const pending=new Set<Promise<any>>();
// Tests and graceful shutdown can wait for alerts that were sent in the background.
export const settleAlerts=async()=>{while(pending.size)await Promise.allSettled([...pending]);};
const notice=(workspace:any,conversation:any,handover:any,content:string,extra:any={})=>entity('Message').create({workspace_id:workspace.id,owner_email:workspace.owner_email,conversation_id:conversation.id||conversation,role:'agent',content,sources:[],grounded:false,live_handover_id:handover.id,live_notice:true,author_kind:'handover_notice',...extra});// author_kind: not an assistant reply, never billed (shared/billing.ts)

export async function offerLiveHandover({workspace,conversation,channel='text',now=new Date()}:any){
 const decision=await handoverDecision(workspace,{now});
 if(!decision.enabled)return {kind:'disabled',decision};
 if(!decision.possible)return {kind:'unavailable',decision,message:unavailableMessage(decision,channel)};
 await entity('Conversation').update(conversation.id,{live_handover:{status:'offered',channel,offered_at:now.toISOString()}});
 return {kind:'offer',decision,message:offerMessage(channel)};
}

export async function startLiveHandover({workspace,conversation,channel='text',pageUrl='',reason='visitor_request',now=new Date()}:any){
 const decision=await handoverDecision(workspace,{now});
 if(!decision.possible){await entity('Conversation').update(conversation.id,{live_handover:null});return {kind:'unavailable',decision,message:unavailableMessage(decision,channel)};}
 const timeout=decision.timeoutSeconds||DEFAULT_TIMEOUT_SECONDS;
 const lead=(await entity('CallbackRequest').filter({workspace_id:workspace.id,conversation_id:conversation.id},'-created_date',1))[0]||(await entity('LeadRequest').filter({workspace_id:workspace.id,conversation_id:conversation.id},'-created_date',1))[0];
 const handover=await entity('LiveHandover').create({workspace_id:workspace.id,conversation_id:conversation.id,status:'waiting',channel,reason:clean(reason,80),page_url:clean(pageUrl||conversation.page_url||conversation.host_origin,500),lead_id:lead?.id||'',
  requested_at:now.toISOString(),deadline_at:new Date(now.getTime()+timeout*1000).toISOString(),timeout_seconds:timeout,alerts:[],last_visitor_at:now.toISOString(),person_message_count:0});
 await entity('Conversation').update(conversation.id,{live_handover:{id:handover.id,status:'waiting',channel,deadline_at:handover.deadline_at}});
 // Alerts never delay the visitor's reply.
 const alerting=notifyTeam(workspace,handover,decision.available).catch(()=>{}).finally(()=>pending.delete(alerting));pending.add(alerting);
 const message='Thanks. I’ve let the team know, and someone should join this chat shortly. If nobody is free within '+timeout+' seconds, I’ll tell you and offer a callback instead.';
 return {kind:'waiting',handover,message,switchToText:channel==='voice'};
}

async function notifyTeam(workspace:any,handover:any,available:any[]){
 const settings=await settingsRow(workspace.id),business=clean(workspace.business_name||workspace.name||'your website',120);
 const link=(process.env.PUBLIC_ORIGIN||'')+'/portal?section=live';
 const text='A visitor on '+business+' is waiting to chat with a person. Open Live conversations to accept: '+link+(handover.page_url?' (page: '+handover.page_url+')':'');
 const alerts:any[]=[{channel:'console',ok:true,at:new Date().toISOString()}];
 if(settings?.email_alerts!==false)for(const member of available){
  try{await sendEmail({to:member.email,subject:'Visitor waiting for a person: '+business,body:'Hello '+member.name+',\n\n'+text+'\n\nThe first team member to accept takes the conversation. If nobody accepts within '+handover.timeout_seconds+' seconds, the assistant offers a callback or booking instead.'});alerts.push({channel:'email',ok:true,at:new Date().toISOString()});}
  catch{alerts.push({channel:'email',ok:false,at:new Date().toISOString()});}
 }
 for(const [channel,field] of [['teams','teams_webhook_secret'],['slack','slack_webhook_secret']] as const){
  if(!settings?.[field])continue;
  let ok=false;
  try{const url=decrypt(settings[field]);const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:AbortSignal.timeout(5000)});ok=response.ok;}catch{ok=false;}
  // Only the channel and outcome are logged: never the URL, the response or the error text (which can echo the URL).
  if(!ok)console.warn(JSON.stringify({event:'live_handover_alert_failed',channel,workspaceId:workspace.id}));
  alerts.push({channel,ok,at:new Date().toISOString()});
 }
 await entity('LiveHandover').update(handover.id,{alerts});
}

// A waiting handover past its deadline becomes missed: the visitor is told plainly and offered the callback route.
export async function expireIfDue(workspace:any,handover:any,now=new Date()){
 if(handover?.status!=='waiting'||!(Date.parse(handover.deadline_at)<=now.getTime()))return handover;
 return atomic('live-handover:'+handover.id,async()=>{
  const fresh=await entity('LiveHandover').get(handover.id);if(fresh.status!=='waiting')return fresh;
  const row=await entity('LiveHandover').update(fresh.id,{status:'missed',ended_at:now.toISOString(),end_reason:'nobody_accepted'});
  await notice(workspace,fresh.conversation_id,fresh,MISSED_MESSAGE);
  await entity('Conversation').update(fresh.conversation_id,{live_handover:null});
  // v0.7 handover: nobody joined, so the team gets the handover by email (shared/handover.ts).
  void recordPersonRequest({workspace,conversationId:fresh.conversation_id,channel:fresh.channel,handoverId:fresh.id,reason:'nobody_accepted'});
  return row;
 });
}

export async function acceptLiveHandover({workspace,handoverId,user,now=new Date()}:any){
 if(!isTeamMember(workspace,user))fail(403,'Only team members of this workspace can take a conversation.');
 const row=await entity('LiveHandover').get(String(handoverId)).catch(()=>null);
 if(!row||row.workspace_id!==workspace.id)fail(404,'Conversation not found.');
 await expireIfDue(workspace,row,now);
 return atomic('live-handover:'+row.id,async()=>{
  const fresh=await entity('LiveHandover').get(row.id);
  if(fresh.status==='live')fail(409,(fresh.accepted_by===emailOf(user.email)?'You have':fresh.accepted_by_name+' has')+' already taken this conversation.');
  if(fresh.status!=='waiting')fail(409,'This visitor is no longer waiting.');
  const name=clean(user.full_name||emailOf(user.email).split('@')[0],120);
  const updated=await entity('LiveHandover').update(fresh.id,{status:'live',accepted_at:now.toISOString(),accepted_by:emailOf(user.email),accepted_by_name:name});
  await entity('Conversation').update(fresh.conversation_id,{live_handover:{id:fresh.id,status:'live',channel:fresh.channel,person_name:name}});
  await notice(workspace,fresh.conversation_id,fresh,name+' from '+clean(workspace.business_name||'the team',120)+' has joined the chat.',{live_author:name});
  return updated;
 });
}

async function controlled(workspace:any,handoverId:string,user:any){
 const row=await entity('LiveHandover').get(String(handoverId)).catch(()=>null);
 if(!row||row.workspace_id!==workspace.id)fail(404,'Conversation not found.');
 if(row.status!=='live')fail(409,'This conversation is not live.');
 if(row.accepted_by!==emailOf(user?.email))fail(403,'Only '+row.accepted_by_name+' can reply in this conversation.');
 return row;
}
export async function personMessage({workspace,handoverId,user,text,now=new Date()}:any){
 const content=clean(text,2000);if(content.length<1)fail(400,'Write a message first.');
 const row=await controlled(workspace,handoverId,user);
 const message=await notice(workspace,row.conversation_id,row,content,{live_author:row.accepted_by_name,live_notice:false,author_kind:'person'});
 await entity('LiveHandover').update(row.id,{last_person_at:now.toISOString(),person_message_count:(Number(row.person_message_count)||0)+1});
 return message;
}
export async function handBack({workspace,handoverId,user,now=new Date()}:any){
 const row=await controlled(workspace,handoverId,user);
 return atomic('live-handover:'+row.id,async()=>{
  const updated=await entity('LiveHandover').update(row.id,{status:'returned',ended_at:now.toISOString(),ended_by:emailOf(user.email),end_reason:'handed_back'});
  await entity('Conversation').update(row.conversation_id,{live_handover:null});
  await notice(workspace,row.conversation_id,row,row.accepted_by_name+' has handed you back to the assistant. Ask me anything else you’d like to know.');
  return updated;
 });
}

// ---------------------------------------------------------------- chat entry point

// Called by the reply path after the visitor's message is recorded. Returns:
//  null                       - not a live handover turn; the assistant answers as normal;
//  {prefix}                   - the visitor asked for a person who is not available; prepend this, then the normal
//                               reply (which offers the existing callback or booking route) follows;
//  {reply,state,silent?}      - the handover handles this turn; reply '' with silent:true means a person (or the wait
//                               for one) is in control, so the assistant says nothing.
export async function liveHandoverTurn({workspace,conversation,visitorText,channel='text',pageUrl='',now=new Date()}:any){
 const state=conversation.live_handover;
 // v0.7 day-one gating: switched off by Detent staff (even mid-chat), the assistant answers as normal.
 // RC2 (gating x handover, confirmed by the orchestrator): nobody can join without the plan feature, so a request for a
 // person is still recorded and emailed as a handover, as with live handover switched off (Leads shows it).
 if(!featureEntitled(workspace,'live_handover_v1')){if(state)await entity('Conversation').update(conversation.id,{live_handover:null}).catch(()=>null);
  if(asksForPerson(visitorText))void recordPersonRequest({workspace,conversationId:conversation.id,channel,reason:'live_handover_off'});return null;}
 if(state?.status==='waiting'||state?.status==='live'){
  const row=state.id?await entity('LiveHandover').get(state.id).catch(()=>null):null;
  if(!row||row.workspace_id!==workspace.id){await entity('Conversation').update(conversation.id,{live_handover:null});return null;}
  const current=await expireIfDue(workspace,row,now);
  if(current.status==='missed')return {reply:'',silent:true,state:{status:'missed'}};
  if(['waiting','live'].includes(current.status)){
   await entity('LiveHandover').update(current.id,{last_visitor_at:now.toISOString()});
   return {reply:'',silent:true,state:{id:current.id,status:current.status,personName:current.accepted_by_name||'',deadlineAt:current.deadline_at}};
  }
  await entity('Conversation').update(conversation.id,{live_handover:null});
  return null;
 }
 if(state?.status==='offered'){
  const text=String(visitorText||'').trim();
  if(AFFIRM.test(text)){
   const started=await startLiveHandover({workspace,conversation,channel:state.channel||channel,pageUrl,now});
   if(started.kind!=='waiting'){void recordPersonRequest({workspace,conversationId:conversation.id,channel,reason:started.decision?.reason||'nobody_available'});return {reply:started.message,state:{status:'unavailable'}};}
   return {reply:started.message,state:{id:started.handover.id,status:'waiting',deadlineAt:started.handover.deadline_at,switchToText:started.switchToText}};
  }
  await entity('Conversation').update(conversation.id,{live_handover:null});
  if(DECLINE.test(text))return {reply:'No problem. I’m happy to keep helping here.',state:{status:'declined'}};
  return null;
 }
 if(!asksForPerson(visitorText))return null;
 const offer=await offerLiveHandover({workspace,conversation,channel,now});
 if(offer.kind==='offer')return {reply:offer.message,state:{status:'offered',actions:channel==='voice'?['Continue in text','Arrange a callback']:['Yes, bring them in','No thanks']}};
 // v0.7 handover: recorded and emailed in the background; the reply is never held up by it.
 // With live handover switched off nobody can join either, so the request is handed over the same way.
 if(offer.kind==='disabled'){void recordPersonRequest({workspace,conversationId:conversation.id,channel,reason:'live_handover_off'});return null;}
 if(offer.kind==='unavailable'){void recordPersonRequest({workspace,conversationId:conversation.id,channel,reason:offer.decision?.reason||'nobody_available'});return {prefix:offer.message,state:{status:'unavailable'}};}
 return null;
}

// ---------------------------------------------------------------- reads

const publicHandover=(row:any)=>({id:row.id,status:row.status,channel:row.channel,personName:row.accepted_by_name||'',deadlineAt:row.deadline_at||'',requestedAt:row.requested_at||row.created_date});
export async function visitorView({workspace,conversation,after='',now=new Date()}:any){
 let state=conversation.live_handover;
 let row=state?.id?await entity('LiveHandover').get(state.id).catch(()=>null):null;
 if(row&&row.workspace_id!==workspace.id)row=null;
 if(row)row=await expireIfDue(workspace,row,now);
 if(!row&&!state)row=(await entity('LiveHandover').filter({workspace_id:workspace.id,conversation_id:conversation.id},'-created_date',1))[0]||null;
 const since=/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(String(after))?String(after):'';
 const messages=(await entity('Message').filter({workspace_id:workspace.id,conversation_id:conversation.id,...(since?{created_date:{$gt:since}}:{})},'created_date',200)).filter((m:any)=>m.live_handover_id&&m.role==='agent');
 return {handover:row?publicHandover(row):null,messages:messages.map((m:any)=>({id:m.id,role:'agent',content:m.content,author:m.live_author||'',notice:m.live_notice===true,created_date:m.created_date}))};
}

export async function inbox({workspace,user,now=new Date()}:any){
 await touchPresence(workspace,user,now);
 const rows=await entity('LiveHandover').filter({workspace_id:workspace.id},'-created_date',50);
 const current=[];for(const row of rows)current.push(await expireIfDue(workspace,row,now));
 const settings=await liveSettings(workspace.id),roster=await teamRoster(workspace,now.getTime());
 return {settings,roster,member:isTeamMember(workspace,user),me:emailOf(user?.email),
  waiting:current.filter(r=>r.status==='waiting').map(publicHandover),live:current.filter(r=>r.status==='live').map(r=>({...publicHandover(r),acceptedBy:r.accepted_by})),
  recent:current.filter(r=>!['waiting','live'].includes(r.status)).slice(0,20).map(r=>({...publicHandover(r),endReason:r.end_reason||'',endedAt:r.ended_at||''}))};
}
export async function handoverDetail({workspace,handoverId}:any){
 const row=await entity('LiveHandover').get(String(handoverId)).catch(()=>null);
 if(!row||row.workspace_id!==workspace.id)fail(404,'Conversation not found.');
 const messages=await entity('Message').filter({workspace_id:workspace.id,conversation_id:row.conversation_id},'created_date',300);
 const lead=(await entity('CallbackRequest').filter({workspace_id:workspace.id,conversation_id:row.conversation_id},'-created_date',1))[0]||(await entity('LeadRequest').filter({workspace_id:workspace.id,conversation_id:row.conversation_id},'-created_date',1))[0]||null;
 const conversation=await entity('Conversation').get(row.conversation_id).catch(()=>null);
 return {handover:{...publicHandover(row),acceptedBy:row.accepted_by||'',pageUrl:row.page_url||'',endReason:row.end_reason||'',alerts:(row.alerts||[]).map((a:any)=>({channel:a.channel,ok:a.ok}))},
  transcript:messages.map((m:any)=>({id:m.id,role:m.role,content:m.content,author:m.live_author||'',notice:m.live_notice===true,created_date:m.created_date})),
  lead:lead?{id:lead.id,name:lead.name||'',email:lead.email||'',phone:lead.phone||'',details:lead.details||'',status:lead.status||'',service:lead.service_label||''}:null,
  page:row.page_url||conversation?.page_url||conversation?.host_origin||''};
}
