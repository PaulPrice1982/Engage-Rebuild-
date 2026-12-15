// Move a booking from the lead and from Calendar (server/shared/booking-move.ts, through manageInternalCalendar). Each
// test moves a real CallbackRequest through the handler and checks what the business, the visitor and the diary see:
// the stored time, the lead and booking activity, the emails, the visitor's conversation and, for a connected Outlook
// diary, the event itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {AsyncLocalStorage} from 'node:async_hooks';
import {pathToFileURL} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';
import * as calendar from '../../server/shared/calendar.ts';
import * as schema from '../../server/shared/callback-schema.ts';
import * as errors from '../../server/runtime/errors.ts';

const ZONE='Europe/London';
const HOURS=['0:09:00-17:00','1:09:00-17:00','2:09:00-17:00','3:09:00-17:00','4:09:00-17:00','5:09:00-17:00','6:09:00-17:00'];
// A local day a few days ahead, and a London wall-clock time on it as UTC.
const dayAhead=(days:number)=>calendar.zoneParts(new Date(Date.now()+days*86400000),ZONE).date;
const at=(day:string,clock:string)=>{const [y,m,d]=day.split('-').map(Number),[h,n]=clock.split(':').map(Number);return calendar.zonedToUtc({year:y,month:m,day:d,minutes:h*60+n},ZONE).toISOString();};
const plus=(iso:string,minutes:number)=>new Date(Date.parse(iso)+minutes*60000).toISOString();
const booking=(id:string,start:string,extra:any={})=>({id,workspace_id:'A',provider:'internal',host_account_id:'internal:A',status:'Scheduled',reservation_state:'reserved',internal_reserved:true,appointment_kind:'appointment',
 start,end:plus(start,30),reserved_end:plus(start,40),timezone:ZONE,name:'Amelia Rose',email:'visitor@example.com',phone:'+447700900123',...extra});

async function fixture({user={role:'user',email:'admin@example.com'} as any,seed={} as any,outlook=null as any,teamQueue=true}={}){
 const d1=dayAhead(3),d2=dayAhead(4);
 const f=memoryService({
  Workspace:[{id:'A',owner_email:'owner@example.com',admin_emails:['admin@example.com'],status:'active',business_name:'Example Bridal',time_format:'24',contact_phone:'020 7946 0000',contact_email:'hello@examplebridal.example'},{id:'B',owner_email:'other@example.com',status:'active',business_name:'Other'}],
  CallbackConfig:[{id:'cfg',workspace_id:'A',kind:'published',version:1,config:{provider:'internal',timezone:ZONE,hours:HOURS,duration:30,buffer:10,notice_hours:2,horizon_days:30}}],
  CallbackRequest:[booking('R1',at(d1,'11:00'),{lead_id:'L1',conversation_id:'C1',source:'widget'}),booking('R2',at(d2,'10:00'),{name:'Other visitor',email:'other@example.com'}),booking('RB',at(d1,'12:00'),{workspace_id:'B',host_account_id:'internal:B'})],
  LeadRequest:[{id:'L1',workspace_id:'A',name:'Amelia Rose',appointment_request:true,appointment_id:'R1',callback_state:'confirmed'}],
  Conversation:[{id:'C1',workspace_id:'A',callback_request_ids:['R1']}],
  CalendarException:[],CallbackActivity:[],LeadActivity:[],Message:[],TeamPerson:[],TeamRouting:[],CommunicationLog:[],AuthAccount:[{id:'host-1',email:'diary.owner@example.com'}],
  ...seed,
 });
 // The locks: one queue per lock name, serialised and re-entrant like sp_getapplock, and rolled back on error like a
 // transaction. Every name taken is recorded, so a test can prove which lock a step ran under.
 const context=new AsyncLocalStorage<Set<string>>(),queues=new Map<string,Promise<void>>(),lockNames:string[]=[];
 const atomic=async(key:string,work:()=>Promise<any>)=>{
  lockNames.push(key);const held=context.getStore();if(held?.has(key))return work();
  const previous=queues.get(key)||Promise.resolve();let release:any;queues.set(key,new Promise<void>(resolve=>release=resolve));await previous;
  try{return await f.lock(key,()=>context.run(new Set([...(held||[]),key]),work));}finally{release();}
 };
 const store={entity:(name:string)=>f.service.entities[name],atomic,dbContext:{run:(_v:any,fn:any)=>fn(),exit:(fn:any)=>fn()}};
 const mails:any[]=[];
 const adapter=await loadSource('server/shared/callback-calendar.ts',{'../runtime/store.ts':store,'../runtime/oauth.ts':{callbackCalendarToken:()=>assert.fail('No OAuth token is needed here')},'./calendar.ts':calendar,'./callback-schema.ts':schema,'../runtime/errors.ts':errors});
 const diary={...adapter,calendarClient:async(config:any,options:any)=>config?.provider==='outlook'?outlook:adapter.calendarClient(config,options)};
 let failVisitor=false;const failing=new Set<string>(),attempts:string[]=[];
 const integrations={sendEmail:async(message:any)=>{attempts.push(message.to);if((failVisitor&&message.to==='visitor@example.com')||failing.has(message.to))throw Error('SMTP refused');mails.push(message);return {sent:true};}};
 const service=await loadSource('server/shared/callback-service.ts',{'../runtime/store.ts':store,'./callback-calendar.ts':diary,'../runtime/errors.ts':errors});
 const config=await loadSource('server/shared/callback-config.ts',{'../runtime/store.ts':store});
 const team=await loadSource('server/shared/team-calendars.ts',{'../runtime/store.ts':store,'../runtime/integrations.ts':integrations,'../runtime/errors.ts':errors});
 // The team's move update runs from a queue in production; here it runs on the test store and is awaited by settle().
 // teamQueue:false drops it, as a process stopping before the queue runs would.
 const handover=await loadSource('server/shared/handover.ts',{'../runtime/store.ts':store,'../runtime/integrations.ts':integrations});
 const queued:Promise<any>[]=[];let queueOn=teamQueue;
 const handoverDeps={...handover,queueMoveNotice:(input:any)=>{if(!queueOn)return Promise.resolve(null);const task=handover.notifyMove(f.service,{...input,send:integrations.sendEmail,lock:atomic});queued.push(task);return task;}};
 const move=await loadSource('server/shared/booking-move.ts',{'../runtime/store.ts':store,'../runtime/errors.ts':errors,'../runtime/integrations.ts':integrations,'./callback-calendar.ts':diary,'./calendar.ts':calendar,
  './callback-service.ts':service,'./callback-config.ts':config,'./team-calendars.ts':team,'./handover.ts':handoverDeps});
 // The staff audit chain (the Move booking switch is audited) reads its head with list(); the in-memory entity has filter
 // only, so the handler's service adds it, as conversation-search-delete.test.ts does.
 const auditable={entities:new Proxy({},{get:(_t,name:string)=>{const entity=f.service.entities[name];return {...entity,list:async(sort='-created_date',limit=20)=>entity.filter({},sort,limit)};}})};
 const file='server/functions/manageInternalCalendar/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:auditable})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user,revokePilotEmails:async()=>{}};
  else if(ref.endsWith('/runtime/store.ts'))deps[ref]=store;
  else if(ref.endsWith('/shared/callback-calendar.ts'))deps[ref]=diary;
  else if(ref.endsWith('/shared/booking-move.ts'))deps[ref]=move;
  else if(ref.endsWith('/shared/callback-service.ts'))deps[ref]={offerSlots:async()=>({slots:[]})};
  else if(ref.endsWith('/shared/callback-config.ts'))deps[ref]={callbackSnapshot:async()=>({timezone:ZONE})};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 const row=(id:string)=>f.tables.CallbackRequest.find((r:any)=>r.id===id);
 const settle=async()=>{while(queued.length)await queued.shift();};
 return {...f,call,mails,attempts,row,d1,d2,move,handover,atomic,lockNames,settle,failVisitorEmail:(on=true)=>{failVisitor=on;},failEmail:(to:string,on=true)=>{if(on)failing.add(to);else failing.delete(to);},
  notifyMove:(input:any)=>handover.notifyMove(f.service,{send:integrations.sendEmail,lock:atomic,...input}),setUser:(next:any)=>{user=next;},setTeamQueue:(on:boolean)=>{queueOn=on;}};
}
const KEY='move-request-key-0001';

