// AT47 and AT49: a visitor's own booking after it is made. A failed confirmation email is reported separately from the
// booking and can be resent without creating another booking; a cancellation is confirmed first, verified against the
// session's own request and the calendar, and reported only as it actually happened. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as errors from '../../server/runtime/errors.ts';
import * as schema from '../../server/shared/callback-schema.ts';
import * as calendar from '../../server/shared/calendar.ts';

async function setup({failMail=false,failCancel=false}={}){
 const {tables,service,lock}=memoryService({Workspace:[{id:'A',business_name:'Synthetic Garden Rooms',status:'active'},{id:'B',business_name:'Other',status:'active'}]});
 const entity=(name:string)=>{const base=service.entities[name];return {...base,count:async(q:any)=>(await base.filter(q,undefined,10000)).length};};
 const store={entity,atomic:lock,dbContext:new AsyncLocalStorage()},sent:any[]=[],mail_={fail:failMail};
 const mail=await loadSource('server/shared/appointment-mail.ts',{'../runtime/store.ts':store,'../runtime/integrations.ts':{sendEmail:async(message:any)=>{if(mail_.fail)throw Error('Synthetic SMTP failure');sent.push(message);return {sent:true};}}});
 const realAdapter=await loadSource('server/shared/callback-calendar.ts',{'../runtime/store.ts':store,'../runtime/oauth.ts':{callbackCalendarToken:()=>assert.fail('Internal calendar only')},'./calendar.ts':calendar,'./callback-schema.ts':schema,'../runtime/errors.ts':errors});
 const cancels:any[]=[];
 const adapter={...realAdapter,calendarClient:async(config:any)=>{const client=await realAdapter.calendarClient(config);return {...client,cancel:async(row:any)=>{cancels.push(row.id);if(failCancel)throw Error('Synthetic calendar outage');return client.cancel(row);}};}};
 const callbacks=await loadSource('server/shared/callback-service.ts',{'../runtime/store.ts':store,'./callback-calendar.ts':adapter,'./calendar.ts':calendar,'./callback-schema.ts':schema,'../runtime/errors.ts':errors,'./appointment-mail.ts':mail,'./team-handover.ts':{assignHandover:async(_s:any,_w:any,_t:any,row:any)=>row}});
 const config={...schema.DEFAULT_CALLBACK,provider:'internal',host_workspace_id:'A',host_account_id:'internal:A',fields:[]};
 const start=new Date(Date.now()+5*86400000).toISOString(),slot={start,end:new Date(Date.parse(start)+15*60000).toISOString(),reserved_end:new Date(Date.parse(start)+25*60000).toISOString()};
 const workspace=await entity('Workspace').get('A');
 const conversation=await entity('Conversation').create({workspace_id:'A',voice_form:{kind:'appointment',bookInCalendar:true,phase:'submitting'},callback_offers:[slot],callback_offers_until:new Date(Date.now()+600000).toISOString()});
 const body={name:'Alex Example',email:'alex@example.invalid',phone:'07700900123',details:'Garden studio',start,idempotencyKey:'synthetic-appointment-0001',confirmed:true,consent:true,answers:{},appointmentKind:'appointment'};
 const book=async()=>{const result=await callbacks.createCallback(workspace,conversation,config,body);return result.row;};
 const fresh=async()=>entity('Conversation').get(conversation.id);
 return {tables,callbacks,workspace,conversation,fresh,book,sent,mail_,cancels,adapter:realAdapter,config,start,slot,entity};
}

