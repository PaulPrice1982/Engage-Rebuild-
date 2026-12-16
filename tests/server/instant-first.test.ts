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
import {clearAnswerFirstCache,approvedTextFor,startInstantCheck,instantFit,voiceInstantReply,answersAssistantQuestion,closingQuestion,answerFirstCacheSize,liveApprovedTracker} from '../../server/shared/answer-first.ts';
import {createLiveVoiceBrain} from '../../server/runtime/live-brain-voice.ts';
import {voiceInstantHooks,voiceReplyRecord,discardVoiceTurn,voiceHeartbeatTick,VOICE_HEARTBEAT_MS} from '../../server/runtime/live-voice.ts';
import {liveTools} from '../../server/shared/live-chat.ts';
import {guardDecision} from '../../server/shared/visitor-guard.ts';
import {recordFacts,readState} from '../../server/shared/conversation-state.ts';
import {matchInstantReply,approvedAnswerSaid} from '../../server/shared/answer-first.ts';
import {businessContext} from '../../server/shared/instant-match.ts';
import {usageHits,usageKey,londonMonth,turnUses,instantReplyDigest} from '../../server/shared/usage-hits.ts';
import {memoryService} from './helpers/memory-service.ts';
import {messageSourceLabel,replySourceView,ukDateTime,webStepRecord,SOURCE_NOT_RECORDED,NO_SINGLE_RECORD} from '../../server/shared/message-source.mjs';
import {visitorSafe} from '../../server/shared/visitor-safe.ts';
import {previewImport,applyImport,readInstantReplyCsv} from '../../server/shared/instant-reply-import.ts';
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
 // A full stop after an abbreviation does not end the question.
 assert.equal(closingQuestion('We are on the high street. Is that near St. Mary\'s church?'),'Is that near St. Mary\'s church?');
 assert.equal(closingQuestion('Thanks. Would you like to see Dr. Shah or Mrs. Patel?'),'Would you like to see Dr. Shah or Mrs. Patel?');
 assert.equal(closingQuestion('Lovely. Any extras, e.g. veils, belts etc. that you would like?'),'Any extras, e.g. veils, belts etc. that you would like?');
 assert.equal(closingQuestion('Thanks, Ms. Jones. When is your wedding?'),'When is your wedding?');
 assert.equal(closingQuestion('Shall we book you in, i.e. a fitting with Mr. Lee?'),'Shall we book you in, i.e. a fitting with Mr. Lee?');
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

