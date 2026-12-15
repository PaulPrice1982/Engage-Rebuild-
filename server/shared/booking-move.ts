// Move a booked appointment to another free time, from the lead or from the booking on Calendar (customer Command
// Centre). Built on the live booking path: CallbackRequest rows, held in Engage's internal calendar or written to the
// host's connected Outlook or Google diary through callback-calendar.ts, the same path a visitor's booking and a staff
// confirmation use. The older Booking/manageCalendar path is switched off (LIVE_BOOKING_IMPLEMENTED in calendar.ts) and
// is not used here.
//
// Who may move a booking: an owner or admin of the booking's own workspace (authorizeWorkspace in the caller, then
// teamMember below). A workspace admin may move a booking held in a colleague's connected diary: the booking belongs to
// the business rather than to one person, the change is written with the same diary connection the booking was made
// with (so nobody gains access to the diary), and the diary owner is emailed so the change is never a surprise. Detent
// staff who are not on the workspace are refused: moving a customer's appointment is the business's decision, as with
// how appointment requests are handled.
//
// The Move booking switch (build six, 15/12/2026): the business can switch moving bookings off for its workspace
// ("Let your team move bookings", on Calendar under Moving bookings). It is on unless booking_move_enabled is false on
// the workspace, so every workspace, existing or new, starts with it on. Only the business's own owner or admins change
// it (setMoveSwitch); Detent staff see it but cannot change it, as with how appointment requests are handled. While it
// is off, moveTimes and moveBooking refuse with 403 MOVE_SWITCHED_OFF before anything is read or changed, and a move is
// checked again under the booking lock as it claims the new time, where the switch is also changed: a move that claimed
// its time before the switch went off finishes (or is undone) as normal, and one that had not is refused untouched. The
// switch never stops recovery: the booking maintenance sweep (settleInterruptedMoves) finishes or undoes an interrupted
// move and sends its emails whatever the switch says, so no booking is ever left half-moved.
//
// Rules: only a reserved, future booking moves (status Scheduled, Contacted or Needs follow-up: a booking the team has
// already spoken to, or flagged to check, still holds its time and can be moved); only to a time a visitor could book now
// (working hours, notice, horizon, unavailable time, other bookings and, for a connected diary, its busy times), with
// the booking's own length and buffer; a time taken in the meantime is refused with 409; the same request sent twice
// (a double click) changes nothing more and sends nothing more, and nothing reports success while a diary update is
// still in progress.
//
// Time zone: every time shown or sent (the times offered, the dialog, the emails, their subject and the chat line) is
// in the calendar's time zone (the rules below), with zoneLabel() wording ("UK time" for Europe/London). A booking can
// carry the visitor's own zone; the business's diary zone is the one everyone is told.
import {entity,atomic} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {calendarClient,candidateSlots,blockedTimes,overlaps,zoneLabel} from './callback-calendar.ts';
import {slotLabel,zoneParts} from './calendar.ts';
import {timeFormat} from './tenant-preferences.mjs';
import {activeHolds} from './callback-service.ts';
import {callbackSnapshot} from './callback-config.ts';
import {peopleFor,teamCalendarsActive} from './team-calendars.ts';
import {queueMoveNotice,moveNoticeRecipients} from './handover.ts';
import {recordStaffAudit} from './staff-audit.ts';

const DIARIES=['internal','outlook','google-calendar'];
const KEY=/^[a-zA-Z0-9-]{16,80}$/;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const MOVING_MS=120000;
export const MOVE_TAKEN='That time has just been taken. Choose another time.';
export const MOVE_IN_PROGRESS='This booking is being moved. Try again in a moment.';
// The lock every booking path takes to check and claim diary time.
export const BOOKING_LOCK='callback-create';
export const diaryName=(provider:any)=>provider==='google-calendar'?'Google Calendar':provider==='internal'?'Engage calendar':'Outlook';
const same=(a:any,b:any)=>Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
const kindOf=(row:any)=>row?.appointment_kind==='appointment'?'appointment':'callback';
const aKind=(row:any)=>kindOf(row)==='appointment'?'An appointment':'A callback';
const movedAction=(row:any)=>kindOf(row)==='appointment'?'Appointment moved':'Callback moved';
export const MOVABLE_STATUSES=['Scheduled','Contacted','Needs follow-up'];
// Every failure path logs one line with ids only (never a name, an address or a time).
function logFailure(stage:string,bookingId:any,workspaceId:any){console.error(JSON.stringify({event:'booking_move_failed',stage,bookingId:String(bookingId||''),workspaceId:String(workspaceId||'')}));}
const lower=(value:any)=>String(value||'').trim().toLowerCase();

