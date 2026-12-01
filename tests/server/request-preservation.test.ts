// CH04 coverage: an open request keeps its identity through side questions, different matching evidence and
// temporary retrieval failures; resume returns the latest messages with a cursor for older history.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {readState} from '../../server/shared/conversation-state.ts';

const PRICE='Garden offices start from £18,000 including VAT; groundworks are quoted separately.';

async function openRequest(ctx){
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices? My email is jo@example.invalid'})).json();
 const conversation=ctx.tables.Conversation[0];
 assert.ok(conversation.approved_handoff_scope_key,'The first answer establishes the service');
 // Required qualification is complete, the visitor has asked for a callback and the form is part-way through.
 for(const [key,value] of [['need','A garden office'],['buying_stage','ready'],['timeframe','soon']])ctx.tables.LeadAnswer.push({id:'a-'+key,workspace_id:'ws-synthetic',conversation_id:conversation.id,question_key:key,value,source:'visitor',confirmed:true,answered_at:new Date().toISOString()});
 Object.assign(conversation,{bd_booking_requested:true,bd_handoff:'accepted',bd_state:'details_required',
  voice_form:{version:3,phase:'field',kind:'callback',scopeKey:conversation.approved_handoff_scope_key,values:{name:'Jo Synthetic'},answered:['name']}});
 return {first,conversation,scope:conversation.approved_handoff_scope_key};
}

test('AT09 a price question midway through a request answers from evidence and keeps the request and draft',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const {first,conversation,scope}=await openRequest(ctx);
 ctx.setPassage(PRICE);
 const response=await ctx.post(ctx.chat,{message:'How much does a garden office cost?',conversationId:first.conversationId,sessionToken:first.sessionToken});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.grounded,true,'The price question is answered from approved evidence');
 assert.equal(conversation.approved_handoff_scope_key,scope,'Different matching evidence does not move the request');
 assert.equal(conversation.bd_booking_requested,true);
 assert.equal(conversation.bd_handoff,'accepted');
 assert.equal(conversation.voice_form.phase,'field','The draft is not deleted');
 assert.deepEqual(conversation.voice_form.values,{name:'Jo Synthetic'});
 assert.equal(data.bd.detailsRequired,true,'The widget keeps showing the open request');
}));

test('AT63 a temporary retrieval failure during collection keeps the draft and says the detail could not be checked',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const {first,conversation,scope}=await openRequest(ctx);
 ctx.setAnswerUnavailable(true);
 const data=await (await ctx.post(ctx.chat,{message:'Is planning permission included?',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.match(data.answer,/couldn.t check that right now/i,'The failure is reported, not replaced by a form prompt');
 assert.equal(data.bd.requestPreserved,true);
 assert.equal(conversation.approved_handoff_scope_key,scope);
 assert.equal(conversation.bd_booking_requested,true);
 assert.equal(conversation.voice_form.phase,'field');
}));

test('AT10 an explicit request for a different service starts a new request but keeps contact facts',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const {first,conversation,scope}=await openRequest(ctx);
 ctx.setPassage('Synthetic Garden Rooms also builds insulated garden studios for music and art.');
 await ctx.post(ctx.chat,{message:'Actually, can someone call me about a garden studio instead?',conversationId:first.conversationId,sessionToken:first.sessionToken});
 assert.notEqual(conversation.approved_handoff_scope_key,scope,'The new service becomes the request identity');
 assert.equal(readState(conversation).facts['contact.email'].value,'jo@example.invalid','General contact facts remain');
}));

test('AT66 resume returns the latest 200 messages, newest last, with a cursor for older history',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const {first,conversation}=await openRequest(ctx);
 delete conversation.voice_form;
 const base=Date.parse('2026-12-01T09:00:00.000Z');
 ctx.tables.Message=ctx.tables.Message.filter(row=>row.conversation_id!==conversation.id);
 for(let i=0;i<250;i++)ctx.tables.Message.push({id:'m-'+i,workspace_id:'ws-synthetic',conversation_id:conversation.id,role:i%2?'agent':'visitor',content:'Message '+i,created_date:new Date(base+i*1000).toISOString()});
 const latest=await (await ctx.post(ctx.resume,{conversationId:conversation.id,sessionToken:first.sessionToken})).json();
 assert.equal(latest.messages.length,200);
 assert.equal(latest.messages.at(-1).content,'Message 249','The current turn is visible');
 assert.equal(latest.messages[0].content,'Message 50');
 assert.equal(latest.history.hasOlder,true);
 const older=await (await ctx.post(ctx.resume,{conversationId:conversation.id,sessionToken:first.sessionToken,before:latest.history.before})).json();
 assert.equal(older.messages.length,50);
 assert.equal(older.messages[0].content,'Message 0');
 assert.equal(older.messages.at(-1).content,'Message 49');
 assert.equal(older.history.hasOlder,false);
 assert.equal(older.bd,undefined,'A history page returns messages only');
}));
