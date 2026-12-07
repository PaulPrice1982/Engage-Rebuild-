// Spec v3.1 RT-01 to RT-04, PERF-01 and FLOW-02 (node entry): a question matching an accepted instant reply is answered
// first, before any model call, on text and voice, and reported as the instant class; everything else is the verified
// class. The evidence rule is re-checked at answer time. A reply linked to a published flow enters it at its first step.
// Runs the real chat handler (helpers/chat-fixture.ts stubs only the provider boundary).
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/chat-fixture.ts';
import {matchInstantReply,supportedNow,flowEntryFor,answerFirstBlocked,clearAnswerFirstCache} from '../../server/shared/answer-first.ts';

const QUESTION='Do you install garden offices in Surrey?';
const ANSWER='Yes. We design and install insulated garden offices across Surrey, from £5,000.';
const KNOWLEDGE='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey, from £5,000.';
const reply=(extra:any={})=>({question:QUESTION,answer:ANSWER,status:'confirmed',updated_at:'2026-12-07',updated_by:'owner@example.invalid',aliases:['Can you fit garden offices in Surrey?'],...extra});
const chunks=(text=KNOWLEDGE)=>({KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:text,position:0}]});
async function setup({replies=[reply()],knowledge=KNOWLEDGE,configExtra={}}:any={}){
 clearAnswerFirstCache();
 return fixture({workspaceExtra:{instant_replies:replies},seed:chunks(knowledge),configExtra});
}
async function ask(ctx:any,message:string,extra:any={},options:any={}){
 const early:any[]=[];
 const response=await ctx.post(ctx.chat,{message,visitorId:'visitor-1',...extra},{onAnswerReady:(e:any)=>early.push(e),...options});
 return {status:response.status,data:await response.json(),early};
}

test('matching: exact wording, an alias, or the strict matcher; never a removed, automatic or differently-dated question',()=>{
 const ws={instant_replies:[reply(),{question:'Are you open on Sundays?',answer:'No, we are closed on Sundays.',status:'removed',updated_at:'',updated_by:''},{question:'Do you offer finance?',answer:'',status:'confirmed',updated_at:'',updated_by:''}]};
 assert.equal(matchInstantReply(ws,QUESTION)?.how,'exact');
 assert.equal(matchInstantReply(ws,'can you fit garden offices in surrey')?.how,'exact','an accepted alias matches as the reply');
 assert.equal(matchInstantReply(ws,'Do you install garden offices in Surrey please?')?.reply.question,QUESTION);
 assert.equal(matchInstantReply(ws,'Are you open on Sundays?'),null,'a question the business removed is never answered instantly');
 assert.equal(matchInstantReply(ws,'Do you offer finance?'),null,'a reply with no answer is not used');
 assert.equal(matchInstantReply(ws,'I want a garden office in Surrey.'),null,'a statement is not a question');
 assert.equal(matchInstantReply({instant_replies:[reply({question:'Can I book a visit in October?',aliases:[]})]},'Can I book a visit in November?'),null,'fact words must agree');
});

test('evidence is re-checked at answer time: figures and claim words must still be in approved knowledge',()=>{
 assert.equal(supportedNow(ANSWER,KNOWLEDGE),true);
 assert.equal(supportedNow(ANSWER,'We install garden offices across Surrey.'),false,'the price was withdrawn from knowledge');
 assert.equal(supportedNow('Installation is free of charge.',KNOWLEDGE),false,'a claim word not in knowledge');
 assert.equal(answerFirstBlocked({voice_form:{active:true}},{}),'form');
 assert.equal(answerFirstBlocked({bd_state:'details_required'},{}),'booking');
 assert.equal(answerFirstBlocked({},{formVersion:2}),'form');
 assert.equal(answerFirstBlocked({},{}),'');
});

test('text: an accepted reply is answered first with no model call and reported as instant, under 1 s',async()=>{
 const ctx=await setup();
 const {status,data,early}=await ask(ctx,QUESTION);
 assert.equal(status,200);assert.equal(data.responseClass,'instant');assert.equal(data.answer,ANSWER);assert.equal(data.answerVersion,'instant-v1');
 assert.equal(ctx.prompts.length,0,'no model call');
 assert.equal(early[0]?.text,ANSWER,'the answer is released before the turn is recorded');
 const stored=ctx.tables.Message.find((m:any)=>m.role==='agent');
 assert.equal(stored.content,ANSWER);assert.equal(stored.turn_trace.engine,'instant');assert.ok(stored.turn_trace.timings.answer_ready_ms<1000);
 const conversation=ctx.tables.Conversation[0];
 assert.equal(conversation.message_count,2);assert.equal(conversation.chat_turns.at(-1).status,'completed');
 // A retry of the same turn returns the recorded result.
 const turnId='a'.repeat(32);
 const first=await ask(ctx,'Can you fit garden offices in Surrey?',{turnId,conversationId:data.conversationId,sessionToken:data.sessionToken});
 assert.equal(first.data.responseClass,'instant','an alias is answered instantly too');
});