// An owner or admin listed on the workspace. Platform staff pass authorizeWorkspace but are not the business.
export function teamMember(workspace:any,user:any){
 const email=lower(user?.email);
 return !!email&&[workspace?.owner_email,...(workspace?.admin_emails||[])].some(value=>lower(value)===email);
}

// The Move booking switch. Absent (every workspace before build six) means on: only an explicit false switches it off.
export const MOVE_SWITCHED_OFF='Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under Moving bookings.';
export const MOVE_SWITCH_STAFF='This is the customer\'s choice. Detent staff can see it but not change it.';
export const MOVE_SWITCH_TEAM_ONLY='Only the business\'s owner or an admin can switch moving bookings on or off.';
export const moveSwitchOn=(workspace:any)=>workspace?.booking_move_enabled!==false;
function requireMoveSwitch(workspace:any){if(!moveSwitchOn(workspace))fail(403,MOVE_SWITCHED_OFF);}
// Switches moving bookings on or off for the workspace. The business's own owner or admins only: Detent staff are refused
// (the customer's choice), as is a pilot share-link session that is not a customer admin. Changed under the booking
// lock, where a move claims its new time, so a move either claimed its time before the switch went off or is refused.
// Audited (booking_move.set). Saving the value it already has changes nothing and writes no audit event.
export async function setMoveSwitch(service:any,workspace:any,user:any,on:any){
 if(user?.role==='admin')fail(403,MOVE_SWITCH_STAFF);
 if(!teamMember(workspace,user)||(user?.pilot_workspace_id&&user.pilot_role!=='customer_admin'))fail(403,MOVE_SWITCH_TEAM_ONLY);
 if(typeof on!=='boolean')fail(400,'Choose whether your team can move bookings.');
 return atomic(BOOKING_LOCK,async()=>{
  const fresh=await entity('Workspace').get(workspace.id);
  const before=moveSwitchOn(fresh);
  if(before===on)return {enabled:on,changed:fresh?.booking_move_changed||null,unchanged:true};
  const changed={at:new Date().toISOString(),by:String(user.email||user.id||'').slice(0,254)};
  await entity('Workspace').update(workspace.id,{booking_move_enabled:on,booking_move_changed:changed});
  await recordStaffAudit(service,{workspaceId:workspace.id,actor:changed.by,action:'booking_move.set',before:{enabled:before},after:{enabled:on},by:'customer_admin'});
  return {enabled:on,changed};
 });
}

// Why a booking cannot be moved, or '' when it can.
export function moveRefusal(row:any,now=Date.now()){
 if(!row?.start||!DIARIES.includes(row.provider))return 'This request has no booked time to move. Confirm a time for it in Calendar instead.';
 if(row.status==='Cancelled')return 'This booking was cancelled, so it cannot be moved. Add a new booking instead.';
 if(!(Date.parse(row.start)>now))return 'This booking time has passed, so it cannot be moved.';
 if(['processing','unknown'].includes(row.reservation_state))return 'The diary has not confirmed this booking yet, so it cannot be moved. Check it in Leads first.';
 if(row.reservation_state==='cancelling')return 'This booking is being cancelled, so it cannot be moved.';
 if(!MOVABLE_STATUSES.includes(row.status)||row.reservation_state!=='reserved')return 'Only a confirmed booking can be moved.';
 return '';
}

// The times rules for this booking: what a visitor would be offered now, with the booking's own length and buffer.
// The business's calendar settings come from callbackSnapshot, as for visitors (the platform defaults when nothing has
// been published). A booking assigned to a team member uses that person's current hours and time zone, as
// routedCallbackConfig gives a visitor routed to them, but only while team calendars are switched on (as
// routedCallbackConfig checks teamCalendarsActive); the booking stays in the diary it was made in. A booking held
// in another diary (one saved with its own settings) keeps the settings saved on it.
async function rulesFor(workspace:any,row:any){
 const base:any=await callbackSnapshot(workspace.id);
 const baseHost=base?.provider==='internal'?'internal:'+workspace.id:String(base?.host_account_id||'');
 let source=base;
 const person=row.assigned_person_id&&await teamCalendarsActive(workspace.id)?(await peopleFor(workspace.id)).find((p:any)=>p.id===row.assigned_person_id&&p.active!==false):null;
 if(person)source={...base,hours:person.hours?.length?person.hours:base.hours,timezone:person.timezone||base.timezone};
 else if(row.config&&row.host_account_id!==baseHost)source={...base,...row.config};
 if(!source?.hours||!source?.timezone)fail(409,'Publish your calendar settings before moving bookings.');
 const duration=Math.round((Date.parse(row.end)-Date.parse(row.start))/60000),buffer=Math.max(0,Math.round((Date.parse(row.reserved_end||row.end)-Date.parse(row.end))/60000));
 if(!(duration>0))fail(409,'This booking has no length, so it cannot be moved.');
 return {...source,duration,buffer,notice_hours:Number(source.notice_hours)||0,horizon_days:Number(source.horizon_days)||30,time_format:workspace.time_format||source.time_format};
}

