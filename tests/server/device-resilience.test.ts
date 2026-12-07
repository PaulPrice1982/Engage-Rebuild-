// P2-07 resilience across devices and channels. The addendum scenario: switch from voice to text while an answer is
// being looked up, correct a fact in text, return to voice. Only the current result is delivered, no answered question
// is asked again and nothing is duplicated. Reconnecting devices see uncertain bookings, and missing browser features
// are named rather than hidden. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {readState} from '../../server/shared/conversation-state.ts';
import {actionSummary,UNCERTAIN_ACTION_MESSAGE} from '../../server/shared/action-attempts.ts';
import {deviceSupport,missingForVoice,unsupportedMessage} from '../../src/lib/deviceSupport.js';
import {connectLiveVoice} from '../../src/lib/liveVoice.js';

const budget=(rows:any[])=>rows.map(q=>q.key==='budget_range'?{...q,enabled:true}:q);
const amount=(prompt:string)=>(prompt.split('VISITOR MESSAGE')[1]||'').match(/£[\d,]+/)?.[0];

test('P2-07 acceptance: voice to text during retrieval, a typed correction, back to voice: only the current result, nothing repeated',()=>withNonGuidedOrigin(async()=>{
 let release:()=>void=()=>{},calls=1;const held=new Promise<void>(resolve=>{release=resolve;});
 // The typed correction is sent once the voice turn is provably looking up its answer (was a fixed 20 ms wait: on a
 // loaded machine the voice turn could still be in admission, so the typed turn reached the held lookup instead).
 let voiceLooking:()=>void=()=>{};const voiceStarted=new Promise<void>(resolve=>{voiceLooking=resolve;});
 const ctx=await fixture({questions:budget,
  extract:(prompt:string)=>{const value=amount(prompt);return {intent:'need_stated',answers:value?[{key:'budget_range',value,confidence:0.9}]:[]};},
  beforeAnswer:async()=>{if(calls++===0){voiceLooking();await held;}}});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',inputMode:'text'})).json();
 const session={conversationId:first.conversationId,sessionToken:first.sessionToken};
 calls=0;
 // Voice turn: the answer is still being looked up when the visitor switches to typing.
 const voice=ctx.post(ctx.chat,{message:'My budget is £12,000, what sizes do you do?',inputMode:'voice',turnId:'turn-voice-0001',...session});
 await voiceStarted;
 const typed=await (await ctx.post(ctx.chat,{message:'Sorry, my budget is £15,000. What sizes do you do?',inputMode:'text',turnId:'turn-text-0002',...session})).json();
 assert.equal(typed.grounded,true,'The typed turn is answered');
 release();
 const stale=await voice;
 assert.equal(stale.status,409,'The earlier voice result is not delivered');assert.equal((await stale.json()).superseded,true);
 const state=readState(ctx.tables.Conversation[0]);
 assert.equal(state.facts['purchase.budget'].value,'£15,000','The correction stands');
 // Back to voice: the budget is not asked for again and only one answer per turn is stored.
 const back=await (await ctx.post(ctx.chat,{message:'Do you deliver to Surrey?',inputMode:'voice',turnId:'turn-voice-0003',...session})).json();
 assert.notEqual(back.bd?.question?.key,'budget_range','The answered question is not repeated');
 assert.equal(ctx.tables.LeadAnswer.filter((a:any)=>a.question_key==='budget_range'&&!a.superseded).length,1,'One current budget answer');
 const replies=ctx.tables.Message.filter((m:any)=>m.role==='agent'&&m.turn_trace);
 assert.equal(new Set(replies.map((m:any)=>m.turn_trace.turn)).size,replies.length,'No turn produced two replies');
 assert.ok(!replies.some((m:any)=>m.turn_trace.turn==='turn-voice-0001'),'The superseded voice turn left no reply');
}));

test('P2-07 a reconnecting device is told about an uncertain booking instead of being asked again',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 ctx.tables.Conversation[0].action_attempts=[{id:'attempt-1-1',action:'callback_booking',status:'unknown',started_at:'2026-12-01T10:00:00Z'}];
 let restored=await (await ctx.post(ctx.resume,{conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(restored.actions.map((a:any)=>[a.action,a.status]),[['callback_booking','uncertain']]);
 assert.equal(restored.confirmation,UNCERTAIN_ACTION_MESSAGE);
 ctx.tables.Conversation[0].action_attempts.push({id:'attempt-2-1',action:'callback_booking',status:'succeeded',reconciles:'attempt-1-1',receipt:{status:'Scheduled'}});
 restored=await (await ctx.post(ctx.resume,{conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(restored.actions.map((a:any)=>[a.status,a.receipt_status]),[['succeeded','Scheduled']]);
 assert.notEqual(restored.confirmation,UNCERTAIN_ACTION_MESSAGE);
 assert.deepEqual(actionSummary(undefined as any),[]);
 assert.deepEqual(actionSummary([{action:'lead_request',status:'running'}]).map(a=>a.status),['uncertain'],'A process that stopped mid-action is uncertain too');
}));

test('P2-07 missing browser features are named; optional gaps are reported as booleans only',()=>{
 const full=deviceSupport({media:{getUserMedia(){}},Peer:function(){},AudioPlayer:function(){},navigator:{mediaDevices:{getSupportedConstraints:()=>({echoCancellation:true,noiseSuppression:true,autoGainControl:false})},mediaSession:{}},document:{visibilityState:'visible'},HTMLMediaElement:function(){}});
 assert.deepEqual(missingForVoice(full),[]);
 assert.equal(full.echo_cancellation,true);assert.equal(full.auto_gain_control,false);assert.equal(full.output_selection,false);
 assert.ok(Object.values(full).every(value=>typeof value==='boolean'),'Only booleans: no device labels or identifiers');
 const old=deviceSupport({media:undefined,Peer:undefined,AudioPlayer:function(){},navigator:{}});
 assert.deepEqual(missingForVoice(old),['microphone access','live audio connections (WebRTC)']);
 assert.match(unsupportedMessage(missingForVoice(old)),/does not support microphone access or live audio connections \(WebRTC\)\. You can keep typing/);
});

test('P2-07 starting voice on a browser without WebRTC fails with the named reason and contacts nothing',async()=>{
 const calls:any[]=[];
 const options:any={invoke:async(...args:any[])=>{calls.push(args);return {data:{}};},session:()=>({key:'k'}),onSession(){},onTurn(){},onState(){},onCaption(){},onError(){}};
 await assert.rejects(connectLiveVoice(options,{media:{getUserMedia:async()=>{throw Error('should not be asked');}},Peer:undefined,AudioPlayer:function(){}} as any),(error:any)=>error.name==='UnsupportedDevice'&&/WebRTC/.test(error.message));
 assert.equal(calls.length,0,'No server call and no microphone prompt');
});