test('a workspace admin moves a booking: the time changes, the lead and booking log it, the visitor and host are told',async()=>{
 const f=await fixture();
 const times=await f.call({action:'moveTimes',bookingId:'R1',date:f.d2});
 assert.equal(times.status,200,JSON.stringify(times.data));
 const offered=times.data.times.map((t:any)=>t.start);
 assert.ok(offered.includes(at(f.d2,'14:00')),'a free time inside working hours is offered');
 assert.ok(!offered.includes(at(f.d2,'10:00'))&&!offered.includes(at(f.d2,'09:30')),'times overlapping another booking (and its buffer) are not offered');
 assert.ok(!offered.some((s:string)=>Date.parse(s)<Date.parse(at(f.d2,'09:00'))||Date.parse(s)>Date.parse(at(f.d2,'16:20'))),'nothing outside working hours is offered');
 const moved=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(moved.status,200,JSON.stringify(moved.data));
 const r1=f.row('R1');
 assert.equal(r1.start,at(f.d2,'14:00'));assert.equal(r1.end,at(f.d2,'14:30'));assert.equal(r1.reserved_end,at(f.d2,'14:40'),'the booking keeps its own length and buffer');
 assert.equal(r1.previous_start,at(f.d1,'11:00'));assert.equal(r1.status,'Scheduled');assert.equal(r1.reservation_state,'reserved');assert.equal(r1.moved_by,'admin@example.com');
 assert.match(moved.data.message,/^Booking moved to .* at 14:00\. The visitor has been emailed the new time\.$/);
 const leadLog=f.tables.LeadActivity.filter((a:any)=>a.lead_id==='L1');
 assert.equal(leadLog.length,1);assert.equal(leadLog[0].action,'Appointment moved');assert.match(leadLog[0].detail,/^From .* at 11:00 to .* at 14:00$/);assert.equal(leadLog[0].actor,'admin@example.com');
 assert.match(f.tables.LeadRequest[0].delivery_status,/Appointment moved to .* at 14:00\./);
 assert.ok(f.tables.CallbackActivity.some((a:any)=>a.request_id==='R1'&&a.action==='Appointment moved'));
 const toVisitor=f.mails.filter(m=>m.to==='visitor@example.com'),toHost=f.mails.filter(m=>m.to==='owner@example.com');
 assert.equal(toVisitor.length,1);assert.match(toVisitor[0].subject,/Your appointment with Example Bridal has moved/);assert.match(toVisitor[0].body,/New time: .*14:00 to 14:30/);
 assert.equal(toHost.length,1,'the diary owner (the business owner for the Engage calendar) is told');assert.match(toHost[0].body,/moved by admin@example\.com/);
 assert.ok(!f.mails.some(m=>m.to==='admin@example.com'),'the person who moved it is not emailed about their own change');
 // The visitor-facing status: the conversation's confirmation line and a message in the chat give the new time.
 assert.match(f.tables.Conversation[0].callback_confirmation,/^Your appointment has been moved to .* at 14:00 UK time\.$/);
 assert.ok(f.tables.Message.some((m:any)=>m.conversation_id==='C1'&&m.role==='agent'&&/14:00 UK time/.test(m.content)));
 // The old time is free again and the new one is taken.
 const after=(await f.call({action:'moveTimes',bookingId:'R2',date:f.d1})).data.times.map((t:any)=>t.start);
 assert.ok(after.includes(at(f.d1,'11:00')),'the old time can be booked again');
 const blockedNow=(await f.call({action:'moveTimes',bookingId:'R2',date:f.d2})).data.times.map((t:any)=>t.start);
 assert.ok(!blockedNow.includes(at(f.d2,'14:00')),'the new time is no longer free for anyone else');
});

test('a time that has been taken, blocked or is outside working hours is refused and nothing changes',async()=>{
 const f=await fixture();
 const before=structuredClone(f.row('R1'));
 const taken=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'10:00'),idempotencyKey:KEY});
 assert.equal(taken.status,409);assert.equal(taken.data.error,'That time has just been taken. Choose another time.');
 // Offered a moment ago, then booked by somebody else before the click.
 const offered=(await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).data.times.map((t:any)=>t.start);
 assert.ok(offered.includes(at(f.d2,'15:00')));
 f.tables.CallbackRequest.push(booking('R3',at(f.d2,'15:00'),{name:'Late visitor'}));
 const race=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'15:00'),idempotencyKey:'move-request-key-0002'});
 assert.equal(race.status,409);assert.match(race.data.error,/just been taken/);
 f.tables.CalendarException.push({id:'X1',workspace_id:'A',scope:'callback',active:true,kind:'unavailable',start_utc:at(f.d2,'12:00'),end_utc:at(f.d2,'13:00')});
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'12:15'),idempotencyKey:'move-request-key-0003'})).status,409,'unavailable time is refused');
 const late=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'20:00'),idempotencyKey:'move-request-key-0004'});
 assert.equal(late.status,409);assert.match(late.data.error,/not one visitors can book/);
 assert.deepEqual(f.row('R1'),before,'a refused move leaves the booking as it was');
 assert.equal(f.mails.length,0);assert.equal(f.tables.LeadActivity.length,0);
});