// Other bookings holding time in the same diary (this one left out), from every workspace using that diary, as a
// visitor's booking counts them (activeHolds).
async function holdsFor(row:any){
 let rows:any[];
 try{rows=await activeHolds(String(row.host_account_id||''),row.id);}catch{fail(409,'Calendar capacity needs review.');}
 return rows.filter((r:any)=>r.status!=='Cancelled').map((r:any)=>({start:r.start,end:r.reserved_end||r.end}));
}

async function diaryFor(row:any){
 if(row.provider==='internal')return null;
 try{return await calendarClient(row.config||{},{staff:true});}
 catch(error:any){
  if(error?.hostRevoked)fail(409,'The owner of the '+diaryName(row.provider)+' diary no longer has access, so this booking cannot be moved in Engage. Move it in the diary by hand, or cancel it and add a new booking.');
  fail(409,diaryName(row.provider)+' could not be reached, so nothing has changed. Try again in a few minutes, or reconnect the diary under Calendar connections.');
 }
}

// The diary's busy times in a range, leaving out this booking's own event (it is the time being given up).
async function diaryBusy(client:any,row:any,from:string,to:string){
 if(!client)return [];
 let busy:any[];
 try{busy=await client.busy(from,to);}catch{fail(409,diaryName(row.provider)+' could not be checked, so nothing has changed. Try again in a few minutes.');}
 return busy.filter((b:any)=>!(same(b.start,row.start)&&same(b.end,row.reserved_end||row.end)));
}

const freeOf=(slot:any,taken:any[])=>!taken.some(b=>overlaps({start:slot.start,end:slot.reserved_end},b));

async function bookingFor(workspace:any,id:any){
 const row=await entity('CallbackRequest').get(String(id||'')).catch(()=>null);
 if(!row||row.workspace_id!==workspace.id)fail(403,'Booking unavailable.');
 return row;
}


// The calendar time zone of a booking being moved: saved on it when the move is claimed (the rules' zone).
const zoneOf=(row:any)=>String(row?.move_zone||row?.config?.timezone||row?.timezone||'Europe/London');
// The time as staff, the visitor and the host read it: the calendar's time zone and the business's time format.
const labelOf=(workspace:any,row:any,start:any,zone=zoneOf(row))=>slotLabel(start,zone,workspace.time_format||row.config?.time_format);

// The free times on one day (in the booking's time zone) the booking can move to.
export async function moveTimes(workspace:any,body:any){
 requireMoveSwitch(workspace);
 const row=await settleInterruptedMove(workspace,await bookingFor(workspace,body.bookingId));
 const refusal=moveRefusal(row);if(refusal)fail(409,refusal);
 const rules=await rulesFor(workspace,row),zone=rules.timezone;
 const day=DAY.test(String(body.date||''))?String(body.date):zoneParts(new Date(row.start),zone).date;
 const candidates=candidateSlots(rules).filter((slot:any)=>zoneParts(new Date(slot.start),zone).date===day);
 const answer={timezone:zone,zone:zoneLabel(zone),date:day,current:{start:row.start,label:slotLabel(row.start,zone,rules.time_format)},duration:rules.duration};
 if(!candidates.length)return {...answer,times:[],reason:'No times can be booked on this day. Choose another day.'};
 const client=await diaryFor(row);
 const taken=[...await blockedTimes(workspace.id),...await holdsFor(row),...await diaryBusy(client,row,candidates[0].start,candidates.at(-1).reserved_end)];
 const times=candidates.filter((slot:any)=>!same(slot.start,row.start)&&freeOf(slot,taken)).map((slot:any)=>({start:slot.start,label:slotLabel(slot.start,zone,rules.time_format)}));
 return {...answer,times,reason:times.length?'':'Every time on this day is taken. Choose another day.'};
}