// Voice races (independent audit of the first commit, cases A, B and C, kept as they were written). A voice brain with
// the real voiceInstantReply; every event Live and the server exchange is recorded.
function voiceRace({instant=(text:string)=>voiceInstantReply({workspace:WORKSPACE,approved:APPROVED,message:text}),screen,tools,send}:{instant?:(text:string)=>any,screen?:(raw:string)=>any,tools?:(name:string)=>Promise<any>,send?:(e:any)=>void}={}){
 const sent:any[]=[],toolCalls:string[]=[],agents:any[]=[],instants:any[]=[],guards:any[]=[],turns:any[]=[];
 const brain=createLiveVoiceBrain({send:send||((e:any)=>sent.push(e)),tools:tools||(async(n:string)=>{toolCalls.push(n);return {results:[]};}),saveVisitor:async(t:string)=>({id:'v',content:t}),
  saveAgent:async(r:any)=>{agents.push(r);return {messageId:'a'};},onTurn:(t:any)=>turns.push(t),instant,screen,saveGuard:async(g:any)=>{guards.push(g);return {messageId:'g'};},
  saveInstant:async(t:any)=>{instants.push(t);return {messageId:'i'};}});
 return {brain,sent,tools:toolCalls,agents,instants,guards,turns};
}
const spoken=(text:string)=>({type:'message',content:[{type:'output_text',text}]});
const creates=(sent:any[])=>sent.filter((e:any)=>e.type==='response.create');
async function instantTurn(b:any){
 await b.handle({type:'input_audio_buffer.speech_stopped'});await b.handle({type:'input_audio_buffer.committed'});
 await b.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 await b.handle({type:'response.done',response:{status:'cancelled',output:[]}});
 await b.handle({type:'response.done',response:{status:'completed',output:[spoken(ANSWER)]}});
}
test('voice race A: the turn after an instant reply is handled even when its transcription fails, and its lookup runs',async()=>{
 const {brain,tools,agents}=voiceRace();await instantTurn(brain);
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'conversation.item.input_audio_transcription.failed'});
 await brain.handle({type:'response.done',response:{status:'completed',output:[spoken('Let me check.'),{type:'function_call',name:'search_knowledge',call_id:'c',arguments:'{"query":"x"}'}]}});
 assert.deepEqual(tools,['search_knowledge'],'lookup should run (agents saved: '+agents.length+')');
});
test('voice race A, guarded: the turn after a guarded turn is handled too; the forced line is never saved twice',async()=>{
 const {brain,tools,agents,guards}=voiceRace({screen:(raw:string)=>guardDecision({},{},raw)});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Please stop asking me questions'});
 await brain.handle({type:'response.done',response:{status:'cancelled',output:[]}});
 await brain.handle({type:'response.done',response:{id:'forced-1',status:'completed',metadata:{engage:'forced',kind:'guard'},output:[spoken('Okay, I will stop here.')]}});
 await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(guards.length,1);assert.equal(agents.length,0);
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:''});
 await brain.handle({type:'response.done',response:{status:'completed',output:[spoken('Let me check.'),{type:'function_call',name:'search_knowledge',call_id:'c',arguments:'{"query":"x"}'}]}});
 assert.deepEqual(tools,['search_knowledge'],'an empty transcription after a guarded turn no longer drops the turn');
});
test('voice race B: Live audio already playing when the transcript arrives is not cancelled or restarted; the skip is recorded',async()=>{
 const {brain,sent,instants,agents}=voiceRace();
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 assert.equal(creates(sent).length,0,'should not restart an answer already being spoken');
 assert.equal(sent.filter((e:any)=>e.type==='response.cancel').length,0);
 await brain.handle({type:'response.done',response:{status:'completed',output:[spoken(ANSWER)]}});
 assert.equal(instants.length,0);assert.equal(agents.length,1,'Live\'s own reply is the one saved');
 assert.equal(agents[0].timings.instant_skipped,'already_speaking');
});
test('voice race C: a transcript later than Live\'s finished reply does not say or save the answer twice',{timeout:10000},async()=>{
 const {brain,agents,instants,sent}=voiceRace();
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle({type:'response.done',response:{status:'completed',output:[spoken(ANSWER)]}});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 await new Promise(r=>setTimeout(r,20));
 assert.ok(!(agents.length===1&&instants.length===1),'answer said and saved twice');
 assert.equal(creates(sent).length,0);
});
test('voice race: a reply that finished without audio (a lookup only) is not forced over either',async()=>{
 const {brain,sent}=voiceRace();
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 const done=brain.handle({type:'response.done',response:{id:'live-1',status:'completed',output:[{type:'function_call',name:'search_knowledge',call_id:'c',arguments:'{"query":"hours"}'}]}});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 await done;
 assert.equal(creates(sent).filter((e:any)=>e.response?.metadata).length,0,'no forced reply');
});
test('voice: a forced reply is tagged and only it, and Live\'s own reply for that turn, are left out, even when they end late',async()=>{
 const {brain,sent,tools,agents,instants}=voiceRace();
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'response.created',response:{id:'live-1'}});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 const forced=creates(sent)[0];
 assert.deepEqual(forced.response.metadata,{engage:'forced',kind:'instant'});assert.equal(forced.response.tool_choice,'none');
 await brain.handle({type:'response.created',response:{id:'forced-1',metadata:forced.response.metadata}});
 // The visitor speaks again before either reply has ended; both end late, then the new turn's reply arrives.
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'response.done',response:{id:'live-1',status:'cancelled',output:[{type:'function_call',name:'record_details',call_id:'r',arguments:'{}'}]}});
 await brain.handle({type:'response.done',response:{id:'forced-1',status:'completed',metadata:forced.response.metadata,output:[spoken(ANSWER)]}});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Do you install garden offices?'});
 await brain.handle({type:'response.created',response:{id:'live-2'}});
 await brain.handle({type:'response.done',response:{id:'live-2',status:'completed',output:[spoken('Let me check.'),{type:'function_call',name:'search_knowledge',call_id:'c',arguments:'{"query":"x"}'}]}});
 await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(instants.length,1);assert.deepEqual(tools,['search_knowledge'],'only the new turn\'s lookup ran; the replaced reply\'s record_details did not');
 assert.equal(agents.length,0,'neither the replaced reply nor the forced line was saved as Live\'s reply');
});
test('voice: no instant reply is forced while an earlier lookup or booking step is still running',async()=>{
 let release:()=>void=()=>{};const held=new Promise<void>(resolve=>{release=resolve;});
 const {brain,sent,agents,instants}=voiceRace({tools:async()=>{await held;return {results:[]};}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Can I book a fitting?'});
 const running=brain.handle({type:'response.done',response:{status:'completed',output:[spoken('Let me look.'),{type:'function_call',name:'booking_options',call_id:'b',arguments:'{}'}]}});
 await new Promise(resolve=>setTimeout(resolve,5));
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 assert.equal(creates(sent).length,0,'not forced while booking_options is running');assert.equal(instants.length,0);
 release();await running;
 await brain.handle({type:'response.done',response:{status:'completed',output:[spoken(ANSWER)]}});
 assert.equal(agents.at(-1).timings.instant_skipped,'lookup_running');
});
test('voice: the instant sample is the forced reply\'s own first audio; a forced reply that cannot be created is not timed',async()=>{
 let clock=1000;const sent:any[]=[];
 const brain=createLiveVoiceBrain({send:(e:any)=>sent.push(e),now:()=>clock,tools:async()=>({}),saveVisitor:async(t:string)=>({id:'v',content:t}),saveAgent:async()=>({}),onTurn:()=>{},
  instant:(text:string)=>voiceInstantReply({workspace:WORKSPACE,approved:APPROVED,message:text}),saveInstant:async()=>({messageId:'i'})});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 clock=1200;await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 await brain.handle({type:'response.created',response:{id:'forced-1',metadata:{engage:'forced',kind:'instant'}}});
 clock=1300;await brain.handle({type:'output_audio_buffer.started',response_id:'live-old'});
 clock=1600;await brain.handle({type:'output_audio_buffer.started',response_id:'forced-1'});
 assert.deepEqual(brain.stats().instant_samples,[600],'timed from the forced reply\'s audio, not other audio');
 // The forced create fails (the socket is gone): nothing is timed, and later audio is not taken for it.
 const failing=createLiveVoiceBrain({send:(e:any)=>{if(e.type==='response.create')throw Error('closed');},now:()=>clock,tools:async()=>({}),saveVisitor:async(t:string)=>({id:'v',content:t}),saveAgent:async()=>({}),onTurn:()=>{},
  instant:(text:string)=>voiceInstantReply({workspace:WORKSPACE,approved:APPROVED,message:text}),saveInstant:async()=>({messageId:'i'})});
 await failing.handle({type:'input_audio_buffer.speech_stopped'});
 await failing.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 clock=2600;await failing.handle({type:'output_audio_buffer.started'});
 assert.deepEqual(failing.stats().instant_samples,[]);
 // The provider rejects the create: the flag is cleared too. Our own cancel with nothing to cancel changes nothing.
 const rejected=createLiveVoiceBrain({send:()=>{},now:()=>clock,tools:async()=>({}),saveVisitor:async(t:string)=>({id:'v',content:t}),saveAgent:async()=>({}),onTurn:()=>{},
  instant:(text:string)=>voiceInstantReply({workspace:WORKSPACE,approved:APPROVED,message:text}),saveInstant:async()=>({messageId:'i'})});
 await rejected.handle({type:'input_audio_buffer.speech_stopped'});
 await rejected.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 await rejected.handle({type:'error',error:{code:'response_cancel_not_active',message:'Cancellation failed: no active response found'}});
 await rejected.handle({type:'output_audio_buffer.started'});
 assert.equal(rejected.stats().instant_samples.length,1,'a failed cancel does not clear it');
 await rejected.handle({type:'input_audio_buffer.speech_stopped'});
 await rejected.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 await rejected.handle({type:'error',error:{code:'invalid_value',message:'Invalid response'}});
 await rejected.handle({type:'output_audio_buffer.started'});
 assert.equal(rejected.stats().instant_samples.length,1,'a rejected create is not timed');
});
test('voice: no instant reply when the visitor guard decides the turn (safeguarding, stop, card number)',async()=>{
 for(const words of ['I am 15. What are your opening hours?','Please stop asking me questions','My card number is 4111 1111 1111 1111']){
  // An instant check that would always answer, so only the guard can stop it.
  const {brain,sent,instants,guards}=voiceRace({instant:()=>({answer:ANSWER,said:ANSWER,question:QUESTION,how:'exact'}),screen:(raw:string)=>guardDecision({},{},raw)});
  await brain.handle({type:'input_audio_buffer.speech_stopped'});
  await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:words});
  await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(instants.length,0,words);assert.equal(guards.length,1,words);
  assert.equal(creates(sent).length,1,words);assert.ok(!creates(sent)[0].response.instructions.includes(ANSWER),words);
  assert.equal(creates(sent)[0].response.metadata.kind,'guard');
 }
});
test('voice wiring (live-voice.ts): forms, answer-only and the follow-up question, and the saved turn counts both messages',async()=>{
 const tables:any={Message:[],Conversation:[{id:'conv-1',message_count:4}]};
 const store=(name:string)=>({create:async(row:any)=>{const saved={id:name+'-'+(tables[name].length+1),...row};tables[name].push(saved);return saved;},
  get:async(id:string)=>tables[name].find((r:any)=>r.id===id),update:async(id:string,patch:any)=>Object.assign(tables[name].find((r:any)=>r.id===id),patch)});
 const live:any={state:readState({}),ops:[],bd:null,keptBd:null,form:null,formShown:false,formDirty:false,sources:new Set(),evidence:new Set(),turnSources:[]};
 const entry:any={};let last='Congratulations! When is your wedding?',guarded=false,workspace:any={id:'ws',owner_email:'owner@example.invalid',...WORKSPACE};
 const hooks=voiceInstantHooks({workspace:()=>workspace,approved:()=>APPROVED,lastReply:()=>last,setLastReply:(said:string)=>{last=said;},visitorAt:()=>0,guarded:()=>guarded,entry,live,conversation:{id:'conv-1'},store,lock:async(_k:string,work:any)=>work()});
 assert.equal(hooks.instant(QUESTION).said,ANSWER+' When is your wedding?','the outstanding question follows the answer');
 guarded=true;assert.equal(hooks.instant(QUESTION).said,ANSWER,'after a guarded turn: the answer only');guarded=false;
 live.state=recordFacts(readState({}),[{concept:'engagement.mode',value:'answer_only'}]).state;assert.equal(hooks.instant(QUESTION).said,ANSWER,'answer-only mode: the answer only');live.state=readState({});
 for(const [setup,undo] of [[()=>{entry.formActive=true;},()=>{entry.formActive=false;}],[()=>{live.form={status:'open'};},()=>{live.form=null;}],[()=>{live.formShown=true;},()=>{live.formShown=false;}],
  [()=>{live.bd={state:'finding_time'};},()=>{live.bd=null;}],[()=>{live.keptBd={state:'details_required'};},()=>{live.keptBd=null;}]] as any[]){
  setup();assert.deepEqual(hooks.instant(QUESTION),{skipped:'form'});undo();
 }
 // A reply withdrawn during the call: the workspace read on the next turn no longer has it.
 workspace={...workspace,instant_replies:[]};assert.equal(hooks.instant(QUESTION),null);workspace={...workspace,...WORKSPACE};
 const turn=hooks.instant(QUESTION);
 const saved:any=await hooks.saveInstant({instant:turn,text:QUESTION,message:{id:'visitor-1'},timings:{answer_ready_ms:250}});
 assert.equal(saved.answer,ANSWER+' When is your wedding?');assert.equal(last,saved.answer,'the last reply is now the approved answer');
 assert.equal(tables.Message.length,1);assert.equal(tables.Message[0].content,saved.answer);assert.equal(tables.Message[0].turn_trace.answer_source,'instant');assert.equal(tables.Message[0].turn_trace.channel,'voice');
 assert.equal(tables.Conversation[0].message_count,6,'the visitor\'s words and the reply are both counted');
 assert.equal(await hooks.saveInstant({instant:turn,text:QUESTION,message:null,timings:{}}),null,'nothing is saved without the visitor\'s message');
});
test('voice: approved answers are checked again when knowledge or the accepted replies change during a call',async()=>{
 clearAnswerFirstCache();
 let revision='r1',knowledge=KNOWLEDGE,changes=0;
 const service:any={knowledgeSourceRevision:async()=>revision,entities:new Proxy({},{get:(_t,name:string)=>({filter:async(q:any)=>name==='KnowledgeSource'?[{id:'s',workspace_id:q.workspace_id,approved:true,status:'ready'}]:[{id:'k',workspace_id:q.workspace_id,source_id:'s',content:knowledge,position:0}]})})};
 const tracker=await liveApprovedTracker(service,{id:'ws-track',...WORKSPACE},()=>changes++);
 assert.deepEqual(tracker.approved(),APPROVED);
 assert.equal(await tracker.refresh(),false,'nothing changed');assert.equal(changes,0);
 // The opening hours are withdrawn from approved knowledge: the reply is no longer supported, so it is not said.
 revision='r2';knowledge='We install insulated garden offices across Surrey.';
 await new Promise(resolve=>setTimeout(resolve,1100));// past the one-second revision memo
 assert.equal(await tracker.refresh(),true);assert.deepEqual(tracker.approved(),[]);assert.equal(changes,1);
 assert.deepEqual(voiceInstantReply({workspace:tracker.workspace(),approved:tracker.approved(),message:QUESTION}),{skipped:'evidence_changed'});
 // The business withdraws the reply on the Instant replies page (seen on the heartbeat's workspace read).
 revision='r3';knowledge=KNOWLEDGE;await new Promise(resolve=>setTimeout(resolve,1100));
 assert.equal(await tracker.refresh({instant_replies:[]}),true);assert.deepEqual(tracker.approved(),[]);
 assert.equal(voiceInstantReply({workspace:tracker.workspace(),approved:tracker.approved(),message:QUESTION}),null);
 clearAnswerFirstCache();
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
 // Audit of ff3d0be: a spoken instant reply has no 1 second aim (its time includes transcription, not yet measured
 // against the real provider), so its row shows no aim and no share within it; its times are still shown.
 assert.equal(row('voice_instant').target_ms,null);assert.equal(row('voice_instant').within_rate,null);assert.equal(row('voice_instant').median_ms,null,'2 samples: not enough for a median');
 assert.equal(row('voice_knowledge').target_ms,2000);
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

test('speed: the early start reads nothing for an unmatched message on a cold cache; reads are kept apart per customer and revision',async()=>{
 clearAnswerFirstCache();
 let reads=0,revisions=0;
 const service:any={knowledgeSourceRevision:async()=>{revisions++;return '';},entities:new Proxy({},{get:(_t,name:string)=>({filter:async(q:any)=>{reads++;await new Promise(resolve=>setTimeout(resolve,5));
  return name==='KnowledgeSource'?[{id:'source-'+q.workspace_id,workspace_id:q.workspace_id,approved:true,status:'ready'}]:[{id:'k',workspace_id:q.workspace_id,source_id:'source-'+q.workspace_id,content:'Knowledge of '+q.workspace_id,position:0}];}})})};
 startInstantCheck(service,{id:'ws-a',...WORKSPACE},'Do you install garden offices?');
 await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(reads,0,'nothing read');assert.equal(revisions,0,'not even the revision');
 // Two customers, both with no revision yet: each gets its own knowledge, read at the same time.
 const [a,b]=await Promise.all([approvedTextFor(service,'ws-a'),approvedTextFor(service,'ws-b')]);
 assert.match(a,/Knowledge of ws-a/);assert.match(b,/Knowledge of ws-b/);assert.doesNotMatch(a,/ws-b/);
});

test('speed: the knowledge revision is asked for once a second per customer at most, and the cache is capped by size',async()=>{
 clearAnswerFirstCache();
 let revisions=0,revision='r1';
 const chunk=(size:number)=>'x'.repeat(size);
 let size=10;
 const service:any={knowledgeSourceRevision:async()=>{revisions++;return revision;},entities:new Proxy({},{get:(_t,name:string)=>({filter:async(q:any)=>
  name==='KnowledgeSource'?[{id:'s',workspace_id:q.workspace_id,approved:true,status:'ready'}]:[{id:'k',workspace_id:q.workspace_id,source_id:'s',content:chunk(size),position:0}]})})};
 const t=1_000_000;
 await approvedTextFor(service,'ws',{now:t});await approvedTextFor(service,'ws',{now:t+500});
 assert.equal(revisions,1,'asked once within a second');
 revision='r2';await approvedTextFor(service,'ws',{now:t+1000});
 assert.equal(revisions,2,'asked again after a second');
 assert.equal(answerFirstCacheSize().entries,1);
 // A knowledge base bigger than the whole cache is not kept; the others stay within the size cap.
 size=33_000_000;await approvedTextFor(service,'ws-huge',{now:t+3000});
 assert.equal(answerFirstCacheSize().entries,1,'too big to keep');
 assert.ok(answerFirstCacheSize().chars<=32_000_000);
 size=20_000_000;await approvedTextFor(service,'ws-big-1',{now:t+4000});await approvedTextFor(service,'ws-big-2',{now:t+5000});
 assert.ok(answerFirstCacheSize().chars<=32_000_000,'the oldest entries go to stay within the cap');
 assert.equal(answerFirstCacheSize().entries,1);
 clearAnswerFirstCache();
});

// Changed in the follow-up (audit 2026.12.09): the timing assertion (under 190 ms) is replaced by a structural one, both
// searches start before either finishes, which proves they run together without depending on a loaded machine's timers.
test('speed: several knowledge searches in one Live round run together; each result reaches Live with its own call, in the order asked',async()=>{
 const done=(...output:any[])=>({type:'response.done',response:{output}});
 const call=(query:string,id:string)=>({type:'function_call',name:'search_knowledge',call_id:id,arguments:JSON.stringify({query})});
 const sent:any[]=[],events:string[]=[];const responses=[done(call('first','c1'),call('second','c2')),done({type:'message',content:[{type:'output_text',text:'Answer.'}]})];
 const result=await runTurn({send:(e:any)=>sent.push(e),nextDone:async()=>responses.shift(),userText:'x',
  tools:async(_name:string,args:any)=>{events.push('start '+args.query);await new Promise(resolve=>setTimeout(resolve,args.query==='first'?60:10));events.push('end '+args.query);return {results:[{text:'result for '+args.query}]};}});
 assert.equal(result.reply,'Answer.');
 const firstEnd=events.findIndex(e=>e.startsWith('end'));
 assert.ok(events.indexOf('start first')<firstEnd&&events.indexOf('start second')<firstEnd,'both searches start before either finishes: '+events.join(', '));
 assert.equal(events[firstEnd],'end second','the shorter search finishes first');
 const outputs=sent.filter((e:any)=>e.item?.type==='function_call_output');
 assert.deepEqual(outputs.map((e:any)=>e.item.call_id),['c1','c2'],'in the order Live asked');
 assert.match(outputs[0].item.output,/result for first/);assert.match(outputs[1].item.output,/result for second/,'each result with its own call, not the order they finished');
});

test('sources and evidence of searches run together are recorded in the order asked, not the order they finish',async()=>{
 const live:any=liveTools({service:{entities:{}},workspace:{id:'ws'},conversation:{id:'c'},engagement:null,calendarLive:false,channel:'text',visitor:()=>({text:'x'}),
  search:async(query:string)=>{await new Promise(resolve=>setTimeout(resolve,query==='first'?60:5));return [{source_title:'Source '+query,source_id:'id-'+query,content:'about '+query}];}});
 await Promise.all([live.run('search_knowledge',{query:'first'}),live.run('search_knowledge',{query:'second'})]);
 assert.deepEqual(live.turnSources,['Source first','Source second']);
 assert.deepEqual([...live.sources],['Source first','Source second']);
 assert.deepEqual([...live.evidence],['id-first','id-second']);
});

test('voice speech: accepted instant replies still supported by knowledge are pre-recorded',()=>{
 const texts=approvedSpeech({id:'ws',instant_replies:[REPLY,{...REPLY,question:'Do you deliver?',answer:'Delivery is £40.'}]},{chunks:[{content:KNOWLEDGE}]});
 assert.ok(texts.includes(ANSWER));
 assert.ok(!texts.includes('Delivery is £40.'),'a figure not in approved knowledge is never recorded');
});

// TDR bridal testing (2026.12.09). The CCSO imported 22 reviewed replies by CSV into the TDR (bridal) workspace. The
// refreshments answer was labelled "not covered by knowledge", the sizes answer listed three knowledge documents, and
// both replies showed "Used in 0 answers this month". Fixtures mirror the rows shown in the screenshots.
const TDR_ROWS=[
 ['How many wedding dress styles are in the shop?','TDR Bridal stocks more than 600 styles. The collection features designers from the US, Australia, Israel, Italy, Spain and England.'],
 ['Are refreshments available during the visit?','Yes. TDR Bridal is licensed to serve alcohol and offers brides complimentary cocktails, sparkling drinks and other refreshments.'],
 ['Which bridal sizes are available?','Dresses can be ordered in UK sizes 2–34. The shop has sample dresses in every size across that range.'],
 ['How much do wedding dresses typically cost?','Prices run from roughly £900 to £4,000. The average dress costs about £1,500.'],
 ['Can TDR Bridal help me find a dress if I’m pregnant?','Yes. Call the shop to talk through your circumstances and the team will guide you through your options.'],
 ['Can I buy a veil or tiara?','TDR Bridal has an exclusive range of veils and tiaras available to its own brides.'],
 ['Is the shop wheelchair accessible?','The shop has ramp access, spacious wheelchair-accessible changing rooms and accessible toilets. It works with Purple Tuesday to improve accessibility.'],
 ['Can you help me transport my dress for a wedding overseas?','Yes. TDR Bridal offers several packaging options for taking a wedding dress overseas.'],
 ['Do I need to book before visiting?','Yes. The shop sees brides by appointment because demand is high.'],
];
const TDR_KNOWLEDGE='TDR Bridal stocks more than 600 styles from designers in the US, Australia, Israel, Italy, Spain and England. Dresses can be ordered in UK sizes 2–34, with sample dresses in every size. '+
 'Prices run from roughly £900 to £4,000; the average dress costs about £1,500. TDR Bridal is licensed to serve alcohol and offers brides complimentary cocktails, sparkling drinks and other refreshments. '+
 'Bridesmaid dresses are available from the Maids collection.';
const [REFRESHMENTS,SIZES]=[TDR_ROWS[1],TDR_ROWS[2]];
const tdrReplies=()=>TDR_ROWS.map(([question,answer])=>({question,answer,status:'edited',source:'import',updated_at:'2026-12-09',updated_by:'owner@example.invalid'}));
const TDR_SOURCES=[{id:'source-1',workspace_id:'ws-synthetic',title:'TDR-Bridal-Detent-Engage-Knowledge.pdf',approved:true,status:'ready'},{id:'source-2',workspace_id:'ws-synthetic',title:'TDR_Bridal_Brand_Profile (1).docx',approved:true,status:'ready'}];
async function tdr(modules:any){
 clearAnswerFirstCache();
 return fixture({workspaceExtra:{business_name:'TDR Bridal',sector:'bridal',instant_replies:tdrReplies()},
  seed:{KnowledgeSource:TDR_SOURCES,KnowledgeChunk:[{id:'chunk-t',workspace_id:'ws-synthetic',source_id:'source-1',content:TDR_KNOWLEDGE,position:0}]},modules});
}
async function uses(ctx:any){const {service}=memoryService(structuredClone(ctx.tables));return usageHits(service,ctx.tables.Workspace[0],londonMonth());}
const lastAgent=(ctx:any)=>ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1);

// "How many wedding dress sizes are in the shop?" was in this list until the audit of ff3d0be: it only matched because
// "dress" was ignored as a bridal sector word, and "dress" is the product ("How much does a wedding cost?" is not "How
// much does a dress cost?"). It is now answered from knowledge; see the safeguards test below.
for(const [asked,[question,answer]] of [['Are refreshments available during the visit?',REFRESHMENTS],['What sizes can I try on?',SIZES]] as const){
 test('TDR: "'+asked+'" is answered by its Instant Reply, with no knowledge retrieval, labelled Instant Reply and counted once',()=>withLive(async()=>{
  const {calls,modules}=stubs();const ctx=await tdr(modules);throwingLive(calls);
  const result=await ask(ctx,asked);
  assert.equal(result.status,200);assert.equal(result.data.answer,answer);
  assert.equal(calls.search,0,'no knowledge retrieval');assert.equal(calls.live,0,'no model call');
  const saved=lastAgent(ctx);
  assert.equal(messageSourceLabel(saved),' · Instant Reply');assert.deepEqual(saved.sources,[]);
  const counted=await uses(ctx);
  assert.equal(counted.hits.instant.get(usageKey(question)),1,'one use for that reply');
  assert.equal([...counted.hits.instant.values()].reduce((a,b)=>a+b,0),1,'and no other');
 }));
}
test('TDR: a question covered only by knowledge cites its document and adds no Instant Reply use',()=>withLive(async()=>{
 const calls={search:0,live:0};
 const modules={'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',
  search:()=>{calls.search++;return [{id:'chunk-t',source_id:'source-1',source_title:'TDR-Bridal-Detent-Engage-Knowledge.pdf',content:TDR_KNOWLEDGE}];}})}};
 const ctx=await tdr(modules);knowledgeLive(calls,'Yes, bridesmaid dresses are available from the Maids collection.');
 const result=await ask(ctx,'Do you have bridesmaid dresses?');
 assert.equal(result.status,200);assert.equal(calls.search,1);
 const saved=lastAgent(ctx);
 assert.equal(messageSourceLabel(saved),' · from TDR-Bridal-Detent-Engage-Knowledge.pdf');assert.equal(saved.turn_trace.answer_source,'knowledge');
 const counted=await uses(ctx);
 assert.equal(counted.hits.instant.size,0,'no Instant Reply use');assert.equal(counted.hits.knowledge.get('source-1'),1);
}));
test('TDR: Live saying a reviewed reply word for word, with no lookup, is that Instant Reply: labelled and counted once',()=>withLive(async()=>{
 // The CCSO typed a statement ("Our refreshments are available during the visit."), which the matcher deliberately
 // never takes, so Live answered from the approved answers it is given. Before: "not covered by knowledge", 0 uses.
 const calls={search:0,live:0};const {modules}=stubs();const ctx=await tdr(modules);
 useLiveTurn(async()=>{calls.live++;return {reply:REFRESHMENTS[1],calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}};});
 await ask(ctx,'Our refreshments are available during the visit.');
 assert.equal(calls.live,1);
 const saved=lastAgent(ctx);
 assert.equal(saved.grounded,true);assert.equal(saved.turn_trace.answer_source,'instant');assert.equal(messageSourceLabel(saved),' · Instant Reply');
 assert.equal((await uses(ctx)).hits.instant.get(usageKey(REFRESHMENTS[0])),1);
 // A reworded answer is not claimed as the reply.
 useLiveTurn(async()=>({reply:'We do offer drinks while you visit.',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}}));
 await ask(ctx,'Our refreshments are available during the visit.');
 assert.equal(lastAgent(ctx).turn_trace.answer_source,'model');assert.equal((await uses(ctx)).hits.instant.get(usageKey(REFRESHMENTS[0])),1,'still one');
}));
test('TDR: CSV-imported reviewed replies are matchable, for their own workspace only',()=>{
 const csv='Question,Answer,Also asked as\n'+TDR_ROWS.map(([q,a])=>'"'+q+'","'+a+'",').join('\n')+'\n';
 const rows=previewImport(readInstantReplyCsv(csv),{workspace:{id:'tdr'},approvedText:TDR_KNOWLEDGE}).rows;
 const applied=applyImport({id:'tdr'},rows,{approvedText:TDR_KNOWLEDGE,actor:'owner@example.invalid',now:'2026-12-09T10:00:00Z'});
 assert.equal(applied.held.length,0,JSON.stringify(applied.held));
 const workspace={id:'tdr',business_name:'TDR Bridal',instant_replies:applied.replies};
 assert.ok(applied.replies.every((r:any)=>r.status==='edited'&&r.source==='import'),'saved as reviewed imports');
 assert.equal(matchInstantReply(workspace,REFRESHMENTS[0])?.reply.answer,REFRESHMENTS[1]);
 assert.equal(matchInstantReply(workspace,'What sizes can I try on?')?.reply.answer,SIZES[1]);
 assert.equal(matchInstantReply({id:'other',business_name:'Harbour Gowns',instant_replies:[]},REFRESHMENTS[0]),null,'another workspace never sees them');
});
test('TDR paraphrases keep the safeguards: other products, references back, statements, fact words and negation never match',()=>{
 const workspace={id:'tdr',business_name:'TDR Bridal',sector:'bridal',instant_replies:[...tdrReplies(),{question:'Is there a fee for a try-on?',answer:'No fee is charged for a try-on.',status:'confirmed'}]};
 for(const ok of ['What sizes can I try on?','What sizes do you have?','What wedding sizes are available?','Which bride sizes are available?'])assert.equal(matchInstantReply(workspace,ok)?.reply.question,SIZES[0],ok);
 // "dress" is the product, not a sector word, so these two (accepted before the audit of ff3d0be) no longer match.
 for(const no of ['What dress sizes are available?','How many wedding dress sizes are in the shop?','What sizes are your veils?','What sizes are bridesmaid dresses?','What sizes does it come in?','What sizes is it available in?','Which sizes are those available in?','Which sizes are available in ivory?','What sizes can I not try on?',
  'Our refreshments are available during the visit.','How much does it cost?','What are your prices?','What sizes are available in May?','Which sizes are available for size 20?'])assert.equal(matchInstantReply(workspace,no),null,no);
 // Not a bridal business: its sector words are ordinary words and the strict match applies.
 assert.equal(matchInstantReply({id:'g',business_name:'Garden Rooms',instant_replies:[{question:'Which wedding venues do you cover?',answer:'Surrey venues.',status:'confirmed'}]},'Which venues do you cover?'),null);
});
test('Paraphrases never ignore words from the business name or the product: only the fixed sector words are ignored',()=>{
 // Audit of ff3d0be: business-name words were ignored, so a name that lists the products let one product take
 // another's reply.
 const cases=[
  ['Kitchens and Bathrooms Direct','','How much does a kitchen cost?','How much does a bathroom cost?'],
  ['Smith Plumbing and Heating','','Do you repair plumbing?','Do you repair heating?'],
  ['Garden Offices Surrey','','How much does a garden office cost?','How much does a garden cost?'],
  ['Ivory and Lace Bridal','bridal','Do you sell lace veils?','Do you sell veils?'],
  ['TDR Bridal','bridal','How much does a dress cost?','How much does a wedding cost?'],
 ];
 for(const [business_name,sector,question,asked] of cases){
  clearAnswerFirstCache();
  const workspace={id:'p-'+business_name,business_name,sector,instant_replies:[{question,answer:'Reviewed reply.',status:'confirmed'}]};
  assert.equal(matchInstantReply(workspace,asked),null,business_name+': '+asked);
  assert.equal(matchInstantReply(workspace,question)?.reply.question,question,'the reply itself still matches');
 }
 assert.deepEqual([...businessContext({business_name:'Kitchens and Bathrooms Direct'})],[]);
 assert.deepEqual([...businessContext({business_name:'Ivory and Lace Bridal'})],['bridal']);
 assert.deepEqual([...businessContext({business_name:'Harbour Gowns',sector:'Bridal'})],['bridal']);
});
test('TDR voice: the final transcript, not an interim one, is matched, and the reply counts exactly one use; a cancelled one counts none',async()=>{
 const tables:any={Message:[],Conversation:[{id:'conv-1',workspace_id:'tdr',message_count:0}]};
 const store=(name:string)=>({create:async(row:any)=>{const saved={id:name+'-'+(tables[name].length+1),created_date:new Date().toISOString(),...row};tables[name].push(saved);return saved;},
  get:async(id:string)=>tables[name].find((r:any)=>r.id===id),update:async(id:string,patch:any)=>Object.assign(tables[name].find((r:any)=>r.id===id),patch)});
 const workspace={id:'tdr',business_name:'TDR Bridal',sector:'bridal',owner_email:'owner@example.invalid',instant_replies:tdrReplies()};
 const live:any={state:readState({}),ops:[],bd:null,keptBd:null,form:null,formShown:false,formDirty:false};
 const approved=TDR_ROWS.map(([question,answer])=>({question,answer}));
 const hooks=voiceInstantHooks({workspace:()=>workspace,approved:()=>approved,lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},store,lock:async(_k:string,work:any)=>work()});
 const sent:any[]=[];
 const brain=createLiveVoiceBrain({send:(e:any)=>sent.push(e),tools:async()=>{throw Error('no lookup');},saveVisitor:async(t:string)=>store('Message').create({role:'visitor',content:t,conversation_id:'conv-1'}),
  saveAgent:async()=>({}),onTurn:()=>{},...hooks});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 // An interim transcript that would match is ignored; only the final one is used.
 await brain.handle({type:'conversation.item.input_audio_transcription.delta',delta:'What sizes can I try on?'});
 assert.equal(creates(sent).length,0,'nothing is forced on an interim transcript');
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What sizes can I try on?'});
 const forced=creates(sent)[0];assert.ok(forced.response.instructions.includes(JSON.stringify(SIZES[1])));
 await brain.handle({type:'response.created',response:{id:'forced-1',metadata:forced.response.metadata}});
 await brain.handle({type:'response.done',response:{id:'forced-1',status:'completed',metadata:forced.response.metadata,output:[spoken(SIZES[1])]}});
 await new Promise(resolve=>setTimeout(resolve,10));
 const count=()=>{const replyByDigest=new Map(tdrReplies().map(r=>[instantReplyDigest('tdr',r.question),r.question]));let n=0;
  for(const m of tables.Message.filter((m:any)=>m.role==='agent'))n+=turnUses(m,{replyByDigest,replyByProposal:new Map(),sourceByTitle:new Map()}).instant.size;return n;};
 assert.equal(count(),1,'one use');assert.equal(messageSourceLabel(tables.Message.find((m:any)=>m.role==='agent')),' · Instant Reply');
 // The visitor talks over the next forced reply before it finishes: it stays in the transcript, marked, and is not counted.
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:REFRESHMENTS[0]});
 const second=creates(sent)[1];
 await brain.handle({type:'response.created',response:{id:'forced-2',metadata:second.response.metadata}});
 await brain.handle({type:'response.done',response:{id:'forced-2',status:'cancelled',metadata:second.response.metadata,output:[]}});
 await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(tables.Message.filter((m:any)=>m.role==='agent').length,2);
 assert.equal(count(),1,'the cancelled reply adds nothing');
 assert.equal(messageSourceLabel(tables.Message.filter((m:any)=>m.role==='agent')[1]),' · Instant Reply, interrupted');
});
test('TDR voice: Live saying the reviewed reply itself is recognised word for word; a reworded or partial one is not',()=>{
 const approved=TDR_ROWS.map(([question,answer])=>({question,answer}));
 assert.equal(approvedAnswerSaid(SIZES[1].replace('–','-')+' Would you like to book a fitting?',approved)?.question,SIZES[0]);
 assert.equal(approvedAnswerSaid('Dresses can be ordered in UK sizes 2 to 34.',approved),null);
 assert.equal(approvedAnswerSaid('Yes.',approved),null);
 // Counted from the trace Live voice records for it, once per reply.
 const replyByDigest=new Map([[instantReplyDigest('tdr',SIZES[0]),SIZES[0]]]);
 const trace={engine:'live',channel:'voice',answer_source:'instant',instant_reply:instantReplyDigest('tdr',SIZES[0]),evidence:[]};
 assert.deepEqual([...turnUses({role:'agent',turn_trace:trace},{replyByDigest,replyByProposal:new Map(),sourceByTitle:new Map()}).instant],[SIZES[0]]);
 assert.equal(turnUses({role:'agent',turn_trace:{...trace,answer_source:'knowledge'}},{replyByDigest,replyByProposal:new Map(),sourceByTitle:new Map()}).instant.size,0);
});

