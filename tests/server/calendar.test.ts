// Spec v3.2 E1: the calendar list feeds the Outlook-style grid. It must include cancelled bookings (drawn faded), the
// service label, the reservation state (confirmed or awaiting confirmation) and the workspace display timezone, while
// staying tenant-scoped. Adding a booking can carry a service label, and a cancelled booking cannot be cancelled twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './helpers/load-source.ts';
import * as errors from '../../server/runtime/errors.ts';

function fixture(){
 const tables:any={
  Workspace:[{id:'A',owner_email:'owner@example.invalid',status:'active',display_timezone:'America/New_York'},{id:'B',status:'active'}],
  CallbackRequest:[
   {id:'r1',workspace_id:'A',name:'Sarah',start:'2026-12-08T10:00:00.000Z',end:'2026-12-08T11:30:00.000Z',status:'Scheduled',reservation_state:'reserved',provider:'internal',appointment_kind:'appointment',service_label:'Initial consultation'},
   {id:'r2',workspace_id:'A',name:'Amira',start:'2026-12-10T14:30:00.000Z',end:'2026-12-10T15:15:00.000Z',status:'New',reservation_state:'unknown',provider:'internal',appointment_kind:'appointment',lead_id:'l1'},
   {id:'r3',workspace_id:'A',name:'Old',start:'2026-12-11T11:00:00.000Z',end:'2026-12-11T12:00:00.000Z',status:'Cancelled',reservation_state:'none',provider:'internal'},
   {id:'r4',workspace_id:'B',name:'Other tenant',start:'2026-12-08T10:00:00.000Z',end:'2026-12-08T11:00:00.000Z',status:'Scheduled',reservation_state:'reserved',provider:'internal',service_label:'Secret'},
  ],
  LeadRequest:[{id:'l1',workspace_id:'A',service_label:'Dress fitting'},{id:'l2',workspace_id:'B',service_label:'Other'}],
  // Staff confirmation reads the published calendar settings (RC2: a connected Outlook calendar is written to); none here.
  OAuthConnection:[],CalendarException:[],CallbackActivity:[],CallbackConfig:[],
 };
 const matches=(r:any,q:any)=>Object.entries(q).every(([k,v]:any)=>v&&typeof v==='object'?Object.entries(v).every(([op,val]:any)=>op==='$in'?val.includes(r[k]):op==='$gte'?r[k]>=val:op==='$lt'?r[k]<val:op==='$ne'?r[k]!==val:false):r[k]===v);
 const queries:any[]=[];
 const entity=(name:string)=>({
  get:async(id:string)=>{const row=tables[name].find((r:any)=>r.id===id);if(!row)throw Error('missing');return structuredClone(row);},
  filter:async(q:any)=>{queries.push([name,q]);return tables[name].filter((r:any)=>matches(r,q)).map((r:any)=>structuredClone(r));},
  create:async(row:any)=>{const saved={...row,id:name+tables[name].length};tables[name].push(saved);return saved;},
  update:async(id:string,values:any)=>Object.assign(tables[name].find((r:any)=>r.id===id),values),
 });
 const store={entity,atomic:async(_k:string,fn:any)=>fn()};
 return {tables,queries,store};
}
async function handler(f:any,confirm=async()=>({})){
 return (await loadSource('server/functions/manageInternalCalendar/entry.ts',{
  '../../shared/callback-service.ts':{offerSlots:async()=>({slots:[],busy:[],reason:''})},
  '../../shared/callback-config.ts':{callbackSnapshot:async()=>({hours:['1:09:00-17:00'],timezone:'Europe/London',provider:'internal',version:3})},
  '../../runtime/client.ts':{createClientFromRequest:()=>({})},
  '../../shared/pilot.ts':{requestUser:async()=>({id:'owner'})},
  '../../shared/access.ts':{authorizeWorkspace:async(_c:any,_u:any,id:string)=>({workspace:f.tables.Workspace.find((w:any)=>w.id===id)})},
  '../../runtime/store.ts':f.store,
  '../../runtime/errors.ts':errors,
  '../../shared/internal-calendar.ts':{confirmInternalAppointment:confirm,appointmentTime:(v:string)=>v},
  '../../shared/callback-calendar.ts':{blockedTimes:async()=>[],overlaps:()=>false},
  '../../shared/appointment-mail.ts':{sendAppointmentConfirmation:async()=>({})},
 })).default;
}
const call=(fn:any,body:any)=>fn(new Request('http://x/',{method:'POST',body:JSON.stringify(body)}));