test('a cancelled booking or one whose time has passed cannot be moved',async()=>{
 const yesterday=new Date(Date.now()-86400000).toISOString();
 const f=await fixture({seed:{}});
 f.tables.CallbackRequest.push(booking('RC',at(f.d1,'15:00'),{status:'Cancelled',reservation_state:'none',internal_reserved:false}),booking('RP',yesterday),booking('RU',at(f.d1,'16:00'),{status:'New',reservation_state:'unknown'}));
 const cancelled=await f.call({action:'move',bookingId:'RC',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(cancelled.status,409);assert.equal(cancelled.data.error,'This booking was cancelled, so it cannot be moved. Add a new booking instead.');
 const past=await f.call({action:'move',bookingId:'RP',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(past.status,409);assert.equal(past.data.error,'This booking time has passed, so it cannot be moved.');
 assert.equal((await f.call({action:'moveTimes',bookingId:'RP',date:f.d2})).status,409,'no times are offered for a past booking');
 const unconfirmed=await f.call({action:'move',bookingId:'RU',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(unconfirmed.status,409);assert.match(unconfirmed.data.error,/has not confirmed this booking yet/);
 assert.equal(f.row('RC').start,at(f.d1,'15:00'));assert.equal(f.row('RP').start,yesterday);assert.equal(f.mails.length,0);
});

test('only the booking\'s own workspace team can move it',async()=>{
 const f=await fixture();
 const other=await f.call({action:'move',bookingId:'RB',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(other.status,403,'a booking in another workspace is not found from this one');assert.equal(other.data.error,'Booking unavailable.');
 f.setUser({role:'user',email:'stranger@example.com'});
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,403,'somebody outside the workspace is refused');
 f.setUser({role:'admin',email:'staff@detent.example'});
 const staff=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(staff.status,403);assert.match(staff.data.error,/Only the business's own team/);
 assert.equal((await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).status,403);
 f.setUser({role:'user',email:'Owner@Example.com'});
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200,'the owner can move it');
 assert.equal(f.row('RB').start,at(f.d1,'12:00'));
 assert.ok(!f.mails.some(m=>m.to==='owner@example.com'),'the owner moved it, so the owner is not emailed about it');
});

test('a double click moves the booking once and tells everyone once',async()=>{
 const f=await fixture();
 const body={action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY};
 const [first,second]=await Promise.all([f.call(body),f.call(body)]);
 // Changed (booking move code audit, item 3): a second request that arrives while the first is still in progress is
 // now refused with 409 "being moved" instead of being answered as a duplicate success, so nothing reports success
 // before the move has finished. Which of the two wins depends on timing; exactly one moves the booking.
 const statuses=[first.status,second.status].sort();
 assert.ok(JSON.stringify(statuses)==='[200,200]'||JSON.stringify(statuses)==='[200,409]',JSON.stringify(statuses));
 const loser=[first,second].find(r=>r.status===409);
 if(loser)assert.equal(loser.data.error,'This booking is being moved. Try again in a moment.');
 else assert.equal([first.data,second.data].filter(d=>d.duplicate).length,1,'the second request is recognised as the same move');
 assert.equal(f.row('R1').start,at(f.d2,'14:00'));assert.equal(f.row('R1').move_count,1);
 assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1);
 assert.equal(f.tables.LeadActivity.length,1);
 assert.equal(f.tables.Message.length,1);
 const again=await f.call(body);
 assert.equal(again.status,200);assert.equal(again.data.duplicate,true);assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1);
});

test('a booking in a connected Outlook diary moves the diary event; a refused change leaves everything as it was',async()=>{
 const calls:any[]=[];let refuse=false;
 const outlook={
  busy:async(from:string,to:string)=>[{start:at(dayAhead(3),'11:00'),end:at(dayAhead(3),'11:40')},{start:at(dayAhead(4),'16:00'),end:at(dayAhead(4),'16:30')}].filter(b=>calendar.zoneParts(new Date(b.start),ZONE)&&Date.parse(b.start)<Date.parse(to)&&Date.parse(from)<Date.parse(b.end)),
  move:async(request:any)=>{calls.push(request);if(refuse)throw Object.assign(Error('Calendar provider request failed.'),{providerStatus:400});return {id:request.event_id,start_utc:request.start,end_utc:request.reserved_end};},
  find:async()=>null,
 };
 const f=await fixture({outlook});
 Object.assign(f.row('R1'),{provider:'outlook',host_account_id:'host-1',internal_reserved:false,event_id:'AAMk-event-1',config:{provider:'outlook',host_account_id:'host-1',host_workspace_id:'A',timezone:ZONE,hours:HOURS,notice_hours:2,horizon_days:30}});
 const times=(await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).data.times.map((t:any)=>t.start);
 assert.ok(!times.includes(at(f.d2,'16:00'))&&!times.includes(at(f.d2,'15:30')),'busy time in the diary is not offered');
 const busy=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'15:45'),idempotencyKey:KEY});
 assert.equal(busy.status,409);assert.match(busy.data.error,/just been taken/);assert.equal(calls.length,0);
 const moved=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(moved.status,200,JSON.stringify(moved.data));assert.match(moved.data.message,/Outlook has been updated\./);
 assert.equal(calls.length,1);assert.equal(calls[0].event_id,'AAMk-event-1');assert.equal(calls[0].start,at(f.d2,'14:00'));assert.equal(calls[0].reserved_end,at(f.d2,'14:40'));
 assert.equal(f.row('R1').start,at(f.d2,'14:00'));assert.equal(f.row('R1').move_state,'');
 assert.ok(f.mails.some(m=>m.to==='diary.owner@example.com'&&/Outlook event has been moved/.test(m.body)),'the diary owner is told');
 refuse=true;const sent=f.mails.length;
 const refused=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'11:00'),idempotencyKey:'move-request-key-0009'});
 assert.equal(refused.status,409);assert.match(refused.data.error,/^Outlook did not accept the change, so the booking is still at .* at 14:00\./);
 assert.equal(f.row('R1').start,at(f.d2,'14:00'),'the booking stays at its time when the diary refuses');assert.equal(f.row('R1').move_key,KEY);
 assert.equal(f.mails.length,sent,'nobody is told about a move that did not happen');
});

test('the lead shows its booking, and its callback status still points to the booking',async()=>{
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'}],LeadRequest:[{id:'L1',workspace_id:'A',appointment_id:'R1',name:'Amelia Rose'}],CallbackRequest:[booking('R1','2030-01-07T11:00:00.000Z',{previous_start:'2030-01-06T11:00:00.000Z',moved_at:'2026-12-09T10:00:00.000Z'})],LeadAnswer:[],LeadActivity:[],Message:[],Conversation:[]});
 const file='server/functions/manageLeadRequest/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>({role:'user',email:'owner@example.com'}),revokePilotEmails:async()=>{}};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',leadId:'L1',...body})}));return {status:response.status,data:await response.json()};};
 const detail=await call({action:'detail'});
 assert.equal(detail.status,200,JSON.stringify(detail.data));
 assert.deepEqual({id:detail.data.booking.id,start:detail.data.booking.start,status:detail.data.booking.status,reservation:detail.data.booking.reservation,movedFrom:detail.data.booking.movedFrom},{id:'R1',start:'2030-01-07T11:00:00.000Z',status:'Scheduled',reservation:'reserved',movedFrom:'2030-01-06T11:00:00.000Z'});
 const refused=await call({action:'update',callbackState:'cancelled'});
 assert.equal(refused.status,409);assert.match(refused.data.error,/Use Move booking on this lead/);
});

// Interrupted moves: the process stopped after the new time was claimed and before the move was settled. The state is
// written as moveBooking's claim leaves it; recovery runs from the maintenance sweep and when the booking is next opened.
const OUTLOOK_CONFIG={provider:'outlook',host_account_id:'host-1',host_workspace_id:'A',timezone:ZONE,hours:HOURS,notice_hours:2,horizon_days:30};
function interrupted(f:any,{outlook=false,until=Date.now()-1000}={}){
 const r1=f.row('R1'),oldStart=r1.start,newStart=at(f.d2,'14:00');
 Object.assign(r1,{start:newStart,end:plus(newStart,30),reserved_end:plus(newStart,40),previous_start:oldStart,previous_end:plus(oldStart,30),previous_reserved_end:plus(oldStart,40),
  move_key:KEY,move_by:'admin@example.com',move_state:'moving',move_until:new Date(until).toISOString(),move_retried:false,move_attempts:0,move_undo:{previous_start:'',previous_end:'',previous_reserved_end:'',move_key:''},
  ...(outlook?{provider:'outlook',host_account_id:'host-1',internal_reserved:false,event_id:'AAMk-event-1',config:OUTLOOK_CONFIG}:{})});
 return {oldStart,newStart};
}
const sideEffects=(f:any)=>({lead:f.tables.LeadActivity.length,messages:f.tables.Message.length,visitor:f.mails.filter((m:any)=>m.to==='visitor@example.com').length,moved:f.tables.CallbackActivity.filter((a:any)=>a.action==='Appointment moved').length});

test('recovery: the diary event reached the new time, so the move is finished once, by the sweep or when the booking is opened',async()=>{
 const patches:any[]=[];
 const outlook={busy:async()=>[],find:async(request:any)=>({id:'AAMk-event-1',start_utc:at(dayAhead(4),'14:00'),end_utc:at(dayAhead(4),'14:40'),request}),move:async(request:any)=>{patches.push(request);return {id:request.event_id,start_utc:request.start,end_utc:request.reserved_end};}};
 const f=await fixture({outlook});
 const {newStart}=interrupted(f,{outlook:true});
 const workspace=f.tables.Workspace[0];
 const [a,b]=await Promise.all([f.move.settleInterruptedMoves(workspace),f.move.settleInterruptedMoves(workspace)]);
 assert.equal(a.finished+b.finished,1,'two sweeps at once finish the move once');
 const r1=f.row('R1');
 assert.equal(r1.start,newStart);assert.equal(r1.move_state,'');assert.equal(r1.moved_by,'admin@example.com');assert.equal(r1.move_count,1);assert.equal(r1.move_notice.state,'sent');
 assert.equal(patches.length,0,'an event already at the new time is not patched again');
 assert.deepEqual(sideEffects(f),{lead:1,messages:1,visitor:1,moved:1});
 assert.ok(f.mails.some((m:any)=>m.to==='diary.owner@example.com'),'the diary owner is told');
 assert.match(f.tables.Conversation[0].callback_confirmation,/14:00 UK time/);
 // Later sweeps, opening the booking and repeating the original request change and send nothing more.
 await f.move.settleInterruptedMoves(workspace,{now:Date.now()+10*60000});
 assert.equal((await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).status,200);
 const repeat=await f.call({action:'move',bookingId:'R1',start:newStart,idempotencyKey:KEY});
 assert.equal(repeat.status,200);assert.equal(repeat.data.duplicate,true);
 assert.deepEqual(sideEffects(f),{lead:1,messages:1,visitor:1,moved:1},'side effects are never doubled');
});