test('voice: the same accepted reply is answered first and its speech released at once',async()=>{
 const ctx=await setup();
 const {data,early}=await ask(ctx,QUESTION,{inputMode:'voice'});
 assert.equal(data.responseClass,'instant');assert.equal(early.length,1);assert.equal(ctx.prompts.length,0);
 assert.equal(ctx.tables.Message.find((m:any)=>m.role==='agent').turn_trace.channel,'voice');
});

test('everything else is the verified class; withdrawn evidence and the switch fall back to the full path',async()=>{
 let ctx=await setup();
 let out=await ask(ctx,'What garden rooms do you design?');
 assert.equal(out.data.responseClass,'verified');assert.ok(ctx.prompts.length>0,'the full path ran');
 ctx=await setup({knowledge:'Synthetic Garden Rooms designs and installs insulated garden offices across Surrey.'});
 out=await ask(ctx,QUESTION);
 assert.equal(out.data.responseClass,'verified','the price is no longer in approved knowledge, so the instant reply is not used');
 process.env.ENGAGE_ANSWER_FIRST='off';
 try{ctx=await setup();out=await ask(ctx,QUESTION);assert.equal(out.data.responseClass,'verified');}
 finally{delete process.env.ENGAGE_ANSWER_FIRST;}
});

test('a reply linked to a published flow enters it at its first step, so the next turn continues the journey',async()=>{
 const graph={routes:[{id:'s-visit',label:'Garden office',entry:'s-visit'}],nodes:[{id:'s-visit',purpose:'Entry: garden office',phrases:[QUESTION],linked_reply_ids:['proposal-1']},{id:'s-size',purpose:'Then: size'}],
  edges:[{id:'e1',from:'s-visit',to:'s-size',priority:100,on:'visitor_input'}]};
 assert.deepEqual(flowEntryFor(graph,{proposal_id:'proposal-1'}),{route:'s-visit',node:'s-visit'});
 assert.deepEqual(flowEntryFor({...graph,nodes:[{...graph.nodes[0],linked_reply_ids:[],aliases:[QUESTION]},graph.nodes[1]]},{question:QUESTION}),{route:'s-visit',node:'s-visit'},'or by the entry step’s aliases');
 assert.equal(flowEntryFor(graph,{proposal_id:'other'}),null);
 const ctx=await setup({replies:[reply({proposal_id:'proposal-1'})],configExtra:{conversation_web:graph}});
 const {data}=await ask(ctx,QUESTION);
 assert.equal(data.responseClass,'instant');
 const web=ctx.tables.Conversation[0].conversation_state?.web;
 assert.equal(web?.route,'s-visit');assert.equal(web?.node,'s-visit');
});

