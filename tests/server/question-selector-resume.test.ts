// CH01 regressions (AT11, AT61, AT62): the real chat and resume handlers run against an in-memory
// store with synthetic tenant data (see helpers/chat-fixture.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin,FOLLOW_UP} from './helpers/chat-fixture.ts';

test('AT61 a non-guided tenant reaches qualification through the real question selector',()=>withNonGuidedOrigin(async()=>{
 const {chat,post,tables}=await fixture();
 const response=await post(chat,{message:'Do you install garden offices?'});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.ok(data.bd,'Qualification state must be returned, not swallowed by a failed selector call');
 assert.equal(data.bd.state,'qualifying');
 assert.equal(data.bd.question.key,'need');
 assert.equal(data.bd.question.wording,FOLLOW_UP);
 const conversation=tables.Conversation[0];
 assert.deepEqual(conversation.bd_asked_keys,['need']);
 assert.equal(conversation.bd_pending_question.key,'need');
 assert.equal(conversation.bd_pending_question.wording,FOLLOW_UP);
 assert.equal(conversation.bd_pending_question.message_id,data.questionMessageId);
 assert.ok(tables.Message.some(row=>row.id===data.questionMessageId&&row.content===FOLLOW_UP),'The asked question is stored in the transcript');
}));

test('AT62 resume restores the outstanding question instead of selecting an earlier or unasked one',()=>withNonGuidedOrigin(async()=>{
 const {chat,resume,post,tables}=await fixture();
 const first=await (await post(chat,{message:'Do you install garden offices?'})).json();
 assert.equal(first.bd.question.key,'need');
 // The visitor asked for a callback. A later turn asked buying stage; the earlier need question was passed over, not answered.
 const conversation=tables.Conversation[0];
 const wording='Are you still comparing options, or ready to go ahead?';
 Object.assign(conversation,{bd_booking_requested:true,bd_handoff:'accepted',bd_asked_keys:['need','buying_stage'],bd_state:'qualifying',bd_pending_question:{key:'buying_stage',wording,message_id:'message-later',asked_at:new Date().toISOString()}});
 const restored=await (await post(resume,{conversationId:conversation.id,sessionToken:first.sessionToken})).json();
 assert.equal(restored.bd.state,'qualifying');
 assert.equal(restored.bd.question.key,'buying_stage','Resume must not select the earlier need question again');
 assert.equal(restored.bd.question.wording,wording,'The delivered wording is restored, not regenerated');
 assert.equal(restored.bd.questionRestored,true);
}));

test('AT62 an answered pending question is not restored; resume continues from the asked-key ledger',()=>withNonGuidedOrigin(async()=>{
 const {chat,resume,post,tables}=await fixture();
 const first=await (await post(chat,{message:'Do you install garden offices?'})).json();
 Object.assign(tables.Conversation[0],{bd_booking_requested:true,bd_handoff:'accepted'});
 tables.LeadAnswer.push({id:'answer-1',workspace_id:'ws-synthetic',conversation_id:tables.Conversation[0].id,question_key:'need',value:'A home office',source:'visitor',confirmed:true,answered_at:new Date().toISOString()});
 const restored=await (await post(resume,{conversationId:tables.Conversation[0].id,sessionToken:first.sessionToken})).json();
 assert.notEqual(restored.bd.question?.key,'need','An answered question is never restored');
 assert.equal(restored.bd.questionRestored,false);
 assert.equal(restored.bd.question.key,'buying_stage','The next unasked required question follows the answered one');
}));

test('AT11 "What was the question?" repeats the outstanding question once and records the permitted-repeat reason',()=>withNonGuidedOrigin(async()=>{
 const {chat,post,tables,prompts}=await fixture();
 const first=await (await post(chat,{message:'Do you install garden offices?'})).json();
 const promptsBefore=prompts.length;
 const response=await post(chat,{message:'Sorry, what was the question?',conversationId:first.conversationId,sessionToken:first.sessionToken});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.answer,FOLLOW_UP,'The exact delivered wording is repeated');
 assert.equal(data.answerStatus,'repeat_question');
 assert.equal(data.bd.question.key,'need');
 assert.equal(data.questionMessageId,'','The repeated wording is the reply itself, not a second duplicate message');
 assert.equal(prompts.length,promptsBefore,'Repeating a stored question needs no model call');
 const conversation=tables.Conversation[0];
 assert.deepEqual(conversation.bd_asked_keys,['need']);
 assert.equal(conversation.bd_question_repeats.length,1);
 assert.deepEqual({key:conversation.bd_question_repeats[0].key,reason:conversation.bd_question_repeats[0].reason},{key:'need',reason:'visitor_requested_repeat'});
 assert.equal(tables.Message.filter(row=>row.role==='agent'&&row.content===FOLLOW_UP).length,2,'Original question plus one requested repeat');
}));

test('AT11 a repeat request with no outstanding question does not invent one',()=>withNonGuidedOrigin(async()=>{
 const {chat,post,tables}=await fixture();
 const data=await (await post(chat,{message:'What was the question?'})).json();
 assert.notEqual(data.answerStatus,'repeat_question');
 assert.equal(tables.Conversation[0].bd_question_repeats,undefined);
}));
