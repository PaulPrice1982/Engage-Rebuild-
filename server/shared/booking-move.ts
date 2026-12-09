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

// The free times on one day (in the booking's time zone) the booking can move to.
export async function moveTimes(workspace:any,body:any){
 const row=await bookingFor(workspace,body.bookingId);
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
export async function moveBooking(workspace:any,body:any,actor:string){
 if(!KEY.test(String(body.idempotencyKey||'')))fail(400,'Refresh the page and try again.');
 const target=new Date(String(body.start||''));if(!Number.isFinite(target.getTime()))fail(400,'Choose a new time.');
 const start=target.toISOString(),key=String(body.idempotencyKey);
 const row=await bookingFor(workspace,body.bookingId);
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
  if(fresh.move_state==='moving'&&Date.parse(fresh.move_until||'')>Date.now())fail(409,'This booking is already being moved. Wait a moment, then refresh.');
  if(!same(fresh.start,row.start))fail(409,'This booking has just changed. Refresh and try again.');
  if(!freeOf(slot,[...await blockedTimes(workspace.id),...await holdsFor(fresh)]))fail(409,MOVE_TAKEN);
  const updated=await entity('CallbackRequest').update(fresh.id,{start:slot.start,end:slot.end,reserved_end:slot.reserved_end,previous_start:fresh.start,previous_end:fresh.end,previous_reserved_end:fresh.reserved_end||fresh.end,move_key:key,move_state:client?'moving':'',move_until:client?new Date(Date.now()+MOVING_MS).toISOString():''});
  return {row:updated,before:fresh};
 });
 if(claimed.duplicate)return {row:claimed.duplicate,duplicate:true,message:'This booking has already been moved to that time.'};
 const before=claimed.before,label=slotLabel(start,rules.timezone,rules.time_format),was=slotLabel(before.start,rules.timezone,rules.time_format);
 if(client){
  // The diary event moves too. A lost answer is checked once by looking for the event at its new time.
  let moved:any=null,status=0;
  try{moved=await client.move(claimed.row);}catch(error:any){status=Number(error?.providerStatus)||0;moved=await client.find(claimed.row).catch(()=>null);}
  if(!moved||moved.cancelled||!same(moved.start_utc,claimed.row.start)||!same(moved.end_utc,claimed.row.reserved_end)){
   await atomic('callback-create',async()=>{
    await entity('CallbackRequest').update(row.id,{start:before.start,end:before.end,reserved_end:before.reserved_end,previous_start:before.previous_start||'',previous_end:before.previous_end||'',previous_reserved_end:before.previous_reserved_end||'',move_key:before.move_key||'',move_state:'',move_until:''});
    await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:'Move not made: '+diaryName(row.provider)+' did not accept it',actor_id:actor,detail:'Asked for '+label});
   });
   if([404,410].includes(status))fail(409,'The '+diaryName(row.provider)+' event for this booking could not be found, so it was not moved. It is still booked for '+was+'. Check the diary, then cancel it and add a new booking if needed.');
   fail(409,diaryName(row.provider)+' did not accept the change, so the booking is still at '+was+'. Try again in a few minutes, or reconnect the diary under Calendar connections.');
  }
 }
 const done=await finishMove(workspace,claimed.row,before,{actor,label,was,zone:zoneLabel(rules.timezone)});
 const notices=await sendMoveNotices(workspace,done,{actor,label,was,timeFormat:rules.time_format});
 const parts=['Booking moved to '+label+'.'];
 if(client)parts.push(diaryName(row.provider)+' has been updated.');
 parts.push(notices.visitor==='sent'?'The visitor has been emailed the new time.':notices.visitor==='failed'?'The email to the visitor could not be sent, so let them know the new time.':'There is no email address for the visitor, so let them know the new time.');
 return {row:await entity('CallbackRequest').get(row.id),message:parts.join(' ')};
}

// Records the move everywhere it shows: the booking's own activity, the linked lead's activity, and the visitor's
// conversation, so the assistant and the visitor's chat give the new time.
async function finishMove(workspace:any,row:any,before:any,{actor,label,was,zone}:{actor:string,label:string,was:string,zone:string}){
 return atomic('callback-create',async()=>{
  const now=new Date().toISOString();
  const saved=await entity('CallbackRequest').update(row.id,{move_state:'',move_until:'',moved_at:now,moved_by:actor,move_count:(Number(before.move_count)||0)+1,failure_reason:''});
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:'Appointment moved',actor_id:actor,detail:'From '+was+' to '+label});
  if(row.lead_id){
   const lead=await entity('LeadRequest').get(String(row.lead_id)).catch(()=>null);
   if(lead&&lead.workspace_id===workspace.id){
    await entity('LeadActivity').create({workspace_id:workspace.id,owner_email:workspace.owner_email,lead_id:lead.id,actor,action:'Appointment moved',detail:'From '+was+' to '+label,at:now});
    await entity('LeadRequest').update(lead.id,{delivery_status:'Appointment moved to '+label+'.',last_activity_at:now,updated_by:actor});
   }
  }
  if(row.conversation_id){
   const conversation=await entity('Conversation').get(String(row.conversation_id)).catch(()=>null);
   if(conversation&&conversation.workspace_id===workspace.id){
    const line='Your '+kindOf(row)+' has been moved to '+label+' '+zone+'.';
    await entity('Conversation').update(conversation.id,{callback_confirmation:line});
    await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:line,sources:[],grounded:false,callback_request_id:row.id});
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

async function sendMoveNotices(workspace:any,row:any,{actor,label,was,timeFormat:format}:{actor:string,label:string,was:string,timeFormat:any}){
 const business=String(workspace.business_name||'the business').slice(0,120),kind=kindOf(row),hour12=timeFormat(format)==='12';
 const result:any={visitor:'no_email',host:'none',host_to:[] as string[]};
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
   try{await sendEmail({to,subject:'Booking moved: '+String(row.name||'Website visitor').slice(0,100)+', now '+label,body:'Hello,\n\nA '+kind+' with '+business+' has been moved by '+actor+'.\n\nNew time: '+when(row,hour12)+'.\nIt was: '+was+'.\nName: '+String(row.name||'')+'\n\nReference: '+row.id+(row.provider==='internal'?'\n\nThe Engage calendar shows the new time.':'\n\nThe '+diaryName(row.provider)+' event has been moved to the new time.')});sent.push(to);}catch{/* recorded below */}
  }
  result.host=sent.length===hosts.length?'sent':'failed';result.host_to=sent;
  await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:sent.length?'Move emailed to '+sent.join(', '):'Move email to the diary owner failed',actor_id:'system'});
 }else result.host='made_by_host';
 await entity('CallbackRequest').update(row.id,{move_notice:{visitor:result.visitor,host:result.host,at:new Date().toISOString()}});
 return result;
}