test('recovery: the diary event is still at the old time, so the patch is tried once more, then the booking goes back',async()=>{
 let accept=true;const patches:any[]=[];
 const outlook={busy:async()=>[],find:async()=>null,move:async(request:any)=>{patches.push(request);if(!accept)throw Object.assign(Error('Calendar provider request failed.'),{providerStatus:400});return {id:request.event_id,start_utc:request.start,end_utc:request.reserved_end};}};
 // The retry works: the move is finished.
 const f=await fixture({outlook});
 const {newStart}=interrupted(f,{outlook:true});
 await f.call({action:'moveTimes',bookingId:'R1',date:f.d2});
 assert.equal(patches.length,1,'the patch is retried once');assert.equal(f.row('R1').start,newStart);assert.equal(f.row('R1').move_state,'');
 assert.deepEqual(sideEffects(f),{lead:1,messages:1,visitor:1,moved:1});
 // The retry fails: the booking goes back to its old time and nobody is told about a move that did not happen.
 accept=false;patches.length=0;
 const g=await fixture({outlook});
 const {oldStart}=interrupted(g,{outlook:true});
 const swept=await g.move.settleInterruptedMoves(g.tables.Workspace[0]);
 assert.equal(swept.reverted,1);assert.equal(patches.length,1);
 const r1=g.row('R1');
 assert.equal(r1.start,oldStart);assert.equal(r1.end,plus(oldStart,30));assert.equal(r1.reserved_end,plus(oldStart,40));assert.equal(r1.move_state,'');assert.equal(r1.move_key,'');assert.equal(r1.previous_start,'');
 assert.deepEqual(sideEffects(g),{lead:0,messages:0,visitor:0,moved:0});
 assert.ok(g.tables.CallbackActivity.some((a:any)=>a.request_id==='R1'&&/Move not made/.test(a.action)));
 await g.move.settleInterruptedMoves(g.tables.Workspace[0]);assert.equal(patches.length,1,'a settled move is not retried again');
 // The booking can then be moved normally.
 accept=true;
 assert.equal((await g.call({action:'move',bookingId:'R1',start:at(g.d2,'15:00'),idempotencyKey:'move-request-key-0010'})).status,200);
});

test('recovery: an Engage calendar move cut short is finished when the booking is next opened; a stopped email send is not repeated',async()=>{
 const f=await fixture();
 const {newStart}=interrupted(f);
 const times=await f.call({action:'moveTimes',bookingId:'R1',date:f.d2});
 assert.equal(times.status,200);assert.equal(times.data.current.start,newStart);
 assert.equal(f.row('R1').move_state,'');assert.deepEqual(sideEffects(f),{lead:1,messages:1,visitor:1,moved:1});
 // Emails claimed by a process that stopped part way may have gone: they are not sent again, and the team is told.
 const g=await fixture();
 Object.assign(g.row('R1'),{previous_start:at(g.d1,'10:00'),previous_end:at(g.d1,'10:30'),moved_at:new Date(Date.now()-600000).toISOString(),move_notice_state:'sending',move_notice:{state:'sending',until:new Date(Date.now()-1000).toISOString()}});
 await g.move.settleInterruptedMoves(g.tables.Workspace[0]);
 assert.equal(g.mails.length,0);assert.equal(g.row('R1').move_notice.state,'unknown');
 assert.ok(g.tables.CallbackActivity.some((a:any)=>/may not have been sent/.test(a.action)));
 // Emails never started are sent once.
 Object.assign(g.row('R1'),{move_notice_state:'pending',move_notice:{state:'pending'}});
 await Promise.all([g.move.settleInterruptedMoves(g.tables.Workspace[0]),g.move.settleInterruptedMoves(g.tables.Workspace[0])]);
 assert.equal(g.mails.filter((m:any)=>m.to==='visitor@example.com').length,1);
});

test('recovery: a move still inside its 2-minute claim is left alone',async()=>{
 const outlook={busy:async()=>[],find:async()=>assert.fail('a recent move must not be checked'),move:async()=>assert.fail('a recent move must not be patched')};
 const f=await fixture({outlook});
 interrupted(f,{outlook:true,until:Date.now()+90000});
 const before=structuredClone(f.row('R1'));
 const swept=await f.move.settleInterruptedMoves(f.tables.Workspace[0]);
 assert.equal(swept.finished+swept.reverted,0);
 assert.deepEqual(f.row('R1'),before);
 const busy=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'15:00'),idempotencyKey:'move-request-key-0011'});
 // Changed (booking move code audit, item 3): the in-progress refusal now has one wording everywhere.
 assert.equal(busy.status,409);assert.equal(busy.data.error,'This booking is being moved. Try again in a moment.');
 assert.deepEqual(f.row('R1'),before);assert.deepEqual(sideEffects(f),{lead:0,messages:0,visitor:0,moved:0});
});

// ---------------------------------------------------------------- delivery and code audits of the booking move

// The failure log lines written while `work` runs: one JSON line per failure, ids only.
async function failureLines(work:()=>Promise<any>){
 const lines:any[]=[],original=console.error;
 console.error=(line:any)=>{try{const e=JSON.parse(String(line));if(e.event==='booking_move_failed')lines.push(e);}catch{/* not ours */}};
 try{await work();}finally{console.error=original;}
 return lines;
}
const outlookRow=(f:any,id='R1')=>Object.assign(f.row(id),{provider:'outlook',host_account_id:'host-1',internal_reserved:false,event_id:'AAMk-event-1',config:OUTLOOK_CONFIG});
const until=async(check:()=>boolean)=>{for(let i=0;i<2000&&!check();i++)await new Promise(resolve=>setTimeout(resolve,5));assert.ok(check(),'timed out waiting');};

test('the move emails: "An appointment" or "A callback", both times with the year in UK time, how to reach the business, reply-to, reference, logged',async()=>{
 const f=await fixture();
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200);
 const visitor=f.mails.find(m=>m.to==='visitor@example.com'),host=f.mails.find(m=>m.to==='owner@example.com');
 assert.match(visitor.body,/New time: [A-Za-z]+day,? \d{1,2} [A-Za-z]+ 20\d\d,? (at )?14:00 to 14:30 \(UK time\)\./);
 assert.match(visitor.body,/It was: [A-Za-z]+day,? \d{1,2} [A-Za-z]+ 20\d\d,? (at )?11:00 to 11:30 \(UK time\)\./,'the previous time is worded the same way as the new one');
 assert.ok(visitor.body.includes('If the new time does not suit you, reply to this email or contact Example Bridal on 020 7946 0000.'));
 assert.ok(visitor.body.includes('Reference: R1'));
 assert.equal(visitor.replyTo,'hello@examplebridal.example','a reply reaches the business');
 assert.deepEqual(visitor.log,{workspace_id:'A',template:'booking_moved_visitor',category:'booking',related_id:'R1'});
 assert.deepEqual(host.log,{workspace_id:'A',template:'booking_moved_host',category:'booking',related_id:'R1'});
 assert.ok(host.body.startsWith('Hello,\n\nAn appointment with Example Bridal has been moved by admin@example.com.'),host.body);
 assert.ok(!/\bA appointment\b/.test(host.body));
 assert.ok(host.body.includes('The visitor has been emailed the new time.'));
 assert.match(host.body,/New time: .*14:00 to 14:30 \(UK time\)\./);
 // A callback, and a visitor email that fails: the host is asked to tell the visitor, the logs carry ids only.
 const g=await fixture();
 Object.assign(g.row('R1'),{appointment_kind:'callback'});g.failVisitorEmail();
 const lines=await failureLines(async()=>assert.equal((await g.call({action:'move',bookingId:'R1',start:at(g.d2,'14:00'),idempotencyKey:KEY})).status,200));
 const callbackHost=g.mails.find(m=>m.to==='owner@example.com');
 assert.ok(callbackHost.body.startsWith('Hello,\n\nA callback with Example Bridal has been moved'),callbackHost.body);
 assert.ok(callbackHost.body.includes('The visitor could not be emailed, so please tell them.'));
 assert.deepEqual(lines,[{event:'booking_move_failed',stage:'visitor_email',bookingId:'R1',workspaceId:'A'}]);
 // Callbacks are logged as callbacks.
 assert.ok(g.tables.CallbackActivity.some((a:any)=>a.action==='Callback moved'));
 assert.ok(!g.tables.CallbackActivity.some((a:any)=>a.action==='Appointment moved'));
 assert.equal(g.tables.LeadActivity[0].action,'Callback moved');
 assert.match(g.tables.LeadRequest[0].delivery_status,/^Callback moved to /);
});

