// v0.7 limits: usage alerts in place of hard stops. A customer's visitor message allowance (a day), its per-minute
// threshold and its long-conversation threshold (shared/chat-admission.ts) never stop a visitor. Crossing one records a
// UsageAlert (the same table as the plan allowance alerts in shared/billing.ts, with its own kinds), which shows as a
// notice in the customer's Command Centre and a flag in the Detent staff console. The daily allowance also emails the
// workspace owner at 80% and at 100%.
// RC2.1: a visitor message is typed or spoken. Each spoken visitor turn in a Live voice call counts as one message
// (runtime/live-voice.ts), so a voice-heavy day is not under-counted. Call minutes are not part of this count; they
// have the plan's monthly voice minute alerts (shared/billing.ts).
//
// Kinds (cycle is the UTC day, YYYY-MM-DD, the same day the daily counter uses):
//  daily_messages       threshold 80 or 100 (% of the daily allowance), emailed once each a day
//  message_rate         threshold = the per-minute number crossed, once a day
//  conversation_length  threshold = the long-conversation number crossed, once a day (the conversation is flagged too)
//  visitor_abuse        threshold = the per-visitor limit, once a day: the abuse limit stopped a visitor's messages
import {admissionLimits,dailyUsage} from './chat-admission.ts';

export const MESSAGE_ALERT_KINDS=['daily_messages','message_rate','conversation_length','visitor_abuse'] as const;
// Shown in the staff console's Usage alerts today panel (message alerts per customer, plus the platform voice cap).
export const STAFF_FLAG_KINDS=[...MESSAGE_ALERT_KINDS,'voice_calls','voice_platform_alert','voice_platform_capacity','typed_connections'] as const;
export const utcDay=(now:Date=new Date())=>now.toISOString().slice(0,10);
const listOf=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
// Alerts already recorded by this process, so a busy day costs one database read per alert, not one per message.
const seen=new Set<string>(),pending=new Set<string>();
export const forgetSeenAlerts=()=>{seen.clear();pending.clear();};

export function dailyThreshold(used:number,allowance:number){
 if(!(allowance>0))return 0;
 const percent=used/allowance*100;
 return percent>=100?100:percent>=80?80:0;
}

// Records one alert once per customer, day, kind and threshold. Returns the new row, or null when it already existed.
export async function raiseAlert(service:any,workspace:any,{kind,threshold,now=new Date(),lock=(_key:string,work:any)=>work(),detail={}}:{kind:string,threshold:number,now?:Date,lock?:any,detail?:any}){
 const cycle=utcDay(now),key=workspace.id+'\n'+cycle+'\n'+kind+'\n'+threshold;
 // One attempt at a time per process: when a busy customer crosses a threshold, every turn in flight reaches here at
 // once. Without this they all queued on the alert lock, each holding a database connection, and replies stalled
 // (measured on SQL Server, 4 processes, 400 visitors at once: p95 9 to 12 s). Others return null (already handled).
 if(seen.has(key)||pending.has(key))return null;
 pending.add(key);
 try{
  const row=await lock('usage-alert:'+workspace.id+':'+cycle,async()=>{
   const previous=listOf(await service.entities.UsageAlert.filter({workspace_id:workspace.id,cycle,kind,threshold},'id',1));
   if(previous.length)return null;
   return service.entities.UsageAlert.create({workspace_id:workspace.id,cycle,kind,threshold,status:kind==='daily_messages'?'sending':'recorded',...detail});
  });
  seen.add(key);
  return row;
 }finally{pending.delete(key);}
}

const isDev=()=>String(process.env.PUBLIC_ORIGIN||'').includes('engage-dev');
export function dailyAlertEmail(workspace:any,{threshold,used,allowance}:{threshold:number,used:number,allowance:number}){
 const name=String(workspace.business_name||'Your business');
 return {subject:(isDev()?'[Dev] ':'')+'Engage usage: '+threshold+'% of today’s visitor message allowance',
  body:name+': your website assistant has handled '+used.toLocaleString('en-GB')+' visitor messages today, '+threshold+'% of the '+allowance.toLocaleString('en-GB')+' a day in your plan.\n\n'
   +'Visitor messages include typed messages and spoken turns in voice calls: each thing a visitor says in a call counts as one message, however long the call. Voice minutes are counted separately against your plan’s monthly allowance.\n\n'
   +'This is an alert only. Your assistant keeps answering every visitor. Open your Engage Command Centre to see today’s usage, or contact Detent if you expect this level of use to continue.\n\n'
   +'Days run from midnight to midnight UTC.'};
}