// Moves the booking. Returns {row, message} for staff; a repeated request returns the same booking with duplicate:true.
// The move runs in stages, each recorded on the booking, so a process that stops part way is finished or undone by
// settleInterruptedMove (from the booking maintenance sweep, or the next time the booking is opened for a move):
//  1 claim    the new time is held under the booking lock and move_state is "moving" (undo values kept in move_undo);
//  2 diary    for a connected diary, its event is moved (PATCH) and checked;
//  3 finish   "moving" becomes settled under the lock, with the activity, lead and conversation records, exactly once;
//  4 notices  the emails are claimed ("pending" to "sending") under the lock, then sent, at most once.
export async function moveBooking(workspace:any,body:any,actor:string){
 requireMoveSwitch(workspace);
 if(!KEY.test(String(body.idempotencyKey||'')))fail(400,'Refresh the page and try again.');
 const target=new Date(String(body.start||''));if(!Number.isFinite(target.getTime()))fail(400,'Choose a new time.');
 const start=target.toISOString(),key=String(body.idempotencyKey);
 const row=await settleInterruptedMove(workspace,await bookingFor(workspace,body.bookingId));
 // A move still in progress (inside its 2-minute claim) answers nothing early: not "already moved", not "already at
 // that time". An interrupted move past its claim has just been finished or undone by settleInterruptedMove above.
 if(row.move_state==='moving'&&Date.parse(row.move_until||'')>Date.now())fail(409,MOVE_IN_PROGRESS);
 if(row.move_key===key&&same(row.start,start))return {row,duplicate:true,message:'This booking has already been moved to that time.'};
 const refusal=moveRefusal(row);if(refusal)fail(409,refusal);
 if(same(row.start,start))return {row,unchanged:true,message:'The booking is already at that time.'};
 const rules=await rulesFor(workspace,row);
 const slot=candidateSlots(rules).find((c:any)=>c.start===start);
 if(!slot)fail(409,'That time is not one visitors can book. Choose one of the free times shown.');
 // The window sends the day the time was chosen on: a time from any other day (a late answer for another day) is refused.
 if(DAY.test(String(body.date||''))&&zoneParts(new Date(slot.start),rules.timezone).date!==String(body.date))fail(409,'That time is not on the day you chose. Choose one of the free times shown.');
 const client=await diaryFor(row);
 if(!freeOf(slot,await diaryBusy(client,row,slot.start,slot.reserved_end)))fail(409,MOVE_TAKEN);
 // Claim the new time under the booking lock, where every other booking path checks capacity.
 const claimed:any=await atomic(BOOKING_LOCK,async()=>{
  const fresh=await entity('CallbackRequest').get(row.id);
  if(fresh.move_state==='moving')fail(409,MOVE_IN_PROGRESS);
  if(fresh.move_key===key&&same(fresh.start,start))return {duplicate:fresh};
  // The switch may have gone off since this request was checked: read it again here, where it is changed.
  requireMoveSwitch(await entity('Workspace').get(workspace.id));
  const again=moveRefusal(fresh);if(again)fail(409,again);
  if(!same(fresh.start,row.start))fail(409,'This booking has just changed. Refresh and try again.');
  if(!freeOf(slot,[...await blockedTimes(workspace.id),...await holdsFor(fresh)]))fail(409,MOVE_TAKEN);
  const updated=await entity('CallbackRequest').update(fresh.id,{start:slot.start,end:slot.end,reserved_end:slot.reserved_end,previous_start:fresh.start,previous_end:fresh.end,previous_reserved_end:fresh.reserved_end||fresh.end,
   move_key:key,move_by:actor,move_state:'moving',move_zone:rules.timezone,move_until:new Date(Date.now()+MOVING_MS).toISOString(),move_retried:false,move_attempts:0,
   move_undo:{previous_start:fresh.previous_start||'',previous_end:fresh.previous_end||'',previous_reserved_end:fresh.previous_reserved_end||'',move_key:fresh.move_key||''}});
  return {row:updated};
 });
 if(claimed.duplicate)return {row:claimed.duplicate,duplicate:true,message:'This booking has already been moved to that time.'};
 const was=labelOf(workspace,row,row.start,rules.timezone),label=labelOf(workspace,row,start,rules.timezone);
 if(client){
  const result=await patchDiary(client,claimed.row);
  if(!result.ok){
   logFailure('diary',row.id,workspace.id);
   await revertMove(workspace,row.id,key,'Move not made: '+diaryName(row.provider)+' did not accept it','Asked for '+label);
   if([404,410].includes(result.status))fail(409,'The '+diaryName(row.provider)+' event for this booking could not be found, so it was not moved. It is still booked for '+was+'. Check the diary, then cancel it and add a new booking if needed.');
   fail(409,diaryName(row.provider)+' did not accept the change, so the booking is still at '+was+'. Try again in a few minutes, or reconnect the diary under Calendar connections.');
  }
 }
 if(!await finishMove(workspace,row.id,key)){
  // The sweep settled this move first (only if this request ran past its 2-minute claim). Report what is true now.
  const now=await entity('CallbackRequest').get(row.id);
  logFailure('finish',row.id,workspace.id);
  if(now.status==='Cancelled')fail(409,'This booking was cancelled while it was being moved, so it has not been moved.');
  if(!same(now.start,start))fail(409,'The booking could not be moved in time, so it is still at '+labelOf(workspace,now,now.start,rules.timezone)+'. Check the diary and try again.');
 }
 const notices=await sendMoveNotices(workspace,row.id);
 const parts=['Booking moved to '+label+'.'];
 if(client)parts.push(diaryName(row.provider)+' has been updated.');
 parts.push(notices?.visitor==='sent'?'The visitor has been emailed the new time.':notices?.visitor==='failed'?'The email to the visitor could not be sent, so let them know the new time.':'There is no email address for the visitor, so let them know the new time.');
 return {row:await entity('CallbackRequest').get(row.id),message:parts.join(' ')};
}