// Audit of ff3d0be: a reply is the Instant Reply only when it IS the approved answer, or the approved answer and one
// closing question; and never when the evidence check failed.
test('Live\'s reply counts as the Instant Reply only when it is the approved answer, alone or with one closing question',()=>{
 const approved=TDR_ROWS.map(([question,answer])=>({question,answer}));
 const answer=REFRESHMENTS[1];
 assert.equal(approvedAnswerSaid(answer,approved)?.question,REFRESHMENTS[0],'the answer itself');
 assert.equal(approvedAnswerSaid('  '+answer.toUpperCase()+'  ',approved)?.question,REFRESHMENTS[0],'case and spacing aside');
 assert.equal(approvedAnswerSaid(answer+' Would you like to book a visit?',approved)?.question,REFRESHMENTS[0],'and one closing question');
 // The auditor's mislabel cases.
 assert.equal(approvedAnswerSaid(answer+' Parking is free for every visitor.',approved),null,'an extra claim after it');
 assert.equal(approvedAnswerSaid('Good question, and the answer is a happy one. '+answer,approved),null,'a preface before it');
 assert.equal(approvedAnswerSaid(answer+' Would you like to book? Which day suits you?',approved),null,'two questions after it');
 assert.equal(approvedAnswerSaid(answer+' Parking is free. Would you like to book?',approved),null,'a statement and a question after it');
 assert.equal(approvedAnswerSaid('Would you like to book? '+answer,approved),null,'a question before it');
 // The fifth case, a closing question carrying a figure nothing supports, also fails the evidence check: see the next
 // tests. Changed after the re-audit of 428a485 (this line used to assert the wording alone passed, which is now wrong):
 // a closing question with a figure or a claim word is not "one closing question", so the wording no longer passes.
 assert.equal(approvedAnswerSaid(SIZES[1]+' Would you like a fitting for £50?',approved),null,'a figure in the closing question');
 // Re-audit of 428a485: a closing question that states a figure or a claim adds to the approved answer.
 const delivery=[{question:'Do you deliver?',answer:'Yes, we do deliver.'}];
 assert.equal(approvedAnswerSaid('Yes, we do deliver.',delivery)?.question,'Do you deliver?');
 assert.equal(approvedAnswerSaid('Yes, we do deliver. Would you like that?',delivery)?.question,'Do you deliver?');
 assert.equal(approvedAnswerSaid('Yes, we do deliver. Delivery is £40, would you like that?',delivery),null,'a price in the closing question');
 assert.equal(approvedAnswerSaid('Yes, we do deliver. Delivery is free, would you like that?',delivery),null,'a claim in the closing question');
 for(const claim of ['Is 20% off of interest?','Shall I book you in, as we are open on Sundays?','Would you like it, as fitting is included?','Would you like to know what is available?','Shall I check the price?','Would you like to know what it costs?','Shall I say why we don\'t?'])
  assert.equal(approvedAnswerSaid('Yes, we do deliver. '+claim,delivery),null,claim);
});
test('typed chat: a reply with an unsupported figure after the approved answer is never the Instant Reply or grounded',()=>withLive(async()=>{
 const {modules}=stubs();const ctx=await tdr(modules);
 useLiveTurn(async()=>({reply:SIZES[1]+' Would you like a fitting for £50?',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}}));
 await ask(ctx,'Our sizes are a question for later.');
 const saved=lastAgent(ctx);
 assert.equal(saved.turn_trace.audit.ok,false);assert.equal(saved.grounded,false);
 assert.equal(saved.turn_trace.answer_source,'model');assert.equal(saved.turn_trace.instant_reply,undefined);
 assert.notEqual(messageSourceLabel(saved),' · Instant Reply');
 assert.equal((await uses(ctx)).hits.instant.size,0,'no use counted');
 // The same reply without the unsupported figure is the Instant Reply.
 useLiveTurn(async()=>({reply:SIZES[1]+' Would you like a fitting?',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}}));
 await ask(ctx,'Our sizes are a question for later.');
 assert.equal(lastAgent(ctx).grounded,true);assert.equal(lastAgent(ctx).turn_trace.answer_source,'instant');
 assert.equal((await uses(ctx)).hits.instant.get(usageKey(SIZES[0])),1);
}));
test('voice: the recorded reply is grounded and the Instant Reply only when the evidence check passed; sources are this turn\'s only',()=>{
 const approved=TDR_ROWS.map(([question,answer])=>({question,answer}));
 const base={text:SIZES[1]+' Would you like a fitting?',interrupted:false,lookups:[] as string[],approved,workspaceId:'tdr'};
 const live=()=>({turnSources:[] as string[],sources:new Set(['Earlier-in-the-call.pdf'])});
 const said=voiceReplyRecord({...base,live:live(),audit:{ok:true}});
 assert.equal(said.grounded,true,'Live saying the approved answer grounds the reply');assert.equal(said.saidApproved?.question,SIZES[0]);
 assert.deepEqual(said.trace,{answer_source:'instant',instant_reply:instantReplyDigest('tdr',SIZES[0])});assert.deepEqual(said.sources,[]);
 const failed=voiceReplyRecord({...base,live:live(),audit:{ok:false}});
 assert.equal(failed.grounded,false);assert.equal(failed.saidApproved,null);assert.deepEqual(failed.trace,{});
 for(const cut of [{interrupted:true},{formCut:true},{figureCut:true},{lookups:['{}']}])assert.equal(voiceReplyRecord({...base,live:live(),audit:{ok:true},...cut}).saidApproved,null,JSON.stringify(cut));
 assert.equal(voiceReplyRecord({...base,text:'We do offer drinks while you visit.',live:live(),audit:{ok:true}}).grounded,false,'no lookup and not the approved answer');
 // Per-turn sources: this turn's lookups, never every source looked up earlier in the call (live.sources).
 const looked=voiceReplyRecord({...base,text:'Bridesmaid dresses come from the Maids collection.',live:{turnSources:['This-turn.pdf','This-turn.pdf'],sources:new Set(['Earlier-in-the-call.pdf','This-turn.pdf'])},lookups:['{}'],audit:{ok:true}});
 assert.deepEqual(looked.sources,['This-turn.pdf']);assert.equal(looked.grounded,true);
 assert.equal(voiceReplyRecord({...base,live:{turnSources:['This-turn.pdf'],sources:new Set(['This-turn.pdf'])},lookups:['{}'],audit:{ok:false}}).grounded,false);
});
test('voice: Live saying an approved answer with figures, with no lookup, passes the evidence check and is grounded as that Instant Reply',async()=>{
 const approved=TDR_ROWS.map(([question,answer])=>({question,answer}));
 const live:any={turnSources:[],sources:new Set(['Earlier-in-the-call.pdf']),evidence:new Set()};const records:any[]=[];
 const brain=createLiveVoiceBrain({send:()=>{},tools:async()=>({results:[]}),saveVisitor:async(t:string)=>({id:'v',content:t}),onTurn:()=>{},
  approved:()=>approved.map(a=>a.answer),
  saveAgent:async(reply:any)=>{records.push(voiceReplyRecord({live,...reply,approved,workspaceId:'tdr'}));return {};}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Which sizes do you do?'});
 await brain.handle({type:'response.created',response:{id:'live-1'}});
 await brain.handle({type:'response.done',response:{id:'live-1',status:'completed',output:[spoken(SIZES[1])]}});
 assert.equal(records.length,1);assert.equal(records[0].grounded,true,'sizes 2 and 34 are in the approved answer');
 assert.equal(records[0].trace.answer_source,'instant');assert.deepEqual(records[0].sources,[]);
});
test('voice: a lookup whose reply was cut off before any words leaves no sources or grounding for the next turn',async()=>{
 const live:any={turnSources:[],sources:new Set(),evidence:new Set()};const saved:any[]=[];let discarded=0;
 const brain=createLiveVoiceBrain({send:()=>{},saveVisitor:async(t:string)=>({id:'v',content:t}),onTurn:()=>{},
  tools:async(name:string)=>{if(name==='search_knowledge'){live.turnSources.push('Prices.pdf');live.sources.add('Prices.pdf');live.evidence.add('source-p');}return {results:[{content:'Fittings cost £50.'}]};},
  onDiscard:()=>{discarded++;discardVoiceTurn(live);},
  saveAgent:async(reply:any)=>{saved.push({reply,record:voiceReplyRecord({live,...reply,approved:[],workspaceId:'w'})});return {};}});
 const turn=async(n:number,text:string)=>{await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
  await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:text});await brain.handle({type:'response.created',response:{id:'r'+n}});};
 await turn(1,'How much is a fitting?');
 await brain.handle({type:'response.done',response:{id:'r1',status:'completed',output:[{type:'function_call',name:'search_knowledge',call_id:'c1',arguments:'{"query":"fitting price"}'}]}});
 // The continuation that would have used the lookup is cut off before any words.
 await brain.handle({type:'response.created',response:{id:'r1b'}});
 await brain.handle({type:'response.done',response:{id:'r1b',status:'cancelled',output:[]}});
 assert.equal(saved.length,0,'nothing was said, so nothing is saved');assert.equal(discarded,1);
 assert.deepEqual(live.turnSources,[]);assert.equal(live.evidence.size,0);
 // The next turn looks nothing up: no inherited sources, not grounded by the earlier lookup.
 await turn(2,'Thank you, that is all.');
 await brain.handle({type:'response.done',response:{id:'r2',status:'completed',output:[spoken('Fittings cost £50.')]}});
 assert.equal(saved.length,1);assert.deepEqual(saved[0].reply.lookups,[]);
 assert.deepEqual(saved[0].record.sources,[]);assert.equal(saved[0].record.grounded,false);
});
test('voice: the 15 second heartbeat refreshes the approved answers, and ends the call when switched off or no longer valid',async()=>{
 assert.equal(VOICE_HEARTBEAT_MS,15000);
 clearAnswerFirstCache();
 const service:any={knowledgeSourceRevision:async()=>'r1',entities:new Proxy({},{get:(_t,name:string)=>({filter:async(q:any)=>name==='KnowledgeSource'?[{id:'s',workspace_id:q.workspace_id,approved:true,status:'ready'}]:[{id:'k',workspace_id:q.workspace_id,source_id:'s',content:KNOWLEDGE,position:0}]})})};
 const tracker=await liveApprovedTracker(service,{id:'ws-beat',...WORKSPACE});
 assert.deepEqual(tracker.approved(),APPROVED);
 const events:string[]=[];
 const tick=(current:any,valid=true)=>voiceHeartbeatTick({access:async()=>current,valid:async()=>valid,switchedOff:()=>events.push('switched_off'),close:()=>events.push('closed'),refresh:tracker.refresh});
 // The business withdraws the reply during the call: the next heartbeat applies it.
 assert.equal(await tick({workspace:{id:'ws-beat',...WORKSPACE,instant_replies:[]}}),'refreshed');
 assert.deepEqual(tracker.approved(),[]);assert.equal(voiceInstantReply({workspace:tracker.workspace(),approved:tracker.approved(),message:QUESTION}),null);
 assert.deepEqual(events,[]);
 assert.equal(await tick({switchedOff:true}),'switched_off');
 assert.equal(await tick({workspace:{id:'ws-beat'}},false),'closed');
 assert.equal(await tick({error:'gone'}),'closed');
 assert.equal(await voiceHeartbeatTick({access:async()=>{throw Error('down');},valid:async()=>true,switchedOff:()=>{},close:()=>events.push('closed'),refresh:async()=>true}),'closed');
 assert.deepEqual(events,['switched_off','closed','closed','closed']);
 clearAnswerFirstCache();
});

