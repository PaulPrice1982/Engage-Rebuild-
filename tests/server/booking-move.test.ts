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

async function fixture({user={role:'user',email:'admin@example.com'} as any,seed={} as any,outlook=null as any}={}){
 const d1=dayAhead(3),d2=dayAhead(4);
 const f=memoryService({
  Workspace:[{id:'A',owner_email:'owner@example.com',admin_emails:['admin@example.com'],status:'active',business_name:'Example Bridal',time_format:'24'},{id:'B',owner_email:'other@example.com',status:'active',business_name:'Other'}],
  CallbackConfig:[{id:'cfg',workspace_id:'A',kind:'published',version:1,config:{provider:'internal',timezone:ZONE,hours:HOURS,duration:30,buffer:10,notice_hours:2,horizon_days:30}}],
  CallbackRequest:[booking('R1',at(d1,'11:00'),{lead_id:'L1',conversation_id:'C1'}),booking('R2',at(d2,'10:00'),{name:'Other visitor',email:'other@example.com'}),booking('RB',at(d1,'12:00'),{workspace_id:'B',host_account_id:'internal:B'})],
  LeadRequest:[{id:'L1',workspace_id:'A',name:'Amelia Rose',appointment_request:true,appointment_id:'R1',callback_state:'confirmed'}],
  Conversation:[{id:'C1',workspace_id:'A',callback_request_ids:['R1']}],
  CalendarException:[],CallbackActivity:[],LeadActivity:[],Message:[],AuthAccount:[{id:'host-1',email:'diary.owner@example.com'}],
  ...seed,
 });
 // The booking lock: serialised and re-entrant like sp_getapplock, and rolled back on error like a transaction.
 const context=new AsyncLocalStorage();let queue=Promise.resolve();
 const atomic=async(key:string,work:()=>Promise<any>)=>{if(context.getStore())return work();const previous=queue;let release:any;queue=new Promise<void>(resolve=>release=resolve);await previous;try{return await f.lock(key,()=>context.run(true,work));}finally{release();}};
 const store={entity:(name:string)=>f.service.entities[name],atomic,dbContext:{run:(_v:any,fn:any)=>fn(),exit:(fn:any)=>fn()}};
 const mails:any[]=[];
 const adapter=await loadSource('server/shared/callback-calendar.ts',{'../runtime/store.ts':store,'../runtime/oauth.ts':{callbackCalendarToken:()=>assert.fail('No OAuth token is needed here')},'./calendar.ts':calendar,'./callback-schema.ts':schema,'../runtime/errors.ts':errors});
 const diary={...adapter,calendarClient:async(config:any,options:any)=>config?.provider==='outlook'?outlook:adapter.calendarClient(config,options)};
 const move=await loadSource('server/shared/booking-move.ts',{'../runtime/store.ts':store,'../runtime/errors.ts':errors,'../runtime/integrations.ts':{sendEmail:async(message:any)=>{mails.push(message);return {sent:true};}},'./callback-calendar.ts':diary,'./calendar.ts':calendar});
 const file='server/functions/manageInternalCalendar/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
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
 return {...f,call,mails,row,d1,d2,setUser:(next:any)=>{user=next;}};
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
 assert.deepEqual([first.status,second.status],[200,200]);
 assert.equal([first.data,second.data].filter(d=>d.duplicate).length,1,'the second request is recognised as the same move');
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