test('a booking marked Contacted or Needs follow-up that still holds its time can be moved; a completed one cannot',async()=>{
 const f=await fixture();
 f.row('R1').status='Contacted';f.row('R2').status='Needs follow-up';
 f.tables.CallbackRequest.push(booking('RX',at(f.d1,'15:00'),{status:'Completed'}));
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200);
 assert.equal((await f.call({action:'move',bookingId:'R2',start:at(f.d2,'16:00'),idempotencyKey:'move-request-key-0020'})).status,200);
 const done=await f.call({action:'move',bookingId:'RX',start:at(f.d2,'11:00'),idempotencyKey:'move-request-key-0021'});
 assert.equal(done.status,409);assert.equal(done.data.error,'Only a confirmed booking can be moved.');
 assert.equal(f.row('R1').status,'Contacted','the status is kept');
 assert.equal(f.move.moveRefusal({...booking('Z',at(f.d1,'15:00')),status:'Needs follow-up',reservation_state:'none'}),'Only a confirmed booking can be moved.','a booking that no longer holds its time cannot be moved');
});

test('the visitor chat gets the move only for a booking the visitor made there, and never an anonymised conversation',async()=>{
 const f=await fixture();
 f.tables.Conversation[0].anonymised=true;
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200);
 assert.equal(f.tables.Message.length,0);assert.equal(f.tables.Conversation[0].callback_confirmation,undefined);
 assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1,'the email is still the visitor\'s notice');
 const g=await fixture();
 g.row('R1').source='internal';
 assert.equal((await g.call({action:'move',bookingId:'R1',start:at(g.d2,'14:00'),idempotencyKey:KEY})).status,200);
 assert.equal(g.tables.Message.length,0,'a staff-made booking is never posted into the visitor\'s old chat');
 assert.equal(g.tables.Conversation[0].callback_confirmation,undefined);
});

test('times are worded in the calendar\'s time zone, also for a booking saved in the visitor\'s own zone',async()=>{
 const f=await fixture();
 f.row('R1').timezone='America/New_York';
 const times=await f.call({action:'moveTimes',bookingId:'R1'});
 assert.equal(times.status,200);assert.equal(times.data.timezone,'Europe/London');assert.equal(times.data.zone,'UK time');
 assert.equal(times.data.date,f.d1,'with no day chosen, the booking\'s own day in the calendar\'s zone');assert.match(times.data.current.label,/11:00/);
 const moved=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(moved.status,200);assert.match(moved.data.message,/14:00/);
 for(const mail of f.mails){assert.ok(!/New York|America/.test(mail.subject+mail.body),mail.subject);}
 const visitor=f.mails.find(m=>m.to==='visitor@example.com'),host=f.mails.find(m=>m.to==='owner@example.com');
 assert.match(visitor.body,/New time: .*14:00 to 14:30 \(UK time\)\./);assert.match(visitor.body,/It was: .*11:00 to 11:30 \(UK time\)\./);
 assert.match(host.subject,/now .*14:00$/);
 assert.match(f.tables.Conversation[0].callback_confirmation,/14:00 UK time\.$/);
 assert.match(f.tables.LeadActivity[0].detail,/^From .*11:00 to .*14:00$/);
});

test('the confirmed handover addresses that were emailed the booking get one move update, and nobody is emailed twice',async()=>{
 const f=await fixture();
 Object.assign(f.tables.Workspace[0],{handover_recipients:[{email:'team@examplebridal.example',state:'confirmed'},{email:'owner@example.com',state:'confirmed'},{email:'pending@examplebridal.example',state:'pending'}]});
 f.row('R1').handover={email:{state:'sent'}};
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200);
 await f.settle();
 const team=f.mails.filter(m=>m.to==='team@examplebridal.example');
 assert.equal(team.length,1);assert.match(team[0].subject,/^Moved: Amelia Rose, appointment, now .*14:00 to 14:30 \(UK time\) \(Example Bridal, ref R1\)$/);
 assert.match(team[0].body,/It was .*11:00 to 11:30 \(UK time\)\./);assert.ok(team[0].body.includes('The visitor has been emailed the new time.'));
 assert.equal(team[0].log.template,'booking_moved_team');
 assert.equal(f.mails.filter(m=>m.to==='owner@example.com').length,1,'the owner is a handover address too, so gets the one update, not two emails');
 assert.equal(f.mails.filter(m=>m.to==='pending@examplebridal.example').length,0,'an unconfirmed address gets nothing');
 assert.equal(f.row('R1').handover.move.state,'sent');
 await f.move.settleInterruptedMoves(f.tables.Workspace[0],{now:Date.now()+600000});await f.settle();
 assert.equal(f.mails.filter(m=>m.to==='team@examplebridal.example').length,1,'sent once per move');
 // The team was never emailed this booking: no update.
 const g=await fixture();
 Object.assign(g.tables.Workspace[0],{handover_recipients:[{email:'team@examplebridal.example',state:'confirmed'}]});
 assert.equal((await g.call({action:'move',bookingId:'R1',start:at(g.d2,'14:00'),idempotencyKey:KEY})).status,200);await g.settle();
 assert.equal(g.mails.filter(m=>m.to==='team@examplebridal.example').length,0);
});

test('nothing reports success while the diary update is still in progress; a booking cancelled meanwhile is not moved',async()=>{
 let release:any=()=>{};const patches:any[]=[];
 const outlook={busy:async()=>[],find:async()=>null,move:async(request:any)=>{patches.push(request);await new Promise(resolve=>release=resolve);return {id:request.event_id,start_utc:request.start,end_utc:request.reserved_end};}};
 const f=await fixture({outlook});outlookRow(f);
 const body={action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY};
 const first=f.call(body);
 await until(()=>patches.length===1);
 for(const second of [body,{...body,idempotencyKey:'move-request-key-0030'},{...body,start:at(f.d2,'15:00'),idempotencyKey:'move-request-key-0031'}]){
  const answer=await f.call(second);
  assert.equal(answer.status,409,JSON.stringify(answer.data));assert.equal(answer.data.error,'This booking is being moved. Try again in a moment.');
 }
 assert.equal(f.mails.length,0);assert.equal(f.tables.LeadActivity.length,0);
 release();
 const done=await first;
 assert.equal(done.status,200);assert.equal(patches.length,1);assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1);
 // Cancelled while the diary update was held: nothing about a move is recorded or sent.
 patches.length=0;
 const g=await fixture({outlook});outlookRow(g);
 const moving=g.call({action:'move',bookingId:'R1',start:at(g.d2,'14:00'),idempotencyKey:KEY});
 await until(()=>patches.length===1);
 Object.assign(g.row('R1'),{status:'Cancelled',reservation_state:'none'});
 const lines=await failureLines(async()=>{release();const answer=await moving;assert.equal(answer.status,409);assert.match(answer.data.error,/cancelled while it was being moved/);});
 assert.ok(lines.some(l=>l.stage==='cancelled_during_move'&&l.bookingId==='R1'));
 assert.equal(g.mails.length,0);assert.ok(!g.tables.CallbackActivity.some((a:any)=>/moved/.test(a.action)));
 assert.equal(g.tables.LeadActivity.length,0);assert.equal(g.tables.Message.length,0);assert.equal(g.row('R1').move_state,'');
});