// Build 6.1 (2026.12.16, defect: "the portal shows what the visitor said and what the agent replied, but no longer shows
// where each reply came from"). Every stored reply carries reply_source {area, record, at} for the business's
// Conversations view; what the visitor receives never carries it or any source title.
const visitorSees=(data:any)=>JSON.stringify(visitorSafe(data));
test('6.1 sources: an Instant Reply is stored with its area, its question and the time; the visitor payload has neither',()=>withLive(async()=>{
 const {calls,modules}=stubs();const ctx=await tdr(modules);throwingLive(calls);
 const result=await ask(ctx,'Are refreshments available during the visit?');
 assert.equal(result.status,200);
 const saved=lastAgent(ctx);
 assert.equal(saved.reply_source?.area,'instant');assert.equal(saved.reply_source.record,REFRESHMENTS[0]);assert.ok(Number.isFinite(Date.parse(saved.reply_source.at)));
 const view:any=replySourceView(saved);
 assert.equal(view.area,'Instant Replies');assert.equal(view.record,REFRESHMENTS[0]);assert.match(view.when,/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
 assert.ok(!visitorSees(result.data).includes('reply_source')&&!visitorSees(result.data).includes(REFRESHMENTS[0]),'the visitor is not told which reply answered');
}));
test('6.1 sources: a Live reply from knowledge is stored with Knowledge and the document; the visitor payload names no document',()=>withLive(async()=>{
 const calls={search:0,live:0};
 const modules={'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',
  search:()=>{calls.search++;return [{id:'chunk-t',source_id:'source-1',source_title:'TDR-Bridal-Detent-Engage-Knowledge.pdf',content:TDR_KNOWLEDGE}];}})}};
 const ctx=await tdr(modules);knowledgeLive(calls,'Yes, bridesmaid dresses are available from the Maids collection.');
 const result=await ask(ctx,'Do you have bridesmaid dresses?');
 assert.equal(result.status,200);
 const saved=lastAgent(ctx);
 assert.deepEqual([saved.reply_source?.area,saved.reply_source?.record],['knowledge','TDR-Bridal-Detent-Engage-Knowledge.pdf']);
 assert.deepEqual([(replySourceView(saved) as any).area,(replySourceView(saved) as any).record],['Knowledge','TDR-Bridal-Detent-Engage-Knowledge.pdf']);
 const seen=visitorSees(result.data)+result.released.map(visitorSees).join('');
 assert.ok(!seen.includes('TDR-Bridal-Detent-Engage-Knowledge.pdf')&&!seen.includes('reply_source'),'no source title or source record reaches the visitor');
}));
test('6.1 sources: Live saying a reviewed reply is Instant Replies with its question; Live in its own words is a general answer with no single record',()=>withLive(async()=>{
 const {modules}=stubs();const ctx=await tdr(modules);
 useLiveTurn(async()=>({reply:REFRESHMENTS[1],calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}}));
 await ask(ctx,'Our refreshments are available during the visit.');
 assert.deepEqual([lastAgent(ctx).reply_source?.area,lastAgent(ctx).reply_source?.record],['instant',REFRESHMENTS[0]]);
 useLiveTurn(async()=>({reply:'Congratulations on your engagement!',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}}));
 await ask(ctx,'I just got engaged!');
 const view:any=replySourceView(lastAgent(ctx));
 assert.equal(lastAgent(ctx).reply_source?.area,'general');assert.deepEqual([view.area,view.record],['General answer',NO_SINGLE_RECORD]);
}));
test('6.1 sources: a spoken Instant Reply is stored with its question; older transcripts show "Source not recorded"; times are UK DD/MM/YYYY HH:MM',async()=>{
 const tables:any={Message:[],Conversation:[{id:'conv-1',message_count:0}]};
 const store=(name:string)=>({create:async(row:any)=>{const saved={id:name+'-'+(tables[name].length+1),created_date:new Date().toISOString(),...row};tables[name].push(saved);return saved;},
  get:async(id:string)=>tables[name].find((r:any)=>r.id===id),update:async(id:string,patch:any)=>Object.assign(tables[name].find((r:any)=>r.id===id),patch)});
 const live:any={state:readState({}),ops:[],bd:null,keptBd:null,form:null,formShown:false,formDirty:false,sources:new Set(),evidence:new Set(),turnSources:[]};
 const hooks=voiceInstantHooks({workspace:()=>({id:'ws',owner_email:'owner@example.invalid',...WORKSPACE}),approved:()=>APPROVED,lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},store,lock:async(_k:string,work:any)=>work()});
 const returned=await hooks.saveInstant({instant:hooks.instant(QUESTION),text:QUESTION,message:{id:'visitor-1'},timings:{answer_ready_ms:250}});
 const saved=tables.Message.at(-1);
 assert.deepEqual([saved.reply_source?.area,saved.reply_source?.record],['instant',QUESTION]);
 assert.ok(!visitorSees(returned).includes(QUESTION)&&!visitorSees(returned).includes('reply_source'));
 // A reply stored before 6.1 with nothing to go on, and one whose knowledge titles were stored.
 const old:any=replySourceView({role:'agent',content:'Hello',created_date:'2026-12-15T09:05:00.000Z'});
 assert.equal(old.recorded,false);assert.equal(old.record,SOURCE_NOT_RECORDED);assert.equal(old.when,'15/12/2026 09:05');
 assert.deepEqual((({area,record})=>[area,record])(replySourceView({role:'agent',sources:['Prices'],created_date:'2026-06-01T12:00:00.000Z'}) as any),['Knowledge','Prices']);
 assert.equal(ukDateTime('2026-06-01T12:00:00.000Z'),'01/06/2026 13:00','British Summer Time');
 assert.equal(replySourceView({role:'visitor',content:'Hi'}),null,'a visitor message has no source line');
});
test('6.1.1 sources: a Conversation Web record never shows an internal route or step ID',()=>{
 const graph={routes:[{id:'pricing_route_x1',label:'Pricing',entry:'n_a1'},{id:'nolabel_r9',label:'',entry:'n_b2'}],
  nodes:[{id:'n_a1',purpose:'Answer price questions'},{id:'n_b2',purpose:''},{id:'n_c3',label:'Wedding date'}]};
 assert.equal(webStepRecord(graph,{route:'pricing_route_x1',node:'n_a1'}),'Pricing: Answer price questions');
 assert.equal(webStepRecord(graph,{route:'pricing_route_x1',node:'n_c3'}),'Pricing: Wedding date');
 assert.equal(webStepRecord(graph,{route:'pricing_route_x1',node:'n_b2'}),'Pricing: Unnamed step','a step with no name or purpose is an unnamed step, never numbered across flows');
 assert.equal(webStepRecord(graph,{route:'nolabel_r9',node:'gone_z7'}),'Unnamed route: Unnamed step');
 assert.equal(webStepRecord(graph,{route:'missing_r0'}),'Unnamed route: Unnamed step');
 for(const [route,node] of [['pricing_route_x1','n_b2'],['nolabel_r9','gone_z7'],['missing_r0','']])
  assert.doesNotMatch(webStepRecord(graph,{route,node}),/pricing_route_x1|nolabel_r9|gone_z7|missing_r0|n_[abc]\d/,'no internal ID');
});