test('AT47 booking success and email failure are reported separately, and resending the email never books again',async()=>{
 const ctx=await setup({failMail:true});
 const row=await ctx.book();
 assert.equal(row.status,'Scheduled');assert.equal(row.reservation_state,'reserved');
 const booked=ctx.tables.CallbackRequest[0];
 assert.equal(booked.confirmation_email_state,'failed','The email failure is recorded on its own');
 const message=ctx.callbacks.publicResult(booked).message;
 assert.match(message,/Your appointment is booked for /,'The booking is reported as booked');
 assert.match(message,/I couldn’t send a confirmation email/,'and the email failure separately');
 const conversation=await ctx.fresh();
 assert.ok(conversation.callback_request_ids?.includes(booked.id));
 ctx.mail_.fail=false;
 const resent=await ctx.callbacks.resendVisitorConfirmation(ctx.workspace,conversation);
 assert.equal(resent.outcome,'sent');assert.match(resent.message,/Your appointment is unchanged/);
 assert.equal(ctx.sent.length,1);assert.equal(ctx.tables.CallbackRequest.length,1,'No second booking');
 const busy=await (await ctx.adapter.calendarClient(ctx.config)).busy(ctx.start,ctx.slot.reserved_end);assert.equal(busy.length,1,'One calendar reservation');
 const again=await ctx.callbacks.resendVisitorConfirmation(ctx.workspace,conversation);
 assert.equal(again.outcome,'already_sent');assert.equal(ctx.sent.length,1,'A second request does not send twice');
 const stranger=await ctx.callbacks.resendVisitorConfirmation(ctx.workspace,{...conversation,id:'someone-else'});
 assert.equal(stranger.outcome,'none','Another conversation cannot trigger it');
});

test('AT49 a confirmed appointment is cancelled through the calendar and reported only once that is verified',async()=>{
 const ctx=await setup();
 const row=await ctx.book();
 const conversation=await ctx.fresh();
 const other=await ctx.callbacks.cancelVisitorBooking({id:'B'},conversation);
 assert.equal(other.outcome,'none','Another business cannot cancel it');
 assert.equal((await ctx.callbacks.cancelVisitorBooking(ctx.workspace,{...conversation,id:'someone-else'})).outcome,'none','Another conversation cannot cancel it');
 const result=await ctx.callbacks.cancelVisitorBooking(ctx.workspace,conversation);
 assert.equal(result.outcome,'cancelled');assert.match(result.message,/^Your appointment on .+ has been cancelled\.$/);
 assert.deepEqual(ctx.cancels,[row.id],'The calendar reservation was released');
 const stored=ctx.tables.CallbackRequest[0];assert.equal(stored.status,'Cancelled');assert.equal(stored.reservation_state,'none');
 assert.ok(ctx.tables.CallbackActivity.some((a:any)=>a.action==='Cancelled by visitor'));
 const busy=await (await ctx.adapter.calendarClient(ctx.config)).busy(ctx.start,ctx.slot.reserved_end);assert.equal(busy.length,0,'The time is free again');
 assert.equal((await ctx.callbacks.cancelVisitorBooking(ctx.workspace,conversation)).outcome,'already_cancelled');
});

test('AT49 a cancellation the calendar does not confirm is reported as unconfirmed, never as cancelled',async()=>{
 const ctx=await setup({failCancel:true});
 await ctx.book();
 const result=await ctx.callbacks.cancelVisitorBooking(ctx.workspace,await ctx.fresh());
 assert.equal(result.outcome,'unverified');assert.match(result.message,/couldn’t confirm the cancellation .+ may still be booked/);
 assert.equal(ctx.tables.CallbackRequest[0].status,'Scheduled','It is not marked cancelled');
 assert.ok(ctx.tables.CallbackActivity.some((a:any)=>a.action==='Visitor cancellation requires host review'),'The team is asked to check');
});

test('AT49 a booking still being confirmed cannot be cancelled yet, and an enquiry is not mistaken for a booking',async()=>{
 const ctx=await setup();
 await ctx.book();
 await ctx.entity('CallbackRequest').update(ctx.tables.CallbackRequest[0].id,{reservation_state:'unknown'});
 const pending=await ctx.callbacks.cancelVisitorBooking(ctx.workspace,await ctx.fresh());
 assert.equal(pending.outcome,'not_cancellable_yet');assert.equal(ctx.tables.CallbackRequest[0].status,'Scheduled');
 const enquiry=await ctx.callbacks.cancelVisitorBooking(ctx.workspace,{id:'lead-only',workspace_id:'A',lead_id:'lead-1'});
 assert.equal(enquiry.outcome,'not_supported');assert.match(enquiry.message,/enquiry rather than a calendar booking/);
});
