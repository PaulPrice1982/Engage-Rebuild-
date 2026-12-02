// Speed step 2, wired: streamed answers release their first checked sentences early, behind STREAM_ANSWERS=on plus the
// streaming_answers_v1 capability. The real chat handler runs with the shared fixture; the provider stream is a fake
// that serves the answer JSON in small chunks through the real field extractor. The per-sentence checker uses the real
// renderApprovedReply draft rules with a scripted verifier, and the real price checks. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import * as responseQuality from '../../server/shared/response-quality.ts';
import {createFieldExtractor} from '../../server/shared/ai-stream.ts';
import {withEarlyAnswer} from '../../server/shared/early-answer.ts';
import {createVoiceCoordinator,replyText} from '../../server/shared/native-voice.ts';
import {createApplicationVoiceOutput} from '../../server/shared/eleven-voice-output.ts';
import {answerSchema} from '../../server/shared/answer-prompt.ts';
import {STREAM_GATE_FIELDS,rootMembersBefore,streamGateOpen,streamingAnswersEnabled,streamingSchema} from '../../server/shared/streamed-answer.ts';
import {AREAS,responsiveness} from '../../server/shared/responsiveness.ts';
import {ENVIRONMENT_CAPABILITIES,TENANT_CAPABILITIES} from '../../server/shared/capabilities.ts';
import {FEATURES} from '../../server/functions/manageStaffControls/entry.ts';

const S1='We design and install insulated garden offices across Surrey.';
const S2='Each office is built to suit how you plan to use it.';
const S3='Our team handles the whole installation for you.';
const S4='Most installations finish within a fortnight.';
const PASSAGE_TEXT='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey. Every office is built to suit its use, and the team handles the whole installation, which usually finishes within a fortnight.';
const BRIEF='Yes, we install insulated garden offices.';
const QUESTION='Do you install garden offices?';

const answer=(draft:string,extra:any={})=>({domain:'related',service_excerpt_id:'E1',contact_excerpt_id:'',request_understood:true,needs_clarification:false,clarification_kind:'request',supported:true,evidence:[{excerpt_id:'E1'}],draft_answer:draft,brief_answer:BRIEF,...extra});
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

// A fake provider stream: the JSON is written in schema property order (as structured output is), in small chunks,
// through the real extractor, with onChunk before each push exactly as streamEvidence does.
function fakeStream(make:(request:any)=>any,log:any){
 return async(_service:any,_workspace:any,request:any,options:any)=>{
  log.streams.push({schema:Object.keys(request.response_json_schema.properties),channel:options.channel});
  const value=make(request);
  const order=Object.keys(request.response_json_schema.properties);
  const json=JSON.stringify(Object.fromEntries(order.filter(key=>key in value).map(key=>[key,value[key]])));
  const extractor=createFieldExtractor(options.fields,options.onField);
  for(let i=0;i<json.length;i+=6){const piece=json.slice(i,i+6);options.onChunk?.(piece);extractor.push(piece);await pause(1);}
  log.events.push('stream_end');log.streamEnded=true;
  return value;
 };
}

// The real renderApprovedReply (draft rules, copy and figure checks) with a scripted verifier in place of the model.
function realRender(log:any,reject=(_answer:string)=>false,hold=(_answer:string)=>false){
 return (input:any)=>responseQuality.renderApprovedReply({...input,verify:async(request:any)=>{
  const data=JSON.parse(String(request.prompt).split('\nDATA ')[1]);
  // hold: this check is still running when the stream ends (a slow verifier call).
  if(hold(data.answer))while(!log.streamEnded)await pause(1);
  log.events.push('verify:'+data.answer);
  return {approved:!reject(data.answer),alternative_approved:typeof data.alternative==='string'&&!reject(data.alternative)};
 }});
}

// RISK_BASED_CHECKS=off: these tests follow the full AI check of every streamed sentence; the v0.9 local check of plain
// sentences is tested separately below.
async function withStreaming(work:()=>Promise<void>,env:Record<string,string|undefined>={STREAM_ANSWERS:'on',ENGAGE_CAPABILITIES:'streaming_answers_v1',RISK_BASED_CHECKS:'off'}){
 const keys=['STREAM_ANSWERS','ENGAGE_CAPABILITIES','RISK_BASED_CHECKS'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 for(const key of keys){if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];}
 try{await withNonGuidedOrigin(work);}
 finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
}

