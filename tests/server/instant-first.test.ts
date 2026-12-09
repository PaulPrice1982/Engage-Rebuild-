// Instant first, knowledge second (2026.12.09). The product owner: "the system should look to use an instant reply first
// where that's available, ... under 1 second. Where the system needs to check something, it should then use the
// knowledge base ... within 2 seconds. That is for both voice and text."
// Proves, on the real chat handler (helpers/chat-fixture.ts stubs only the provider boundary) and the real Live voice
// brain: an approved reply is answered word for word with no model call and no knowledge search, under 1 second with
// stubs, on Live and the previous engine; a question with no approved reply goes to knowledge; the guards (a form on
// screen, the visitor answering the assistant's own question, extra specifics) keep the normal path; voice says the
// approved reply first; and the source that answered is recorded for the responsiveness dashboard. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {useLiveTurn,useRetrySleep} from '../../server/shared/live-chat.ts';
import {clearAnswerFirstCache,approvedTextFor,startInstantCheck,instantFit,voiceInstantReply,answersAssistantQuestion,closingQuestion} from '../../server/shared/answer-first.ts';
import {createLiveVoiceBrain} from '../../server/runtime/live-brain-voice.ts';
import {runTurn} from '../../server/shared/live-brain.ts';
import {responsiveness,answerSource} from '../../server/shared/responsiveness.ts';
import {approvedSpeech} from '../../server/shared/speech-cache.ts';

const QUESTION='What are your opening hours?';
const ANSWER='We are open Monday to Saturday, 9am to 5pm.';
const KNOWLEDGE='Opening hours: Monday to Saturday, 9am to 5pm. We install insulated garden offices across Surrey.';
const REPLY={question:QUESTION,answer:ANSWER,status:'confirmed',updated_at:'2026-12-09',updated_by:'owner@example.invalid'};
const WORKSPACE={instant_replies:[REPLY]};
const APPROVED=[{question:QUESTION,answer:ANSWER}];

// The knowledge search and the Live model both throw, and count, if they are ever asked for anything.
function stubs(){
 const calls={search:0,live:0};
 const index={hasSources:true,indexStatus:'ready',search:()=>{calls.search++;throw Error('knowledge search must not run');}};
 const modules={'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>index}};
 return {calls,modules};
}
async function setup(extra:any={}){
 clearAnswerFirstCache();
 const {calls,modules}=stubs();
 const ctx=await fixture({workspaceExtra:{instant_replies:[REPLY]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:KNOWLEDGE,position:0}]},modules,...extra});
 return {ctx,calls};
}
async function ask(ctx:any,message:string,extra:any={}){
 const released:any[]=[];const started=performance.now();let firstOutput=0;
 const response=await ctx.post(ctx.chat,{message,visitorId:'visitor-1',...extra},{onAnswerReady:(e:any)=>{if(!firstOutput)firstOutput=performance.now()-started;released.push(e);}});
 return {status:response.status,data:await response.json(),released,firstOutput,total:performance.now()-started};
}
const agentTraces=(ctx:any)=>ctx.tables.Message.filter((m:any)=>m.role==='agent').map((m:any)=>m.turn_trace);
async function withLive(work:()=>Promise<void>){
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{await withNonGuidedOrigin(work);}finally{useLiveTurn(null);useRetrySleep(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}
// A Live turn that throws if called (and counts the call).
const throwingLive=(calls:any)=>useLiveTurn(async()=>{calls.live++;throw Error('the model must not be called');});
// A Live turn that looks the answer up in approved knowledge, through the turn's own search tool.
const knowledgeLive=(calls:any,reply='Yes, we install insulated garden offices across Surrey.')=>useLiveTurn(async(args:any)=>{calls.live++;args.onHolding('Let me check that for you.');
 const found:any=await args.tools('search_knowledge',{query:args.userText});
 return {reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:5,total_ms:10}};});
const searchableIndex=(calls:any)=>({'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',
 search:()=>{calls.search++;return [{id:'chunk-k',source_id:'source-1',source_title:'Services',content:KNOWLEDGE}];}})}});

