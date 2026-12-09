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
// Rules: only a confirmed (Scheduled and reserved), future booking moves; only to a time a visitor could book now
// (working hours, notice, horizon, unavailable time, other bookings and, for a connected diary, its busy times), with
// the booking's own length and buffer; a time taken in the meantime is refused with 409; the same request sent twice
// (a double click) changes nothing more and sends nothing more.
import {entity,atomic} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {calendarClient,candidateSlots,blockedTimes,overlaps,zoneLabel} from './callback-calendar.ts';
import {slotLabel,zoneParts} from './calendar.ts';
import {timeFormat} from './tenant-preferences.mjs';

const HOLDING=['processing','unknown','reserved','cancelling'];
const DIARIES=['internal','outlook','google-calendar'];
const KEY=/^[a-zA-Z0-9-]{16,80}$/;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const MOVING_MS=120000;
export const MOVE_TAKEN='That time has just been taken. Choose another time.';
export const diaryName=(provider:any)=>provider==='google-calendar'?'Google Calendar':provider==='internal'?'Engage calendar':'Outlook';
const same=(a:any,b:any)=>Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
const kindOf=(row:any)=>row?.appointment_kind==='appointment'?'appointment':'callback';
const lower=(value:any)=>String(value||'').trim().toLowerCase();

// An owner or admin listed on the workspace. Platform staff pass authorizeWorkspace but are not the business.
export function teamMember(workspace:any,user:any){
 const email=lower(user?.email);
 return !!email&&[workspace?.owner_email,...(workspace?.admin_emails||[])].some(value=>lower(value)===email);
}

// Why a booking cannot be moved, or '' when it can.
export function moveRefusal(row:any,now=Date.now()){
 if(!row?.start||!DIARIES.includes(row.provider))return 'This request has no booked time to move. Confirm a time for it in Calendar instead.';
 if(row.status==='Cancelled')return 'This booking was cancelled, so it cannot be moved. Add a new booking instead.';
 if(!(Date.parse(row.start)>now))return 'This booking time has passed, so it cannot be moved.';
 if(['processing','unknown'].includes(row.reservation_state))return 'The diary has not confirmed this booking yet, so it cannot be moved. Check it in Leads first.';
 if(row.reservation_state==='cancelling')return 'This booking is being cancelled, so it cannot be moved.';
 if(row.status!=='Scheduled'||row.reservation_state!=='reserved')return 'Only a confirmed booking can be moved.';
 return '';
}

// The times rules for this booking: the published calendar settings (what visitors see now), with the booking's own
// length and buffer. A booking in a team member's own diary keeps that person's hours, saved on the booking when it
// was made, because the published settings describe the main diary.
async function rulesFor(workspace:any,row:any){
 const published=(await entity('CallbackConfig').filter({workspace_id:workspace.id,kind:'published'},'-version',1))[0]||null;
 const base:any=published?.config||null;
 const baseHost=base?.provider==='internal'?'internal:'+workspace.id:String(base?.host_account_id||'');
 const source=base&&(!row.config||row.host_account_id===baseHost)?base:row.config||base;
 if(!source?.hours||!source?.timezone)fail(409,'Publish your calendar settings before moving bookings.');
 const duration=Math.round((Date.parse(row.end)-Date.parse(row.start))/60000),buffer=Math.max(0,Math.round((Date.parse(row.reserved_end||row.end)-Date.parse(row.end))/60000));
 if(!(duration>0))fail(409,'This booking has no length, so it cannot be moved.');
 return {...source,duration,buffer,notice_hours:Number(source.notice_hours)||0,horizon_days:Number(source.horizon_days)||30,time_format:workspace.time_format||source.time_format};
}