async function setup({draft=[S1,S2,S3].join(' '),extra={},reject=(_answer:string)=>false,hold=(_answer:string)=>false,passage=PASSAGE_TEXT,capable=true,optOut=false}:any={}){
 const log:any={streams:[],events:[],releases:[] as any[],streamEnded:false};
 const ctx=await fixture({workspaceExtra:{...(capable?{capabilities:['streaming_answers_v1']}:{}),...(optOut?{streaming_answers_off:true}:{})},answerResult:answer(draft,extra),render:realRender(log,reject,hold),streamEvidence:fakeStream(()=>answer(draft,extra),log)});
 ctx.setPassage(passage);
 const onAnswerReady=(early:any)=>{log.releases.push({...early,afterStream:log.streamEnded});log.events.push('release:'+early.text);};
 return {ctx,log,onAnswerReady};
}

// v0.12: streaming is off by default again, after the live regressions described in streamed-answer.ts (v0.9 had made
// it on by default). The rule changed by design; the switch-off guarantee is still tested below.
test('streaming is off by default; STREAM_ANSWERS=on turns it on, and a workspace can opt out',()=>{
 assert.equal(streamingAnswersEnabled({},{}),false,'Off by default');
 assert.equal(streamingAnswersEnabled({capabilities:[]},{STREAM_ANSWERS:'on'}),true);
 assert.equal(streamingAnswersEnabled({streaming_answers_off:true},{STREAM_ANSWERS:'on'}),false);
 assert.equal(streamingAnswersEnabled({},{STREAM_ANSWERS:'off'}),false);
 assert.equal(streamingAnswersEnabled({},{STREAM_ANSWERS:' OFF '}),false);
 assert.equal(streamingAnswersEnabled({streaming_answers_off:true},{}),false,'A workspace can opt out');
 assert.ok((ENVIRONMENT_CAPABILITIES as readonly string[]).includes('streaming_answers_v1'));
 assert.ok((TENANT_CAPABILITIES as readonly string[]).includes('streaming_answers_v1'));
 assert.equal(FEATURES.streaming_answers_v1,undefined,'No staff switch that would do nothing');
});

test('the streaming schema only moves the gate fields ahead of the draft, and the members before it can be read',()=>{
 const base=answerSchema({leadConversation:true}),streaming=streamingSchema(base);
 assert.deepEqual(Object.keys(streaming.properties).sort(),Object.keys(base.properties).sort());
 assert.deepEqual(streaming.required,base.required);
 const keys=Object.keys(streaming.properties);
 assert.ok(STREAM_GATE_FIELDS.every(key=>keys.indexOf(key)<keys.indexOf('draft_answer')));
 const raw='{"domain":"related","request_understood":true,"needs_clarification":false,"clarification_kind":"request","supported":true,"evidence":[{"excerpt_id":"E1","note":"a \\"draft_answer\\" key"}],"service_excerpt_id":"E1","draft_answer":"We des';
 const members=rootMembersBefore(raw,'draft_answer');
 assert.equal(members.domain,'related');assert.deepEqual(members.evidence,[{excerpt_id:'E1',note:'a "draft_answer" key'}]);
 assert.equal(streamGateOpen(members),true);
 assert.equal(streamGateOpen({...members,supported:false}),false);
 assert.equal(streamGateOpen({...members,needs_clarification:true}),false);
 assert.equal(rootMembersBefore('{"draft_answer":"x',"draft_answer")&&streamGateOpen(rootMembersBefore('{"draft_answer":"x','draft_answer')),false,'A draft written first has no gate');
});

