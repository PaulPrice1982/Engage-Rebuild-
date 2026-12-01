// P2-02 critical path. Qualification extraction runs alongside retrieval and answer generation instead of after
// them; its result is used only when the turn reaches qualification, and a discarded early result can never record
// an answer or a fact. Each reply's trace records when the answer was decided and what happened to the early work.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {readState} from '../../server/shared/conversation-state.ts';

const budget=(q:any)=>q.key==='budget_range'?{...q,enabled:true}:q;

test('P2-02 qualification extraction starts before the answer is finished and its result is used',()=>withNonGuidedOrigin(async()=>{
 let extractionStarted=false,startedBeforeAnswerDone=false,release:()=>void=()=>{};
 const started=new Promise<void>(resolve=>{release=resolve;});
 const ctx=await fixture({questions:(rows:any[])=>rows.map(budget),
  extract:()=>{extractionStarted=true;release();return {intent:'need_stated',answers:[{key:'budget_range',value:'£12,000',confidence:0.9}]};},
  beforeAnswer:async()=>{await Promise.race([started,new Promise(resolve=>setTimeout(resolve,300))]);startedBeforeAnswerDone=extractionStarted;}});
 const response=await ctx.post(ctx.chat,{message:'Do you install garden offices? My budget is £12,000.'});
 assert.equal(response.status,200);
 assert.equal(startedBeforeAnswerDone,true,'Extraction was already running while the answer was being generated');
 const trace=ctx.tables.Message.find((row:any)=>row.role==='agent').turn_trace;
 assert.equal(trace.qualification,'used');
 assert.ok(Number.isInteger(trace.timings.answer_ready_ms)&&trace.timings.answer_ready_ms<=trace.timings.total_ms);
 assert.equal(ctx.tables.LeadAnswer.filter((a:any)=>a.question_key==='budget_range').length,1,'The early result is recorded once');
 assert.equal(ctx.prompts.filter(p=>p.includes('intent')).length,1,'Extraction is not repeated');
}));

test('P2-02 an early extraction the turn does not need is discarded and records nothing',()=>withNonGuidedOrigin(async()=>{
 let extractions=0;
 const ctx=await fixture({questions:(rows:any[])=>rows.map(budget),
  extract:()=>{extractions++;return {intent:'need_stated',answers:[{key:'budget_range',value:'£12,000',confidence:0.9}]};},
  answerResult:{domain:'outside',request_understood:true,needs_clarification:false,supported:false,evidence:[],draft_answer:''}});
 await ctx.post(ctx.chat,{message:'What is the capital of France? My budget is £12,000.'});
 assert.equal(extractions,1,'It ran in parallel');
 assert.equal((ctx.tables.LeadAnswer||[]).length,0,'No answer is recorded from discarded work');
 assert.equal(readState(ctx.tables.Conversation[0]).facts['purchase.budget'],undefined,'No fact is recorded from discarded work');
 assert.equal(ctx.tables.Message.find((row:any)=>row.role==='agent').turn_trace.qualification,'discarded');
}));

test('P2-02 a turn that cannot reach qualification never starts the early extraction',()=>withNonGuidedOrigin(async()=>{
 let extractions=0;
 const ctx=await fixture({extract:()=>{extractions++;return {intent:'need_stated',answers:[]};}});
 await ctx.post(ctx.chat,{message:'Thanks!'});
 assert.equal(extractions,0);
 assert.equal(ctx.tables.Message.find((row:any)=>row.role==='agent').turn_trace.qualification,'');
}));

import {createTurnTimer,timingSummary,turnRecord} from '../../server/shared/voice-timing.ts';
import {createEvidencePrefetch} from '../../server/shared/evidence-prefetch.ts';
import {createProgressGate,OPERATIONS,LATE_OPERATIONS} from '../../server/shared/progress.ts';
import {compareModels,scoreCase} from '../../server/shared/model-comparison.ts';

test('P2-02 a voice turn is timed from speech end to the first useful audio, with holding comments kept separate',()=>{
 let clock=10_000;const timer=createTurnTimer({now:()=>clock});
 timer.speechEnded('provider_vad');clock=10_300;timer.mark('transcript');
 clock=10_400;timer.issued(1,'holding');
 clock=11_900;timer.mark('reply');timer.issued(2,'useful','exact');
 // Browser clock runs 5 s behind the server; the offset from the status request corrects it.
 timer.receipt(1,6_100,5_000);
 timer.receipt(2,7_150,5_000);
 const [record]=timer.turns;
 assert.equal(record.speech_end_to_transcript_ms,300);
 assert.equal(record.transcript_to_reply_ms,1600);
 assert.equal(record.speech_end_to_holding_audio_ms,1100,'Holding comment onset is measured on its own');
 assert.equal(record.speech_end_to_useful_audio_ms,2150,'The holding comment does not count as the answer');
 assert.equal(record.renderer,'exact');assert.equal(record.estimated,true,'Browser-reported times are marked as estimates');
 clock=20_000;timer.speechEnded();clock=20_200;timer.mark('transcript');clock=20_700;timer.mark('reply');clock=21_000;timer.nativeStarted();
 assert.deepEqual([timer.turns[1].speech_end_to_useful_audio_ms,timer.turns[1].renderer,timer.turns[1].estimated],[1000,'native',false]);
 timer.receipt(99,1,1);assert.equal(timer.turns.length,2,'An unknown clip changes nothing');
});