// 2026.12.16v0.7 hot-fix: the stated answer order is instant replies, then the Conversation Web (what visitors say and
// the business's preferred response), then knowledge. Before the fix a saved and published web entry never reached a
// live conversation: Live was given its wording as "tone and style only" and answered from knowledge, and a step whose
// trigger has one content word ("Do you do alterations?") could never be entered by its words. Each check below fails
// on the build before the fix. The entry is saved and published through the portal's own handler
// (manageConversationWeb), and the visitor is answered by the real chat handler and the real voice hooks.
import {loadSource} from './helpers/load-source.ts';
import * as accessModule from '../../server/shared/access.ts';
import {publishedWeb,checkedResponses,matchWebTrigger,preferredResponse} from '../../server/shared/web-answer.ts';
import {selectRoute} from '../../server/shared/conversation-web.ts';
import {liveTurnPlan,PREFERRED_LINE} from '../../server/shared/live-turn-plan.ts';
import {parseConversations,redactTurns,proposeChanges,applyChangeSet} from '../../server/shared/transcript-import.ts';

const WEB_TRIGGER='Do you do alterations?';
const WEB_RESPONSE='Yes, our own seamstress handles every alteration here in the shop, so your dress fits perfectly on the day.';
const WEB_KNOWLEDGE='Alterations: we offer alterations. Opening hours: Monday to Saturday, 9am to 5pm.';
const WEB_GRAPH={routes:[{id:'alterations',label:'Alterations',entry:'alterations'}],
 nodes:[{id:'alterations',purpose:'Answer questions about alterations.',phrases:[WEB_TRIGGER],follow_up_concepts:[],variants:[{id:'v1',text:WEB_RESPONSE,evidence:[]}]}],edges:[]};
// The portal's own Conversation Web handler, on the same in-memory store as the chat handler.
async function portalWeb(ctx:any){
 const user={email:'owner@example.invalid',role:'admin'};
 const client={asServiceRole:ctx.service,auth:{me:async()=>user}};
 const {default:handler}=await loadSource('server/functions/manageConversationWeb/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>client},
  '../../runtime/store.ts':{atomic:(_k:string,work:any)=>work()},'../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':accessModule});
 return async(body:any)=>{const response=await handler(new Request('https://api.example.invalid/api/functions/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:'ws-synthetic',...body})}));return {status:response.status,data:await response.json()};};
}
async function saveAndPublish(ctx:any,graph:any){
 const web=await portalWeb(ctx);
 const draft=await web({action:'get'});
 const saved=await web({action:'save',graph,expectedRevision:draft.data.revision});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const published=await web({action:'publish',expectedRevision:saved.data.revision});
 assert.equal(published.status,200,JSON.stringify(published.data));
 return published.data.version;
}
// CH11: the environment must allow the Conversation Web (production lists conversation_web_v1); guided handoff stays off.
async function withWeb(work:()=>Promise<void>){
 const saved=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES='conversation_web_v1';
 try{await work();}finally{if(saved===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=saved;}
}
const webFixture=async(calls:any,replies:any[]=[])=>{clearAnswerFirstCache();
 return fixture({workspaceExtra:{instant_replies:replies},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:WEB_KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});};

// Live given the preferred response phrases it naturally (no lookup); one that ignored it would search knowledge.
const NATURAL='Lovely question! Yes, our own seamstress handles every alteration here in the shop, so your dress fits perfectly on the day.';
const webLive=(calls:any,seen:string[])=>useLiveTurn(async(args:any)=>{calls.live++;seen.push(String(args.instructions||''));
 if(/preferred response for what the visitor just said/.test(String(args.instructions||'')))return {reply:NATURAL,calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}};
 const found:any=await args.tools('search_knowledge',{query:args.userText});
 return {reply:'Yes, we offer alterations.',calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:5,total_ms:10}};});

test('order (text, Live): a saved and published Conversation Web response comes before knowledge, phrased naturally by Live with no lookup',()=>withWeb(()=>withLive(async()=>{
 const calls={search:0,live:0},seen:string[]=[];
 const ctx=await webFixture(calls);webLive(calls,seen);
 // A conversation already open before the entry is published uses it on its next message too.
 const before=await ask(ctx,'Hello there');
 await saveAndPublish(ctx,WEB_GRAPH);
 const search0=calls.search;
 for(const [message,conversation] of [[WEB_TRIGGER,null],['Do you offer alterations?',null],['do you do alterations',before.data]] as any[]){
  const out=await ask(ctx,message,conversation?{conversationId:conversation.conversationId,sessionToken:conversation.sessionToken}:{});
  assert.equal(out.status,200);
  assert.ok(seen.at(-1)!.includes(PREFERRED_LINE(WEB_RESPONSE)),message+': Live is given the preferred response as the answer');
  assert.equal(out.data.answer,NATURAL,message+': the preferred response in Live\'s natural words, not the knowledge answer');
  const trace=agentTraces(ctx).at(-1);
  assert.equal(trace.engine,'live');assert.equal(trace.answer_source,'conversation_web');
  assert.deepEqual(trace.conversationWeb,{route:'alterations',node:'alterations'},'counted for the Conversation Web route');
  assert.equal(trace.instant_reply,undefined,'never counted as an instant reply');
  assert.equal(messageSourceLabel(ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1)).includes('Instant Reply'),false);
 }
 assert.equal(calls.search,search0,'knowledge was not searched');
 // The visitor is placed on the step, so the journey carries on from there.
 assert.equal(readState(ctx.tables.Conversation.find((c:any)=>c.id===before.data.conversationId)).web.route,'alterations');
 // A different question still goes to knowledge.
 const other=await ask(ctx,'Do you install garden offices?');
 assert.equal(agentTraces(ctx).at(-1).answer_source,'knowledge');assert.equal(other.data.answer,'Yes, we offer alterations.');
})));

test('order (text): an instant reply still wins over both the Conversation Web and knowledge',()=>withWeb(()=>withLive(async()=>{
 const INSTANT='Yes, alterations are done in house by our seamstress.';
 const calls={search:0,live:0};
 const ctx=await webFixture(calls,[{question:WEB_TRIGGER,answer:INSTANT,status:'confirmed',updated_at:'2026-12-16',updated_by:'owner@example.invalid'}]);throwingLive(calls);
 await saveAndPublish(ctx,WEB_GRAPH);
 const out=await ask(ctx,WEB_TRIGGER);
 assert.equal(out.data.answer,INSTANT);assert.equal(agentTraces(ctx).at(-1).engine,'instant');assert.equal(calls.live,0);assert.equal(calls.search,0);
})));

test('order (text, previous engine): the Conversation Web response comes before knowledge there too',()=>withWeb(async()=>{
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  const calls={search:0,live:0};
  const ctx=await webFixture(calls);
  await saveAndPublish(ctx,WEB_GRAPH);
  const out=await ask(ctx,WEB_TRIGGER);
  assert.equal(out.data.answer,WEB_RESPONSE);assert.equal(ctx.prompts.length,0,'no model call');assert.equal(agentTraces(ctx).at(-1).engine,'conversation_web');
 }finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
}));

test('imported entries: an uploaded instant-reply row (trigger and suggested response) is used once published; a figure not in knowledge never is',()=>withWeb(()=>withLive(async()=>{
 const calls={search:0,live:0};
 const seen:string[]=[];const ctx=await webFixture(calls);webLive(calls,seen);
 // The same steps the upload job takes for an instant-reply sheet row (journey-import.ts runJourneyImport).
 const parsed=parseConversations(['Customer: Do you sell veils?\nConsultant: Yes, we have a lovely range of veils to try with your dress.','Customer: How much is a tiara?\nConsultant: Tiaras are £95.'],'txt',{topics:['Veils','Tiaras']});
 const redacted=redactTurns(parsed.turns);
 const proposal=proposeChanges(redacted.turns,{graph:null,approvedText:WEB_KNOWLEDGE});
 const applied=applyChangeSet({routes:[],nodes:[],edges:[]},proposal.items.filter((i:any)=>['add_route','extend_node'].includes(i.kind)&&String(i.node).startsWith('reply-')),{sourceIds:new Set(['source-1'])});
 assert.ok(applied.valid,applied.errors.join('; '));
 await saveAndPublish(ctx,applied.graph);
 await ask(ctx,'Do you sell veils?');
 assert.ok(seen.at(-1)!.includes(PREFERRED_LINE('Yes, we have a lovely range of veils to try with your dress.')),'the suggested response is given to Live as the answer');
 assert.equal(agentTraces(ctx).at(-1).answer_source,'conversation_web');
 await ask(ctx,'How much is a tiara?');
 assert.ok(!/preferred response for what the visitor just said/.test(seen.at(-1)!),'£95 is not in approved knowledge, so it is never given from the import');
 assert.equal(agentTraces(ctx).at(-1).answer_source,'knowledge');
})));

test('order (voice): an instant reply first, then the Conversation Web response, said word for word and recorded with its route',()=>withWeb(async()=>{
 const calls={search:0,live:0};
 const ctx=await webFixture(calls,[REPLY]);
 await saveAndPublish(ctx,WEB_GRAPH);
 const workspace=ctx.tables.Workspace[0];
 const web=await publishedWeb(ctx.service,workspace);
 const book={web,checked:checkedResponses(web,await approvedTextFor(ctx.service,workspace.id))};
 const tables:any={Message:[],Conversation:[{id:'conv-1',message_count:2}]};
 const store=(name:string)=>({create:async(row:any)=>{const saved={id:name+'-'+(tables[name].length+1),...row};tables[name].push(saved);return saved;},
  get:async(id:string)=>tables[name].find((r:any)=>r.id===id),update:async(id:string,patch:any)=>Object.assign(tables[name].find((r:any)=>r.id===id),patch)});
 const live=liveTools({service:ctx.service,workspace,conversation:{id:'conv-1'},engagement:null,calendarLive:false,channel:'voice',search:async()=>[],visitor:()=>({id:'',text:'',at:0})});
 const hooks=voiceInstantHooks({workspace:()=>workspace,approved:()=>APPROVED,lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},store,lock:async(_k:string,work:any)=>work(),web:()=>book});
 assert.equal(hooks.instant(QUESTION).answer,ANSWER,'the instant reply first');
 const hit=hooks.instant('Do you offer alterations?');
 assert.equal(hit.said,WEB_RESPONSE,'then the Conversation Web, word for word');
 assert.equal(hooks.instant('Do you install garden offices?'),null,'anything else is left to Live and knowledge');
 live.form={status:'open'};assert.equal(hooks.instant(WEB_TRIGGER)?.answer,undefined,'not while a form is on screen');live.form=null;
 await hooks.saveInstant({instant:hit,text:'Do you offer alterations?',message:{id:'visitor-1'},timings:{answer_ready_ms:200,answer_source:'instant'}});
 const trace=tables.Message[0].turn_trace;
 assert.equal(trace.engine,'conversation_web');assert.equal(trace.channel,'voice');assert.equal(trace.timings.answer_source,'conversation_web');
 assert.deepEqual(trace.conversationWeb,{route:'alterations',node:'alterations'});
 assert.equal(readState(tables.Conversation[0]).web.route,'alterations','the visitor is on the step');
 // With an instant reply for the same words, the instant reply wins in voice too.
 const both=voiceInstantHooks({workspace:()=>({...workspace,instant_replies:[{...REPLY,question:WEB_TRIGGER,answer:ANSWER}]}),approved:()=>[{question:WEB_TRIGGER,answer:ANSWER}],lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},store,web:()=>book});
 assert.equal(both.instant(WEB_TRIGGER).answer,ANSWER);
}));

test('matching: a one-word trigger enters its route; Live is given the preferred response for a looser match, never a draft or an unchecked one',()=>{
 // Before the fix a trigger with one content word ("alterations") could not enter its route by its words.
 assert.equal(selectRoute(WEB_GRAPH,{message:'Do you do alterations for bridesmaids too?'})?.id,'alterations');
 assert.equal(selectRoute(WEB_GRAPH,{message:'Tell me a joke'}),null);
 assert.equal(matchWebTrigger(WEB_GRAPH,'Do you do alterations for bridesmaids too?'),null,'not the strict match: Live answers, with the preferred response');
 const plan=liveTurnPlan({conversation:{},engagement:{questions:[]},graph:WEB_GRAPH,state:readState({}),position:{route:'',node:'',stack:[]},text:'Do you do alterations for bridesmaids too?',preferred:(node:any)=>preferredResponse(node,WEB_KNOWLEDGE)?.text||''});
 assert.equal(plan.guidance.preferred_response,WEB_RESPONSE);assert.ok(plan.instructions.includes(WEB_RESPONSE));assert.ok(plan.instructions.includes(PREFERRED_LINE(WEB_RESPONSE)));
 // A figure that is not in approved knowledge is never given, and an approved response's quote must still be there.
 assert.equal(preferredResponse({id:'x',variants:[{id:'v',text:'Alterations cost £150.',evidence:[{source_id:'source-1',quote:'Alterations cost £150.'}]}]},WEB_KNOWLEDGE),null);
 assert.equal(preferredResponse({id:'x',variants:[{id:'v',text:'Alterations cost £150.',evidence:[{source_id:'source-1',quote:'Alterations cost £150.'}]}]},WEB_KNOWLEDGE+' Alterations cost £150.')?.text,'Alterations cost £150.');
 // Changed for 2026.12.16v0.80 (this assertion was wrong once Paul set the order: instant replies, then the Conversation
 // Web, then knowledge): a step whose next step is a callback (its outcome) now answers first, and a step that runs
 // booking tools is still left to the booking path. A visitor asking to book is covered in the v0.80 tests below.
 assert.equal(matchWebTrigger({...WEB_GRAPH,nodes:[{...WEB_GRAPH.nodes[0],outcome:'callback_request'}]},WEB_TRIGGER)?.route,'alterations');
 assert.equal(matchWebTrigger({...WEB_GRAPH,nodes:[{...WEB_GRAPH.nodes[0],tools:['create_booking']}]},WEB_TRIGGER),null);
});

// Build 6.1 integration (16/12/2026): a reply given from the Conversation Web is recorded with answer_source
// 'conversation_web' (pipeline v0.7). Before this fix the Conversations line under it was blank and the speed dashboard
// dropped it, because both only knew instant, knowledge and model.
test('6.1 integration: a Conversation Web reply is labelled in Conversations and counted on the speed dashboard',()=>{
 const reply={role:'agent',grounded:true,sources:[],turn_trace:{version:2,engine:'conversation_web',channel:'voice',delivery:'web_response',answer_source:'conversation_web'}};
 assert.equal(messageSourceLabel(reply),' · Conversation Web');
 assert.equal(answerSource(reply.turn_trace),'conversation_web');
 assert.equal(answerSource({...reply.turn_trace,engine:'live',delivery:'live',channel:'text',answer_status:'answered'}),'conversation_web');
});