test('text on Live: an approved reply is answered word for word, first, with no model call and no knowledge search, under 1 s',()=>withLive(async()=>{
 const {ctx,calls}=await setup();throwingLive(calls);
 const out=await ask(ctx,QUESTION);
 assert.equal(out.status,200);
 assert.equal(out.data.answer,ANSWER,'verbatim');assert.equal(out.data.responseClass,'instant');
 assert.equal(calls.live,0,'no model call');assert.equal(calls.search,0,'no knowledge search');assert.equal(ctx.prompts.length,0,'no other model call');
 assert.equal(out.released[0]?.text,ANSWER,'released at once, before the turn is recorded');
 assert.ok(out.firstOutput<1000,'first output '+Math.round(out.firstOutput)+' ms');
 const [trace]=agentTraces(ctx);
 assert.equal(trace.engine,'instant');assert.equal(trace.answer_source,'instant');assert.ok(trace.timings.answer_ready_ms<1000);
 assert.ok(trace.instant_reply,'the usage count for this reply is recorded');
 // Recorded exactly as a normal turn: both messages, the count, the completed turn.
 const conversation=ctx.tables.Conversation[0];
 assert.equal(conversation.message_count,2);assert.equal(conversation.chat_turns.at(-1).status,'completed');
 assert.deepEqual(ctx.tables.Message.map((m:any)=>m.role),['visitor','agent']);
}));

test('text on the previous engine: the same approved reply is answered first too',async()=>{
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  const {ctx,calls}=await setup();
  const out=await ask(ctx,QUESTION);
  assert.equal(out.data.answer,ANSWER);assert.equal(out.data.responseClass,'instant');
  assert.equal(ctx.prompts.length,0);assert.equal(calls.search,0);
  assert.equal(agentTraces(ctx)[0].answer_source,'instant');
 }finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
});

test('text: a question with no approved reply goes to knowledge, and the source and first output are recorded',()=>withLive(async()=>{
 const calls={search:0,live:0};clearAnswerFirstCache();
 const ctx=await fixture({workspaceExtra:{instant_replies:[REPLY]},modules:searchableIndex(calls)});knowledgeLive(calls);
 const out=await ask(ctx,'Do you install garden offices?');
 assert.equal(out.data.answer,'Yes, we install insulated garden offices across Surrey.');
 assert.equal(calls.live,1);assert.equal(calls.search,1,'knowledge was searched');
 const [trace]=agentTraces(ctx);
 assert.equal(trace.engine,'live');assert.equal(trace.answer_source,'knowledge');assert.equal(trace.instant_skipped,undefined,'no approved reply matched');
 assert.ok(trace.timings.first_output_ms<=trace.timings.answer_ready_ms,'the holding line is the first output');
 assert.ok(out.firstOutput<2000,'first output '+Math.round(out.firstOutput)+' ms with a stubbed model');
}));