// Moves the diary event to the booking's new time. A lost answer is checked once by looking for the event there.
async function patchDiary(client:any,row:any){
 let moved:any=null,status=0;
 try{moved=await client.move(row);}catch(error:any){status=Number(error?.providerStatus)||0;moved=await client.find(row).catch(()=>null);}
 return {ok:!!moved&&!moved.cancelled&&same(moved.start_utc,row.start)&&same(moved.end_utc,row.reserved_end),status};
}

// Puts a booking whose move did not happen back at its time. Only the move that claimed it (same key, still "moving").
// Exported for the tests (a stale revert must leave a newer move alone).
export async function revertMove(workspace:any,id:string,key:string,action:string,detail='',failure=''){
 return atomic(BOOKING_LOCK,async()=>{
  const fresh=await entity('CallbackRequest').get(id);
  if(fresh.move_state!=='moving'||fresh.move_key!==key)return null;
  const undo=fresh.move_undo||{};
  const saved=await entity('CallbackRequest').update(id,{start:fresh.previous_start,end:fresh.previous_end,reserved_end:fresh.previous_reserved_end,previous_start:undo.previous_start||'',previous_end:undo.previous_end||'',previous_reserved_end:undo.previous_reserved_end||'',
   move_key:undo.move_key||'',move_state:'',move_until:'',move_zone:'',move_undo:null,...(failure?{failure_reason:failure}:{})});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:id,action,actor_id:fresh.move_by||'system',detail});
  return saved;
 });
}

// Settles the move: records it everywhere it shows (the booking's own activity, the linked lead's activity, and the
// visitor's conversation, so the assistant and the visitor's chat give the new time). Runs once per move: only the
// caller that turns "moving" into settled writes anything.
async function finishMove(workspace:any,id:string,key:string){
 return atomic(BOOKING_LOCK,async()=>{
  const fresh=await entity('CallbackRequest').get(id);
  if(fresh.move_state!=='moving'||fresh.move_key!==key)return null;
  // Cancelled while the move was in progress: nothing is recorded or sent about a move, and the claim is cleared.
  if(fresh.status==='Cancelled'||fresh.reservation_state!=='reserved'){
   await entity('CallbackRequest').update(id,{move_state:'',move_until:'',move_undo:null});
   logFailure('cancelled_during_move',id,workspace.id);
   return null;
  }
  const now=new Date().toISOString(),actor=String(fresh.move_by||'system'),was=labelOf(workspace,fresh,fresh.previous_start),label=labelOf(workspace,fresh,fresh.start);
  const count=(Number(fresh.move_count)||0)+1;
  // The team's own move update (handover.ts) is marked due with the move itself, so a process that stops before it is
  // sent leaves it "pending" for the maintenance sweep (settleInterruptedMoves) to send. Only when the team was emailed
  // the booking.
  const team=fresh.handover?.email?.state==='sent'?{handover:{...fresh.handover,move:{count,state:'pending'}},move_team_notice:'pending'}:{};
  const saved=await entity('CallbackRequest').update(id,{move_state:'',move_until:'',move_undo:null,moved_at:now,moved_by:actor,move_count:count,failure_reason:'',move_notice_state:'pending',move_notice:{state:'pending'},...team});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:id,action:movedAction(fresh),actor_id:actor,detail:'From '+was+' to '+label});
  if(fresh.lead_id){
   const lead=await entity('LeadRequest').get(String(fresh.lead_id)).catch(()=>null);
   if(lead&&lead.workspace_id===workspace.id){
    await entity('LeadActivity').create({workspace_id:workspace.id,owner_email:workspace.owner_email,lead_id:lead.id,actor,action:movedAction(fresh),detail:'From '+was+' to '+label,at:now});
    await entity('LeadRequest').update(lead.id,{delivery_status:movedAction(fresh)+' to '+label+'.',last_activity_at:now,updated_by:actor});
   }
  }
  if(fresh.conversation_id){
   const conversation=await entity('Conversation').get(String(fresh.conversation_id)).catch(()=>null);
   // Only a booking the visitor made in that conversation (they were told its time there) gets a line, as with the
   // booking result itself (recordResult in callback-service.ts): a staff-made booking is never posted into the
   // visitor's old chat, and the email is its notice. An anonymised conversation (past its retention period) gets
   // nothing new: a line would restart its clock.
   if(fresh.source!=='internal'&&conversation&&conversation.workspace_id===workspace.id&&conversation.anonymised!==true){
    const line='Your '+kindOf(fresh)+' has been moved to '+label+' '+zoneLabel(zoneOf(fresh))+'.';
    await entity('Conversation').update(conversation.id,{callback_confirmation:line});
    await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:line,sources:[],grounded:false,callback_request_id:id});
   }
  }
  return saved;
 });
}

