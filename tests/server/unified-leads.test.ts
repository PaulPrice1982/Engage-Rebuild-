import test from 'node:test';import assert from 'node:assert/strict';
import {normaliseLead,combineLeads} from '../../server/shared/unified-leads.ts';
import {loadSource} from './helpers/load-source.ts';
import {authorizeWorkspace} from '../../server/shared/access.ts';
import {leadFilters} from '../../server/shared/lead-workspace.ts';
import * as unified from '../../server/shared/unified-leads.ts';
import {defaultBank} from '../../server/shared/bd.ts';
import {handoffQualification,nextHandoffQuestion} from '../../server/shared/handoff.ts';
test('callback and enquiry lead types preserve their original request routes and only explicit booking links collapse',()=>{
 assert.equal(normaliseLead({id:'a',request_type:'enquiry'},'enquiry').type,'Enquiry');assert.equal(normaliseLead({id:'a',request_type:'booking'},'enquiry').type,'Callback');assert.equal(normaliseLead({id:'a',appointment_request:true,request_type:'booking'},'enquiry').type,'Appointment');
 const rows=combineLeads([{id:'callback',lead_id:'lead',status:'Scheduled',start:'2026-12-01T10:00:00Z'},{id:'separate',email:'same@example.invalid'}],[{id:'lead',email:'same@example.invalid',appointment_request:true}]);assert.equal(rows.length,2);assert.equal(rows.find(row=>row.requestId==='lead').status,'Scheduled');assert.equal(rows.find(row=>row.requestId==='lead').source,'enquiry');assert.equal(rows.find(row=>row.requestId==='separate').type,'Callback');
});
test('unified leads enforce tenant access, common filters and hide private request configuration',async()=>{
 const workspace={id:'A',owner_email:'owner@example.invalid'},seen=[];let user:any=null;
 const callback={id:'callback',workspace_id:'A',name:'Alex',status:'New',preferred_time:'Friday afternoon',config:{secret:'private'},idempotency_key:'private',created_date:'2026-11-18'};
 const entity=name=>({get:async()=>workspace,filter:async query=>{seen.push(query);assert.equal(query.workspace_id,'A');return name==='CallbackRequest'?[callback]:[{id:'enquiry',workspace_id:'A',name:'Sam',request_type:'enquiry',created_date:'2026-11-17'}];}});
 const handler=(await loadSource('server/functions/manageLeads/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:new Proxy({},{get:(_,name)=>entity(name)})}})},'../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':{authorizeWorkspace},'../../shared/lead-workspace.ts':{leadFilters},'../../shared/unified-leads.ts':unified})).default;
 const call=body=>handler(new Request('https://dev.example/api',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));assert.equal((await call({})).status,401);user={email:'other@example.invalid'};assert.equal((await call({})).status,403);user={email:workspace.owner_email};
 let response=await call({type:'Callback',search:'Alex',dateFrom:'2026-11-01'}),data=await response.json();assert.equal(response.status,200);assert.equal(data.items.length,1);assert.equal(data.items[0].preferredTime,'Friday afternoon');assert.equal(data.items[0].config,undefined);assert.equal(data.items[0].idempotency_key,undefined);assert.ok(seen.every(query=>query.created_date.$gte==='2026-11-01T00:00:00.000Z'));assert.equal((await call({dateFrom:'bad'})).status,400);assert.equal((await call({type:'Other tenant'})).status,400);
});
test('v0.7 D6: a lead carries its appointment type; Pending and Qualified leads count in To follow up',async()=>{
 assert.equal(normaliseLead({id:'c',appointment_kind:'appointment',answers:{appointment_type:'Bridal try-on'}},'callback').appointmentType,'Bridal try-on');
 assert.equal(normaliseLead({id:'c',service_label:'specialist callback'},'callback').appointmentType,'','the default service label of a plain callback is not a type');
 assert.equal(normaliseLead({id:'e',appointment_request:true,appointment_type:'Fitting'},'enquiry').appointmentType,'Fitting');
 const workspace={id:'A',owner_email:'owner@example.invalid'};
 const rows={CallbackRequest:[{id:'cb',workspace_id:'A',status:'Pending',created_date:'2026-12-07'}],LeadRequest:[{id:'q',workspace_id:'A',appointment_request:true,stage:'qualified',created_date:'2026-12-07'},{id:'qe',workspace_id:'A',request_type:'enquiry',stage:'qualified',created_date:'2026-12-07'},{id:'done',workspace_id:'A',request_type:'enquiry',status:'closed',created_date:'2026-12-06'}]};
 const handler=(await loadSource('server/functions/manageLeads/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:new Proxy({},{get:(_,name)=>({get:async()=>workspace,filter:async()=>rows[name]||[]})})}})},'../../shared/pilot.ts':{requestUser:async()=>({email:workspace.owner_email})},'../../shared/access.ts':{authorizeWorkspace},'../../shared/lead-workspace.ts':{leadFilters},'../../shared/unified-leads.ts':unified})).default;
 const data=await (await handler(new Request('https://dev.example/api',{method:'POST',body:JSON.stringify({workspaceId:'A'})}))).json();
 assert.equal(data.items.find(row=>row.requestId==='q').status,'Pending','an appointment request waiting for the team to confirm a time is Pending');
 assert.equal(data.items.find(row=>row.requestId==='qe').status,'Qualified');
 assert.equal(data.counts.followUp,3,'the pending appointment, the pending callback and the qualified enquiry are to follow up; the closed enquiry is not');
});
test('handoff follows discussion value and direct requests',()=>{
 const config={meta:{goal:'qualify_and_book'},questions:defaultBank()},known={need:'A garden office',buying_stage:'ready'};
 assert.equal(handoffQualification(config,false),false);
 assert.equal(handoffQualification(config,true),true);
 assert.equal(handoffQualification(config,false),false);
 assert.equal(handoffQualification(config,false,true),true);
 assert.equal(handoffQualification({...config,behaviour:{goal:'answer_only'}},true),false);
 assert.equal(nextHandoffQuestion(config,known,{qualified:true,declined:true,requesting:false}),null);
});