test('calendar list includes cancelled bookings, service labels, reservation state and the display timezone, tenant-scoped',async()=>{
 const f=fixture(),fn=await handler(f);
 const response=await call(fn,{workspaceId:'A',action:'list',from:'2026-12-06T00:00:00.000Z',to:'2026-12-15T00:00:00.000Z'});
 assert.equal(response.status,200);const data=await response.json();
 assert.deepEqual(data.items.map((i:any)=>[i.id,i.status,i.reservation,i.service]),[['r1','Scheduled','reserved','Initial consultation'],['r2','New','unknown','Dress fitting'],['r3','Cancelled','none','Callback']]);
 assert.equal(data.displayTimezone,'America/New_York');assert.equal(data.timezone,'Europe/London');assert.deepEqual(data.hours,['1:09:00-17:00']);
 assert.ok(!JSON.stringify(data).includes('Secret')&&!JSON.stringify(data).includes('Other tenant'),'another tenant\'s bookings never appear');
 const leadQuery=f.queries.find(([name,q]:any)=>name==='LeadRequest'&&q.id)[1];
 assert.equal(leadQuery.workspace_id,'A','service lookups are scoped to the workspace');assert.deepEqual(leadQuery.id.$in,['l1'],'only leads without a booking service label are looked up');
});

test('calendar display timezone falls back to the callback timezone',async()=>{
 const f=fixture();delete f.tables.Workspace[0].display_timezone;
 const data=await (await call(await handler(f),{workspaceId:'A',action:'list',from:'2026-12-06T00:00:00.000Z',to:'2026-12-15T00:00:00.000Z'})).json();
 assert.equal(data.displayTimezone,'Europe/London');
});

test('a cancelled booking cannot be cancelled again, and a live one still cancels',async()=>{
 const f=fixture(),fn=await handler(f);
 const again=await call(fn,{workspaceId:'A',action:'cancel',bookingId:'r3'});
 assert.equal(again.status,409);assert.match((await again.json()).error,/already cancelled/);
 const live=await call(fn,{workspaceId:'A',action:'cancel',bookingId:'r1'});
 assert.equal(live.status,200);assert.equal(f.tables.CallbackRequest[0].status,'Cancelled');
 const other=await call(fn,{workspaceId:'A',action:'cancel',bookingId:'r4'});assert.equal(other.status,403);
});

test('adding a booking stores its service label',async()=>{
 const f=fixture();
 const calendar=await loadSource('server/shared/calendar.ts',{});
 const schema=await loadSource('server/shared/callback-schema.ts',{});
 const internal=await loadSource('server/shared/internal-calendar.ts',{'./callback-calendar.ts':{blockedTimes:async()=>[],overlaps:()=>false},'../runtime/store.ts':f.store,'../runtime/errors.ts':errors,'./callback-schema.ts':schema,'./calendar.ts':calendar,'./appointment-mail.ts':{sendAppointmentConfirmation:async(id:string)=>f.tables.CallbackRequest.find((r:any)=>r.id===id)}});
 const day=new Date(Date.now()+86400000*6).toISOString().slice(0,10);
 const row=await internal.confirmInternalAppointment(f.tables.Workspace[0],{name:'Jo Bloggs',email:'jo@example.invalid',phone:'+447700900123',localStart:day+'T11:00',timezone:'Europe/London',duration:45,buffer:0,consent:true,idempotencyKey:'synthetic-calendar-0001',service:'  Bridal consultation  '},'owner');
 assert.equal(row.service_label,'Bridal consultation');
 const plain=await internal.confirmInternalAppointment(f.tables.Workspace[0],{name:'Sam Smith',email:'sam@example.invalid',phone:'+447700900124',localStart:day+'T14:00',timezone:'Europe/London',duration:30,buffer:0,consent:true,idempotencyKey:'synthetic-calendar-0002'},'owner');
 assert.equal(plain.service_label,'');
});