// 2026.12.16v0.7.1 (audit of v0.7): where a Conversation Web reply came from is named from the web that matched, and
// the portal shows an uploaded instant-reply row's suggested response as the preferred response it now is. Each check
// fails on v0.7.
import {readFileSync} from 'node:fs';
import {readFlow,writeFlow} from '../../src/lib/simpleFlow.js';
import {importedResponse,stepSummary} from '../../src/lib/conversationFlow.js';
const WEB_RECORD='Alterations: Answer questions about alterations.';

test('v0.7.1 sources (text): a Conversation Web reply is recorded as the web step, never as an instant reply with its trigger',()=>withWeb(async()=>{
 // Previous engine: before the fix the reply was stored as reply_source instant with the trigger phrase.
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  const ctx=await webFixture({search:0,live:0});
  await saveAndPublish(ctx,WEB_GRAPH);
  await ask(ctx,WEB_TRIGGER);
  const reply=ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1);
  assert.equal(reply.reply_source.area,'web');assert.equal(reply.reply_source.record,WEB_RECORD);
 }finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
 // Live: the step is named from the published web that matched.
 await withLive(async()=>{
  const calls={search:0,live:0},seen:string[]=[];
  const ctx=await webFixture(calls);webLive(calls,seen);
  await saveAndPublish(ctx,WEB_GRAPH);
  await ask(ctx,WEB_TRIGGER);
  const reply=ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1);
  assert.equal(reply.reply_source.area,'web');assert.equal(reply.reply_source.record,WEB_RECORD);
 });
}));

test('v0.7.1 sources (voice): a newly published route is named from the web that matched, not the conversation\'s pinned version',()=>withWeb(async()=>{
 const ctx=await webFixture({search:0,live:0});
 await saveAndPublish(ctx,WEB_GRAPH);
 const workspace=ctx.tables.Workspace[0];
 const web=await publishedWeb(ctx.service,workspace);
 const book={web,checked:checkedResponses(web,await approvedTextFor(ctx.service,workspace.id))};
 const tables:any={Message:[],Conversation:[{id:'conv-1',message_count:2}]};
 const store=(name:string)=>({create:async(row:any)=>{const saved={id:name+'-'+(tables[name].length+1),...row};tables[name].push(saved);return saved;},
  get:async(id:string)=>tables[name].find((r:any)=>r.id===id),update:async(id:string,patch:any)=>Object.assign(tables[name].find((r:any)=>r.id===id),patch)});
 const live:any=liveTools({service:ctx.service,workspace,conversation:{id:'conv-1'},engagement:null,calendarLive:false,channel:'voice',search:async()=>[],visitor:()=>({id:'',text:'',at:0})});
 // The call is pinned to a version published before the Alterations route existed.
 live.graph={routes:[],nodes:[],edges:[]};
 const hooks=voiceInstantHooks({workspace:()=>workspace,approved:()=>[],lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},store,lock:async(_k:string,work:any)=>work(),web:()=>book});
 const hit=hooks.instant(WEB_TRIGGER);
 assert.equal(hit.said,WEB_RESPONSE);
 await hooks.saveInstant({instant:hit,text:WEB_TRIGGER,message:{id:'visitor-1'},timings:{}});
 assert.equal(tables.Message[0].reply_source.area,'web');
 assert.equal(tables.Message[0].reply_source.record,WEB_RECORD,'not "Unnamed route: Unnamed step"');
}));

test('v0.7.1 portal: an uploaded instant-reply row shows its suggested response as the preferred response; transcript examples stay tone only',()=>{
 const SUGGESTED='Yes, we have a lovely range of veils to try with your dress.';
 const graph={routes:[{id:'reply-veils',label:'Veils',entry:'reply-veils'}],
  nodes:[{id:'reply-veils',purpose:'Veils (proposed from a transcript; review before publishing).',intents:['other'],phrases:['Do you sell veils?'],follow_up_concepts:[],examples:[{turn:'t2',text:SUGGESTED}]},
   {id:'journey-x',purpose:'Says when they need it',phrases:['June'],follow_up_concepts:[],examples:[{turn:'t9',text:'Lovely, when is the big day?'}]}],
  edges:[]};
 // It is what the runtime says once published (approved knowledge supports it).
 assert.equal(preferredResponse(graph.nodes[0],'We sell veils. '+SUGGESTED)?.text,SUGGESTED);
 assert.equal(importedResponse(graph.nodes[0]),SUGGESTED);
 assert.equal(importedResponse(graph.nodes[1]),'','a transcript step keeps its examples as tone only');
 const flow:any=readFlow(graph,'reply-veils');
 assert.equal(flow.response.text,SUGGESTED,'the simple editor shows it as the Preferred response');
 assert.equal(flow.response.imported,true);assert.deepEqual(flow.examples,[],'not listed as tone-only wording');
 // Saving the flow without changing the response leaves the row exactly as imported.
 const renamed=writeFlow(graph,{...flow,name:'Veils and headpieces'});
 assert.deepEqual(renamed.nodes.find((n:any)=>n.id==='reply-veils'),graph.nodes[0]);
 // Changing it makes it the business's own response.
 const edited=writeFlow(graph,{...flow,response:{text:'Yes, we stock veils in every length.'}});
 assert.equal(edited.nodes.find((n:any)=>n.id==='reply-veils').variants[0].text,'Yes, we stock veils in every length.');
 assert.match(stepSummary(graph.nodes[0]).assistant,/Says “Yes, we have a lovely range of veils/);
 // The panels say so, and keep "tone only" for transcript examples.
 const panel=readFileSync(new URL('../../src/components/bd/ConversationWebPanel.jsx',import.meta.url),'utf8');
 assert.match(panel,/importedResponse\(node\)\?<div><p className="font-medium">Preferred response \(from your uploaded instant replies\)/);
 assert.match(panel,/:\(node\.examples\|\|\[\]\)\.length>0&&<div><p className="font-medium">Example wording from transcripts<\/p><p className="text-xs text-muted-foreground">Examples show tone only/);
 const simple=readFileSync(new URL('../../src/components/bd/SimpleFlowEditor.jsx',import.meta.url),'utf8');
 assert.match(simple,/flow\.response\?\.imported&&String\(flow\.response\?\.text\|\|''\)\.trim\(\)&&<p className="ep-cw-hint">From your uploaded instant replies\. Once published, the assistant gives this response while your approved knowledge supports it\./);
});

// 2026.12.16v0.7.2 (audit of v0.7.1): an owner who clears an imported row's preferred response in the simple editor has
// removed it. Before the fix the row's wording stayed on the step and was still given, in text and in voice.
test('v0.7.2 an owner clearing an imported preferred response stops it being used, in text and voice',()=>withWeb(async()=>{
 const SUGGESTED='Yes, we have a lovely range of veils to try with your dress.';
 const ctx=await webFixture({search:0,live:0});
 const parsed=parseConversations(['Customer: Do you sell veils?\nConsultant: '+SUGGESTED],'txt',{topics:['Veils']});
 const proposal=proposeChanges(redactTurns(parsed.turns).turns,{graph:null,approvedText:WEB_KNOWLEDGE+' '+SUGGESTED});
 const applied=applyChangeSet({routes:[],nodes:[],edges:[]},proposal.items.filter((i:any)=>String(i.node||'').startsWith('reply-')),{sourceIds:new Set(['source-1'])});
 assert.ok(applied.valid,applied.errors.join('; '));
 const flow:any=readFlow(applied.graph,'reply-veils');
 assert.equal(flow.response.text,SUGGESTED);
 // The owner clears the Preferred response and saves.
 const cleared=writeFlow(applied.graph,{...flow,response:{...flow.response,text:''}});
 const node=cleared.nodes.find((n:any)=>n.id==='reply-veils');
 assert.equal(preferredResponse(node,WEB_KNOWLEDGE+' '+SUGGESTED),null,'no preferred response is left on the step');
 assert.equal(importedResponse(node),'');assert.equal(readFlow(cleared,'reply-veils').response.text,'','the editor shows it empty');
 assert.deepEqual(node.phrases,applied.graph.nodes[0].phrases,'the trigger is kept');
 await saveAndPublish(ctx,cleared);
 // Text (previous engine, which would deliver it word for word): answered from knowledge instead.
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  const out=await ask(ctx,'Do you sell veils?');
  assert.notEqual(agentTraces(ctx).at(-1).engine,'conversation_web');assert.notEqual(out.data.answer,SUGGESTED);
 }finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
 // Voice: the checked set has nothing for the step, so nothing is said from it.
 const workspace=ctx.tables.Workspace[0];
 const web=await publishedWeb(ctx.service,workspace);
 const checked=checkedResponses(web,await approvedTextFor(ctx.service,workspace.id));
 assert.equal(checked.has('reply-veils'),false);
 const live:any=liveTools({service:ctx.service,workspace,conversation:{id:'conv-1'},engagement:null,calendarLive:false,channel:'voice',search:async()=>[],visitor:()=>({id:'',text:'',at:0})});
 const hooks=voiceInstantHooks({workspace:()=>workspace,approved:()=>[],lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},store:()=>({}),web:()=>({web,checked})});
 assert.equal(hooks.instant('Do you sell veils?')?.answer,undefined);
}));