test('guard: no instant reply while a form is on screen (Live form or booking step); the normal path answers and says why',()=>withLive(async()=>{
 for(const patch of [{live_form:{status:'open',kind:'appointment',fields:[{key:'name',label:'Name'}]}},{bd_state:'details_required'}]){
  const calls={search:0,live:0};clearAnswerFirstCache();
  const ctx=await fixture({workspaceExtra:{instant_replies:[REPLY]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});
  knowledgeLive(calls,'We are open Monday to Saturday. You can carry on with the form below.');
  const first=await ask(ctx,'Hello there');
  Object.assign(ctx.tables.Conversation[0],patch);
  const out=await ask(ctx,QUESTION,{conversationId:first.data.conversationId,sessionToken:first.data.sessionToken});
  assert.notEqual(out.data.responseClass,'instant',JSON.stringify(patch));assert.equal(calls.live,2,'Live answered');
  const trace=agentTraces(ctx).at(-1);
  assert.equal(trace.instant_skipped,patch.live_form?'form':'booking');
 }
}));

test('guard: no instant reply when the visitor may be answering the assistant\'s own question; an unrelated question still is',()=>withLive(async()=>{
 const calls={search:0,live:0};clearAnswerFirstCache();
 const ctx=await fixture({workspaceExtra:{instant_replies:[REPLY]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});
 knowledgeLive(calls,'We are open until 5pm. Which day would suit you?');
 const first=await ask(ctx,'Hello there');
 const pending=(wording:string)=>({key:'custom_question',concept:'custom.live_question',wording,message_id:'msg-q',asked_at:new Date().toISOString()});
 ctx.tables.Conversation[0].bd_pending_question=pending('Which opening hours would suit you for a visit?');
 const answering=await ask(ctx,QUESTION,{conversationId:first.data.conversationId,sessionToken:first.data.sessionToken});
 assert.notEqual(answering.data.responseClass,'instant');assert.equal(agentTraces(ctx).at(-1).instant_skipped,'answering');
 // An unrelated question is answered instantly, and the outstanding question is asked again after it (as before).
 ctx.tables.Conversation[0].bd_pending_question=pending('When is your wedding?');
 const unrelated=await ask(ctx,QUESTION,{conversationId:first.data.conversationId,sessionToken:first.data.sessionToken});
 assert.equal(unrelated.data.responseClass,'instant');
 assert.equal(unrelated.data.answer,ANSWER+' When is your wedding?');
 assert.ok(unrelated.data.answer.startsWith(ANSWER),'the approved words are unchanged');
}));

test('guard: a message carrying specifics the approved answer does not cover never takes the instant path',()=>withLive(async()=>{
 // Each message is stopped by one rule of the strict matcher on its own (instant-match.ts): an extra topic, a fact word
 // (the month May, which is otherwise a filler word), a figure, and a negation. The plain question is the control.
 const FITTING={...REPLY,question:'Can I book a fitting?',answer:'Yes, you can book a fitting with our team.'};
 const cases:[string,boolean][]=[[QUESTION,true],['Can I book a fitting?',true],['What are your opening hours for bridal fittings?',false],['Can I book a fitting in May?',false],
  ['What are your opening hours in 2026?',false],['Do you have no opening hours?',false]];
 for(const [message,instant] of cases){
  const calls={search:0,live:0};clearAnswerFirstCache();
  const ctx=await fixture({workspaceExtra:{instant_replies:[REPLY,FITTING]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});knowledgeLive(calls);
  const out=await ask(ctx,message);
  assert.equal(out.data.responseClass==='instant',instant,message);assert.equal(calls.live,instant?0:1,message);
  assert.equal(agentTraces(ctx)[0].instant_skipped,undefined,message+': no approved reply matched at all');
 }
}));

test('the guards on their own: forms, the assistant\'s question, and the closing question of a spoken reply',()=>{
 assert.equal(instantFit({conversation:{},message:QUESTION}),'');
 assert.equal(instantFit({conversation:{live_form:{status:'open',fields:[]}},message:QUESTION}),'form');
 assert.equal(instantFit({conversation:{live_form:{status:'open',fields:[]},bd_state:'requested'},message:QUESTION}),'','a sent form no longer blocks');
 assert.equal(instantFit({conversation:{},body:{formVersion:1},message:QUESTION}),'form');
 assert.equal(instantFit({conversation:{bd_state:'finding_time'},message:QUESTION}),'booking');
 assert.equal(instantFit({conversation:{},message:QUESTION,lastQuestion:'Which opening hours suit you?'}),'answering');
 assert.equal(answersAssistantQuestion('When is your wedding?',QUESTION),false);
 assert.equal(closingQuestion('We are open until 5pm. Would you like to visit?'),'Would you like to visit?');
 assert.equal(closingQuestion('We are open until 5pm.'),'');
});

test('voice: the approved reply is chosen first, said word for word, and no lookup Live asked for is run',async()=>{
 let clock=1000;const sent:any[]=[],toolCalls:string[]=[],saved:any[]=[],agents:any[]=[],turns:any[]=[];
 const brain=createLiveVoiceBrain({send:(e:any)=>sent.push(e),now:()=>clock,
  tools:async(name:string)=>{toolCalls.push(name);throw Error('no lookup may run');},
  saveVisitor:async(text:string)=>({id:'visitor-msg',content:text}),
  saveAgent:async(reply:any)=>{agents.push(reply);return {messageId:'agent-msg'};},
  onTurn:(turn:any)=>turns.push(turn),
  instant:(text:string)=>voiceInstantReply({workspace:WORKSPACE,approved:APPROVED,message:text}),
  saveInstant:async(turn:any)=>{saved.push(turn);return {messageId:'instant-msg'};}});
 await brain.handle({type:'input_audio_buffer.speech_started'});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'input_audio_buffer.committed'});
 clock=1250;// the transcript arrives 250 ms after the visitor stops talking
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 const create=sent.find((e:any)=>e.type==='response.create');
 assert.deepEqual(sent.slice(0,2).map((e:any)=>e.type),['response.cancel','output_audio_buffer.clear'],'Live\'s own reply is stopped first');
 assert.ok(create.response.instructions.includes(JSON.stringify(ANSWER)),'the approved words, verbatim');assert.equal(create.response.tool_choice,'none');
 // Live's own reply had asked for a knowledge search: it is not run, and nothing else is saved for it.
 await brain.handle({type:'response.done',response:{status:'cancelled',output:[{type:'function_call',name:'search_knowledge',call_id:'c1',arguments:'{"query":"hours"}'}]}});
 clock=1700;await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle({type:'response.done',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:ANSWER}]}]}});
 await new Promise(resolve=>setTimeout(resolve,10));
 assert.deepEqual(toolCalls,[],'no knowledge lookup');assert.equal(agents.length,0,'Live\'s reply is not saved');
 assert.equal(saved.length,1);assert.equal(saved[0].instant.answer,ANSWER);
 assert.deepEqual(saved[0].timings,{answer_ready_ms:250,response_class:'instant',answer_source:'instant'});
 assert.equal(turns[0]?.reply.answer,ANSWER);
 const stats=brain.stats();
 assert.deepEqual(stats.instant_samples,[700],'speech end to the first audio of the approved reply');assert.deepEqual(stats.simple_samples,[700]);
 assert.ok(stats.instant_samples[0]<1000);
});