// Called after a visitor message is admitted (never blocks the reply: the caller does not await it).
// usage comes from counterAdmission; conversationLength is the conversation's message count after this message.
export async function recordUsageAlerts({service,workspace,usage,conversation=null,conversationLength=0,send,lock,now=new Date()}:any){
 const raised:string[]=[];
 const limits=admissionLimits(workspace);
 const threshold=dailyThreshold(Number(usage?.day)||0,Number(usage?.allowance)||limits.day);
 if(threshold){
  const alert=await raiseAlert(service,workspace,{kind:'daily_messages',threshold,now,lock,detail:{used:Number(usage.day)||0,allowance:Number(usage.allowance)||limits.day}});
  if(alert){
   raised.push('daily_messages:'+threshold);
   const owner=String(workspace.owner_email||'');
   const mailer=send||service.integrations?.Core?.SendEmail;
   if(owner&&!owner.endsWith('.invalid')&&typeof mailer==='function'){
    try{await mailer({log:{workspace_id:workspace.id,template:'message_allowance_alert',category:'alert',related_id:alert.id},to:owner,...dailyAlertEmail(workspace,{threshold,used:Number(usage.day)||0,allowance:Number(usage.allowance)||limits.day})});
     await service.entities.UsageAlert.update(alert.id,{status:'sent',sent_at:now.toISOString()});}
    catch{await service.entities.UsageAlert.update(alert.id,{status:'failed',error:'Email delivery failed or is unconfirmed.'}).catch(()=>{});}
   }else await service.entities.UsageAlert.update(alert.id,{status:'recorded'}).catch(()=>{});
  }
 }
 if(usage?.minuteOver&&await raiseAlert(service,workspace,{kind:'message_rate',threshold:Number(usage.minuteLimit)||limits.minute,now,lock}))raised.push('message_rate');
 if(conversation&&conversationLength>=limits.conversation){
  if(!conversation.length_alert_at)await service.entities.Conversation.update(conversation.id,{length_alert_at:now.toISOString()}).catch(()=>{});
  if(await raiseAlert(service,workspace,{kind:'conversation_length',threshold:limits.conversation,now,lock,detail:{conversation_id:conversation.id}}))raised.push('conversation_length');
 }
 return raised;
}

// Today's figures for the Command Centre and the staff console. counter reads the shared daily counter.
export async function messageUsage(service:any,workspace:any,{value,now=new Date()}:{value?:(scope:string,key:string,o:{windowMs:number})=>Promise<number>,now?:Date}={}){
 const limits=admissionLimits(workspace),day=utcDay(now);
 const used=value?await dailyUsage(value,workspace.id):0;
 const alerts=listOf(await service.entities.UsageAlert.filter({workspace_id:workspace.id,cycle:day},'-created_date',50).catch(()=>[]))
  .filter((row:any)=>(MESSAGE_ALERT_KINDS as readonly string[]).includes(row.kind))
  .map((row:any)=>({kind:row.kind,threshold:row.threshold,status:row.status,created_date:row.created_date,conversation_id:row.conversation_id||''}));
 return {day,used,allowance:limits.day,percent:limits.day>0?Math.round(used/limits.day*1000)/10:0,minuteThreshold:limits.minute,conversationThreshold:limits.conversation,
  visitorLimit:limits.visitor,alerts,notice:usageNotice({used,allowance:limits.day,alerts})};
}

// One plain sentence for the customer, or '' when there is nothing to say.
// "Visitor messages" are typed messages and spoken turns in voice calls (see the note at the top of this file).
export function usageNotice({used,allowance,alerts}:{used:number,allowance:number,alerts:any[]}){
 const kinds=new Set(alerts.map(row=>row.kind));
 const parts:string[]=[];
 if(allowance>0&&used>=allowance)parts.push('Your assistant has handled '+used.toLocaleString('en-GB')+' visitor messages today, more than the '+allowance.toLocaleString('en-GB')+' a day in your plan. It keeps answering every visitor; Detent will be in touch if this continues.');
 else if(allowance>0&&used>=allowance*0.8)parts.push('Your assistant has handled '+used.toLocaleString('en-GB')+' of the '+allowance.toLocaleString('en-GB')+' visitor messages a day in your plan. It keeps answering every visitor.');
 if(kinds.has('message_rate'))parts.push('Your website had a busy minute today, with more messages than usual arriving at once. Every visitor was still answered.');
 if(kinds.has('conversation_length'))parts.push('At least one conversation today was unusually long. You can review it in Conversations.');
 if(kinds.has('visitor_abuse'))parts.push('Messages arriving faster than a person can type were slowed down for one visitor today. Genuine visitors are not affected.');
 return parts.join(' ');
}