test('switch off: the turn runs exactly as before, with no stream, the original schema and the same release',()=>withNonGuidedOrigin(async()=>{
 const results:any[]=[];
 for(const env of [{},{STREAM_ANSWERS:'off'},{STREAM_ANSWERS:'off',ENGAGE_CAPABILITIES:'streaming_answers_v1'},{STREAM_ANSWERS:'on',optOut:true}] as any[]){
  await withStreaming(async()=>{
   const {ctx,log,onAnswerReady}=await setup({capable:env.capable!==false,optOut:env.optOut===true});
   const body=await (await ctx.post(ctx.chat,{message:QUESTION},{onAnswerReady})).json();
   const trace=ctx.tables.Message.find((row:any)=>row.role==='agent').turn_trace;
   results.push({answer:body.answer,grounded:body.grounded,answerStatus:body.answerStatus,sources:body.sources,schemas:ctx.prompts.filter(p=>p.startsWith('domain')),
    streams:log.streams.length,releases:log.releases.map((r:any)=>({text:r.text,append:r.append===true,streamed:r.streamed===true})),firstSentence:'first_sentence_ms' in trace.timings});
  },{STREAM_ANSWERS:env.STREAM_ANSWERS,ENGAGE_CAPABILITIES:env.ENGAGE_CAPABILITIES,RISK_BASED_CHECKS:'off'});
 }
 for(const result of results)assert.deepEqual(result,results[0]);
 assert.equal(results[0].streams,0);
 assert.equal(results[0].schemas[0],Object.keys(answerSchema({leadConversation:false}).properties).join(','),'The original schema order');
 assert.equal(results[0].releases.length,1,'One release of the whole checked answer, as today');
 assert.equal(results[0].releases[0].streamed,false);
 assert.equal(results[0].firstSentence,false);
}));

test('voice: sentences are released in order, each only after its check, and the rest arrives without repeats',()=>withStreaming(async()=>{
 // The check of the third sentence is still running when the stream ends, so that sentence arrives as the remainder
 // of the checked full answer instead.
 let streaming=true;
 const {ctx,log,onAnswerReady}=await setup({hold:(text:string)=>{const slow=streaming&&text===[S1,S2,S3].join(' ');if(slow)streaming=false;return slow;}});
 const body=await (await ctx.post(ctx.chat,{message:QUESTION,inputMode:'voice'},{onAnswerReady})).json();
 assert.equal(log.streams.length,1);assert.equal(log.streams[0].channel,'voice');
 assert.equal(log.streams[0].schema[0],'domain');
 assert.ok(log.streams[0].schema.indexOf('evidence')<log.streams[0].schema.indexOf('draft_answer'));
 const texts=log.releases.map((r:any)=>r.text);
 assert.deepEqual(texts,[S1,S2,S3],'Two streamed sentences, then the remainder');
 assert.deepEqual(log.releases.map((r:any)=>r.append===true),[false,true,true]);
 assert.deepEqual(log.releases.map((r:any)=>r.afterStream),[false,false,true],'The third sentence is the remainder of the checked full answer');
 assert.equal(log.releases.filter((r:any)=>r.text===S3).length,1,'The held sentence is not released a second time when its check finishes');
 // Each release follows the check of everything released so far plus that sentence.
 for(const [index,sentence] of [S1,S2].entries()){
  const verified=log.events.indexOf('verify:'+[S1,S2,S3].slice(0,index+1).join(' '));
  const released=log.events.indexOf('release:'+sentence);
  assert.ok(verified>=0&&released>verified,'Released only after its check: '+sentence);
 }
 assert.ok(log.events.indexOf('release:'+S1)<log.events.indexOf('stream_end'),'The first sentence is released while the answer is still streaming');
 assert.equal(body.answer,[S1,S2,S3].join(' '));
 const trace=ctx.tables.Message.find((row:any)=>row.role==='agent').turn_trace;
 assert.ok(trace.timings.first_sentence_ms>=0&&trace.timings.first_sentence_ms<=trace.timings.answer_ready_ms,'first_sentence_ms is recorded and comes before the full answer');
}));

test('voice: the coordinator and the speech queue speak every sentence once, appended, then only the remainder',()=>withStreaming(async()=>{
 let streaming=true;
 const {ctx,log}=await setup({hold:(text:string)=>{const slow=streaming&&text===[S1,S2,S3].join(' ');if(slow)streaming=false;return slow;}});
 const spoken:string[]=[];
 const coordinator=createVoiceCoordinator({native:{speak:(text:string)=>spoken.push('native:'+text),interrupt:()=>{}},strict:{speakText:(text:string)=>spoken.push(text),interrupt:()=>spoken.push('<interrupted>'),cached:()=>false},issued:new Map()});
 // The live voice hook, as in server/runtime/live-voice.ts.
 const onAnswerReady=(early:any)=>{log.releases.push(early);coordinator.early(early.text,{append:early.append===true});};
 const body=await (await ctx.post(ctx.chat,{message:QUESTION,inputMode:'voice'},{onAnswerReady})).json();
 coordinator.reply(body,QUESTION);
 assert.deepEqual(spoken.slice(0,3),[S1,S2,S3],'Each sentence once, in order');
 assert.ok(!spoken.includes('<interrupted>'),'Nothing is interrupted');
 assert.equal(spoken.join(' '),replyText(body),'The final reply adds only what was not already spoken (here its follow-up question)');
 // The same with the application voice queue (no coordinator).
 const segments:string[]=[];
 const queue=createApplicationVoiceOutput({speak:async(text:string)=>({audio:'',mimeType:'audio/mpeg',text}),onAudio:(clip:any)=>segments.push(clip.text),onError:()=>{}});
 for(const early of log.releases)queue.release(early.text,{append:early.append===true});
 const full=String(body.answer);
 queue.handle({type:'session.thinking.append',content:JSON.stringify({answerParts:1})});
 queue.handle({type:'session.commentary.append',content:JSON.stringify({approvedAnswer:full})});
 await queue.drain();
 assert.equal(segments.join(' '),full,'Every word of the answer is spoken exactly once');
}));