test('voice: no approved reply means knowledge as before, recorded as a knowledge answer',async()=>{
 let clock=1000;const sent:any[]=[],toolCalls:string[]=[],agents:any[]=[];
 const brain=createLiveVoiceBrain({send:(e:any)=>sent.push(e),now:()=>clock,
  tools:async(name:string)=>{toolCalls.push(name);return {results:[{source:'Services',text:KNOWLEDGE}]};},
  saveVisitor:async(text:string)=>({id:'visitor-msg',content:text}),saveAgent:async(reply:any)=>{agents.push(reply);return {messageId:'agent-msg'};},onTurn:()=>{},
  instant:(text:string)=>voiceInstantReply({workspace:WORKSPACE,approved:APPROVED,message:text}),saveInstant:async()=>{throw Error('not instant');}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Do you install garden offices?'});
 assert.equal(sent.length,0,'Live\'s own reply carries on');
 clock=1400;await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle({type:'response.done',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Let me check.'}]},{type:'function_call',name:'search_knowledge',call_id:'c1',arguments:'{"query":"garden offices"}'}]}});
 assert.deepEqual(toolCalls,['search_knowledge']);
 clock=1900;await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle({type:'response.done',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Yes, across Surrey.'}]}]}});
 assert.equal(agents.length,1);assert.equal(agents[0].timings.answer_source,'knowledge');
 assert.deepEqual(brain.stats().knowledge_samples,[900]);assert.deepEqual(brain.stats().instant_samples,[]);
});

test('voice guards: evidence withdrawn, a form on screen, or answering the last question keep Live\'s own reply',()=>{
 const base={workspace:WORKSPACE,approved:APPROVED,message:QUESTION};
 assert.equal(voiceInstantReply(base)?.said,ANSWER);
 assert.deepEqual(voiceInstantReply({...base,approved:[]}),{skipped:'evidence_changed'});
 assert.deepEqual(voiceInstantReply({...base,formOpen:true}),{skipped:'form'});
 assert.deepEqual(voiceInstantReply({...base,lastReply:'Lovely. Which opening hours would suit you?'}),{skipped:'answering'});
 assert.equal(voiceInstantReply({...base,message:'What are your opening hours on Sundays?'}),null,'extra specifics never match');
 // An unrelated last question is asked again after the approved answer, as typed chat does; not in answer-only mode.
 assert.equal(voiceInstantReply({...base,lastReply:'Congratulations! When is your wedding?'})?.said,ANSWER+' When is your wedding?');
 assert.equal(voiceInstantReply({...base,lastReply:'Congratulations! When is your wedding?',answerOnly:true})?.said,ANSWER);
 process.env.ENGAGE_ANSWER_FIRST='off';
 try{assert.equal(voiceInstantReply(base),null,'the switch turns it off');}finally{delete process.env.ENGAGE_ANSWER_FIRST;}
});

test('telemetry: the answering source and its time are on the responsiveness dashboard, against the 1 s and 2 s aims',()=>{
 assert.equal(answerSource({engine:'instant',delivery:'instant_reply'}),'instant');
 assert.equal(answerSource({engine:'live',answer_status:'answered',lookups:['search_knowledge']}),'knowledge','older Live traces are worked out');
 assert.equal(answerSource({engine:'live',answer_status:'answered',lookups:[]}),'model');
 assert.equal(answerSource({engine:'guard',delivery:'guard'}),'');
 const at=new Date('2026-12-09T10:00:00Z');
 const message=(source:string,ms:number)=>({role:'agent',created_date:at.toISOString(),conversation_id:'c',turn_trace:{channel:'text',engine:source==='instant'?'instant':'live',answer_source:source,timings:{answer_ready_ms:ms}}});
 const report=responsiveness({from:new Date('2026-12-01'),to:new Date('2026-12-31'),
  messages:[...Array.from({length:5},()=>message('instant',120)),...Array.from({length:5},(_,i)=>message('knowledge',1500+i*200))],
  usage:[{created_date:at.toISOString(),voice_timing:{instant_samples:[700,800],knowledge_samples:[1800],model_samples:[]}}]});
 const row=(key:string)=>report.sources.find((r:any)=>r.key===key);
 assert.equal(row('text_instant').median_ms,120);assert.equal(row('text_instant').target_ms,1000);assert.equal(row('text_instant').within_rate,100);
 assert.equal(row('text_knowledge').target_ms,2000);assert.equal(row('text_knowledge').within_rate,60);
 assert.equal(row('voice_instant').samples,2);assert.equal(row('voice_knowledge').samples,1);
 // Voice instant replies now count against the simple-answer budget, not the grounded one.
 const budget=(key:string)=>report.budgets.rows.find((r:any)=>r.key===key);
 assert.ok(budget('voice_simple'));
});

test('speed: approved knowledge for the evidence re-check is read once, started early, and kept while it is unchanged',async()=>{
 clearAnswerFirstCache();
 let reads=0;let revision='r1';
 const service:any={knowledgeSourceRevision:async()=>revision,entities:new Proxy({},{get:(_t,name:string)=>({filter:async(q:any)=>{reads++;return name==='KnowledgeSource'?[{id:'source-1',workspace_id:'ws',approved:true,status:'ready'}]:[{id:'k',workspace_id:'ws',source_id:'source-1',content:KNOWLEDGE,position:0}];}})})};
 startInstantCheck(service,{id:'ws',...WORKSPACE},QUESTION);
 const text=await approvedTextFor(service,'ws');
 assert.ok(text.includes('9am to 5pm'));
 const once=reads;assert.equal(once,2,'one read of the sources and one of their chunks, shared by the early start and the check');
 await approvedTextFor(service,'ws',{now:Date.now()+60_000});
 assert.equal(reads,once,'the early start and the check share one read, and a minute later it is still held');
 revision='r2';await approvedTextFor(service,'ws');
 assert.ok(reads>once,'a knowledge change is read again at once');
 const before=reads;startInstantCheck(service,{id:'ws',...WORKSPACE},'Do you install garden offices?');
 await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(reads,before,'a message with no approved reply reads nothing early');
});

test('speed: several knowledge searches in one Live round run together; results reach Live in the order asked',async()=>{
 const done=(...output:any[])=>({type:'response.done',response:{output}});
 const call=(query:string,id:string)=>({type:'function_call',name:'search_knowledge',call_id:id,arguments:JSON.stringify({query})});
 const sent:any[]=[];const responses=[done(call('a','c1'),call('b','c2')),done({type:'message',content:[{type:'output_text',text:'Answer.'}]})];
 const started=performance.now();
 const result=await runTurn({send:(e:any)=>sent.push(e),nextDone:async()=>responses.shift(),userText:'x',
  tools:async(_name:string,args:any)=>{await new Promise(resolve=>setTimeout(resolve,args.query==='a'?150:50));return {results:[{text:args.query}]};}});
 const took=performance.now()-started;
 assert.equal(result.reply,'Answer.');
 assert.deepEqual(sent.filter((e:any)=>e.item?.type==='function_call_output').map((e:any)=>e.item.call_id),['c1','c2']);
 assert.ok(took<190,'two searches of 150 ms and 50 ms took '+Math.round(took)+' ms (one after another would be 200 ms or more)');
});

test('voice speech: accepted instant replies still supported by knowledge are pre-recorded',()=>{
 const texts=approvedSpeech({id:'ws',instant_replies:[REPLY,{...REPLY,question:'Do you deliver?',answer:'Delivery is £40.'}]},{chunks:[{content:KNOWLEDGE}]});
 assert.ok(texts.includes(ANSWER));
 assert.ok(!texts.includes('Delivery is £40.'),'a figure not in approved knowledge is never recorded');
});
