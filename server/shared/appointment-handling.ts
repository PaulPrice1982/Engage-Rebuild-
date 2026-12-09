// How appointment requests are handled: the customer's choice in the Command Centre (Calendar), one per workspace. The
// rule that reads it is in callback-schema.ts (appointmentHandling); this module shows it and changes it.
//  - Choosing "Book into our Outlook diary" needs the published diary to be a connected Outlook (or Google) diary, and a
//    test read of its busy times to succeed. Engage's internal calendar can also be chosen (no outside sign-in to test).
//  - Choosing "Enquiry form only" is always allowed.
//  - Choosing "Send my booking link" (09/12/2026) needs a secure (https) booking page address, given with the choice or
//    already saved; the address and the button wording are kept with the choice. The three are one setting.
//  - Every change is kept on the workspace (who, when) and written to the staff audit log (before, after).
//  - A diary that later fails is not handled here: the booking reliability work (calendar-health.ts) marks the
//    workspace's calendar_health as reconnect_needed, emails the business and Detent staff, and appointmentHandling then
//    gives visitors the enquiry form until the diary is reconnected.
import {entity} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {appointmentHandling,chosenHandling,bookingLinkAllowed,bookingChoice,savedBookingLink,APPOINTMENT_HANDLING} from './callback-schema.ts';
import {bookingLinkUrl,bookingLinkLabel} from './booking-method.ts';
import {recordStaffAudit} from './staff-audit.ts';
import {calendarHealthView} from './calendar-health.ts';

const DIARIES=['internal','outlook','google-calendar'];
export const diaryName=(provider:any)=>provider==='google-calendar'?'Google Calendar':provider==='internal'?'Engage calendar':'Outlook';
export const LINK_NOT_READY='Enter your public booking page address in full, starting https://, then choose Save booking link. Addresses on your own network or an IP address cannot be used.';
export const DIARY_NOT_READY='Connect your Outlook diary under Calendar connections, choose it in the calendar settings below and publish them. Engage then checks it can read the diary before this can be chosen.';

// What the Command Centre and the Detent staff console show: the choice, what visitors get now, and why.
// meta: the live Enquiry setup settings, so an older "Send my booking link" saved there is shown as the choice it is.
export function handlingStatus(workspace:any,published:any,meta:any=null){
 const config=published?.config||null;
 const chosen=chosenHandling(workspace);
 const effective=appointmentHandling(workspace,config);
 const diary=!!config&&DIARIES.includes(config.provider)&&Number(published?.version)>0;
 const health=calendarHealthView(workspace);
 const unavailable=diary&&config.provider!=='internal'&&health.state==='reconnect_needed'?{at:String(health.since||''),message:String(health.message||'')}:null;
 const choice=bookingChoice(workspace,meta,config),link=savedBookingLink(workspace,meta);
 return {chosen,choice,effective,bookingLink:bookingLinkAllowed(workspace,config),link,linkReady:!!link.url,provider:diary?config.provider:'',diary:diary?diaryName(config.provider):'',
  changed_at:String(workspace?.appointment_handling?.changed_at||''),changed_by:String(workspace?.appointment_handling?.changed_by||''),unavailable,
  diaryReason:diary?'':DIARY_NOT_READY};
}

// Sets the choice. A diary choice first reads the published diary's busy times (the test read); if that fails nothing
// changes and the caller gets a plain reason.
export async function setAppointmentHandling(service:any,{workspace,published,value,actor,testRead,meta=null,link=null}:{workspace:any,published:any,value:any,actor:string,testRead:(config:any)=>Promise<any>,meta?:any,link?:any}){
 if(!APPOINTMENT_HANDLING.includes(value))fail(400,'Choose how appointment requests are handled.');
 // The booking link: the address given now, else the one already saved (with the choice, or by an older Enquiry setup).
 // An address that is given must be https; it is never changed into one that is.
 const current=savedBookingLink(workspace,meta);
 const givenUrl=String(link?.url??'').trim(),url=givenUrl?bookingLinkUrl(givenUrl):current.url;
 if(givenUrl&&!url)fail(400,LINK_NOT_READY);
 if(value==='link'&&!url)fail(400,LINK_NOT_READY);
 const label=link&&'label' in link?bookingLinkLabel(link.label):current.label;
 if(value==='diary'){
  const config=published?.config;
  if(!config||!DIARIES.includes(config.provider)||!(Number(published?.version)>0))fail(409,DIARY_NOT_READY);
  try{await testRead({...config,version:published.version,host_workspace_id:workspace.id,...(config.provider==='internal'?{host_account_id:'internal:'+workspace.id}:{})});}
  catch{fail(409,'Engage could not read your '+diaryName(config.provider)+' diary, so nothing has changed and visitors still get the enquiry form. Reconnect the diary under Calendar connections, then try again.');}
 }
 const before=handlingStatus(workspace,published,meta);
 const setting={schema:2,mode:value,...(url?{link_url:url,link_label:label}:{}),changed_at:new Date().toISOString(),changed_by:String(actor||'').slice(0,254)};
 const updated=await entity('Workspace').update(workspace.id,{appointment_handling:setting});
 const after={...workspace,...(updated||{}),appointment_handling:setting};
 const status=handlingStatus(after,published,meta);
 await recordStaffAudit(service,{workspaceId:workspace.id,actor:setting.changed_by,action:'appointment_handling.set',before:{chosen:before.chosen,choice:before.choice,effective:before.effective,link:before.link.url},after:{chosen:status.chosen,choice:status.choice,effective:status.effective,link:status.link.url}});
 return status;
}