// 2026.12.16v0.80 (Paul, 16/12/2026): the strict order instant replies, then the Conversation Web, then knowledge.
// Synthetic data only.
import {webAnswer,voiceWebReply} from '../../server/shared/web-answer.ts';
const voiceHooksFor=async(ctx:any,approved:any[]=[])=>{
 const workspace=ctx.tables.Workspace[0];
 const web=await publishedWeb(ctx.service,workspace);
 const book={web,checked:checkedResponses(web,await approvedTextFor(ctx.service,workspace.id))};
 const live=liveTools({service:ctx.service,workspace,conversation:{id:'conv-1'},engagement:null,calendarLive:false,channel:'voice',search:async()=>[],visitor:()=>({id:'',text:'',at:0})});
 return voiceInstantHooks({workspace:()=>workspace,approved:()=>approved,lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-1'},web:()=>book});
};

// A step whose next step is a booking offer (Build with AI's default "Book an appointment" sets it) answers first.
const OFFER_GRAPH={...WEB_GRAPH,nodes:[{...WEB_GRAPH.nodes[0],outcome:'calendar'}]};
test('v0.80 order (text): a Conversation Web step that offers an appointment gives its answer first, before knowledge; asking to book goes to booking',()=>withWeb(()=>withLive(async()=>{
 const calls={search:0,live:0},seen:string[]=[];
 const ctx=await webFixture(calls);webLive(calls,seen);
 await saveAndPublish(ctx,OFFER_GRAPH);
 const out=await ask(ctx,WEB_TRIGGER);
 assert.equal(out.status,200);assert.ok(seen.at(-1)!.includes(PREFERRED_LINE(WEB_RESPONSE)),'Live is given the step\'s answer');
 assert.equal(agentTraces(ctx).at(-1).answer_source,'conversation_web');assert.equal(calls.search,0,'not answered from knowledge');
 assert.equal(readState(ctx.tables.Conversation.find((c:any)=>c.id===out.data.conversationId)).web.node,'alterations','the visitor is on the step, so its appointment method applies to what follows');
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{const plain=await ask(ctx,WEB_TRIGGER);assert.equal(plain.data.answer.startsWith(WEB_RESPONSE),true,'previous engine: the answer first');}
 finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
 const workspace=ctx.tables.Workspace[0];const web=await publishedWeb(ctx.service,workspace);
 const booking=await webAnswer({web,workspace,message:'Can I book an appointment for alterations?',approvedText:async()=>WEB_KNOWLEDGE,bookingAsked:true});
 assert.equal(booking,null,'a visitor asking to book is left to the booking path');
})));

test('v0.80 order (voice): a step that offers an appointment is spoken first; asking to book goes to booking',()=>withWeb(async()=>{
 const calls={search:0,live:0};const ctx=await webFixture(calls);
 await saveAndPublish(ctx,OFFER_GRAPH);
 const hooks=await voiceHooksFor(ctx);
 assert.equal(hooks.instant(WEB_TRIGGER)?.said,WEB_RESPONSE);
 const workspace=ctx.tables.Workspace[0];const web=await publishedWeb(ctx.service,workspace);
 assert.equal(voiceWebReply({web,checked:checkedResponses(web,WEB_KNOWLEDGE),workspace,message:WEB_TRIGGER,bookingAsked:true}),null);
}));


// 2026.12.16v0.81 (Paul, 16/12/2026): "the owner's word is approved". Synthetic data only.
import {stampOwnerVariants} from '../../server/shared/conversation-web-authoring.ts';
import {validateGraph as validateWebGraph} from '../../server/shared/conversation-web.ts';
const OWNER_TRIGGER='How much is a bridal appointment?';
const OWNER_ANSWER='A bridal appointment is £30, and we take it off the price of your dress.';
const OWNER_GRAPH={routes:[{id:'appointments',label:'Appointment price',entry:'appointments'}],
 nodes:[{id:'appointments',purpose:'Say what an appointment costs.',phrases:[OWNER_TRIGGER],follow_up_concepts:[],variants:[{id:'v1',text:OWNER_ANSWER,evidence:[]}]}],edges:[]};

test('v0.81 owner answer (save): a price the business wrote with no knowledge source is saved, marked as its own and published, with a note to check it',()=>withWeb(async()=>{
 const calls={search:0,live:0};const ctx=await webFixture(calls);
 assert.ok(!WEB_KNOWLEDGE.includes('£30'),'the price is not in approved knowledge');
 await saveAndPublish(ctx,OWNER_GRAPH);
 const web=await portalWeb(ctx);const state=(await web({action:'get'})).data;
 const variant=state.graph.nodes[0].variants[0];
 assert.equal(variant.source,'owner');assert.equal(variant.owner_by,'owner@example.invalid');assert.ok(variant.owner_at);
 assert.deepEqual(state.blockers,[],'nothing stops publishing');
 assert.ok(state.notes.some((note:string)=>note.includes('£30')&&/check it is right/.test(note)),'a gentle note to check the figure');
 assert.equal(state.live.nodes[0].variants[0].source,'owner','the published version keeps the mark, for audit');
}));

test('v0.81 owner answer (text, previous engine and Live): the business\'s own answer is said as written, price included, before knowledge',()=>withWeb(()=>withLive(async()=>{
 const calls={search:0,live:0},seen:string[]=[];
 const ctx=await webFixture(calls);webLive(calls,seen);
 await saveAndPublish(ctx,OWNER_GRAPH);
 const out=await ask(ctx,OWNER_TRIGGER);
 assert.equal(out.status,200);
 assert.ok(seen.at(-1)!.includes(PREFERRED_LINE(OWNER_ANSWER)),'Live is given the owner\'s answer, £30 included, as THE answer');
 assert.match(PREFERRED_LINE(OWNER_ANSWER),/This IS your answer/);assert.match(PREFERRED_LINE(OWNER_ANSWER),/do not replace it with an answer from the knowledge/);
 assert.equal(agentTraces(ctx).at(-1).answer_source,'conversation_web');assert.equal(calls.search,0,'knowledge was not searched');
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{const plain=await ask(ctx,OWNER_TRIGGER);assert.equal(plain.data.answer,OWNER_ANSWER,'the previous engine says it word for word');assert.equal(agentTraces(ctx).at(-1).engine,'conversation_web');}
 finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
})));

test('v0.81 owner answer (voice): the business\'s own answer with its price is spoken as written',()=>withWeb(async()=>{
 const calls={search:0,live:0};const ctx=await webFixture(calls);
 await saveAndPublish(ctx,OWNER_GRAPH);
 const hooks=await voiceHooksFor(ctx);
 assert.equal(hooks.instant(OWNER_TRIGGER)?.said,OWNER_ANSWER);
}));

test('v0.81 owner answer: wording that did not come from the business saving it keeps the knowledge check, and a browser cannot mark it',()=>{
 const imported={routes:OWNER_GRAPH.routes,nodes:[{...OWNER_GRAPH.nodes[0],variants:[{id:'v1',text:OWNER_ANSWER,evidence:[]}]}],edges:[]};
 assert.ok(validateWebGraph(imported).errors.some((e:string)=>e.includes('figure without approved evidence')),'unmarked wording with a figure still needs evidence');
 assert.equal(preferredResponse(imported.nodes[0],WEB_KNOWLEDGE),null,'and is never said while knowledge lacks the figure');
 // Saved unchanged, with source 'owner' sent by the browser: the server keeps the provenance it had (none).
 const forged={...imported,nodes:[{...imported.nodes[0],variants:[{id:'v1',text:OWNER_ANSWER,evidence:[],source:'owner'}]}]};
 const kept=stampOwnerVariants(imported,forged,{by:'owner@example.invalid',at:'2026-12-16T22:00:00.000Z'});
 assert.equal(kept.nodes[0].variants[0].source,undefined);
 // Wording the business types or changes in the editor becomes its own.
 const edited={...imported,nodes:[{...imported.nodes[0],variants:[{id:'v1',text:'Appointments are £30.',evidence:[]}]}]};
 const owned=stampOwnerVariants(imported,edited,{by:'owner@example.invalid',at:'2026-12-16T22:00:00.000Z'});
 assert.deepEqual(owned.nodes[0].variants[0],{id:'v1',text:'Appointments are £30.',evidence:[],source:'owner',owner_by:'owner@example.invalid',owner_at:'2026-12-16T22:00:00.000Z'});
 assert.equal(validateWebGraph(owned).valid,true);
 assert.equal(preferredResponse(owned.nodes[0],WEB_KNOWLEDGE)?.text,'Appointments are £30.');
 // An unknown source value is refused.
 assert.ok(validateWebGraph({...owned,nodes:[{...owned.nodes[0],variants:[{...owned.nodes[0].variants[0],source:'model'}]}]}).errors.some((e:string)=>e.includes('unknown source')));
});


test('v0.83 order (text and voice): instant reply, then Conversation Web, then knowledge only when neither matches',()=>withWeb(()=>withLive(async()=>{
 // The instant reply's own answer is checked against knowledge as always, so it uses a fact knowledge holds.
 const INSTANT='We are open Monday to Saturday, 9am to 5pm.';
 const calls={search:0,live:0},seen:string[]=[];
 const ctx=await webFixture(calls,[{question:OWNER_TRIGGER,answer:INSTANT,status:'confirmed',updated_at:'2026-12-16',updated_by:'owner@example.invalid'}]);webLive(calls,seen);
 await saveAndPublish(ctx,{routes:[...WEB_GRAPH.routes,...OWNER_GRAPH.routes],nodes:[...WEB_GRAPH.nodes,...OWNER_GRAPH.nodes],edges:[]});
 await ask(ctx,OWNER_TRIGGER);assert.equal(agentTraces(ctx).at(-1).answer_source,'instant','1. an instant reply wins over the Conversation Web');
 await ask(ctx,WEB_TRIGGER);assert.equal(agentTraces(ctx).at(-1).answer_source,'conversation_web','2. the Conversation Web wins over knowledge, which also covers alterations');
 assert.ok(WEB_KNOWLEDGE.includes('alterations'));
 await ask(ctx,'Do you install garden offices?');assert.equal(agentTraces(ctx).at(-1).answer_source,'knowledge','3. knowledge only when neither matches');
 const hooks=await voiceHooksFor(ctx,[{question:OWNER_TRIGGER,answer:INSTANT}]);
 assert.equal(hooks.instant(OWNER_TRIGGER)?.answer,INSTANT,'voice: the instant reply first');
 assert.equal(hooks.instant(WEB_TRIGGER)?.said,WEB_RESPONSE,'voice: then the Conversation Web');
 assert.equal(hooks.instant('Do you install garden offices?'),null,'voice: anything else is left to Live and knowledge');
})));

// 2026.12.16v0.83: the "none matched" signal, for the fallback line another build adds. When no instant reply, no
// Conversation Web step and no knowledge supplied the answer, the turn trace says answer_source 'model' (a Live turn
// that was not answered records no answer_source and its reply source is 'general'). This test pins that signal.
test('v0.83 none matched: a Live answer that used no instant reply, no Conversation Web step and no knowledge is recorded as answer_source model',()=>withWeb(()=>withLive(async()=>{
 const calls={search:0,live:0},seen:string[]=[];
 const ctx=await webFixture(calls);
 await saveAndPublish(ctx,WEB_GRAPH);
 useLiveTurn(async(args:any)=>{calls.live++;seen.push(String(args.instructions||''));return {reply:'I am not sure about that one, but I can ask the team for you.',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}};});
 const out=await ask(ctx,'Can I bring my dog?');
 assert.equal(out.status,200);
 assert.ok(!/preferred response for what the visitor just said/.test(seen.at(-1)!),'no Conversation Web step matched');
 const trace=agentTraces(ctx).at(-1);
 assert.equal(trace.answer_source,'model','none matched: not instant, conversation_web or knowledge');
 assert.equal(calls.search,0);
})));
// 6.1.1 matching on meaning (meaning-match.ts). Paul (owner): where information is in instant replies or the
// Conversation Web, the assistant must find it, in that order, before knowledge. The strict match is unchanged and runs
// first; only when it misses is the visitor's message compared by meaning. These tests use a deterministic stand-in for
// the embeddings (topicEmbedder below), never the network; the threshold itself is tuned with
// scripts/measure-instant-hits.ts --meaning against real embeddings.
import {useMeaningEmbedder,chooseMeaning,meaningSettings,primeMeaningIndex,meaningIndexBuilding,findMeaning,meaningCandidates,clearMeaningIndex,MEANING_DEFAULTS} from '../../server/shared/meaning-match.ts';
import {meaningGuard,meaningEligible,clearWarmCandidates} from '../../server/shared/instant-match.ts';
import {measureMeaning,meaningTexts,wordDouble} from '../../scripts/measure-instant-hits.ts';
import {webTriggerSteps} from '../../server/shared/web-answer.ts';

// One dimension per topic, found by a word in the text, so "Can you alter my dress?" and "Do you do alterations?" score
// 1 and unrelated wording scores 0. Every call is counted.
const TOPICS:[RegExp,number][]=[[/alter/i,0],[/hours|open|close/i,1],[/park/i,2],[/veil|accessor/i,3]];
function topicEmbedder(log:{calls:number,texts:string[]}={calls:0,texts:[]},delayMs=0){
 return async(texts:string[])=>{log.calls++;log.texts.push(...texts);if(delayMs)await new Promise(r=>setTimeout(r,delayMs));
  return texts.map(t=>{const v=new Array(16).fill(0);const hit=TOPICS.find(([re])=>re.test(t));v[hit?hit[1]:8+(t.length%8)]=1;return v;});};
}
async function withMeaning(embed:any,work:()=>Promise<void>){
 clearWarmCandidates();useMeaningEmbedder(embed);
 try{await work();}finally{useMeaningEmbedder(null);clearMeaningIndex();}
}
const ALTER_ALIAS='Can you alter a dress I bought elsewhere?';
const ALTER_REPLY={question:'Do you do alterations?',aliases:[ALTER_ALIAS],answer:'Yes, our seamstress alters every dress, including dresses bought elsewhere.',status:'confirmed',updated_at:'2026-12-16',updated_by:'owner@example.invalid'};
const ALTER_KNOWLEDGE='Alterations: our seamstress alters every dress, including dresses bought elsewhere. Opening hours: Monday to Saturday, 9am to 5pm.';

test('6.1.1 meaning guards: every strict safeguard still applies, and an extra or missing topic never takes the answer',()=>{
 const context=new Set(['bridal']);
 const covered=new Set(['price','dress']);const shared=new Map([['bridesmaid',2],['dress',5],['price',3]]);
 // The RC2.1 error stays fixed whatever the score: bridesmaid is not covered by the dress price reply.
 assert.equal(meaningGuard('How much are your bridesmaid dresses?','How much do dresses cost?',{context,covered,shared}),'extra_topic');
 // ...and the reverse: a broader question never takes the narrower reply, as bridesmaid tells two answers apart.
 assert.equal(meaningGuard('How much are your dresses?','How much are bridesmaid dresses?',{context,covered:new Set(['price','dress','bridesmaid']),shared}),'missing_topic');
 assert.equal(meaningGuard('Are you open on Saturdays?','Are you open on Sundays?',{covered:new Set(['hours','saturday','sunday'])}),'facts');
 assert.equal(meaningGuard('Do you not do alterations?','Do you do alterations?',{covered:new Set(['alteration'])}),'negation');
 assert.equal(meaningGuard('Do you stock Pronovias?','Which designers do you stock?',{covered:new Set(['designer','sell','pronovias'])}),'names');
 for(const message of ['I need my dress altered','Can you alter it?','Can I come in on 14 June?','Email me at someone@example.invalid?'])
  assert.equal(meaningEligible(message),false,message);
 assert.equal(meaningGuard('Can you alter my dress?','I need a dress altered',{covered:new Set(['alteration','dress'])}),'candidate','a statement trigger is never matched on meaning');
 // The headline case passes: dress is in the reply's own wording.
 assert.equal(meaningGuard('Can you alter my dress?','Do you do alterations?',{covered:new Set(['alteration','dress','seamstress'])}),'');
});

test('6.1.1 choice: threshold, a clear margin over a different answer, and the instant reply wins a shared question',()=>{
 const c=(phrase:string,source:'instant'|'web',target:string,wording=[phrase,'']):any=>({phrase,source,target,wording});
 const alterI=c('Do you do alterations?','instant','instant:a',['Do you do alterations?',ALTER_ALIAS,'We alter every dress.']);
 const alterW=c('Do you do alterations?','web','web:a',['Do you do alterations?',ALTER_ALIAS,'Our seamstress alters every dress.']);
 const hours=c('What are your opening hours?','instant','instant:h');
 const settings={threshold:0.8,margin:0.05};
 assert.equal(chooseMeaning('Can you alter my dress?',[{candidate:alterI,score:0.79},{candidate:hours,score:0.2}],settings).reason,'below_threshold');
 assert.equal(chooseMeaning('Can you alter my dress?',[{candidate:alterI,score:0.9},{candidate:hours,score:0.88}],settings).reason,'ambiguous','a near tie goes to knowledge');
 const both=chooseMeaning('Can you alter my dress?',[{candidate:alterW,score:0.91},{candidate:alterI,score:0.9},{candidate:hours,score:0.3}],settings);
 assert.equal(both.hit?.source,'instant','the same question in both: the instant reply wins');assert.equal(both.hit?.score,0.9);
 const webOnly=chooseMeaning('Can you alter my dress?',[{candidate:alterW,score:0.91},{candidate:hours,score:0.3}],settings);
 assert.equal(webOnly.hit?.source,'web');assert.equal(webOnly.hit?.margin,0.61);
 // Audit M4: an instant reply within the margin of a better web score is preferred, not sent to knowledge.
 const sleevesW=c('Do you alter sleeves on dresses?','web','web:s',['Do you alter sleeves on dresses?','We do.']);
 const near=chooseMeaning('Can you alter my dress?',[{candidate:sleevesW,score:0.93},{candidate:alterI,score:0.9},{candidate:hours,score:0.3}],settings);
 assert.equal(near.hit?.source,'instant');assert.equal(near.hit?.target,'instant:a');
 assert.equal(chooseMeaning('Can you alter my dress?',[{candidate:sleevesW,score:0.97},{candidate:alterI,score:0.9},{candidate:hours,score:0.3}],settings).hit?.source,'web','a clear web lead stands');
 // Audit M1: an answer that mentions a topic in passing never lets a visitor add that topic, for replies and web steps.
 const priceI=c('How much do dresses cost?','instant','instant:p',['How much do dresses cost?','How much are your wedding dresses?','Our dresses start at £900. Many brides bring their bridesmaids and mum.']);
 const priceW=c('How much do dresses cost?','web','web:p',['How much do dresses cost?','Our dresses start at £900. Many brides bring their bridesmaids and mum to choose.']);
 const bridesmaidPhrase=c('Do you do bridesmaid dresses?','instant','instant:b',['Do you do bridesmaid dresses?','']);
 for(const price of [priceI,priceW]){
  const out=chooseMeaning('How much are your bridesmaid dresses?',[{candidate:price,score:0.99},{candidate:bridesmaidPhrase,score:0.5}],{...settings,context:new Set(['bridal'])});
  assert.equal(out.hit,null,price.source);assert.equal(out.reason,'extra_topic',price.source);
 }
 // The closest phrase may fail the checks while another of the same reply passes: the passing one is used.
 const viaAlias=chooseMeaning('Can you alter my dress?',[{candidate:{...alterI,phrase:ALTER_ALIAS},score:0.95},{candidate:alterI,score:0.9},{candidate:hours,score:0.2}],settings);
 assert.equal(viaAlias.hit?.phrase,'Do you do alterations?');
 // Settings: cautious defaults, changeable on the server, nonsense ignored.
 assert.deepEqual(meaningSettings({}),MEANING_DEFAULTS);
 assert.deepEqual(meaningSettings({ENGAGE_MEANING_THRESHOLD:'0.72',ENGAGE_MEANING_MARGIN:'0.03',ENGAGE_MEANING_TIMEOUT_MS:'300'}),{threshold:0.72,margin:0.03,timeoutMs:300});
 assert.deepEqual(meaningSettings({ENGAGE_MEANING_THRESHOLD:'2',ENGAGE_MEANING_MARGIN:'x'}),MEANING_DEFAULTS);
});

test('6.1.1 labelled set (TDR bridal replies and journeys): the meaning tier adds hits and no wrong answers',()=>{
 // The word double is not real embeddings, so its scores say nothing about the threshold. At the strict go-live
 // defaults it must add no wrong answer; at a deliberately loose setting it shows the guards alone keep every
 // meaning hit right while adding hits.
 const vectors=new Map(meaningTexts().map(t=>[t,wordDouble(t)]));
 const strict=measureMeaning({vectors,threshold:MEANING_DEFAULTS.threshold,margin:MEANING_DEFAULTS.margin});
 assert.equal(strict.after.wrong,strict.before.wrong,'the defaults add no wrong answer');
 const result=measureMeaning({vectors,threshold:0.6,margin:0.04});
 assert.ok(result.after.right>result.before.right,'more questions reach instant replies and the web');
 assert.equal(result.after.wrong,result.before.wrong,'no wrong answer is added by the meaning tier');
 for(const row of result.rows.filter(r=>r.how==='meaning'))assert.ok(row.accept.includes(row.after),row.text+' -> '+row.after);
 const bridesmaid=result.rows.find(r=>r.text==='How much are your bridesmaid dresses?')!;
 assert.equal(bridesmaid.after,'','the RC2.1 case still goes to knowledge');
});

test('6.1.1 text: "Can you alter my dress?" reaches the reply saved for "Do you do alterations?", recorded as a meaning match',()=>withLive(()=>withMeaning(topicEmbedder(),async()=>{
 const calls={search:0,live:0};clearAnswerFirstCache();
 const ctx=await fixture({workspaceExtra:{instant_replies:[ALTER_REPLY]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:ALTER_KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});
 throwingLive(calls);
 primeMeaningIndex('ws-synthetic',[ALTER_REPLY.question,ALTER_ALIAS]);await meaningIndexBuilding('ws-synthetic');
 const out=await ask(ctx,'Can you alter my dress?');
 assert.equal(out.status,200);assert.equal(out.data.answer,ALTER_REPLY.answer);
 assert.equal(calls.live,0,'no model call');assert.equal(calls.search,0,'no knowledge search');
 const trace=agentTraces(ctx).at(-1);
 assert.equal(trace.engine,'instant');assert.equal(trace.match,'meaning');assert.equal(trace.match_score,1);
 const stored=ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1);
 assert.equal(replySourceView(stored).area,'Instant Replies');assert.match(replySourceView(stored).record,/Do you do alterations\? \(matched on meaning, 1\)/);
})));

test('6.1.1 text: the strict match still answers first, and no meaning lookup is made for it',()=>withLive(()=>withMeaning(topicEmbedder(),async()=>{
 const log={calls:0,texts:[] as string[]};useMeaningEmbedder(topicEmbedder(log));
 const calls={search:0,live:0};clearAnswerFirstCache();
 const ctx=await fixture({workspaceExtra:{instant_replies:[ALTER_REPLY]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:ALTER_KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});
 throwingLive(calls);
 await ask(ctx,'Do you offer alterations?');
 assert.equal(agentTraces(ctx).at(-1).match,'similar');assert.equal(log.calls,0,'no embedding request');
})));

test('6.1.1 fallback: no embeddings (error, slow, switched off or not ready) means strict only, exactly as in 6.1',()=>withLive(async()=>{
 const failing=async()=>{throw Error('embeddings unavailable');};
 for(const [name,embed,env] of [['error',failing,{}],['slow',topicEmbedder(undefined,700),{}],['off',topicEmbedder(),{ENGAGE_MEANING_MATCH:'off'}]] as any[]){
  const saved={...process.env};Object.assign(process.env,env);
  try{await withMeaning(embed,async()=>{
   const calls={search:0,live:0};clearAnswerFirstCache();
   const ctx=await fixture({workspaceExtra:{instant_replies:[ALTER_REPLY]},seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:ALTER_KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});
   knowledgeLive(calls);
   const started=performance.now();const out=await ask(ctx,'Can you alter my dress?');
   assert.equal(out.status,200,name);assert.notEqual(agentTraces(ctx).at(-1).engine,'instant',name+': the normal path answers');
   assert.ok(performance.now()-started<2000,name+': bounded wait');
  });}finally{for(const key of Object.keys(env))if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}
 }
 // Not ready: the first message after a change starts the background build and is answered by the strict path.
 await withMeaning(topicEmbedder(undefined,50),async()=>{
  const candidates=meaningCandidates([ALTER_REPLY]);
  assert.equal(await findMeaning({workspaceId:'ws-cold',message:'Can you alter my dress?',candidates,settings:{threshold:0.65,margin:0.05,timeoutMs:20}}),null);
  await meaningIndexBuilding('ws-cold');
  assert.equal((await findMeaning({workspaceId:'ws-cold',message:'Can you alter my dress?',candidates}))?.phrase,'Do you do alterations?','ready on the next message');
  // An edited reply changes the fingerprint, so its new wording is embedded again.
  assert.equal(primeMeaningIndex('ws-cold',['Do you do alterations and repairs?']),false);
 });
}));

test('6.1.1 order (text): a Conversation Web trigger is reached on meaning too, and an instant reply with the same question wins',()=>withWeb(async()=>{
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{await withMeaning(topicEmbedder(),async()=>{
  const calls={search:0,live:0};
  const ctx=await webFixture(calls);
  const ELSEWHERE='Do you alter dresses bought elsewhere?';
  const graph={...WEB_GRAPH,nodes:[{...WEB_GRAPH.nodes[0],phrases:[WEB_TRIGGER,ELSEWHERE]}]};
  await saveAndPublish(ctx,graph);
  primeMeaningIndex('ws-synthetic',[WEB_TRIGGER,ELSEWHERE]);await meaningIndexBuilding('ws-synthetic');
  const out=await ask(ctx,'Can you alter my dress?');
  assert.equal(out.data.answer,WEB_RESPONSE);
  const trace=agentTraces(ctx).at(-1);assert.equal(trace.engine,'conversation_web');assert.equal(trace.match,'meaning');assert.equal(trace.match_score,1);
  assert.match(ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1).reply_source.record,/\(matched on meaning, 1\)/);
  // Both hold the question: the instant reply wins.
  const both=await webFixture(calls,[{...ALTER_REPLY,question:WEB_TRIGGER}]);
  await saveAndPublish(both,graph);
  primeMeaningIndex('ws-synthetic',[WEB_TRIGGER,ALTER_ALIAS,ELSEWHERE]);await meaningIndexBuilding('ws-synthetic');
  const first=await ask(both,'Can you alter my dress?');
  assert.equal(first.data.answer,ALTER_REPLY.answer);assert.equal(agentTraces(both).at(-1).engine,'instant');
  // The candidates are every live reply question and every web trigger.
  const web=await publishedWeb(ctx.service,{...ctx.workspace,id:'ws-synthetic'});
  if(web)assert.deepEqual(webTriggerSteps(web.graph).flatMap((s:any)=>s.phrases),[WEB_TRIGGER,ELSEWHERE]);
 });}finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
}));

test('6.1.1 voice: a meaning match that arrives before Live speaks is THE answer; after Live has started, Live\'s reply stands',async()=>{
 const workspace={id:'ws-voice',instant_replies:[ALTER_REPLY]};
 const approved=[{question:ALTER_REPLY.question,answer:ALTER_REPLY.answer}];
 await withMeaning(topicEmbedder(),async()=>{
  primeMeaningIndex('ws-voice',[ALTER_REPLY.question,ALTER_ALIAS]);await meaningIndexBuilding('ws-voice');
  const live:any=liveTools({service:{entities:{}},workspace,conversation:{id:'conv-v'},engagement:null,calendarLive:false,channel:'voice',search:async()=>[],visitor:()=>({id:'',text:'',at:0})});
  const hooks:any=voiceInstantHooks({workspace:()=>workspace,approved:()=>approved,lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-v'},store:()=>({})});
  assert.equal(hooks.instant('can you alter my dress'),null,'the strict check misses');
  const later=await hooks.instantLater('can you alter my dress');
  assert.equal(later.answer,ALTER_REPLY.answer);assert.equal(later.how,'meaning');assert.match(later.record,/matched on meaning/);
  // In the brain: forced as an instant hit, and Live's own reply is cancelled.
  const run=async(liveSpeaksFirst:boolean)=>{
   const sent:any[]=[],saved:any[]=[];let resolve:any;const pending=new Promise(r=>resolve=r);
   const brain=createLiveVoiceBrain({send:(e:any)=>sent.push(e),tools:async()=>({results:[]}),saveVisitor:async(t:string)=>({id:'v',content:t}),saveAgent:async()=>({messageId:'a'}),onTurn:()=>{},
    instant:hooks.instant,instantLater:()=>pending as any,saveInstant:async(t:any)=>{saved.push(t);return {messageId:'i'};}});
   await brain.handle({type:'input_audio_buffer.speech_stopped'});
   await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'can you alter my dress'});
   if(liveSpeaksFirst)await brain.handle({type:'output_audio_buffer.started'});
   resolve(later);await new Promise(r=>setTimeout(r,10));
   return {sent,saved};
  };
  const quick=await run(false);
  assert.ok(creates(quick.sent).some((e:any)=>e.response.instructions.includes(JSON.stringify(ALTER_REPLY.answer))),'the approved words are said');
  assert.equal(quick.saved.length,1);assert.equal(quick.saved[0].instant.how,'meaning');
  const slow=await run(true);
  assert.equal(creates(slow.sent).length,0,'nothing is said over Live');assert.equal(slow.saved.length,0);
 });
});

// 2026.12.16v0.86 (answer-order audit, minor): the business's own wording is recorded as owner_response in the turn
// trace, so the Conversations view can show who wrote what the visitor was told.
test('v0.86 the turn trace records the business\'s own wording as owner_response, and approved wording as approved_response',()=>withWeb(async()=>{
 const calls={search:0,live:0};const ctx=await webFixture(calls);
 await saveAndPublish(ctx,{routes:[...WEB_GRAPH.routes,...OWNER_GRAPH.routes],nodes:[...WEB_GRAPH.nodes,...OWNER_GRAPH.nodes],edges:[]});
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  await ask(ctx,OWNER_TRIGGER);assert.equal(agentTraces(ctx).at(-1).web_response.kind,'owner_response');
 }finally{if(saved!==undefined)process.env.OPENAI_API_KEY=saved;}
 assert.equal(preferredResponse({id:'x',variants:[{id:'v',text:'Alterations cost £150.',evidence:[{source_id:'source-1',quote:'Alterations cost £150.'}]}]},WEB_KNOWLEDGE+' Alterations cost £150.')?.kind,'approved_response');
 const hooks=await voiceHooksFor(ctx);
 assert.equal(hooks.instant(OWNER_TRIGGER)?.web?.kind,'owner_response','voice records it too');
}));