test('a failing sentence halts release and the final reply replaces the early words',()=>withStreaming(async()=>{
 const S2_BAD='Every office comes with a lifetime guarantee.';
 const {ctx,log,onAnswerReady}=await setup({draft:[S1,S2_BAD,S3].join(' '),reject:(text:string)=>text.includes('guarantee')});
 const body=await (await ctx.post(ctx.chat,{message:QUESTION,inputMode:'voice'},{onAnswerReady})).json();
 assert.deepEqual(log.releases.map((r:any)=>r.text),[S1],'Nothing after the failing sentence is released');
 assert.ok(!log.events.some((event:string)=>event.startsWith('verify:')&&event.includes(S3)&&!event.includes(S2_BAD)),'The sentence after the failure is never checked on its own');
 assert.equal(body.answer,BRIEF,'The full path chose the checked alternative');
 // Voice: the early words do not begin the final reply, so the coordinator stops them and speaks the final reply.
 const spoken:string[]=[];
 const coordinator=createVoiceCoordinator({native:{speak:()=>{},interrupt:()=>{}},strict:{speakText:(text:string)=>spoken.push(text),interrupt:()=>spoken.push('<interrupted>'),cached:()=>false},issued:new Map()});
 for(const early of log.releases)coordinator.early(early.text,{append:early.append===true});
 coordinator.reply(body,QUESTION);
 assert.deepEqual(spoken,[S1,'<interrupted>',replyText(body)]);
 assert.ok(replyText(body).startsWith(BRIEF));
}));

test('typed chat: the first checked sentence is the early answer, and the rest arrives with the full reply',()=>withStreaming(async()=>{
 const {ctx,log}=await setup();
 const turnId='turn-stream-0001';
 const early=await withEarlyAnswer(onAnswerReady=>ctx.post(ctx.chat,{message:QUESTION,turnId},{onAnswerReady:(value:any)=>{log.releases.push({...value,afterStream:log.streamEnded});onAnswerReady(value);}}));
 const first=await early.json();
 assert.equal(first.partial,true);assert.equal(first.answer,S1);assert.equal(first.grounded,true);
 assert.equal(log.releases[0].afterStream,false,'Sent before the model finished writing');
 assert.equal(log.releases.length,1,'Typed chat releases one sentence early; nothing else is sent early');
 let full:any=null;
 for(let attempt=0;attempt<80&&!full;attempt++){
  const response=await ctx.post(ctx.chat,{message:QUESTION,turnId,conversationId:first.conversationId,sessionToken:first.sessionToken});
  const data=await response.json();
  if(response.status===200)full=data;else{assert.equal(data.pending,true);await pause(25);}
 }
 assert.ok(full);assert.equal(full.answer,[S1,S2,S3].join(' '));assert.ok(full.answer.startsWith(first.answer));
}));

