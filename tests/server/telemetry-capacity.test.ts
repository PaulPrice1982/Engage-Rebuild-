// CH12 coverage: explicit voice limits with atomic reservations, delivery evidence, content-free turn traces and
// quality measures. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {voiceAdmission,voiceLimits,deliverySummary} from '../../server/shared/voice-capacity.ts';
import {buildTurnTrace,changedConcepts,qualityMeasures} from '../../server/shared/turn-trace.ts';
import {startLiveVoice,findLiveVoice} from '../../server/runtime/live-voice.ts';
import {recordFacts} from '../../server/shared/conversation-state.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

test('voice limits are explicit per platform and customer, and closed sessions do not count',()=>{
 // v0.7 limits: the defaults were raised (30 and 2 were too low for real use); the old default assertions were for the old sizes.
 // v0.7 limits (08/12): no per-customer cap unless staff set voice_hard_cap; the platform cap is the measured per-process
 // capacity times the process count. The old default assertions were for the earlier fixed caps.
 assert.deepEqual(voiceLimits({},{}),{platform:1000,tenant:0,tenantAlert:800,platformAlert:700});
 assert.deepEqual(voiceLimits({voice_hard_cap:500},{LIVE_VOICE_MAX_SESSIONS:'5000',ENGAGE_VOICE_PLATFORM_CEILING:'2000'}),{platform:2000,tenant:500,tenantAlert:800,platformAlert:1400},'Limits are bounded');
 const entries=[{workspaceId:'a'},{workspaceId:'a',closed:true},{workspaceId:'b'}];
 assert.equal(voiceAdmission(entries,{id:'a'},{}).ok,true);
 assert.deepEqual({ok:voiceAdmission(entries,{id:'a',voice_hard_cap:1},{}).ok,reason:voiceAdmission(entries,{id:'a',voice_hard_cap:1},{}).reason},{ok:false,reason:'customer_limit'});
 assert.equal(voiceAdmission(entries,{id:'c'},{LIVE_VOICE_MAX_SESSIONS:'2'}).reason,'platform_limit');
});

function voiceStart(workspace,{fail=false,delay=30}={}){
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();queueMicrotask(()=>this.emit('open'));}send(raw){const e=JSON.parse(raw);if(e.type==='session.close')queueMicrotask(()=>this.emit('close'));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 return startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'synthetic-offer',key:'public-key',sessionToken:'chat-secret'},{apiKey:'server-test-key',workspace},{id:'conversation-'+Math.random().toString(36).slice(2)},{
  Socket:FakeSocket,ask:async()=>({answer:'ok'}),
  fetch:async()=>{await new Promise(resolve=>setTimeout(resolve,delay));if(fail)return new Response('no',{status:500});return Response.json({session:{id:'live_synthetic'},transport:{sdp:'synthetic-answer'}});}});
}

test('AT64 simultaneous voice starts cannot exceed the customer limit; a failed start releases its slot',async()=>{
 const workspace={id:'capacity-tenant',voice_hard_cap:1,assistant_behaviour:{}};
 const results=await Promise.allSettled([voiceStart(workspace),voiceStart(workspace)]);
 assert.deepEqual(results.map(r=>r.status).sort(),['fulfilled','rejected'],'Exactly one of two simultaneous starts is admitted');
 // v0.7 limits: the refusal now offers typed chat (the wording changed; the rule did not).
 assert.match((results.find(r=>r.status==='rejected') as any).reason.message,/voice lines are busy/);
 const started=(results.find(r=>r.status==='fulfilled') as any).value;
 const other={id:'capacity-tenant-2',voice_hard_cap:1,assistant_behaviour:{}};
 await assert.rejects(voiceStart(other,{fail:true}),/unavailable/);
 const after=await voiceStart(other);
 assert.ok(after.id,'The slot held by the failed start was released');
});