test('two moves of one connected-diary booking at once: one moves it, the other is refused, under the booking lock',async()=>{
 const patches:any[]=[];
 const outlook={busy:async()=>[],find:async()=>null,move:async(request:any)=>{patches.push(request);await new Promise(resolve=>setTimeout(resolve,300));return {id:request.event_id,start_utc:request.start,end_utc:request.reserved_end};}};
 const f=await fixture({outlook});outlookRow(f);
 const [a,b]=await Promise.all([f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY}),f.call({action:'move',bookingId:'R1',start:at(f.d2,'15:00'),idempotencyKey:'move-request-key-0040'})]);
 assert.deepEqual([a.status,b.status].sort(),[200,409]);
 const won=a.status===200?at(f.d2,'14:00'):at(f.d2,'15:00');
 assert.equal(patches.length,1,'the diary is changed once');assert.equal(patches[0].start,won);assert.equal(f.row('R1').start,won);
 assert.equal(f.row('R1').move_count,1);assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1);
 assert.equal(f.move.BOOKING_LOCK,'callback-create');
 assert.ok(f.lockNames.filter((name:string)=>name==='callback-create').length>=3,'the claim, the finish and the emails each take the booking lock');
 assert.ok(f.lockNames.every((name:string)=>name==='callback-create'),'the move uses no other lock: '+f.lockNames.join(','));
});

test('times offered: the booking\'s own diary event is not busy; holds on the same diary from another workspace are',async()=>{
 const own={start:at(dayAhead(3),'11:00'),end:at(dayAhead(3),'11:40')};
 const outlook={busy:async()=>[own],find:async()=>null,move:async()=>assert.fail('not moved here')};
 const f=await fixture({outlook});outlookRow(f);
 const d1=(await f.call({action:'moveTimes',bookingId:'R1',date:f.d1})).data.times.map((t:any)=>t.start);
 assert.ok(d1.includes(at(f.d1,'11:30')),'a time overlapping only the booking\'s own event is free');
 f.tables.CallbackRequest.push(booking('RO',at(f.d2,'14:00'),{workspace_id:'B',provider:'outlook',host_account_id:'host-1',internal_reserved:false}));
 const d2=(await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).data.times.map((t:any)=>t.start);
 assert.ok(!d2.includes(at(f.d2,'14:00'))&&!d2.includes(at(f.d2,'13:30')),'a hold on the same diary from another workspace counts');
 assert.ok(d2.includes(at(f.d2,'15:00')));
 const taken=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(taken.status,409);assert.equal(taken.data.error,'That time has just been taken. Choose another time.');
});

test('with no published calendar settings the visitor defaults apply; a team member\'s booking uses that person\'s current hours',async()=>{
 const f=await fixture();
 f.tables.CallbackConfig.length=0;
 const defaults=await f.call({action:'moveTimes',bookingId:'R1',date:f.d2});
 assert.equal(defaults.status,200,JSON.stringify(defaults.data));assert.equal(defaults.data.timezone,'Europe/London');assert.ok(defaults.data.times.length>0);
 const g=await fixture();
 g.tables.TeamPerson.push({id:'P1',workspace_id:'A',name:'Sam',active:true,timezone:'Europe/London',hours:['0:15:00-17:00','1:15:00-17:00','2:15:00-17:00','3:15:00-17:00','4:15:00-17:00','5:15:00-17:00','6:15:00-17:00']});
 // Changed for the follow-up audit: a person's hours apply only while team calendars are switched on (as for a
 // visitor routed to them), so this test switches them on. What it checks is unchanged.
 g.tables.TeamRouting.push({id:'TR1',workspace_id:'A',enabled:true});
 g.row('R1').assigned_person_id='P1';
 const times=(await g.call({action:'moveTimes',bookingId:'R1',date:g.d2})).data.times.map((t:any)=>t.start);
 assert.ok(times.length>0);
 assert.ok(times.every((s:string)=>Date.parse(s)>=Date.parse(at(g.d2,'15:00'))),'only the person\'s hours are offered: '+times.join(','));
 const outside=await g.call({action:'move',bookingId:'R1',start:at(g.d2,'11:00'),idempotencyKey:KEY});
 assert.equal(outside.status,409);assert.match(outside.data.error,/not one visitors can book/);
});

test('the move carries the day the time was chosen on; a time from another day is refused (browser QA: late answer for another day)',async()=>{
 const f=await fixture();
 const wrong=await f.call({action:'move',bookingId:'R1',start:at(f.d1,'14:00'),date:f.d2,idempotencyKey:KEY});
 assert.equal(wrong.status,409);assert.equal(wrong.data.error,'That time is not on the day you chose. Choose one of the free times shown.');
 assert.equal(f.row('R1').start,at(f.d1,'11:00'));assert.equal(f.mails.length,0);
 const right=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),date:f.d2,idempotencyKey:'move-request-key-0050'});
 assert.equal(right.status,200,JSON.stringify(right.data));assert.equal(f.row('R1').start,at(f.d2,'14:00'));
});

test('team calendars switched off: a booking still assigned to a person is offered the business hours (follow-up 5)',async()=>{
 const f=await fixture();
 f.tables.TeamPerson.push({id:'P1',workspace_id:'A',name:'Sam',active:true,timezone:'Europe/London',hours:['0:15:00-17:00','1:15:00-17:00','2:15:00-17:00','3:15:00-17:00','4:15:00-17:00','5:15:00-17:00','6:15:00-17:00']});
 f.tables.TeamRouting.push({id:'TR1',workspace_id:'A',enabled:false});
 f.row('R1').assigned_person_id='P1';
 const times=(await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).data.times.map((t:any)=>t.start);
 assert.ok(times.includes(at(f.d2,'11:00')),'the business hours apply: '+times.join(','));
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'11:00'),idempotencyKey:KEY})).status,200);
});

// A booking the team was emailed, already moved once, whose team update has not been sent.
function movedOnce(f:any,move:any={count:1,state:'pending'}){
 const r1=f.row('R1'),oldStart=r1.start,newStart=at(f.d2,'14:00'),long=new Date(Date.now()-10*60000).toISOString();
 Object.assign(f.tables.Workspace[0],{handover_recipients:[{email:'team@examplebridal.example',state:'confirmed'},{email:'second@examplebridal.example',state:'confirmed'}]});
 Object.assign(r1,{start:newStart,end:plus(newStart,30),reserved_end:plus(newStart,40),previous_start:oldStart,previous_end:plus(oldStart,30),previous_reserved_end:plus(oldStart,40),
  move_count:1,moved_by:'admin@example.com',moved_at:long,move_notice_state:'sent',move_notice:{state:'sent',visitor:'sent',host:'sent',at:long},handover:{email:{state:'sent'},move},move_team_notice:move.state});
 return r1;
}
const teamMails=(f:any,to='team@examplebridal.example')=>f.mails.filter((m:any)=>m.to===to&&m.log?.template==='booking_moved_team').length;

test('G8: notifyMove called twice for the same move sends the team update once',async()=>{
 const f=await fixture();
 movedOnce(f);
 const input={workspaceId:'A',id:'R1',newTime:'Friday 1 January 2027, 14:00 (UK time)',oldTime:'Thursday 31 December 2026, 11:00 (UK time)',visitor:'sent'};
 const results=await Promise.all([f.notifyMove(input),f.notifyMove(input)]);
 assert.equal(teamMails(f),1);assert.equal(teamMails(f,'second@examplebridal.example'),1);
 assert.equal(results.filter((r:any)=>r.state==='sent').length,1,'one call sends, the other is skipped: '+JSON.stringify(results));
 await f.notifyMove(input);
 assert.equal(teamMails(f),1,'a third call later sends nothing either');
 assert.equal(f.row('R1').handover.move.state,'sent');assert.equal(f.row('R1').move_team_notice,'sent');
});