test('a price sentence is never released without its condition',()=>withStreaming(async()=>{
 // The exclusion shares no word with the price sentence: checkPriceClaims treats an exclusion as stated when any of its
 // longer words appears in the answer (a pre-existing leniency, the same for the full answer and each sentence).
 const PRICE_PASSAGE='Garden offices start from £18,000 including VAT. Groundworks and electrics are excluded. Installation usually finishes within a fortnight.';
 // The drafts paraphrase the passage: a copied passage is rejected by the draft rules.
 const PRICE='Garden offices start from £18,000 including VAT.',CONDITION='This price excludes groundworks and electrics.',AFTER='Most installs finish within a fortnight.';
 // With the condition: the price is held and released together with it.
 const withCondition=await setup({draft:[PRICE,CONDITION,AFTER].join(' '),passage:PRICE_PASSAGE});
 await (await withCondition.ctx.post(withCondition.ctx.chat,{message:'How much do garden offices cost?',inputMode:'voice'},{onAnswerReady:withCondition.onAnswerReady})).json();
 assert.equal(withCondition.log.releases[0].text,PRICE+' '+CONDITION,'The price and its exclusion are one unit');
 assert.equal(withCondition.log.releases[0].streamed,true);assert.equal(withCondition.log.releases[0].afterStream,false,'Released while streaming');
 // Without the condition: the price check fails, nothing is released early, and the full path uses the approved wording.
 const without=await setup({draft:[PRICE,AFTER].join(' '),passage:PRICE_PASSAGE});
 const body=await (await without.ctx.post(without.ctx.chat,{message:'How much do garden offices cost?',inputMode:'voice'},{onAnswerReady:without.onAnswerReady})).json();
 assert.ok(without.log.events.some((event:string)=>event==='verify:'+PRICE),'The price unit was checked');
 for(const release of [...withCondition.log.releases,...without.log.releases])if(/£/.test(release.text))assert.match(release.text,/groundworks/i);
 assert.match(body.answer,/Groundworks and electrics are excluded/,'The approved wording of the price replaces the answer');
 assert.equal(without.log.releases.filter((r:any)=>r.streamed&&r.afterStream===false).length,0,'Nothing was streamed before the price failed');
}));

test('warm-up and rehearsal turns never stream or release',()=>withStreaming(async()=>{
 const rehearsal=await setup();
 const rehearsed=await (await rehearsal.ctx.post(rehearsal.ctx.chat,{message:QUESTION,inputMode:'voice'},{rehearsal:true,onAnswerReady:rehearsal.onAnswerReady})).json();
 assert.equal(rehearsed.rehearsal,true);
 assert.equal(rehearsal.log.streams.length,0);assert.equal(rehearsal.log.releases.length,0);
 assert.equal(rehearsal.ctx.prompts.find((p:string)=>p.startsWith('domain'))?.split(',').indexOf('evidence')<rehearsal.ctx.prompts.find((p:string)=>p.startsWith('domain'))!.split(',').indexOf('draft_answer'),true,
  'A rehearsal asks with the streaming schema, so the live turn can reuse its result');
 const warm=await setup();
 const warmed=await (await warm.ctx.post(warm.ctx.chat,{message:QUESTION},{warm:true,onAnswerReady:warm.onAnswerReady})).json();
 assert.equal(warmed.warmed,false);
 assert.equal(warm.log.streams.length,0);assert.ok(warm.log.releases.every((r:any)=>r.streamed!==true),'Nothing streamed is released (warm-up callers pass no release hook)');
}));

test('the responsiveness table has a First checked sentence row fed by first_sentence_ms',()=>{
 assert.ok(AREAS.some(area=>area.key==='first_sentence'&&area.label==='First checked sentence'));
 const at=new Date('2026-12-01T10:00:00Z');
 const messages=Array.from({length:6},(_,i)=>({role:'agent',conversation_id:'c'+i,created_date:at.toISOString(),turn_trace:{channel:'voice',delivery:'generated',timings:{answer_ready_ms:2000,first_sentence_ms:900+i*10}}}));
 const result=responsiveness({messages,from:new Date('2026-12-01T00:00:00Z'),to:new Date('2026-12-02T00:00:00Z')});
 const row=result.rows.find((r:any)=>r.key==='first_sentence');
 assert.equal(row.samples,6);assert.equal(row.median_ms,920);
});

test('v0.9: a plain streamed sentence is released after the local check, without waiting for the AI check',()=>withStreaming(async()=>{
 const {ctx,log,onAnswerReady}=await setup();
 await (await ctx.post(ctx.chat,{message:QUESTION,inputMode:'voice'},{onAnswerReady})).json();
 const released=log.events.indexOf('release:'+S1);
 assert.ok(released>=0,'The first sentence is released');
 assert.ok(!log.events.slice(0,released).some((event:string)=>event.startsWith('verify:')),'No AI check ran before the plain first sentence was released');
 assert.ok(released<log.events.indexOf('stream_end'),'It is released while the answer is still being written');
},{STREAM_ANSWERS:'on',ENGAGE_CAPABILITIES:'streaming_answers_v1'})); // v0.12: streaming is off by default, so this test switches it on.