test('a closed voice session records playback evidence from delivery receipts',()=>{
 const issued=new Map([[1,{status:'played',played_ms:1800}],[2,{status:'interrupted',played_ms:400}],[3,{status:'unplayed'}],[4,{status:'issued'}]]);
 assert.deepEqual(deliverySummary(issued),{segments_issued:4,segments_played:1,segments_interrupted:1,segments_unplayed:1,segments_unreported:1,played_ms:2200});
 assert.deepEqual(deliverySummary(undefined),{segments_issued:0,segments_played:0,segments_interrupted:0,segments_unplayed:0,segments_unreported:0,played_ms:0});
});

test('turn traces keep identifiers, statuses and timings, and drop free text and contact details',()=>{
 const trace=buildTurnTrace({turn:'turn-123',inputRevision:4,channel:'voice',adapter:'voice_delegation',models:{answer:'gpt-4.1-mini'},intent:'pricing',
  factChanges:['purchase.budget','jo@example.invalid','my budget is £8,000'],evidence:['source-1','Garden offices start from £18,000'],answerStatus:'answered',timings:{total_ms:812.6,model_ms:-5,bad:'x'}});
 assert.deepEqual(trace.fact_changes,['purchase.budget']);
 assert.deepEqual(trace.evidence,['source-1']);
 assert.deepEqual(trace.timings,{total_ms:813});
 assert.equal(trace.channel,'voice');assert.equal(trace.models.answer,'gpt-4.1-mini');
 const before=recordFacts(null,[{concept:'service.need',value:'Office'}]).state,after=recordFacts(before,[{concept:'purchase.budget',value:'£8,000'}]).state;
 assert.deepEqual(changedConcepts(before,after),['purchase.budget']);
});

test('AT57 a chat reply carries a trace that explains the turn without storing what the visitor said',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({questions:rows=>rows.map(q=>q.key==='budget_range'?{...q,enabled:true}:q),extract:()=>({intent:'need_stated',answers:[{key:'budget_range',value:'£8,000',confidence:0.9}]})});
 await ctx.post(ctx.chat,{message:'Do you install garden offices? My budget is £8,000 and my email is jo@example.invalid',turnId:'turn-trace-01'});
 const reply=ctx.tables.Message.find(row=>row.role==='agent');
 assert.equal(reply.turn_trace.turn,'turn-trace-01');assert.equal(reply.turn_trace.input_revision,1);
 assert.ok(reply.turn_trace.fact_changes.includes('purchase.budget')&&reply.turn_trace.fact_changes.includes('contact.email'));
 assert.equal(reply.turn_trace.question_concept,'service.need');
 assert.deepEqual(reply.turn_trace.evidence,['source-1']);
 assert.ok(Number.isInteger(reply.turn_trace.timings.total_ms));
 const text=JSON.stringify(reply.turn_trace);
 for(const secret of ['jo@example.invalid','£8,000','garden offices'])assert.ok(!text.toLowerCase().includes(secret.toLowerCase()),secret);
}));

test('quality measures count repeats, corrections, superseded turns, unheard questions and uncertain or duplicate actions',()=>{
 const measures=qualityMeasures([
  {bd_question_repeats:[{}],conversation_state:{events:[{type:'fact_corrected'},{type:'channel_switch'}],questions:[{status:'interrupted'},{status:'answered'}]},chat_turns:[{status:'superseded'},{status:'completed'}],
   action_attempts:[{action:'callback_booking',review_digest:'d',status:'succeeded'},{action:'callback_booking',review_digest:'d',status:'succeeded'},{action:'lead_request',review_digest:'x',status:'unknown'}],channel_switch:{status:'switching'}},
  {anonymised:true,bd_question_repeats:[{}]},
 ]);
 assert.deepEqual(measures,{conversations:1,permitted_repeats:1,corrections:1,superseded_turns:1,unheard_questions:1,unknown_action_outcomes:1,duplicate_committed_actions:1,channel_switches:1,unresolved_switches:1});
});
