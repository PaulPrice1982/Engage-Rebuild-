// How appointment requests are handled: the customer's choice in the Command Centre (Calendar), one per workspace. The
// rule that reads it is in callback-schema.ts (appointmentHandling); this module shows it and changes it.
//  - Choosing "Book into our Outlook diary" needs the published diary to be a connected Outlook (or Google) diary, and a
//    test read of its busy times to succeed. Engage's internal calendar can also be chosen (no outside sign-in to test).
//  - Choosing "Enquiry form only" is always allowed.
//  - Every change is kept on the workspace (who, when) and written to the staff audit log (before, after).
//  - A diary that later fails is not handled here: the booking reliability work (calendar-health.ts) marks the
//    workspace's calendar_health as reconnect_needed, emails the business and Detent staff, and appointmentHandling then
//    gives visitors the enquiry form until the diary is reconnected.
import {entity} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {appointmentHandling,chosenHandling,bookingLinkAllowed,APPOINTMENT_HANDLING} from './callback-schema.ts';
import {recordStaffAudit} from './staff-audit.ts';
import {calendarHealthView} from './calendar-health.ts';

const DIARIES=['internal','outlook','google-calendar'];
export const diaryName=(provider:any)=>provider==='google-calendar'?'Google Calendar':provider==='internal'?'Engage calendar':'Outlook';
export const DIARY_NOT_READY='Connect your Outlook diary under Calendar connections, choose it in the calendar settings below and publish them. Engage then checks it can read the diary before this can be chosen.';

// What the Command Centre and the Detent staff console show: the choice, what visitors get now, and why.
export function handlingStatus(workspace:any,published:any){
 const config=published?.config||null;
 const chosen=chosenHandling(workspace);
 const effective=appointmentHandling(workspace,config);
 const diary=!!config&&DIARIES.includes(config.provider)&&Number(published?.version)>0;
 const health=calendarHealthView(workspace);
 const unavailable=diary&&config.provider!=='internal'&&health.state==='reconnect_needed'?{at:String(health.since||''),message:String(health.message||'')}:null;
 return {chosen,effective,bookingLink:bookingLinkAllowed(workspace,config),provider:diary?config.provider:'',diary:diary?diaryName(config.provider):'',
  changed_at:String(workspace?.appointment_handling?.changed_at||''),changed_by:String(workspace?.appointment_handling?.changed_by||''),unavailable,
  diaryReason:diary?'':DIARY_NOT_READY};
}

// Sets the choice. A diary choice first reads the published diary's busy times (the test read); if that fails nothing
// changes and the caller gets a plain reason.
export async function setAppointmentHandling(service:any,{workspace,published,value,actor,testRead}:{workspace:any,published:any,value:any,actor:string,testRead:(config:any)=>Promise<any>}){
 if(!APPOINTMENT_HANDLING.includes(value))fail(400,'Choose how appointment requests are handled.');
 if(value==='diary'){
  const config=published?.config;
  if(!config||!DIARIES.includes(config.provider)||!(Number(published?.version)>0))fail(409,DIARY_NOT_READY);
  try{await testRead({...config,version:published.version,host_workspace_id:workspace.id,...(config.provider==='internal'?{host_account_id:'internal:'+workspace.id}:{})});}
  catch{fail(409,'Engage could not read your '+diaryName(config.provider)+' diary, so nothing has changed and visitors still get the enquiry form. Reconnect the diary under Calendar connections, then try again.');}
 }
 const before=handlingStatus(workspace,published);
 const setting={mode:value,changed_at:new Date().toISOString(),changed_by:String(actor||'').slice(0,254)};
 const updated=await entity('Workspace').update(workspace.id,{appointment_handling:setting});
 const after={...workspace,...(updated||{}),appointment_handling:setting};
 const status=handlingStatus(after,published);
 await recordStaffAudit(service,{workspaceId:workspace.id,actor:setting.changed_by,action:'appointment_handling.set',before:{chosen:before.chosen,effective:before.effective},after:{chosen:status.chosen,effective:status.effective}});
 return status;
}
