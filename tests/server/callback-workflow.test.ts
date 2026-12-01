import * as team from '../../server/shared/team-handover.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {AsyncLocalStorage} from 'node:async_hooks';
import ts from 'typescript';
import {slotLabel} from '../../server/shared/calendar.ts';
import * as schema from '../../server/shared/callback-schema.ts';
import {HttpError,fail} from '../../server/runtime/errors.ts';
import {candidateSlots,freeSlots,overlaps} from '../../server/shared/callback-calendar.ts';
// Execute the real workflow with transactional synthetic storage and deterministic providers.
async function fixture(){
 const tables:any={},ctx=new AsyncLocalStorage(),pending:any={};let serial=0;
 const matches=(r:any,q:any)=>Object.entries(q||{}).every(([k,v]:any)=>v&&typeof v==='object'?(v.$in?v.$in.includes(r[k]):v.$lte?r[k]<=v.$lte:false):r[k]===v);
 const db:any={failReserved:false};
 const entity=(name:string)=>({
  get:async(id:string)=>{const r=(tables[name]||[]).find((r:any)=>r.id===id);if(!r)throw new HttpError(404,'Missing');return structuredClone(r);},
  filter:async(q:any={},sort?:any,limit=10000)=>(tables[name]||[]).filter((r:any)=>matches(r,q)).slice(0,limit).map((r:any)=>structuredClone(r)),
  count:async(q:any)=>(tables[name]||[]).filter((r:any)=>matches(r,q)).length,
  create:async(v:any)=>{const r={...structuredClone(v),id:'synthetic-'+ ++serial,created_date:new Date().toISOString()};(tables[name]??=[]).push(r);return structuredClone(r);},
  update:async(id:string,v:any)=>{if(db.failReserved&&v.reservation_state==='reserved'){db.failReserved=false;throw Error('Synthetic database unavailable');}const r=(tables[name]||[]).find((r:any)=>r.id===id);if(!r)throw Error('Missing');Object.assign(r,structuredClone(v));return structuredClone(r);},
 });
 const atomic=async(key:string,work:any)=>{if(ctx.getStore())return work();const previous=pending[key]||Promise.resolve();let release:any;pending[key]=new Promise(r=>release=r);await previous;const snapshot=structuredClone(tables);try{return await ctx.run(true,work);}catch(e){for(const k of Object.keys(tables))delete tables[k];Object.assign(tables,snapshot);throw e;}finally{release();}};
 const events=new Map();let writes=0,busy:any[]=[],lost=false;
 const provider={find:async(r:any)=>events.get(r.id)||null,busy:async()=>busy,reserve:async(r:any)=>{writes++;const e={id:'event-'+r.id,start_utc:r.start,end_utc:r.reserved_end};events.set(r.id,e);if(lost){lost=false;throw Error('Synthetic lost provider response');}return e;}};
 const modules:any={'./team-handover.ts':team,'./calendar.ts':{slotLabel},'./appointment-mail.ts':{sendAppointmentConfirmation:async id=>entity('CallbackRequest').get(id)},'../runtime/store.ts':{entity,atomic},'./callback-calendar.ts':{blockedTimes:async workspaceId=>(await entity('CalendarException').filter({workspace_id:workspaceId,scope:'callback',active:true})).map(r=>({start:r.start_utc,end:r.end_utc})),calendarClient:async()=>provider,candidateSlots,freeSlots,overlaps},'./callback-schema.ts':schema,'../runtime/errors.ts':{HttpError,fail}};
 const source=await readFile('server/shared/callback-service.ts','utf8');let transformed=source;
 for(const match of source.matchAll(/import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?/g)){const key='__callback_test_'+ ++serial;(globalThis as any)[key]=modules[match[2]];transformed=transformed.replace(match[0],`const {${match[1]}}=globalThis[${JSON.stringify(key)}];`);}
 const js=ts.transpileModule(transformed,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 const service=await import('data:text/javascript;base64,'+Buffer.from(js+'\n// fixture '+Math.random()).toString('base64'));
 const config={...schema.DEFAULT_CALLBACK,version:1,provider:'outlook',host_account_id:'host',fields:[]};
 const workspace={id:'A'},start=new Date(Date.now()+86400000).toISOString(),slot={start,end:new Date(Date.parse(start)+900000).toISOString(),reserved_end:new Date(Date.parse(start)+1500000).toISOString()};
 const conversation=await entity('Conversation').create({workspace_id:'A',callback_offers:[slot],callback_offers_until:new Date(Date.now()+600000).toISOString()});
 const body={idempotencyKey:'synthetic-request-0001',name:'Alex',email:'alex@example.com',phone:'+447700900123',answers:{},confirmed:true,consent:true,start};
 return {service,db,entity,tables,provider,workspace,conversation,config,body,events,get writes(){return writes;},loseResponse(){lost=true;},setBusy(v:any){busy=v;}};
}
test('simultaneous retries create one contact, one request and one provider reservation',async()=>{
 const f=await fixture();const rows=await Promise.all([f.service.createCallback(f.workspace,f.conversation,f.config,f.body),f.service.createCallback(f.workspace,f.conversation,f.config,f.body)]);
 assert.equal(rows[0].row.id,rows[1].row.id);assert.equal(f.tables.Contact.length,1);assert.equal(f.tables.CallbackRequest.length,1);assert.equal(f.writes,1);assert.equal(f.tables.CallbackRequest[0].status,'Scheduled');
 await assert.rejects(()=>f.service.createCallback(f.workspace,f.conversation,f.config,{...f.body,name:'Changed'}),/different details/);
 const manual=await f.service.createCallback(f.workspace,f.conversation,f.config,{...f.body,idempotencyKey:'synthetic-request-0002',start:''});assert.equal(manual.row.reservation_state,'none');assert.equal(f.tables.Contact.length,1);assert.equal(f.tables.CallbackRequest.length,2);
 const other=await f.entity('Conversation').create({workspace_id:'B'});await f.service.createCallback({id:'B'},other,f.config,{...f.body,start:''});assert.equal(f.tables.Contact.length,2,'contacts cannot merge across tenants');
});
test('holds prevent competing requests from reserving the same host time',async()=>{
 const f=await fixture();await f.service.createCallback(f.workspace,f.conversation,f.config,f.body);
 await assert.rejects(()=>f.service.createCallback(f.workspace,f.conversation,f.config,{...f.body,idempotencyKey:'synthetic-request-0003'}),/just taken/);assert.equal(f.writes,1);
});
test('lost provider response retains its hold and recovery finds the original event',async()=>{
 const f=await fixture();f.loseResponse();const result=await f.service.createCallback(f.workspace,f.conversation,f.config,f.body);
 assert.equal(result.row.reservation_state,'unknown');assert.equal(f.service.publicResult(result.row).pending,true);assert(!f.service.publicResult(result.row).message.startsWith('Your callback is scheduled'));
 assert.equal((await f.service.activeHolds('host')).length,1);
 await f.entity('CallbackRequest').update(result.row.id,{next_attempt_at:new Date(Date.now()-1000).toISOString(),processing_until:''});
 const recovered=await f.service.recoverCallback(result.row.id);assert.equal(recovered.status,'Scheduled');assert.equal(f.writes,1,'recovery must not create another provider event');
});
test('provider success followed by failed CRM finalization cannot produce false confirmation',async()=>{
 const f=await fixture();f.db.failReserved=true;const result=await f.service.createCallback(f.workspace,f.conversation,f.config,f.body);
 assert.equal(result.row.reservation_state,'unknown');assert.equal(f.events.size,1);assert.equal(f.tables.CallbackRequest[0].status,'Needs follow-up');
 await f.entity('CallbackRequest').update(result.row.id,{next_attempt_at:new Date(Date.now()-1000).toISOString()});assert.equal((await f.service.recoverCallback(result.row.id)).reservation_state,'reserved');assert.equal(f.writes,1);
});
test('changed slots, expired offers, invalid input and missing consent never create reservations',async()=>{
 const f=await fixture();f.setBusy([{start:f.body.start,end:new Date(Date.parse(f.body.start)+3600000).toISOString()}]);const result=await f.service.createCallback(f.workspace,f.conversation,f.config,f.body);assert.equal(result.row.status,'Needs follow-up');assert.equal(f.writes,0);
 await assert.rejects(()=>f.service.createCallback(f.workspace,f.conversation,f.config,{...f.body,idempotencyKey:'synthetic-request-0004',consent:false}),/agree/);
 const invalid=await f.service.createCallback(f.workspace,f.conversation,f.config,{...f.body,email:'bad'});assert(invalid.errors.email);
 await f.entity('Conversation').update(f.conversation.id,{callback_offers_until:'invalid'});
 await assert.rejects(()=>f.service.createCallback(f.workspace,f.conversation,f.config,{...f.body,idempotencyKey:'synthetic-request-0005'}),/expired/);
});

test('recovery cannot confirm a reservation moved or altered in the provider calendar',async()=>{
 const f=await fixture();f.loseResponse();const result=await f.service.createCallback(f.workspace,f.conversation,f.config,f.body);const event=f.events.get(result.row.id);event.start_utc=new Date(Date.parse(f.body.start)+3600000).toISOString();await f.entity('CallbackRequest').update(result.row.id,{next_attempt_at:new Date(Date.now()-1000).toISOString()});const recovered=await f.service.recoverCallback(result.row.id);assert.equal(recovered.reservation_state,'unknown');assert.equal(recovered.status,'Needs follow-up');assert.equal(f.writes,1);
});

test('manual callback preference is retained and cannot turn into a calendar reservation',async()=>{
 const f=await fixture();const body={...f.body,start:'',preferredTime:'Friday afternoon'};const result=await f.service.createCallback(f.workspace,f.conversation,f.config,body);assert.equal(result.row.preferred_time,'Friday afternoon');assert.equal(result.row.reservation_state,'none');assert.equal(result.row.status,'New');assert.equal(f.writes,0);await assert.rejects(()=>f.service.createCallback(f.workspace,f.conversation,f.config,{...body,preferredTime:'Monday morning'}),/different details/);
});
test('calendar availability uses the published windows, selected date range and occupied capacity',async()=>{
 const f=await fixture(),from=new Date(Date.now()+2*86400000).toISOString(),to=new Date(Date.now()+4*86400000).toISOString();const config={...f.config,hours:['0:09:00-17:00','1:09:00-17:00','2:09:00-17:00','3:09:00-17:00','4:09:00-17:00','5:09:00-17:00','6:09:00-17:00']};
 let offered=await f.service.offerSlots(config,{from,to});assert.ok(offered.slots.length>12);assert.ok(offered.slots.every(slot=>slot.start>=from&&slot.start<to));const first=offered.slots[0];f.setBusy([{start:first.start,end:first.reserved_end}]);offered=await f.service.offerSlots(config,{from,to});assert.ok(!offered.slots.some(slot=>slot.start===first.start));assert.deepEqual((await f.service.offerSlots({...config,provider:'manual'},{from,to})).slots,[]);
});

test('calendar blocks invalidate an older offered callback time before any reservation or contact is written',async()=>{const f=await fixture();await f.entity('CalendarException').create({workspace_id:'B',scope:'callback',active:true,start_utc:f.body.start,end_utc:new Date(Date.parse(f.body.start)+3600000).toISOString()});await f.entity('CalendarException').create({workspace_id:'A',scope:'callback',active:true,start_utc:f.body.start,end_utc:new Date(Date.parse(f.body.start)+3600000).toISOString()});await assert.rejects(()=>f.service.createCallback(f.workspace,f.conversation,f.config,f.body),/now unavailable/);assert.equal(f.writes,0);assert.equal((f.tables.Contact||[]).length,0);});
