// How appointment requests are handled: the customer's choice in the Command Centre (Calendar settings), one per
// workspace. The rules that read it are in callback-schema.ts (appointmentHandling); this module changes it.
//  - Choosing "Book into our Outlook diary" needs the published diary to be connected and a test read to succeed.
//  - Choosing "Enquiry form only" is always allowed.
//  - Every change is written to the staff audit log (who, when, before, after).
//  - fallBackToEnquiryForm is the one hook for a diary that stops working: when its sign-in cannot be refreshed the
//    visitor experience falls back to the enquiry form until someone tests the diary again by choosing it.
import {entity} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {appointmentHandling,APPOINTMENT_HANDLING} from './callback-schema.ts';
import {recordStaffAudit} from './staff-audit.ts';

const REASON_MAX=300;
const reasonText=(value:any)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,REASON_MAX);
const DIARIES=['internal','outlook','google-calendar'];
export const diaryName=(provider:any)=>provider==='google-calendar'?'Google Calendar':provider==='internal'?'Engage calendar':'Outlook';

// What the Command Centre and the Detent staff console show: the choice, what visitors get now, and why.
export function handlingStatus(workspace:any,published:any){
 const config=published?.config||null;
 const chosen=APPOINTMENT_HANDLING.includes(workspace?.appointment_handling)?workspace.appointment_handling:'';
 const effective=appointmentHandling(workspace,config);
 const diary=!!config&&DIARIES.includes(config.provider)&&Number(published?.version)>0;
 const unavailable=chosen==='diary'&&workspace?.diary_unavailable_at?{at:String(workspace.diary_unavailable_at),reason:String(workspace.diary_unavailable_reason||'')}:null;
 return {chosen,effective,provider:diary?config.provider:'',diary:diary?diaryName(config.provider):'',
  changed_at:String(workspace?.appointment_handling_changed_at||''),changed_by:String(workspace?.appointment_handling_changed_by||''),unavailable,
  diaryReason:diary?'':'Connect your Outlook diary in the calendar settings below and publish them first. Engage then checks it can read the diary before this can be chosen.'};
}

// Sets the choice. A diary choice first reads the published diary's busy times (the test read); if that fails nothing
// changes and the caller gets a plain reason. A successful diary choice also clears an earlier fallback.
export async function setAppointmentHandling(service:any,{workspace,published,value,actor,testRead}:{workspace:any,published:any,value:any,actor:string,testRead:(config:any)=>Promise<any>}){
 if(!APPOINTMENT_HANDLING.includes(value))fail(400,'Choose how appointment requests are handled.');
 if(value==='diary'){
  const config=published?.config;
  if(!config||!DIARIES.includes(config.provider)||!(Number(published?.version)>0))fail(409,handlingStatus(workspace,published).diaryReason);
  try{await testRead({...config,host_workspace_id:workspace.id});}
  catch{fail(409,'Engage could not read your '+diaryName(config.provider)+' diary, so visitors still get the enquiry form. Reconnect the diary in the calendar settings below, then try again.');}
 }
 const before=handlingStatus(workspace,published);
 const patch={appointment_handling:value,appointment_handling_changed_at:new Date().toISOString(),appointment_handling_changed_by:String(actor||''),diary_unavailable_at:'',diary_unavailable_reason:''};
 const updated=await entity('Workspace').update(workspace.id,patch);
 const after={...workspace,...(updated||{}),...patch};
 await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'appointment_handling.set',before:{chosen:before.chosen,effective:before.effective},after:{chosen:value,effective:appointmentHandling(after,published?.config)}});
 return handlingStatus(after,published);
}

// The fallback hook. Called when a connected diary's sign-in cannot be refreshed. Marks the diary unavailable once, so
// visitors get the enquiry form (no times) until the customer tests it again. Never throws: the caller's own error wins.
export async function fallBackToEnquiryForm(workspaceId:string,reason:any){
 try{
  if(!workspaceId)return;
  const ws=await entity('Workspace').get(workspaceId).catch(()=>null);
  if(!ws||ws.appointment_handling!=='diary'||ws.diary_unavailable_at)return;
  await entity('Workspace').update(workspaceId,{diary_unavailable_at:new Date().toISOString(),diary_unavailable_reason:reasonText(reason)});
  console.warn(JSON.stringify({event:'appointment_diary_fallback',workspaceId}));
 }catch{}
}
