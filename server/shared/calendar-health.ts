// v0.7 booking reliability (H2). Whether a business's connected diary (Microsoft 365 Outlook or Google Calendar) can
// still be read and written, kept on the workspace as calendar_health so every view reads it from the record it has:
//  - the website assistant: while the diary needs reconnecting, appointments fall back to the enquiry form and the
//    callback form offers no times (the team arranges a time), so a visitor never meets a broken booking;
//  - the Command Centre (Calendar and Leads) shows a banner with a Reconnect button;
//  - the business's owner and admins are emailed when it starts, and again once a day while it lasts;
//  - Detent staff see it on the customer's care page and in the Customers list, and the staff alert addresses are
//    emailed when it starts.
// It is set when a token refresh is refused for good (runtime/oauth.ts marks the connection), seen either on a visitor's
// request or by the booking maintenance schedule (runtime/booking-maintenance.ts), which also checks each connected diary
// at most once an hour so a broken connection is found before a visitor meets it. A new connection, or a successful
// check, clears it. Nothing here writes personal data or provider responses to a log.
import {entity,atomic,dbContext} from '../runtime/store.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {callbackSnapshot} from './callback-config.ts';
import {calendarClient} from './callback-calendar.ts';

export const RENOTIFY_MS=24*3600_000;
export const PROBE_MS=60*60_000;
export const PROVIDER_NAMES:Record<string,string>={outlook:'Microsoft 365 Outlook diary','google-calendar':'Google Calendar'};
const CONNECTED=['outlook','google-calendar'];
const nowIso=()=>new Date().toISOString();
const clean=(value:any,max=120)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);

export function calendarNeedsReconnect(workspace:any){return workspace?.calendar_health?.state==='reconnect_needed';}
// The plain words the Command Centre, the staff console and the emails use.
export function reconnectMessage(provider:string){
 const name=PROVIDER_NAMES[provider]||'connected diary';
 return 'Your '+name+' needs reconnecting. Until it is reconnected, the website assistant cannot book appointments or callbacks into it: visitors are offered the enquiry form instead and the team arranges a time with them.';
}
export function calendarHealthView(workspace:any){
 const h=workspace?.calendar_health||{};
 if(h.state!=='reconnect_needed')return {state:'ok',provider:h.provider||'',checked_at:h.checked_at||''};
 return {state:'reconnect_needed',provider:h.provider||'',since:h.since||'',notified_at:h.notified_at||'',checked_at:h.checked_at||'',message:reconnectMessage(h.provider||'')};
}

const recipientsFor=(workspace:any)=>[...new Set([workspace?.owner_email,...(Array.isArray(workspace?.admin_emails)?workspace.admin_emails:[])].map(v=>String(v||'').trim().toLowerCase()).filter(v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)))];
function reconnectEmail(workspace:any,provider:string,to:string){
 const business=clean(workspace?.business_name||'your business'),name=PROVIDER_NAMES[provider]||'connected diary';
 const link=(process.env.PUBLIC_ORIGIN||'')+'/portal?workspace='+encodeURIComponent(workspace.id)+'&section=calendar';
 const body=['Hello,','',
  'The website assistant for '+business+' can no longer reach your '+name+'. Microsoft or Google stopped accepting the saved connection, which usually happens after a password change or when an administrator removes access.','',
  'What this means now: the assistant is not booking appointments or callbacks into your diary. Visitors who want to book are offered the enquiry form instead, and their requests appear in Leads for your team to arrange a time. Nothing already booked has been changed.','',
  'To fix it, sign in to the Command Centre, open Calendar, then Calendar connections, and choose Reconnect. Sign in with the same Microsoft or Google account as before.','',
  'Open the Command Centre: '+link,'',
  'We will remind you once a day until the diary is reconnected.','','Detent Engage'].join('\n');
 return {to,subject:'Action needed: reconnect your diary for '+business,body,log:{workspace_id:workspace.id,template:'calendar_reconnect',category:'alert',related_id:workspace.id}};
}
async function staffAlert(subject:string,lines:string[],relatedId:string,send:any){
 try{
  const {readCareSettings}=await import('./customer-care-settings.ts');
  const settings=await readCareSettings({entities:{PilotSettings:entity('PilotSettings')}});
  for(const to of settings.alert_emails||[])await send({to,subject:(process.env.PUBLIC_ORIGIN?.includes('engage-dev')?'[Dev] ':'')+subject,body:lines.join('\n\n'),log:{template:'staff_alert',category:'staff_alert',related_id:relatedId}}).catch(()=>{});
 }catch{/* staff alerts never block the customer's own notice */}
}