test('P2-02 the timing summary reports a p95 only from at least 100 measured turns',()=>{
 const records=Array.from({length:99},(_,i)=>turnRecord({speech_end_at:0,marks:{transcript:100,reply:500},useful:600+i*10,holding:null,renderer:'exact',estimated:true}));
 let summary=timingSummary(records);
 assert.equal(summary.useful_measured,99);assert.equal(summary.useful_p95_ms,null);assert.ok(summary.useful_p50_ms>0);
 records.push(turnRecord({speech_end_at:0,marks:{},useful:2000,holding:400,renderer:'native'}));
 summary=timingSummary(records);
 assert.equal(summary.useful_p95_ms,1540,'95th of 100 sorted values (600 to 1,580 and 2,000)');assert.equal(summary.holding_measured,1);assert.equal(summary.native_useful,1);assert.equal(summary.estimated,true);
});

test('P2-02 clear partial speech warms retrieval once per turn, read-only, tagged with tenant and intent',async()=>{
 let loads=0;const prefetch=createEvidencePrefetch({workspaceId:'ws-a',load:async()=>{loads++;}});
 assert.equal(prefetch.partial('rt:item-1','How'),false,'Too little to go on');
 assert.equal(prefetch.partial('rt:item-1','How much is a'),true);
 assert.equal(prefetch.partial('rt:item-1','How much is a studio'),false,'Once per turn');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(loads,1);
 const [record]=prefetch.records;assert.equal(record.workspace_id,'ws-a');assert.equal(record.turn,'rt:item-1');
 assert.equal(JSON.stringify(prefetch.records).includes('studio'),false,'The partial wording is not kept');
 const failing=createEvidencePrefetch({workspaceId:'ws-a',load:async()=>{throw Error('offline');}});
 failing.partial('t','How much is a studio');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(failing.failures,1,'A failed prefetch is counted and never breaks the turn');
});

test('P2-02 the single progress update acknowledges a long wait instead of sounding newly started',()=>{
 const events:any[]=[];const scheduled:any[]=[];
 const gate=createProgressGate({emit:(event:any)=>events.push(event),schedule:(fn:()=>void)=>{scheduled.push(fn);return scheduled.length;},cancel:()=>{}});
 gate.start('a','answer_lookup');gate.start('b','answer_lookup',{elapsedMs:2500});
 scheduled.forEach(fn=>fn());
 assert.ok(OPERATIONS.answer_lookup.includes(events[0].text));
 assert.ok(LATE_OPERATIONS.answer_lookup.includes(events[1].text),'After a long wait the update says it is still checking');
 assert.equal(events.length,2,'Still one update per operation');
});

test('P2-02 reasoning models are compared on accuracy and latency, with unsupported claims ranked worst',async()=>{
 const cases=[{id:'price',question:'How much is a studio?',must_include:['£18,000','excluding VAT'],must_not_include:['free installation'],grounded:true},
  {id:'unknown',question:'Do you build swimming pools?',must_include:['don’t have that information'],grounded:false}];
 const answers:any={fast:{price:'Studios start from £18,000 excluding VAT, with free installation.',unknown:'I don’t have that information.'},
  careful:{price:'Studios start from £18,000 excluding VAT.',unknown:'I don’t have that information.'}};
 const report=await compareModels(cases,['fast','careful'],async(model,c)=>({answer:answers[model][c.id],grounded:c.id==='price',ms:model==='fast'?400:900}));
 assert.deepEqual(report.map(r=>r.model),['careful','fast'],'A faster model that adds an unapproved claim ranks below a slower accurate one');
 assert.equal(report[1].unsupported_claims,1);assert.deepEqual(report[1].failures,['price']);
 assert.equal(report[0].accuracy,1);assert.equal(report[0].p50_ms,900);assert.equal(report[0].p95_ms,null,'No p95 from two cases');
 assert.equal(scoreCase(cases[0],{answer:'Studios start from £18,000 excluding VAT.',grounded:false}).correct,false,'An ungrounded answer fails even with the right words');
});