// Every customer with a message alert today, for the staff console.
export async function messageAlertFlags(service:any,{now=new Date(),limit=500}:any={}){
 const rows=listOf(await service.entities.UsageAlert.filter({cycle:utcDay(now),kind:{$in:[...STAFF_FLAG_KINDS]}},'-created_date',limit).catch(()=>[]));
 const byWorkspace=new Map<string,any>();
 for(const row of rows){const item=byWorkspace.get(row.workspace_id)||{workspace_id:row.workspace_id,kinds:[] as string[],daily:0};
  if(!item.kinds.includes(row.kind))item.kinds.push(row.kind);
  if(row.kind==='daily_messages')item.daily=Math.max(item.daily,Number(row.threshold)||0);
  byWorkspace.set(row.workspace_id,item);}
 return [...byWorkspace.values()];
}

// v0.7 limits: the whole platform's voice lines are full (LIVE_VOICE_MAX_SESSIONS). The visitor is offered typed chat;
// staff need to know so they can raise the limit. Each time: one structured log line. Once a UTC day: a UsageAlert on
// the 'platform' scope (shown under Usage alerts today) and one email to every platform owner (staff accounts whose
// staff_role is not 'administrator'). Never awaited by the caller, so a visitor's refusal is not slowed.
export const PLATFORM_SCOPE='platform';
export async function platformVoiceFull({service,limit,open,send,now=new Date()}:{service:any,limit:number,open:number,send?:any,now?:Date}){
 console.warn(JSON.stringify({event:'voice_platform_capacity_full',limit,open,at:now.toISOString()}));
 const alert=await raiseAlert(service,{id:PLATFORM_SCOPE},{kind:'voice_platform_capacity',threshold:limit,now,detail:{open}});
 if(!alert)return false;
 const owners=listOf(await Promise.resolve(service.entities.AuthAccount?.filter?.({role:'admin'},undefined,200)).catch(()=>[]))
  .filter((account:any)=>account.staff_role!=='administrator'&&!account.disabled&&account.email&&!String(account.email).endsWith('.invalid')).map((account:any)=>String(account.email));
 const mailer=send||service.integrations?.Core?.SendEmail;
 let sent=0;
 for(const to of [...new Set(owners)]){
  try{await mailer?.({log:{workspace_id:PLATFORM_SCOPE,template:'voice_platform_capacity',category:'alert',related_id:alert.id},to,
   subject:(isDev()?'[Dev] ':'')+'Engage: every platform voice line was in use',
   body:'All '+limit.toLocaleString('en-GB')+' voice lines on the platform were in use at '+now.toISOString().slice(11,16)+' UTC today, so a visitor was offered typed chat instead of voice.\n\n'
    +'If this happens again, raise LIVE_VOICE_MAX_SESSIONS on the server (up to ENGAGE_VOICE_PLATFORM_CEILING) after checking the OpenAI account’s Realtime limits. This email is sent at most once a day.'});sent++;}
  catch{/* recorded on the alert below */}
 }
 await service.entities.UsageAlert.update(alert.id,{status:sent?'sent':'recorded',sent_at:sent?now.toISOString():undefined}).catch(()=>{});
 return true;
}

// v0.7 limits: early warnings for voice capacity, never refusals. A customer reaching its voice alert (default 800
// simultaneous calls, 80% of the 1,000 it is designed for) and the platform reaching 70% of its measured capacity are
// each logged and recorded once a UTC day, and show under Usage alerts today in the staff console.
export async function voiceCapacityAlerts({service,workspace,admission,now=new Date()}:{service:any,workspace:any,admission:any,now?:Date}){
 const raised:string[]=[];
 if(admission?.alerts?.customer){
  // Logged once, when the day's alert is recorded (not on every call past the threshold).
  if(await raiseAlert(service,workspace,{kind:'voice_calls',threshold:admission.tenantAlert,now,detail:{open:admission.tenantOpen+1}})){raised.push('voice_calls');
   console.warn(JSON.stringify({event:'voice_customer_alert',workspace_id:workspace.id,open:admission.tenantOpen+1,alert:admission.tenantAlert,at:now.toISOString()}));}
 }
 if(admission?.alerts?.platform){
  if(await raiseAlert(service,{id:PLATFORM_SCOPE},{kind:'voice_platform_alert',threshold:admission.platformAlert,now,detail:{open:admission.open+1,limit:admission.platform}})){raised.push('voice_platform_alert');
   console.warn(JSON.stringify({event:'voice_platform_alert',open:admission.open+1,alert:admission.platformAlert,limit:admission.platform,at:now.toISOString()}));}
 }
 return raised;
}