// Marks the workspace's diary as needing reconnection and emails the owner and admins (and Detent staff the first time).
// Idempotent and safe to call from a visitor's request: at most one email per day while it lasts. Never throws.
export async function flagCalendarReconnect(workspaceId:string,{provider='outlook',reason='',send=sendEmail}:{provider?:string,reason?:string,send?:(m:any)=>Promise<any>}={}){
 try{
  const result=await dbContext.exit(()=>atomic('calendar-health:'+workspaceId,async()=>{
   const workspace=await entity('Workspace').get(workspaceId).catch(()=>null);if(!workspace)return null;
   const current=workspace.calendar_health||{},first=current.state!=='reconnect_needed';
   const due=first||!(Date.parse(current.notified_at||'')>Date.now()-RENOTIFY_MS);
   const next={...current,state:'reconnect_needed',provider:clean(provider,40),reason:clean(reason,40),since:first?nowIso():current.since||nowIso(),checked_at:nowIso(),...(due?{notified_at:nowIso()}:{})};
   const updated=await entity('Workspace').update(workspaceId,{calendar_health:next});
   return {workspace:updated,first,due};
  }));
  if(!result)return null;
  console.warn(JSON.stringify({event:'calendar_reconnect_needed',workspaceId,provider,first:result.first}));
  if(result.due){
   for(const to of recipientsFor(result.workspace))await send(reconnectEmail(result.workspace,provider,to)).catch(()=>{});
   if(result.first)await staffAlert(clean(result.workspace.business_name||workspaceId,80)+': diary needs reconnecting',[
    'The '+(PROVIDER_NAMES[provider]||'connected diary')+' for '+clean(result.workspace.business_name||workspaceId,80)+' stopped accepting its saved connection.',
    'Booking into the diary is paused: visitors are offered the enquiry form and the team arranges times. The customer has been emailed and sees a Reconnect banner in the Command Centre.'],workspaceId,send);
  }
  return calendarHealthView(result.workspace);
 }catch{return null;}
}
// Clears the mark once the diary works again. Never throws.
export async function clearCalendarHealth(workspaceId:string){
 try{
  const cleared=await dbContext.exit(()=>atomic('calendar-health:'+workspaceId,async()=>{
   const workspace=await entity('Workspace').get(workspaceId).catch(()=>null);if(!workspace)return false;
   const was=workspace.calendar_health?.state==='reconnect_needed';
   await entity('Workspace').update(workspaceId,{calendar_health:{state:'ok',provider:workspace.calendar_health?.provider||'',checked_at:nowIso(),...(was?{cleared_at:nowIso()}:{})}});
   return was;
  }));
  if(cleared)console.info(JSON.stringify({event:'calendar_reconnected',workspaceId}));
  return cleared;
 }catch{return false;}
}

// Checks one workspace's published diary. With probe:false it only reads the stored connection (no provider call).
// Returns the view. Used by the maintenance schedule and when staff open the Calendar page.
export async function checkCalendarHealth(workspace:any,{probe=true,now=Date.now(),send=sendEmail}:{probe?:boolean,now?:number,send?:(m:any)=>Promise<any>}={}){
 const config=await callbackSnapshot(workspace.id).catch(()=>null);
 if(!config||!CONNECTED.includes(config.provider)||!config.host_account_id){
  if(calendarNeedsReconnect(workspace))await clearCalendarHealth(workspace.id);
  return {state:'ok',provider:config?.provider||''};
 }
 const connection=(await entity('OAuthConnection').filter({account_id:config.host_account_id,provider:config.provider},undefined,1).catch(()=>[]))[0];
 if(!connection||connection.needs_reconnect===true)return (await flagCalendarReconnect(workspace.id,{provider:config.provider,reason:connection?String(connection.reconnect_reason||'refresh_refused'):'not_connected',send}))||{state:'reconnect_needed',provider:config.provider};
 const flagged=calendarNeedsReconnect(workspace);
 if(!probe||(!flagged&&Date.parse(workspace.calendar_health?.checked_at||'')>now-PROBE_MS))return calendarHealthView(workspace);
 try{
  const client=await calendarClient(config,{probe:true});
  await client.busy(new Date(now).toISOString(),new Date(now+3600_000).toISOString());
  if(flagged)await clearCalendarHealth(workspace.id);
  else await dbContext.exit(()=>entity('Workspace').update(workspace.id,{calendar_health:{...(workspace.calendar_health||{}),state:'ok',provider:config.provider,checked_at:nowIso()}})).catch(()=>{});
  return {state:'ok',provider:config.provider};
 }catch(error:any){
  if(error?.calendarReconnect)return (await flagCalendarReconnect(workspace.id,{provider:config.provider,reason:'refresh_refused',send}))||{state:'reconnect_needed',provider:config.provider};
  // A passing outage (Microsoft or Google unavailable, a timeout) is not a reconnection: the next check tries again.
  console.warn(JSON.stringify({event:'calendar_check_failed',workspaceId:workspace.id,provider:config.provider,status:Number(error?.providerStatus)||0}));
  return calendarHealthView(workspace);
 }
}