test('follow-up 1: the team update is marked pending with the move, and the sweep sends one left pending, once per move',async()=>{
 const f=await fixture({teamQueue:false});
 Object.assign(f.tables.Workspace[0],{handover_recipients:[{email:'team@examplebridal.example',state:'confirmed'}]});
 f.row('R1').handover={email:{state:'sent'}};
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200);
 // The process stopped before the queued update ran: the update is still due.
 assert.deepEqual(f.row('R1').handover.move,{count:1,state:'pending'});assert.equal(f.row('R1').move_team_notice,'pending');assert.equal(teamMails(f),0);
 const workspace=f.tables.Workspace[0];f.setTeamQueue(true);
 await f.move.settleInterruptedMoves(workspace);
 assert.equal(teamMails(f),0,'not inside the first two minutes, while the queued update may still run');
 const swept=await f.move.settleInterruptedMoves(workspace,{now:Date.now()+10*60000});
 assert.equal(swept.team,1);assert.equal(teamMails(f),1);
 const sent=f.mails.find((m:any)=>m.to==='team@examplebridal.example');
 assert.match(sent.subject,/^Moved: Amelia Rose, appointment, now .*14:00 to 14:30 \(UK time\)/);assert.match(sent.body,/It was .*11:00 to 11:30 \(UK time\)\./);
 assert.equal(f.row('R1').move_team_notice,'sent');
 await f.move.settleInterruptedMoves(workspace,{now:Date.now()+20*60000});
 assert.equal(teamMails(f),1,'sent once per move');
 // A booking the team was never emailed is not marked.
 const g=await fixture();
 assert.equal((await g.call({action:'move',bookingId:'R1',start:at(g.d2,'14:00'),idempotencyKey:KEY})).status,200);
 assert.equal(g.row('R1').move_team_notice,undefined);assert.equal(g.row('R1').handover,undefined);
});

test('follow-up 1: a failed team update is sent again by the sweep only to the address that failed, and given up after three tries',async()=>{
 const f=await fixture();
 movedOnce(f);f.failEmail('second@examplebridal.example');
 const workspace=f.tables.Workspace[0],later=(m:number)=>({now:Date.now()+m*60000});
 await f.move.settleInterruptedMoves(workspace,later(10));
 assert.equal(teamMails(f),1);assert.equal(f.row('R1').move_team_notice,'failed');assert.deepEqual(f.row('R1').handover.move.failed_to,['second@examplebridal.example']);
 f.failEmail('second@examplebridal.example',false);
 await f.move.settleInterruptedMoves(workspace,later(20));
 assert.equal(teamMails(f),1,'the address already sent to is not emailed again');assert.equal(teamMails(f,'second@examplebridal.example'),1);
 assert.equal(f.row('R1').move_team_notice,'sent');assert.deepEqual(f.row('R1').handover.move.sent_to.sort(),['second@examplebridal.example','team@examplebridal.example']);
 // An address that keeps failing is tried three times in all, then left (the activity already says it failed).
 const g=await fixture();
 movedOnce(g);g.failEmail('team@examplebridal.example');g.failEmail('second@examplebridal.example');
 for(let i=1;i<=6;i++)await g.move.settleInterruptedMoves(g.tables.Workspace[0],later(10*i));
 assert.equal(g.attempts.filter(to=>to==='team@examplebridal.example').length,3);
 assert.equal(g.row('R1').handover.move.tries,3);assert.equal(g.row('R1').move_team_notice,'');
});

test('follow-up 4: the person who made the move is not sent the team update, as with the owner email',async()=>{
 const f=await fixture();
 Object.assign(f.tables.Workspace[0],{handover_recipients:[{email:'team@examplebridal.example',state:'confirmed'},{email:'Admin@Example.com',state:'confirmed'}]});
 f.row('R1').handover={email:{state:'sent'}};
 assert.equal((await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY})).status,200);
 await f.settle();
 assert.equal(teamMails(f),1);
 assert.equal(f.mails.filter((m:any)=>/^admin@example\.com$/i.test(m.to)).length,0,'the admin who moved it gets no email about it');
 assert.deepEqual(f.row('R1').handover.move.sent_to,['team@examplebridal.example']);
});

test('G17: a stale revertMove does nothing to a newer move',async()=>{
 const f=await fixture();
 const {newStart}=interrupted(f);
 const workspace=f.tables.Workspace[0],before=JSON.stringify(f.row('R1')),activity=f.tables.CallbackActivity.length;
 // The newer move holds the claim with its own key: a revert carrying the earlier key is ignored.
 assert.equal(await f.move.revertMove(workspace,'R1','move-request-key-older','Move not made: stale','x'),null);
 assert.equal(JSON.stringify(f.row('R1')),before);assert.equal(f.tables.CallbackActivity.length,activity);
 // The newer move has finished: a revert with its own key no longer applies either.
 Object.assign(f.row('R1'),{move_state:'',move_until:'',move_undo:null,moved_at:new Date().toISOString(),move_count:1});
 assert.equal(await f.move.revertMove(workspace,'R1',KEY,'Move not made: stale','x'),null);
 assert.equal(f.row('R1').start,newStart);assert.equal(f.tables.CallbackActivity.length,activity);
});

test('follow-up 3: before going back to its old time, the diary is read once more; an event already at the new time finishes the move',async()=>{
 let finds=0;const patches:any[]=[];
 // Reads 1 and 2 (the sweep's own, and the one after the refused patch) see the old time; the third sees the new one.
 const outlook={busy:async()=>[],find:async()=>{finds++;return finds<3?null:{id:'AAMk-event-1',start_utc:at(dayAhead(4),'14:00'),end_utc:at(dayAhead(4),'14:40')};},
  move:async(request:any)=>{patches.push(request);throw Object.assign(Error('Gateway timeout'),{providerStatus:504});}};
 const f=await fixture({outlook});
 const {newStart}=interrupted(f,{outlook:true});
 const swept=await f.move.settleInterruptedMoves(f.tables.Workspace[0]);
 assert.equal(swept.finished,1);assert.equal(swept.reverted,0);assert.equal(patches.length,1);assert.equal(finds,3,'read once more before reverting');
 const r1=f.row('R1');
 assert.equal(r1.start,newStart);assert.equal(r1.move_state,'');assert.equal(r1.move_count,1);
 assert.deepEqual(sideEffects(f),{lead:1,messages:1,visitor:1,moved:1});
 assert.ok(!f.tables.CallbackActivity.some((a:any)=>/Move not made/.test(a.action)));
 // The diary still shows the old time on the second read: the booking goes back, as before.
 finds=0;
 const g=await fixture({outlook:{...outlook,find:async()=>{finds++;return null;}}});
 const {oldStart}=interrupted(g,{outlook:true});
 assert.equal((await g.move.settleInterruptedMoves(g.tables.Workspace[0])).reverted,1);assert.equal(finds,3);assert.equal(g.row('R1').start,oldStart);
});

// The Move booking switch (build six, 15/12/2026): "Let your team move bookings" on Calendar, under Moving bookings.
const SWITCHED_OFF='Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under Moving bookings.';
const listCall=(f:any)=>f.call({action:'list',from:new Date(Date.now()-86400000).toISOString(),to:new Date(Date.now()+20*86400000).toISOString()});
const moveAudits=(f:any)=>(f.tables.StaffAuditEvent||[]).filter((e:any)=>e.action==='booking_move.set');

