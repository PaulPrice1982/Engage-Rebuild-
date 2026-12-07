// CH03 coverage: durable turn identity, stale-work rejection, short locks and the action attempt ledger.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import * as turns from '../../server/shared/conversation-turns.ts';
import * as attempts from '../../server/shared/action-attempts.ts';
import {readState} from '../../server/shared/conversation-state.ts';

// A per-key mutex standing in for the SQL application lock.
function keyedLock(){
 const tails=new Map<string,Promise<any>>();const held:string[]=[];
 const run=(key:string,work:()=>Promise<any>)=>{const previous=tails.get(key)||Promise.resolve();const next=previous.catch(()=>{}).then(async()=>{held.push(key);try{return await work();}finally{held.splice(held.indexOf(key),1);}});tails.set(key,next);return next;};
 return {run,held};
}

test('turn records strip the session token and decide replays deterministically',()=>{
 let list=turns.startTurn([],{id:'turn-aaaaaaaa',revision:1});
 assert.equal(turns.replayDecision(list,'turn-aaaaaaaa').body.pending,true);
 list=turns.finishTurn(list,'turn-aaaaaaaa',{status:'completed',messageId:'m1',response:{answer:'Hello',sessionToken:'secret-token-value'}});
 assert.ok(!list[0].response.includes('secret-token-value'),'A session token is never persisted with a turn');
 assert.deepEqual(turns.replayDecision(list,'turn-aaaaaaaa'),{kind:'replay',status:200,body:{answer:'Hello'}});
 assert.equal(turns.replayDecision(turns.finishTurn(list,'turn-aaaaaaaa',{status:'superseded'}),'turn-aaaaaaaa').body.superseded,true);
 const old=[{id:'turn-bbbbbbbb',status:'running',at:new Date(Date.now()-turns.ABANDONED_AFTER_MS-1000).toISOString()}];
 assert.equal(turns.replayDecision(old,'turn-bbbbbbbb').body.abandoned,true);
 assert.equal(turns.validTurnId('short'),'');
 assert.equal(turns.replayDecision(list,''),null);
 assert.equal(turns.startTurn(Array.from({length:40},(_,i)=>({id:'t'+i})),{id:'new-turn-id',revision:41}).length,turns.TURN_LIMIT);
});

test('AT44 and AT59 a retried turn returns its recorded reply without a second answer',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId:'turn-first-0001'})).json();
 const body={message:'How long does installation take?',turnId:'turn-second-0002',conversationId:first.conversationId,sessionToken:first.sessionToken};
 const original=await (await ctx.post(ctx.chat,body)).json();
 const messagesBefore=ctx.tables.Message.length,promptsBefore=ctx.prompts.length;
 const retried=await ctx.post(ctx.chat,body);
 assert.equal(retried.status,200);
 const replay=await retried.json();
 assert.equal(replay.replayed,true);
 assert.equal(replay.messageId,original.messageId);
 assert.equal(replay.answer,original.answer);
 assert.equal(replay.sessionToken,first.sessionToken,'The caller\'s own token is returned; none is stored');
 assert.equal(ctx.tables.Message.length,messagesBefore,'No duplicate visitor or agent message');
 assert.equal(ctx.prompts.length,promptsBefore,'No second model call');
 const stored=JSON.stringify(ctx.tables.Conversation[0].chat_turns);
 assert.ok(!stored.includes(first.sessionToken));
 assert.equal(ctx.tables.Conversation[0].input_revision,2);
}));

