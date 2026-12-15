import {offerSlots} from '../../shared/callback-service.ts';
import {callbackSnapshot} from '../../shared/callback-config.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {entity,atomic} from '../../runtime/store.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {confirmInternalAppointment,appointmentTime} from '../../shared/internal-calendar.ts';
import {blockedTimes,overlaps} from '../../shared/callback-calendar.ts';
import {sendAppointmentConfirmation} from '../../shared/appointment-mail.ts';
import {typeDuration} from '../../shared/callback-schema.ts';
import {moveBooking,moveTimes,teamMember,moveSwitchOn,setMoveSwitch,MOVE_SWITCHED_OFF} from '../../shared/booking-move.ts';
// The kind of appointment a request is for: its chosen type, else its service when that says more than the default.
const pendingType=(r:any)=>String(r.appointment_type||(r.service_label&&r.service_label!=='specialist callback'?r.service_label:'')||'Appointment').slice(0,80);
export default async function(req:Request){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)fail(401,'Sign in to manage the calendar.');
 const body=await req.json(),auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)fail(auth.status,auth.error);const workspace=auth.workspace;
 if(body.action==='list'){
  const from=new Date(body.from),to=new Date(body.to);if(!Number.isFinite(+from)||!Number.isFinite(+to)||+to<=+from||+to-+from>32*86400000)fail(400,'Choose up to 31 days.');
  const rows=await entity('CallbackRequest').filter({workspace_id:workspace.id,start:{$gte:from.toISOString(),$lt:to.toISOString()}},'start',1000);
  // Spec v3.2 E1: cancelled bookings are drawn faded, so the list includes them; the service label comes from the booking or its lead.
  const leadIds=[...new Set(rows.filter(r=>r.lead_id&&!r.service_label).map(r=>r.lead_id))].slice(0,500),leads=leadIds.length?await entity('LeadRequest').filter({workspace_id:workspace.id,id:{$in:leadIds}},undefined,leadIds.length):[];
  const serviceOf=(r:any)=>String(r.service_label||leads.find((l:any)=>l.id===r.lead_id)?.service_label||(r.appointment_kind==='appointment'?'Appointment':'Callback')).slice(0,80);
  const pending=await entity('LeadRequest').filter({workspace_id:workspace.id,appointment_request:true,callback_state:'requested'},'-created_date',100);
  const connections=await entity('OAuthConnection').filter({account_id:user.id},undefined,20);
  const config=await callbackSnapshot(workspace.id);
  let availability;try{availability=await offerSlots(config,{from:from.toISOString(),to:to.toISOString()});}catch{availability={slots:[],reason:'Callback availability could not be checked. Refresh to retry.'};}
  const blocks=(await blockedTimes(workspace.id)).filter(b=>b.start<to.toISOString()&&b.end>from.toISOString());
  return Response.json({moveEnabled:moveSwitchOn(workspace),moveChanged:workspace.booking_move_changed||null,hours:config.hours,blocks,availability:{...availability,provider:config.provider,version:config.version},timezone:config.timezone||'Europe/London',displayTimezone:workspace.display_timezone||config.timezone||'Europe/London',items:rows.map(r=>({id:r.id,service:serviceOf(r),reservation:r.reservation_state||'',start:r.start,end:r.end,name:r.name,email:r.email,phone:r.phone,timezone:r.timezone,provider:r.provider,status:r.status,kind:r.appointment_kind||'callback',emailState:r.confirmation_email_state||'',emailRetryAt:r.confirmation_email_until||'',source:r.source,movedFrom:r.moved_at?r.previous_start||'':'',moveEmail:r.moved_at?(r.move_notice?.state==='sent'?r.move_notice.visitor||'':r.move_notice?.state||''):''})),pending:pending.map(r=>({id:r.id,name:r.name,email:r.email,phone:r.phone,details:r.details,type:pendingType(r),requested:String(r.preferred_time||'').slice(0,150),duration:typeDuration(config,pendingType(r))})),connections:['outlook','google-calendar'].map(provider=>({provider,connected:connections.some(c=>c.provider===provider),configured:provider==='outlook'?!!process.env.MICROSOFT_CLIENT_ID&&!!process.env.MICROSOFT_CLIENT_SECRET:!!process.env.GOOGLE_CLIENT_ID&&!!process.env.GOOGLE_CLIENT_SECRET}))});
 }
 if(body.action==='block')return Response.json(await atomic('callback-create',async()=>{
  const config=await callbackSnapshot(workspace.id),timezone=config.timezone||'Europe/London';
  if(body.allDay===true&&(!String(body.localStart||'').endsWith('T00:00')||!String(body.localEnd||'').endsWith('T00:00')))fail(400,'All-day blocks must start and end at midnight.');
  const start=appointmentTime(String(body.localStart||''),timezone),end=appointmentTime(String(body.localEnd||''),timezone);
  if(end<=start||Date.parse(end)-Date.parse(start)>366*86400000)fail(400,'Choose an end after the start, within one year.');
  if(Date.parse(end)<=Date.now())fail(400,'Choose an unavailable period that has not ended.');
  const reservations=await entity('CallbackRequest').filter({workspace_id:workspace.id,reservation_state:{$in:['processing','unknown','reserved','cancelling']}},undefined,10000);
  if(reservations.length===10000)fail(409,'Calendar capacity requires review.');
  if(reservations.some(r=>overlaps({start,end},{start:r.start,end:r.reserved_end})))fail(409,'This period includes an existing booking. Move or cancel that booking first.');
  const blocks=await blockedTimes(workspace.id);if(blocks.some(b=>b.start===start&&b.end===end))return {saved:true};
  if(blocks.length>=2000)fail(400,'Review existing unavailable periods before adding more.');
  await entity('CalendarException').create({workspace_id:workspace.id,scope:'callback',active:true,kind:'unavailable',start_utc:start,end_utc:end,all_day:body.allDay===true,note:String(body.note||'').trim().slice(0,150),created_by_actor:user.id});return {saved:true};
 }));
 if(body.action==='unblock')return Response.json(await atomic('callback-create',async()=>{const block=await entity('CalendarException').get(String(body.blockId||'')).catch(()=>null);if(!block||block.workspace_id!==workspace.id||block.scope!=='callback')fail(403,'Unavailable period not found.');await entity('CalendarException').update(block.id,{active:false});return {saved:true};}));
 // A booking the connected calendar did not take comes back with staff_message: shown to staff, never stored.
 if(body.action==='confirm'){const {staff_message,...booking}=await confirmInternalAppointment(workspace,body,user.id);return Response.json({booking,...(staff_message?{message:staff_message}:{})});}
 // Move a booking to another free time (shared/booking-move.ts): from Calendar and from the lead. Only the business's own
 // owner or admins may move its bookings; Detent staff who are not on the workspace are refused.
 if(body.action==='moveTimes'||body.action==='move'){
  if(!teamMember(workspace,user))fail(403,'Only the business\'s own team can move its bookings.');
  // The Move booking switch (booking-move.ts): off refuses both before anything is read or changed.
  if(!moveSwitchOn(workspace))fail(403,MOVE_SWITCHED_OFF);
  if(body.action==='moveTimes')return Response.json(await moveTimes(workspace,body));
  const moved=await moveBooking(workspace,body,String(user.email||user.id));
  return Response.json({booking:moved.row,message:moved.message,...(moved.duplicate?{duplicate:true}:{}),...(moved.unchanged?{unchanged:true}:{})});
 }
 // The Move booking switch, "Let your team move bookings" (Calendar, Moving bookings): the business's owner or admins only.
 if(body.action==='setMoveSwitch')return Response.json(await setMoveSwitch(client.asServiceRole,workspace,user,body.on));
 const row=await entity('CallbackRequest').get(String(body.bookingId||'')).catch(()=>null);if(!row||row.workspace_id!==workspace.id)fail(403,'Booking unavailable.');
 if(body.action==='retryEmail')return Response.json({booking:await sendAppointmentConfirmation(row.id)});
 if(body.action==='cancel'){
  if(row.provider!=='internal')fail(400,'Cancel this third-party booking in Leads.');
  if(row.status==='Cancelled')fail(409,'This booking is already cancelled.');
  await atomic('callback-create',async()=>{await entity('CallbackRequest').update(row.id,{status:'Cancelled',reservation_state:'none',internal_reserved:false});await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,actor_id:user.id,action:'Appointment cancelled'});if(row.lead_id)await entity('LeadRequest').update(row.lead_id,{callback_state:'cancelled'});});
  // v0.7 handover L5: a short cancellation update to the confirmed handover addresses (background, once).
  void import('../../shared/handover.ts').then(m=>m.queueCancellationNotice({workspaceId:workspace.id,id:row.id,by:'shop'})).catch(()=>null);return Response.json({saved:true});
 }
 fail(400,'Unknown calendar action.');
}catch(error){const status=error instanceof HttpError?error.status:500;return Response.json({error:status<500?(error as Error).message:'The calendar could not be updated. Please retry.'},{status});}}