// Who hears about the move: the visitor, and the diary's owner (the assigned team member, the connected diary's
// account, or for the Engage calendar the business owner). The person who made the move is not emailed about it.
async function hostEmails(workspace:any,row:any,actor:string){
 const list:string[]=[];
 if(row.assigned_person_email)list.push(row.assigned_person_email);
 if(row.provider!=='internal'&&row.host_account_id){const host=await entity('AuthAccount').get(String(row.host_account_id)).catch(()=>null);if(host?.email)list.push(host.email);}
 if(!list.length&&workspace.owner_email)list.push(workspace.owner_email);
 return [...new Set(list.map(lower))].filter(email=>email&&email!==lower(actor));
}

// A full date with the year, the start and end time, and the zone as visitors read it ("UK time" for Europe/London).
function when(row:any,start:any,end:any,hour12:boolean){
 const zone=zoneOf(row);
 if(!Number.isFinite(Date.parse(start)))return 'not recorded';
 const day=new Intl.DateTimeFormat('en-GB',{timeZone:zone,weekday:'long',day:'numeric',month:'long',year:'numeric',hour:'numeric',minute:'2-digit',hour12}).format(new Date(start));
 const until=Date.parse(end)>Date.parse(start)?' to '+new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'numeric',minute:'2-digit',hour12}).format(new Date(end)):'';
 return day+until+' ('+zoneLabel(zone)+')';
}
const EMAIL=/^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/;
// How the visitor reaches the business about the new time: its phone number, else its contact email. Replies to the
// email go to the business's contact email.
function businessContact(workspace:any){
 const email=[workspace.contact_email,workspace.owner_email].map(v=>String(v||'').trim()).find(v=>EMAIL.test(v)&&v.length<=254)||'';
 const phone=String(workspace.contact_phone||'').replace(/[\r\n]+/g,' ').trim().slice(0,40);
 return {email,via:phone||email};
}