// Other bookings holding time in the same diary (this one left out).
async function holdsFor(row:any){
 const rows=await entity('CallbackRequest').filter({workspace_id:row.workspace_id,host_account_id:row.host_account_id,reservation_state:{$in:HOLDING}},undefined,10000);
 if(rows.length===10000)fail(409,'Calendar capacity needs review.');
 return rows.filter((r:any)=>r.id!==row.id&&r.start&&r.status!=='Cancelled').map((r:any)=>({start:r.start,end:r.reserved_end||r.end}));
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


// The time as staff, the visitor and the host read it: the booking's own time zone and the business's time format.
const labelOf=(workspace:any,row:any,start:any)=>slotLabel(start,row.timezone||'Europe/London',workspace.time_format||row.config?.time_format);

// The free times on one day (in the booking's time zone) the booking can move to.
export async function moveTimes(workspace:any,body:any){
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
 if(!KEY.test(String(body.idempotencyKey||'')))fail(400,'Refresh the page and try again.');
 const target=new Date(String(body.start||''));if(!Number.isFinite(target.getTime()))fail(400,'Choose a new time.');
 const start=target.toISOString(),key=String(body.idempotencyKey);
 const row=await settleInterruptedMove(workspace,await bookingFor(workspace,body.bookingId));
 if(row.move_key===key&&same(row.start,start))return {row,duplicate:true,message:'This booking has already been moved to that time.'};
 const refusal=moveRefusal(row);if(refusal)fail(409,refusal);
 if(same(row.start,start))return {row,unchanged:true,message:'The booking is already at that time.'};
 const rules=await rulesFor(workspace,row);
 const slot=candidateSlots(rules).find((c:any)=>c.start===start);
 if(!slot)fail(409,'That time is not one visitors can book. Choose one of the free times shown.');
 const client=await diaryFor(row);
 if(!freeOf(slot,await diaryBusy(client,row,slot.start,slot.reserved_end)))fail(409,MOVE_TAKEN);
 // Claim the new time under the booking lock, where every other booking path checks capacity.
 const claimed:any=await atomic('callback-create',async()=>{
  const fresh=await entity('CallbackRequest').get(row.id);
  if(fresh.move_key===key&&same(fresh.start,start))return {duplicate:fresh};
  const again=moveRefusal(fresh);if(again)fail(409,again);
  if(fresh.move_state==='moving')fail(409,'This booking is already being moved. Wait a moment, then refresh.');
  if(!same(fresh.start,row.start))fail(409,'This booking has just changed. Refresh and try again.');
  if(!freeOf(slot,[...await blockedTimes(workspace.id),...await holdsFor(fresh)]))fail(409,MOVE_TAKEN);
  const updated=await entity('CallbackRequest').update(fresh.id,{start:slot.start,end:slot.end,reserved_end:slot.reserved_end,previous_start:fresh.start,previous_end:fresh.end,previous_reserved_end:fresh.reserved_end||fresh.end,
   move_key:key,move_by:actor,move_state:'moving',move_until:new Date(Date.now()+MOVING_MS).toISOString(),move_retried:false,move_attempts:0,
   move_undo:{previous_start:fresh.previous_start||'',previous_end:fresh.previous_end||'',previous_reserved_end:fresh.previous_reserved_end||'',move_key:fresh.move_key||''}});
  return {row:updated};
 });
 if(claimed.duplicate)return {row:claimed.duplicate,duplicate:true,message:'This booking has already been moved to that time.'};
 const was=labelOf(workspace,row,row.start),label=labelOf(workspace,row,start);
 if(client){
  const result=await patchDiary(client,claimed.row);
  if(!result.ok){
   await revertMove(workspace,row.id,key,'Move not made: '+diaryName(row.provider)+' did not accept it','Asked for '+label);
   if([404,410].includes(result.status))fail(409,'The '+diaryName(row.provider)+' event for this booking could not be found, so it was not moved. It is still booked for '+was+'. Check the diary, then cancel it and add a new booking if needed.');
   fail(409,diaryName(row.provider)+' did not accept the change, so the booking is still at '+was+'. Try again in a few minutes, or reconnect the diary under Calendar connections.');
  }
 }
 if(!await finishMove(workspace,row.id,key)){
  // The sweep settled this move first (only if this request ran past its 2-minute claim). Report what is true now.
  const now=await entity('CallbackRequest').get(row.id);
  if(!same(now.start,start))fail(409,'The booking could not be moved in time, so it is still at '+labelOf(workspace,now,now.start)+'. Check the diary and try again.');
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
async function revertMove(workspace:any,id:string,key:string,action:string,detail='',failure=''){
 return atomic('callback-create',async()=>{
  const fresh=await entity('CallbackRequest').get(id);
  if(fresh.move_state!=='moving'||fresh.move_key!==key)return null;
  const undo=fresh.move_undo||{};
  const saved=await entity('CallbackRequest').update(id,{start:fresh.previous_start,end:fresh.previous_end,reserved_end:fresh.previous_reserved_end,previous_start:undo.previous_start||'',previous_end:undo.previous_end||'',previous_reserved_end:undo.previous_reserved_end||'',
   move_key:undo.move_key||'',move_state:'',move_until:'',move_undo:null,...(failure?{failure_reason:failure}:{})});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:id,action,actor_id:fresh.move_by||'system',detail});
  return saved;
 });
}

// Settles the move: records it everywhere it shows (the booking's own activity, the linked lead's activity, and the
// visitor's conversation, so the assistant and the visitor's chat give the new time). Runs once per move: only the
// caller that turns "moving" into settled writes anything.
async function finishMove(workspace:any,id:string,key:string){
 return atomic('callback-create',async()=>{
  const fresh=await entity('CallbackRequest').get(id);
  if(fresh.move_state!=='moving'||fresh.move_key!==key)return null;
  const now=new Date().toISOString(),actor=String(fresh.move_by||'system'),was=labelOf(workspace,fresh,fresh.previous_start),label=labelOf(workspace,fresh,fresh.start);
  const saved=await entity('CallbackRequest').update(id,{move_state:'',move_until:'',move_undo:null,moved_at:now,moved_by:actor,move_count:(Number(fresh.move_count)||0)+1,failure_reason:'',move_notice_state:'pending',move_notice:{state:'pending'}});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:id,action:'Appointment moved',actor_id:actor,detail:'From '+was+' to '+label});
  if(fresh.lead_id){
   const lead=await entity('LeadRequest').get(String(fresh.lead_id)).catch(()=>null);
   if(lead&&lead.workspace_id===workspace.id){
    await entity('LeadActivity').create({workspace_id:workspace.id,owner_email:workspace.owner_email,lead_id:lead.id,actor,action:'Appointment moved',detail:'From '+was+' to '+label,at:now});
    await entity('LeadRequest').update(lead.id,{delivery_status:'Appointment moved to '+label+'.',last_activity_at:now,updated_by:actor});
   }
  }
  if(fresh.conversation_id){
   const conversation=await entity('Conversation').get(String(fresh.conversation_id)).catch(()=>null);
   if(conversation&&conversation.workspace_id===workspace.id){
    const line='Your '+kindOf(fresh)+' has been moved to '+label+' '+zoneLabel(fresh.timezone)+'.';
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

function when(row:any,hour12:boolean){
 const day=new Intl.DateTimeFormat('en-GB',{timeZone:row.timezone||'Europe/London',weekday:'long',day:'numeric',month:'long',year:'numeric',hour:'numeric',minute:'2-digit',hour12}).format(new Date(row.start));
 const end=new Intl.DateTimeFormat('en-GB',{timeZone:row.timezone||'Europe/London',hour:'numeric',minute:'2-digit',hour12}).format(new Date(row.end));
 return day+' to '+end+' ('+(row.timezone||'Europe/London')+')';
}

// The move emails, sent at most once: claimed "pending" to "sending" under the lock, so a second caller (a double
// click, or the sweep) sends nothing. A send cut short by a stopped process is not repeated (see settleInterruptedMove).
async function sendMoveNotices(workspace:any,id:string){
 const row:any=await atomic('callback-create',async()=>{
  const fresh=await entity('CallbackRequest').get(id);
  if(fresh.move_notice?.state!=='pending')return null;
  return entity('CallbackRequest').update(id,{move_notice_state:'sending',move_notice:{state:'sending',until:new Date(Date.now()+MOVING_MS).toISOString()}});
 });
 if(!row)return (await entity('CallbackRequest').get(id)).move_notice||null;
 const business=String(workspace.business_name||'the business').slice(0,120),kind=kindOf(row),hour12=timeFormat(workspace.time_format||row.config?.time_format)==='12';
 const actor=String(row.moved_by||''),label=labelOf(workspace,row,row.start),was=labelOf(workspace,row,row.previous_start);
 const result:any={state:'sent',visitor:'no_email',host:'none'};
 if(row.email){
  try{
   await sendEmail({to:row.email,subject:'Your '+kind+' with '+business+' has moved',body:'Hi '+(row.name||'there')+',\n\nYour '+kind+' with '+business+' has been moved to a new time.\n\nNew time: '+when(row,hour12)+'.\nIt was: '+was+'.\n\nReference: '+row.id+'\n\nPlease contact the business if the new time does not suit you.'});
   result.visitor='sent';
  }catch{result.visitor='failed';}
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:result.visitor==='sent'?'New time emailed to the visitor':'Email of the new time to the visitor failed',actor_id:'system'});
 }
 const hosts=await hostEmails(workspace,row,actor);
 if(hosts.length){
  const sent:string[]=[];
  for(const to of hosts){
   try{await sendEmail({to,subject:'Booking moved: '+String(row.name||'Website visitor').slice(0,100)+', now '+label,body:'Hello,\n\nA '+kind+' with '+business+' has been moved by '+(actor||'your team')+'.\n\nNew time: '+when(row,hour12)+'.\nIt was: '+was+'.\nName: '+String(row.name||'')+'\n\nReference: '+row.id+(row.provider==='internal'?'\n\nThe Engage calendar shows the new time.':'\n\nThe '+diaryName(row.provider)+' event has been moved to the new time.')});sent.push(to);}catch{/* recorded below */}
  }
  result.host=sent.length===hosts.length?'sent':'failed';
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:sent.length?'Move emailed to '+sent.join(', '):'Move email to the diary owner failed',actor_id:'system'});
 }else result.host='made_by_host';
 const notice={...result,at:new Date().toISOString()};
 await entity('CallbackRequest').update(row.id,{move_notice_state:'sent',move_notice:notice});
 return notice;
}