test('AT19 and AT70 an answer overtaken by newer input is discarded, while its accepted facts are kept',()=>withNonGuidedOrigin(async()=>{
 let overtake=false;
 const ctx=await fixture({beforeAnswer:async()=>{if(overtake){overtake=false;const conversation=ctx.tables.Conversation[0];conversation.input_revision=(conversation.input_revision||0)+1;}}});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId:'turn-first-0001'})).json();
 const agentBefore=ctx.tables.Message.filter(row=>row.role==='agent').length;
 const pendingBefore=structuredClone(ctx.tables.Conversation[0].bd_pending_question);
 overtake=true; // Another tab's message is accepted while this answer is being generated.
 const response=await ctx.post(ctx.chat,{message:'Do you install them? Email me at jo@example.invalid',turnId:'turn-stale-0002',conversationId:first.conversationId,sessionToken:first.sessionToken});
 assert.equal(response.status,409);
 assert.equal((await response.json()).superseded,true);
 const conversation=ctx.tables.Conversation[0];
 assert.equal(ctx.tables.Message.filter(row=>row.role==='agent').length,agentBefore,'The stale answer and its question are never shown as current');
 assert.deepEqual(conversation.bd_pending_question,pendingBefore,'A stale turn cannot change the outstanding question');
 assert.equal(conversation.chat_turns.find(t=>t.id==='turn-stale-0002').status,'superseded');
 assert.equal(readState(conversation).facts['contact.email'].value,'jo@example.invalid','Facts from accepted visitor input are kept');
 const retry=await ctx.post(ctx.chat,{message:'Do you install them? Email me at jo@example.invalid',turnId:'turn-stale-0002',conversationId:first.conversationId,sessionToken:first.sessionToken});
 assert.equal(retry.status,409,'A retry of a superseded turn reports it rather than answering late');
}));

test('AT64 one visitor\'s answer generation does not hold a lock that delays another visitor of the same tenant',()=>withNonGuidedOrigin(async()=>{
 const locks=keyedLock();
 let releaseA:()=>void;const aWaiting=new Promise<void>(resolve=>{releaseA=resolve;});
 let heldDuringGeneration:string[]=[];
 // B starts once A is provably generating (was a fixed 20 ms wait: A's first turn now takes longer than that to reach the
 // model, so A's snapshot caught B's own short admission lock, which is not a lock held by A).
 let aGenerating:()=>void;const aStarted=new Promise<void>(resolve=>{aGenerating=resolve;});
 let calls=0;
 const ctx=await fixture({beforeAnswer:async()=>{if(++calls===1){heldDuringGeneration=[...locks.held];aGenerating!();await aWaiting;}}});
 const options={admit:(work,key)=>locks.run(String(key),work),lock:(key,work)=>locks.run(key,work)};
 const visitorA=ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId:'turn-visitor-a1'},options);
 await aStarted;
 const visitorB=await Promise.race([ctx.post(ctx.chat,{message:'Do you install garden studios?',turnId:'turn-visitor-b1'},options),new Promise((_,reject)=>setTimeout(()=>reject(Error('Visitor B was blocked behind visitor A')),3000))]);
 assert.equal((visitorB as Response).status,200,'Visitor B completes while visitor A is still generating');
 releaseA!();
 assert.equal((await visitorA).status,200);
 assert.deepEqual(heldDuringGeneration,[],'No admission or conversation lock is held during model work');
 assert.equal(ctx.tables.Conversation.length,2);
}));

test('AT41, AT44 and AT45 the action ledger records one attempt per reviewed summary and treats lost responses as unknown',()=>{
 const first=attempts.beginAttempt([],{action:'callback_booking',reviewDigest:'digest-1',idempotencyKey:'key-1',at:'2026-12-01T10:00:00.000Z'});
 assert.equal(first.attempt.status,'running');
 assert.equal(attempts.outcomeFor(null),'unknown','A thrown or missing response is not a failure');
 assert.equal(attempts.outcomeFor(502),'unknown');
 assert.equal(attempts.outcomeFor(409),'failed');
 assert.equal(attempts.outcomeFor(200),'succeeded');
 const lost=attempts.settleAttempt(first.attempts,first.attempt.id,{status:'unknown',httpStatus:502});
 const retry=attempts.beginAttempt(lost,{action:'callback_booking',reviewDigest:'digest-1',idempotencyKey:'key-1',at:'2026-12-01T10:01:00.000Z'});
 assert.equal(retry.attempt.reconciles,first.attempt.id,'The retry is recorded as a reconciliation of the unknown attempt');
 assert.equal(retry.attempt.idempotency_key,'key-1','The same idempotency key is reused');
 const done=attempts.settleAttempt(retry.attempts,retry.attempt.id,{status:'succeeded',httpStatus:200,receipt:{request_id:'r1'}});
 const again=attempts.beginAttempt(done,{action:'callback_booking',reviewDigest:'digest-1',idempotencyKey:'key-1'});
 assert.equal(again.alreadySucceeded,true,'A succeeded summary is not attempted as new work');
 assert.equal(again.attempts.length,2);
 assert.throws(()=>attempts.settleAttempt(done,retry.attempt.id,{status:'booked'}));
});