// The move emails, sent at most once: claimed "pending" to "sending" under the lock, so a second caller (a double
// click, or the sweep) sends nothing. A send cut short by a stopped process is not repeated (see settleInterruptedMove).
async function sendMoveNotices(workspace:any,id:string){
 const row:any=await atomic(BOOKING_LOCK,async()=>{
  const fresh=await entity('CallbackRequest').get(id);
  if(fresh.move_notice?.state!=='pending')return null;
  if(fresh.status==='Cancelled')return entity('CallbackRequest').update(id,{move_notice_state:'sent',move_notice:{state:'sent',visitor:'cancelled',host:'cancelled',at:new Date().toISOString()}});
  return entity('CallbackRequest').update(id,{move_notice_state:'sending',move_notice:{state:'sending',until:new Date(Date.now()+MOVING_MS).toISOString()}});
 });
 if(!row)return (await entity('CallbackRequest').get(id)).move_notice||null;
 if(row.move_notice?.state!=='sending')return row.move_notice;
 const business=String(workspace.business_name||'the business').slice(0,120),kind=kindOf(row),hour12=timeFormat(workspace.time_format||row.config?.time_format)==='12';
 const actor=String(row.moved_by||''),label=labelOf(workspace,row,row.start);
 const result:any={state:'sent',visitor:'no_email',host:'none'};
 if(row.email){
  try{
   const contact=businessContact(workspace);
   const reach='If the new time does not suit you, reply to this email'+(contact.via?' or contact '+business+' on '+contact.via:'')+'.';
   await sendEmail({to:row.email,...(contact.email?{replyTo:contact.email}:{}),subject:'Your '+kind+' with '+business+' has moved',body:'Hi '+(row.name||'there')+',\n\nYour '+kind+' with '+business+' has been moved to a new time.\n\nNew time: '+when(row,row.start,row.end,hour12)+'.\nIt was: '+when(row,row.previous_start,row.previous_end,hour12)+'.\n\n'+reach+'\n\nReference: '+row.id,
    log:{workspace_id:workspace.id,template:'booking_moved_visitor',category:'booking',related_id:row.id}});
   result.visitor='sent';
  }catch{result.visitor='failed';logFailure('visitor_email',row.id,workspace.id);}
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:result.visitor==='sent'?'New time emailed to the visitor':'Email of the new time to the visitor failed',actor_id:'system'});
 }
 // The confirmed handover addresses that were emailed the booking get their own short update (handover.ts, sent once
 // per move); they are left out here so nobody is emailed twice.
 const team=moveNoticeRecipients(workspace,row);
 const hosts=(await hostEmails(workspace,row,actor)).filter(email=>!team.includes(email));
 if(hosts.length){
  const sent:string[]=[];
  for(const to of hosts){
   const told=result.visitor==='sent'?'The visitor has been emailed the new time.':'The visitor could not be emailed, so please tell them.';
   try{await sendEmail({to,subject:'Booking moved: '+String(row.name||'Website visitor').slice(0,100)+', now '+label,body:'Hello,\n\n'+aKind(row)+' with '+business+' has been moved by '+(actor||'your team')+'.\n\nNew time: '+when(row,row.start,row.end,hour12)+'.\nIt was: '+when(row,row.previous_start,row.previous_end,hour12)+'.\nName: '+String(row.name||'')+'\n\n'+told+'\n\nReference: '+row.id+(row.provider==='internal'?'\n\nThe Engage calendar shows the new time.':'\n\nThe '+diaryName(row.provider)+' event has been moved to the new time.'),
    log:{workspace_id:workspace.id,template:'booking_moved_host',category:'booking',related_id:row.id}});sent.push(to);}catch{logFailure('host_email',row.id,workspace.id);}
  }
  result.host=sent.length===hosts.length?'sent':'failed';
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:sent.length?'Move emailed to '+sent.join(', '):'Move email to the diary owner failed',actor_id:'system'});
 }else result.host='made_by_host';
 const notice={...result,at:new Date().toISOString()};
 await entity('CallbackRequest').update(row.id,{move_notice_state:'sent',move_notice:notice});
 // Queued, not awaited: it runs outside the booking lock, like the cancellation update.
 if(team.length||row.move_team_notice==='pending')void queueMoveNotice({workspaceId:workspace.id,id:row.id,newTime:when(row,row.start,row.end,hour12),oldTime:when(row,row.previous_start,row.previous_end,hour12),visitor:result.visitor});
 return notice;
}

// ---------------------------------------------------------------- interrupted moves

const atNewTime=(found:any,row:any)=>!!found&&!found.cancelled&&same(found.start_utc,row.start)&&same(found.end_utc,row.reserved_end);