// ---------------------------------------------------------------- interrupted moves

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
  const claim=await atomic('callback-create',async()=>{
   const fresh=await entity('CallbackRequest').get(row.id);
   if(fresh.move_state!=='moving'||Date.parse(fresh.move_until||'')>now)return null;
   return entity('CallbackRequest').update(fresh.id,{move_until:new Date(now+MOVING_MS).toISOString(),move_attempts:(Number(fresh.move_attempts)||0)+1});
  });
  if(claim){
   const key=claim.move_key,label=labelOf(workspace,claim,claim.start);
   // The caller that finishes the move sends its emails straight away, as moveBooking would have.
   const settle=async(done:Promise<any>)=>{if(await done)await sendMoveNotices(workspace,claim.id);};
   if(claim.provider==='internal'){await settle(finishMove(workspace,claim.id,key));}
   else{
    let client:any=null,found:any;
    try{client=await clientFor(claim.config);found=await client.find(claim);}catch{found=undefined;}
    if(found===undefined){
     if((Number(claim.move_attempts)||0)>=MOVE_SETTLE_ATTEMPTS)await revertMove(workspace,claim.id,key,'Move not finished: '+diaryName(claim.provider)+' could not be reached','Asked for '+label,'Engage could not confirm moving this booking to '+label+', so it is back at its old time. Check the '+diaryName(claim.provider)+' event is at that time too.');
    }else if(found&&!found.cancelled&&same(found.start_utc,claim.start)&&same(found.end_utc,claim.reserved_end))await settle(finishMove(workspace,claim.id,key));
    else if(!claim.move_retried&&client){
     await entity('CallbackRequest').update(claim.id,{move_retried:true});
     if((await patchDiary(client,claim)).ok)await settle(finishMove(workspace,claim.id,key));
     else await revertMove(workspace,claim.id,key,'Move not made: '+diaryName(claim.provider)+' did not accept it','Asked for '+label);
    }else await revertMove(workspace,claim.id,key,'Move not made: '+diaryName(claim.provider)+' did not accept it','Asked for '+label);
   }
  }
  row=await entity('CallbackRequest').get(row.id);
 }
 const notice=row.move_notice?.state;
 if(notice==='pending'&&!(Date.parse(row.moved_at||'')>now-MOVING_MS)){await sendMoveNotices(workspace,row.id);row=await entity('CallbackRequest').get(row.id);}
 else if(notice==='sending'&&!(Date.parse(row.move_notice?.until||'')>now)){
  const stopped=await atomic('callback-create',async()=>{
   const fresh=await entity('CallbackRequest').get(row.id);
   if(fresh.move_notice?.state!=='sending'||Date.parse(fresh.move_notice?.until||'')>now)return null;
   await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:fresh.id,action:'The move emails may not have been sent: let the visitor know the new time',actor_id:'system'});
   return entity('CallbackRequest').update(fresh.id,{move_notice_state:'unknown',move_notice:{...fresh.move_notice,state:'unknown'}});
  });
  if(stopped)row=stopped;
 }
 return row;
}

// The booking maintenance sweep (calendar-reconcile.ts, every two minutes in the worker): every interrupted move in
// one workspace.
export async function settleInterruptedMoves(workspace:any,{now=Date.now()}:{now?:number}={}){
 const out={checked:0,finished:0,reverted:0,errors:0};
 const rows=[...await entity('CallbackRequest').filter({workspace_id:workspace.id,move_state:'moving'},'created_date',200),...await entity('CallbackRequest').filter({workspace_id:workspace.id,move_notice_state:{$in:['pending','sending']}},'created_date',200)];
 for(const row of rows){
  out.checked++;
  try{
   const after=await settleInterruptedMove(workspace,row,{now});
   if(row.move_state==='moving'&&after.move_state!=='moving')(same(after.start,row.start)?out.finished++:out.reverted++);
  }catch{out.errors++;}
 }
 return out;
}
