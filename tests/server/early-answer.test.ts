// Speed step 1: a typed turn can show its checked answer before the follow-up question and storage finish. The HTTP
// reply carries only a grounded answer released by the normal checks; the turn still completes and records its full
// result, which the widget collects by resending the same turnId. Turns without an early answer reply as before.
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withEarlyAnswer,earlyAnswerPayload} from '../../server/shared/early-answer.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

test('only a complete early answer with its conversation and session can be sent early',()=>{
 assert.equal(earlyAnswerPayload(null),null);
 assert.equal(earlyAnswerPayload({answer:'Yes.',conversationId:'c1'}),null,'Without the session the widget could not continue');
 assert.equal(earlyAnswerPayload({answer:'  ',conversationId:'c1',sessionToken:'s'}),null);
 assert.deepEqual(earlyAnswerPayload({answer:'Yes, we do.',conversationId:'c1',sessionToken:'s',turnId:'t1',sources:['Services'],text:'ignored'}),
  {answer:'Yes, we do.',partial:true,conversationId:'c1',sessionToken:'s',turnId:'t1',sources:['Services'],grounded:true,answerStatus:'answered'});
});

test('the early reply is sent as soon as the answer is released, and the turn carries on to completion',async()=>{
 let finish:any;const finished=new Promise(resolve=>{finish=resolve;});
 const response=await withEarlyAnswer(async onAnswerReady=>{
  onAnswerReady({answer:'Yes, we do.',conversationId:'c1',sessionToken:'s'});
  await new Promise(resolve=>setTimeout(resolve,20));finish(true);
  return Response.json({answer:'Yes, we do.\n\nWhen is the wedding?'});
 });
 const body=await response.json();
 assert.equal(body.partial,true);assert.equal(body.answer,'Yes, we do.');
 assert.equal(await finished,true,'The rest of the turn still runs');
});

test('a turn with no early answer replies exactly as before, including errors',async()=>{
 const plain=await withEarlyAnswer(async()=>Response.json({answer:'Which service do you mean?',answerStatus:'clarification'}));
 assert.equal((await plain.json()).partial,undefined);
 const invalid=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'x'});return Response.json({answer:'full'});});
 assert.equal((await invalid.json()).answer,'full','An incomplete release never replaces the normal reply');
 await assert.rejects(withEarlyAnswer(async()=>{throw Error('boom');}),/boom/);
});

test('end to end: the chat handler releases the checked answer with its session, then the same turnId returns the full reply',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const turnId='turn-early-0001';
 const early=await withEarlyAnswer(onAnswerReady=>ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId},{onAnswerReady}));
 const first=await early.json();
 assert.equal(first.partial,true,'The answer was sent before the turn finished');assert.equal(first.grounded,true);assert.equal(typeof first.answer,'string');assert.ok(first.answer.length>0);
 assert.ok(first.conversationId&&first.sessionToken,'The widget can continue the conversation');
 // Collect the rest exactly as the widget does: resend the same turnId until the recorded result is ready.
 let full:any=null;
 for(let attempt=0;attempt<40&&!full;attempt++){
  const response=await ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId,conversationId:first.conversationId,sessionToken:first.sessionToken});
  const data=await response.json();
  if(response.status===200)full=data;else{assert.equal(data.pending,true);await new Promise(resolve=>setTimeout(resolve,25));}
 }
 assert.ok(full,'The full reply is recorded and replayed');
 assert.ok(full.answer.startsWith(first.answer),'The full reply begins with the answer already shown');
 assert.ok(full.messageId);
 const visitorMessages=ctx.tables.Message.filter((row:any)=>row.role==='visitor');
 assert.equal(visitorMessages.length,1,'Collecting the rest never creates a second visitor message');
}));