// 2026.12.16v0.86 (answer-order audit, test gap): after a step whose next step is a booking offer answers first, the
// offer follows through the existing booking path with the step's own method (here its booking link), not the
// business-wide default (here a callback form), in typed Live chat and in voice.
const BOOK_LINK='https://bookings.example.invalid/alterations';
const LINK_GRAPH={...WEB_GRAPH,nodes:[{...WEB_GRAPH.nodes[0],outcome:'booking_link'}]};
const linkFixture=async(calls:any)=>{clearAnswerFirstCache();
 return fixture({workspaceExtra:{instant_replies:[],appointment_handling:{schema:2,mode:'diary',link_url:BOOK_LINK,link_label:'Book alterations',changed_at:'2026-12-16T10:00:00.000Z',changed_by:'owner@example.invalid'}},
  seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:WEB_KNOWLEDGE,position:0}]},modules:searchableIndex(calls)});};
test('v0.86 order then offer (text, Live): the step answers first, then the visitor\'s yes gets the step\'s booking link',()=>withWeb(()=>withLive(async()=>{
 const calls={search:0,live:0},seen:string[]=[],offers:any[]=[];
 const ctx=await linkFixture(calls);
 useLiveTurn(async(args:any)=>{calls.live++;seen.push(String(args.instructions||''));
  if(/preferred response for what the visitor just said/.test(String(args.instructions||'')))return {reply:NATURAL,calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10}};
  const offer=await args.tools('booking_options',{});offers.push(offer);
  return {reply:'Lovely, here is our booking page.',calls:[{name:'booking_options'}],lookups:[],timings:{first_text_ms:5,total_ms:10}};});
 await saveAndPublish(ctx,LINK_GRAPH);
 const first=await ask(ctx,WEB_TRIGGER);
 assert.equal(agentTraces(ctx).at(-1).answer_source,'conversation_web','1. the step\'s answer first');
 assert.ok(!/Do not offer a booking/.test(seen.at(-1)!),'nothing stops the offer that follows');
 const second=await ask(ctx,'Yes please, can I book an appointment?',{conversationId:first.data.conversationId,sessionToken:first.data.sessionToken});
 assert.equal(second.status,200);
 assert.equal(offers.at(-1)?.method,'booking_link','2. then the offer, with the step\'s booking link');
 assert.equal(second.data.bd?.bookingLink?.url,BOOK_LINK);
})));
test('v0.86 order then offer (voice): the step is spoken first, then booking uses the step\'s booking link',()=>withWeb(async()=>{
 const calls={search:0,live:0};const ctx=await linkFixture(calls);
 await saveAndPublish(ctx,LINK_GRAPH);
 const workspace=ctx.tables.Workspace[0];
 const web=await publishedWeb(ctx.service,workspace);
 const book={web,checked:checkedResponses(web,await approvedTextFor(ctx.service,workspace.id))};
 const live=liveTools({service:ctx.service,workspace,conversation:{id:'conv-1'},engagement:{version:web.version,meta:{conversation_web:web.graph},questions:[]},calendarLive:false,channel:'voice',search:async()=>[],visitor:()=>({id:'',text:'',at:0})});
 await ctx.service.entities.Conversation.create({id:'conv-voice-offer',workspace_id:workspace.id});
 const hooks=voiceInstantHooks({workspace:()=>workspace,approved:()=>[],lastReply:()=>'',setLastReply:()=>{},visitorAt:()=>0,guarded:()=>false,entry:{},live,conversation:{id:'conv-voice-offer'},web:()=>book,
  store:(name:string)=>ctx.service.entities[name],lock:(_key:string,work:()=>Promise<any>)=>work()});
 const instant=hooks.instant(WEB_TRIGGER);
 assert.equal(instant?.said,WEB_RESPONSE,'1. the step\'s answer is spoken first');
 await hooks.saveInstant({instant,text:WEB_TRIGGER,message:{id:'m-1'}});
 assert.equal(ctx.tables.Message.at(-1).turn_trace.answer_source,'conversation_web');
 assert.equal(live.previewBooking('Yes please, can I book?').method,'booking_link','2. then booking offers the step\'s booking link');
}));