test('publication is blocked while a step links to a quick reply that is no longer active; a missing step is never resumed',async()=>{
 const {publicationBlockers}=await import('../../server/shared/conversation-web-authoring.ts');
 const {guardPosition}=await import('../../server/shared/conversation-web.ts');
 const {patchGraph,activeReplyIds}=await import('../../server/shared/proposals.ts');
 const graph={routes:[{id:'s-visit',label:'Garden office',entry:'s-visit'}],nodes:[{id:'s-visit',purpose:'Entry',linked_reply_ids:['p1']}],edges:[]};
 const base={graph,sourceIds:new Set<string>(),published:{version:1}};
 const linked=(rows:any[])=>publicationBlockers({...base,replies:rows}).filter((b:string)=>b.includes('quick reply'));
 assert.equal(linked([{proposal_id:'p1',status:'confirmed'}]).length,0);
 assert.equal(linked([{proposal_id:'p1',status:'removed'}]).length,1,'a removed reply blocks publication until the link is resolved');
 assert.equal(linked([]).length,1);
 assert.equal(publicationBlockers(base).filter((b:string)=>b.includes('quick reply')).length,0,'callers that do not pass replies are unchanged');
 // Flows link only to replies that are live when approved into the draft.
 const proposal={id:'f',aliases:[],linked_reply_ids:['p1','p2'],graph_patch:{entry:'s-a',items:[{id:'i',kind:'add_route',intent:'general',label:'A',node:'s-a',phrases:['Do you do A?']}],edges:[]}};
 const patched=patchGraph(null,proposal,{activeReplyIds:activeReplyIds({instant_replies:[{question:'Do you do A?',answer:'Yes.',status:'confirmed',proposal_id:'p1'}]})});
 assert.deepEqual(patched.graph.nodes[0].linked_reply_ids,['p1']);
 // FLOW-04: a stored position whose step is gone restarts the route at its entry, or leaves it.
 assert.deepEqual(guardPosition(graph,{version:1,route:'s-visit',node:'gone',stack:[]}),{version:1,route:'s-visit',node:'s-visit',stack:[]});
 assert.deepEqual(guardPosition(graph,{version:1,route:'gone',node:'gone',stack:[{route:'x',node:'gone'}]}),{version:1,route:'',node:'',stack:[]});
 assert.deepEqual(guardPosition(graph,{version:1,route:'s-visit',node:'s-visit',stack:[]}),{version:1,route:'s-visit',node:'s-visit',stack:[]});
});
test('a second linked reply suspends the journey in progress so it can be resumed (RUN-01e)',async()=>{
 const OTHER='Do you build garden studios?';
 const graph={routes:[{id:'s-visit',label:'Garden office',entry:'s-visit'},{id:'s-studio',label:'Studio',entry:'s-studio'}],
  nodes:[{id:'s-visit',purpose:'Entry: garden office',linked_reply_ids:['proposal-1']},{id:'s-studio',purpose:'Entry: studio',linked_reply_ids:['proposal-2']}],edges:[]};
 const ctx=await setup({replies:[reply({proposal_id:'proposal-1'}),{question:OTHER,answer:'Yes. We design and install insulated garden offices across Surrey.',status:'confirmed',updated_at:'2026-12-07',updated_by:'owner@example.invalid',proposal_id:'proposal-2'}],configExtra:{conversation_web:graph}});
 const first=await ask(ctx,QUESTION);
 assert.equal(first.data.responseClass,'instant');
 const second=await ask(ctx,OTHER,{conversationId:first.data.conversationId,sessionToken:first.data.sessionToken});
 assert.equal(second.data.responseClass,'instant');
 const web=ctx.tables.Conversation[0].conversation_state?.web;
 assert.equal(web?.route,'s-studio');
 assert.deepEqual(web?.stack,[{route:'s-visit',node:'s-visit'}],'the earlier journey is kept on the stack, not discarded');
});
test('ChatGPT Live voice: approved answers are re-checked before Live is given them, and spoken turns are classed',async()=>{
 const {liveApprovedAnswers,liveVoiceClass}=await import('../../server/shared/answer-first.ts');
 const {createLiveVoiceBrain}=await import('../../server/runtime/live-brain-voice.ts');
 clearAnswerFirstCache();
 const workspace={id:'ws-live',instant_replies:[reply(),{question:'Is delivery free?',answer:'Delivery is free of charge.',status:'confirmed',updated_at:'',updated_by:''}]};
 const source={id:'source-1',workspace_id:'ws-live',approved:true,status:'ready',archived:false,content:KNOWLEDGE};
 const service={knowledgeSourceRevision:async()=>'r1',entities:{KnowledgeSource:{filter:async()=>[source]},KnowledgeChunk:{filter:async()=>[]}}};
 const approved=await liveApprovedAnswers(service,workspace);
 assert.deepEqual(approved.map((a:any)=>a.question),[QUESTION],'the reply claiming free delivery is not in approved knowledge, so Live is not given it');
 assert.equal(liveVoiceClass(workspace,QUESTION,0),'instant');
 assert.equal(liveVoiceClass(workspace,QUESTION,1),'verified','a lookup was needed, so it is the verified class');
 assert.equal(liveVoiceClass(workspace,'What colours do you offer?',0),'verified');
 // The Live brain records the class with the speech timings.
 let saved:any=null;let clock=1000;
 const brain=createLiveVoiceBrain({send:()=>{},tools:async()=>({}),saveVisitor:async()=>({}),saveAgent:async(r:any)=>{saved=r;return {};},onTurn:()=>{},now:()=>clock,
  classify:(question:string,lookups:number)=>liveVoiceClass(workspace,question,lookups)});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:QUESTION});
 clock=1600;await brain.handle({type:'output_audio_buffer.started'});
 clock=2600;await brain.handle({type:'response.done',response:{status:'completed',output:[{type:'message',content:[{type:'output_audio',transcript:ANSWER}]}]}});
 assert.equal(saved?.timings?.response_class,'instant');assert.equal(saved?.timings?.speech_end_to_audio_ms,600);
});
test('worked example: a side question mid-journey is answered instantly and the journey is kept (RUN-worked)',async()=>{
 const DURATION='How long is an appointment?';
 const graph={routes:[{id:'s-visit',label:'Garden office',entry:'s-visit'}],nodes:[{id:'s-visit',purpose:'Entry: garden office',linked_reply_ids:['proposal-1']},{id:'s-size',purpose:'Then: size'}],
  edges:[{id:'e1',from:'s-visit',to:'s-size',priority:100,on:'visitor_input'}]};
 const ctx=await setup({replies:[reply({proposal_id:'proposal-1'}),{question:DURATION,answer:'An appointment takes about an hour.',status:'confirmed',updated_at:'2026-12-07',updated_by:'owner@example.invalid'}],
  knowledge:KNOWLEDGE+' An appointment takes about an hour.',configExtra:{conversation_web:graph}});
 const first=await ask(ctx,QUESTION);
 assert.equal(ctx.tables.Conversation[0].conversation_state?.web?.route,'s-visit');
 const side=await ask(ctx,DURATION,{conversationId:first.data.conversationId,sessionToken:first.data.sessionToken});
 assert.equal(side.data.responseClass,'instant');assert.equal(side.data.answer,'An appointment takes about an hour.');
 const web=ctx.tables.Conversation[0].conversation_state?.web;
 assert.equal(web?.route,'s-visit','the journey is still where the visitor left it');assert.equal(web?.node,'s-visit');
 assert.equal(ctx.prompts.length,0,'no model call for either turn');
});