export const MOVE_SETTLE_ATTEMPTS=3;
// Finishes or undoes a move whose process stopped part way. Does nothing for a move still inside its 2-minute claim,
// or for a booking with nothing outstanding. Safe to call from several places at once: each step is claimed under
// the booking lock, and finishMove, revertMove and sendMoveNotices act only on the state they expect.
//  - Engage calendar: the claimed time is the booking, so the move is finished.
//  - Connected diary: the event is looked for at the new time. There: finished. Not there: the PATCH is tried once
//    more, then the booking goes back to its old time. Diary unreachable: tried again on later sweeps, and after
//    MOVE_SETTLE_ATTEMPTS the booking goes back to its old time with a note to check the diary.
//  - Emails left "pending" are sent; emails left "sending" may already have gone, so they are not sent again (never
//    doubled): the booking's activity asks the team to check with the visitor.
export async function settleInterruptedMove(workspace:any,row:any,{now=Date.now(),clientFor=(config:any)=>calendarClient(config||{},{staff:true})}:{now?:number,clientFor?:(config:any)=>Promise<any>}={}){
 if(!row||row.workspace_id!==workspace.id)return row;
 if(row.move_state==='moving'&&!(Date.parse(row.move_until||'')>now)){
  const claim=await atomic(BOOKING_LOCK,async()=>{
   const fresh=await entity('CallbackRequest').get(row.id);
   if(fresh.move_state!=='moving'||Date.parse(fresh.move_until||'')>now)return null;
   return entity('CallbackRequest').update(fresh.id,{move_until:new Date(now+MOVING_MS).toISOString(),move_attempts:(Number(fresh.move_attempts)||0)+1});
  });
  if(claim){
   const key=claim.move_key,label=labelOf(workspace,claim,claim.start);
   // The caller that finishes the move sends its emails straight away, as moveBooking would have.
   const settle=async(done:Promise<any>)=>{if(await done)await sendMoveNotices(workspace,claim.id);};
   let client:any=null;
   // Before a booking goes back to its old time, the diary event is read once more: if it already shows the new time
   // (the change landed late), the move is finished instead, so Engage and the diary never disagree.
   const undo=async(action:string,stage:string,failure='')=>{
    if(client){
     let again:any;try{again=await client.find(claim);}catch{again=undefined;}
     if(atNewTime(again,claim)){await settle(finishMove(workspace,claim.id,key));return;}
    }
    logFailure(stage,claim.id,workspace.id);await revertMove(workspace,claim.id,key,action,'Asked for '+label,failure);
   };
   if(claim.provider==='internal'){await settle(finishMove(workspace,claim.id,key));}
   else{
    let found:any;
    try{client=await clientFor(claim.config);found=await client.find(claim);}catch{found=undefined;}
    if(found===undefined){
     logFailure('settle_unreachable',claim.id,workspace.id);
     if((Number(claim.move_attempts)||0)>=MOVE_SETTLE_ATTEMPTS)await undo('Move not finished: '+diaryName(claim.provider)+' could not be reached','settle_revert','Engage could not confirm moving this booking to '+label+', so it is back at its old time. Check the '+diaryName(claim.provider)+' event is at that time too.');
    }else if(atNewTime(found,claim))await settle(finishMove(workspace,claim.id,key));
    else if(!claim.move_retried&&client){
     await entity('CallbackRequest').update(claim.id,{move_retried:true});
     if((await patchDiary(client,claim)).ok)await settle(finishMove(workspace,claim.id,key));
     else await undo('Move not made: '+diaryName(claim.provider)+' did not accept it','settle_retry');
    }else await undo('Move not made: '+diaryName(claim.provider)+' did not accept it','settle_revert');
   }
  }
  row=await entity('CallbackRequest').get(row.id);
 }
 const notice=row.move_notice?.state;
 if(notice==='pending'&&!(Date.parse(row.moved_at||'')>now-MOVING_MS)){await sendMoveNotices(workspace,row.id);row=await entity('CallbackRequest').get(row.id);}
 else if(notice==='sending'&&!(Date.parse(row.move_notice?.until||'')>now)){
  const stopped=await atomic(BOOKING_LOCK,async()=>{
   const fresh=await entity('CallbackRequest').get(row.id);
   if(fresh.move_notice?.state!=='sending'||Date.parse(fresh.move_notice?.until||'')>now)return null;
   logFailure('notices_unknown',fresh.id,workspace.id);
   await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:fresh.id,action:'The move emails may not have been sent: let the visitor know the new time',actor_id:'system'});
   return entity('CallbackRequest').update(fresh.id,{move_notice_state:'unknown',move_notice:{...fresh.move_notice,state:'unknown'}});
  });
  if(stopped)row=stopped;
 }
 return row;
}

// The team's move update left "pending" (the process stopped before it was sent) or "failed" (a send was refused): sent
// by the sweep once the booking's own emails are settled. notifyMove sends it once per move and gives up after a few
// failed tries; the times are worded here, as sendMoveNotices words them.
async function resendTeamNotice(workspace:any,row:any,now:number){
 if(!['pending','failed'].includes(row.move_team_notice)||!['sent','unknown'].includes(row.move_notice_state))return null;
 if(Date.parse(row.move_notice?.at||row.moved_at||'')>now-MOVING_MS)return null;
 const hour12=timeFormat(workspace.time_format||row.config?.time_format)==='12';
 return queueMoveNotice({workspaceId:workspace.id,id:row.id,newTime:when(row,row.start,row.end,hour12),oldTime:when(row,row.previous_start,row.previous_end,hour12),visitor:row.move_notice_state==='unknown'?'unknown':String(row.move_notice?.visitor||'')});
}

// The booking maintenance sweep (calendar-reconcile.ts, every two minutes in the worker): every interrupted move in
// one workspace, and every team move update still to send.
export async function settleInterruptedMoves(workspace:any,{now=Date.now()}:{now?:number}={}){
 const out={checked:0,finished:0,reverted:0,errors:0,team:0};
 const rows=[...await entity('CallbackRequest').filter({workspace_id:workspace.id,move_state:'moving'},'created_date',200),...await entity('CallbackRequest').filter({workspace_id:workspace.id,move_notice_state:{$in:['pending','sending']}},'created_date',200)];
 for(const row of rows){
  out.checked++;
  try{
   const after=await settleInterruptedMove(workspace,row,{now});
   if(row.move_state==='moving'&&after.move_state!=='moving')(same(after.start,row.start)?out.finished++:out.reverted++);
  }catch{out.errors++;logFailure('sweep',row.id,workspace.id);}
 }
 for(const row of await entity('CallbackRequest').filter({workspace_id:workspace.id,move_team_notice:{$in:['pending','failed']}},'created_date',200)){
  try{if(await resendTeamNotice(workspace,row,now))out.team++;}catch{out.errors++;logFailure('sweep_team',row.id,workspace.id);}
 }
 return out;
}