test('Move booking switch: absent means on; off refuses moveTimes and move with 403 and changes and sends nothing; on again moves',async()=>{
 const f=await fixture();
 assert.equal('booking_move_enabled' in f.tables.Workspace[0],false,'an existing workspace has no setting saved');
 let list=await listCall(f);
 assert.equal(list.status,200,JSON.stringify(list.data));assert.equal(list.data.moveEnabled,true,'absent means on');
 assert.equal((await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).status,200,'with the setting absent, times are offered');
 // Only an explicit false switches it off: an empty or true value is on.
 for(const value of [null,true]){
  f.tables.Workspace[0].booking_move_enabled=value;
  assert.equal((await f.call({action:'moveTimes',bookingId:'R1',date:f.d2})).status,200,'booking_move_enabled '+value+' is on');
 }
 delete f.tables.Workspace[0].booking_move_enabled;
 const off=await f.call({action:'setMoveSwitch',on:false});
 assert.equal(off.status,200,JSON.stringify(off.data));assert.equal(off.data.enabled,false);
 assert.equal(f.tables.Workspace[0].booking_move_enabled,false);assert.equal(f.tables.Workspace[0].booking_move_changed.by,'admin@example.com');
 const audits=moveAudits(f);
 assert.equal(audits.length,1,'the change is audited');assert.equal(audits[0].workspace_id,'A');assert.equal(audits[0].actor,'admin@example.com');
 assert.deepEqual(JSON.parse(audits[0].detail),{before:{enabled:true},after:{enabled:false},by:'customer_admin'});
 list=await listCall(f);assert.equal(list.data.moveEnabled,false,'Calendar is told it is off');assert.equal(list.data.moveChanged.by,'admin@example.com');
 const before=structuredClone(f.row('R1'));
 const times=await f.call({action:'moveTimes',bookingId:'R1',date:f.d2});
 assert.equal(times.status,403);assert.equal(times.data.error,SWITCHED_OFF);
 const moved=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(moved.status,403);assert.equal(moved.data.error,SWITCHED_OFF);
 assert.deepEqual(f.row('R1'),before,'a refused move leaves the booking exactly as it was');
 assert.equal(f.mails.length,0,'no email is sent');assert.equal(f.tables.LeadActivity.length,0);assert.equal(f.tables.Message.length,0);
 assert.ok(!f.tables.CallbackActivity.some((a:any)=>/moved/i.test(a.action)));
 // The other calendar actions are not affected.
 assert.equal((await listCall(f)).status,200);
 const on=await f.call({action:'setMoveSwitch',on:true});
 assert.equal(on.status,200);assert.equal(on.data.enabled,true);assert.equal(f.tables.Workspace[0].booking_move_enabled,true);
 const again=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(again.status,200,JSON.stringify(again.data));assert.equal(f.row('R1').start,at(f.d2,'14:00'));
 assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1);
 assert.equal(moveAudits(f).length,2);
});

test('Move booking switch: only the business\'s owner or an admin can change it; Detent staff and anyone else are refused',async()=>{
 const f=await fixture({seed:{Workspace:[{id:'A',owner_email:'owner@example.com',admin_emails:['admin@example.com'],member_emails:['member@example.com'],status:'active',business_name:'Example Bridal',time_format:'24'}]}});
 const refused=async(user:any,status:number,error:RegExp|string)=>{
  f.setUser(user);
  for(const on of [false,true]){
   const answer=await f.call({action:'setMoveSwitch',on});
   assert.equal(answer.status,status,JSON.stringify(user)+' '+JSON.stringify(answer.data));
   if(typeof error==='string')assert.equal(answer.data.error,error);else assert.match(answer.data.error,error);
  }
  assert.equal('booking_move_enabled' in f.tables.Workspace[0],false,'nothing is saved');assert.equal(moveAudits(f).length,0);
 };
 await refused({role:'user',email:'member@example.com'},403,/do not have access/);
 await refused({role:'user',email:'stranger@example.com'},403,/do not have access/);
 await refused({role:'admin',email:'staff@detent.example'},403,'This is the customer\'s choice. Detent staff can see it but not change it.');
 // Detent staff listed on the workspace are still not the customer.
 await refused({role:'admin',email:'admin@example.com'},403,'This is the customer\'s choice. Detent staff can see it but not change it.');
 // A pilot share-link session that is not a customer admin, even with an admin's address.
 await refused({id:'pilot:1',role:'user',email:'admin@example.com',pilot_workspace_id:'A',pilot_role:'agent_user'},403,'Only the business\'s owner or an admin can switch moving bookings on or off.');
 f.setUser({role:'user',email:'admin@example.com'});
 for(const on of ['false',0,null,undefined]){
  const bad=await f.call({action:'setMoveSwitch',on});
  assert.equal(bad.status,400,String(on));assert.equal(bad.data.error,'Choose whether your team can move bookings.');
 }
 assert.equal('booking_move_enabled' in f.tables.Workspace[0],false);
 f.setUser({role:'user',email:'Owner@Example.com'});
 assert.equal((await f.call({action:'setMoveSwitch',on:false})).status,200,'the owner can switch it off');
 assert.equal(f.tables.Workspace[0].booking_move_enabled,false);
 // Saving the value it already has changes nothing and is not audited again.
 const same=await f.call({action:'setMoveSwitch',on:false});
 assert.equal(same.status,200);assert.equal(same.data.unchanged,true);assert.equal(moveAudits(f).length,1);
 f.setUser({role:'user',email:'admin@example.com'});
 assert.equal((await f.call({action:'setMoveSwitch',on:true})).status,200,'an admin can switch it on');
 assert.equal(f.tables.Workspace[0].booking_move_enabled,true);assert.equal(moveAudits(f).length,2);
 // The switch is taken under the booking lock, where a move claims its time.
 assert.ok(f.lockNames.includes('callback-create'));
});

test('Move booking switch: switching it off never leaves a booking half-moved',async()=>{
 // 1. A move that has claimed its new time (its diary update is in progress) finishes, and tells everyone once.
 let release:any=()=>{};const patches:any[]=[];
 const outlook={busy:async()=>[],find:async()=>null,move:async(request:any)=>{patches.push(request);await new Promise(resolve=>release=resolve);return {id:request.event_id,start_utc:request.start,end_utc:request.reserved_end};}};
 const f=await fixture({outlook});outlookRow(f);
 const moving=f.call({action:'move',bookingId:'R1',start:at(f.d2,'14:00'),idempotencyKey:KEY});
 await until(()=>patches.length===1);
 const off=await f.call({action:'setMoveSwitch',on:false});
 assert.equal(off.status,200,JSON.stringify(off.data));
 release();
 const done=await moving;
 assert.equal(done.status,200,JSON.stringify(done.data));
 assert.equal(f.row('R1').start,at(f.d2,'14:00'));assert.equal(f.row('R1').move_state,'');assert.equal(f.row('R1').move_count,1);
 assert.equal(f.mails.filter(m=>m.to==='visitor@example.com').length,1);
 const later=await f.call({action:'move',bookingId:'R1',start:at(f.d2,'15:00'),idempotencyKey:'move-request-key-0040'});
 assert.equal(later.status,403);assert.equal(later.data.error,SWITCHED_OFF);assert.equal(patches.length,1);
 // 2. Switched off after the request was checked but before it claimed the time: refused under the lock, untouched.
 const g=await fixture({outlook:{busy:async()=>{g.tables.Workspace[0].booking_move_enabled=false;return [];},find:async()=>null,move:async()=>assert.fail('nothing is written to the diary')}});outlookRow(g);
 const before=structuredClone(g.row('R1'));
 const late=await g.call({action:'move',bookingId:'R1',start:at(g.d2,'14:00'),idempotencyKey:KEY});
 assert.equal(late.status,403);assert.equal(late.data.error,SWITCHED_OFF);
 assert.deepEqual(g.row('R1'),before);assert.equal(g.mails.length,0);assert.equal(g.tables.LeadActivity.length,0);
 // 3. A move cut short before the switch went off is left alone when the booking is opened (nothing changes while it is
 //    off) and is finished by the maintenance sweep as usual, with each email sent once.
 const h=await fixture();
 const {newStart}=interrupted(h);
 h.tables.Workspace[0].booking_move_enabled=false;
 const opened=await h.call({action:'moveTimes',bookingId:'R1',date:h.d2});
 assert.equal(opened.status,403);assert.equal(opened.data.error,SWITCHED_OFF);assert.equal(h.row('R1').move_state,'moving');
 const swept=await h.move.settleInterruptedMoves(h.tables.Workspace[0]);
 assert.equal(swept.finished,1);
 assert.equal(h.row('R1').start,newStart);assert.equal(h.row('R1').move_state,'');
 assert.deepEqual(sideEffects(h),{lead:1,messages:1,visitor:1,moved:1});
 // 4. One that cannot be finished goes back to its old time, switch or not, and nobody is told about a move.
 const k=await fixture({outlook:{busy:async()=>[],find:async()=>null,move:async()=>{throw Object.assign(Error('Calendar provider request failed.'),{providerStatus:400});}}});
 const {oldStart}=interrupted(k,{outlook:true});
 k.tables.Workspace[0].booking_move_enabled=false;
 assert.equal((await k.move.settleInterruptedMoves(k.tables.Workspace[0])).reverted,1);
 assert.equal(k.row('R1').start,oldStart);assert.equal(k.row('R1').move_state,'');
 assert.deepEqual(sideEffects(k),{lead:0,messages:0,visitor:0,moved:0});
});
