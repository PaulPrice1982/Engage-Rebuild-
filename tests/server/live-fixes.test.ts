// v0.7 live stream: the ChatGPT Live path keeps the conversation record exactly as the previous engine did (CH02), asks
// only what the server allows, never repeats an answered or declined question, repeats the outstanding question when
// asked (AT11), and never claims an action the server has not confirmed. The Live connection is the test stub
// (useLiveTurn); the real chat handler, state, store and question logic run as shipped. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {useLiveTurn} from '../../server/shared/live-chat.ts';
import {readState,currentContacts,recordFacts,recordQuestion} from '../../server/shared/conversation-state.ts';
import {liveTurnPlan,actionClaims,gateClaims,confirmedActions,questionConcept,withoutSettledQuestions,questionPatch,CLAIM_FALLBACK,UNMAPPED_QUESTION,VOICE_CLAIM_CORRECTION,unconfirmedClaims} from '../../server/shared/live-turn-plan.ts';
import {buildInstructions} from '../../server/shared/live-brain.ts';
import {guardDecision,guardTurn} from '../../server/shared/visitor-guard.ts';
import {voiceGuardEvents,sayExactly,GUARDED_VOICE_NOTE} from '../../server/shared/live-turn-plan.ts';
import {STOP_REPLY} from '../../server/shared/visitor-safety.ts';
import {memoryService} from './helpers/memory-service.ts';

// Runs `work` with Live switched on and the given simulated Live turn. Every call to Live is recorded.
async function withLive(reply:(args:any,n:number)=>Promise<any>|any,work:(ctx:any,calls:any[])=>Promise<void>,options:any={}){
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 const calls:any[]=[];
 try{
  await withNonGuidedOrigin(async()=>{
   const ctx=await fixture(options);
   useLiveTurn(async(args:any)=>{calls.push(args);const out=await reply(args,calls.length);return {calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10},...(typeof out==='string'?{reply:out}:out)};});
   await work(ctx,calls);
  });
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}
const send=async(ctx:any,message:string,previous?:any)=>{const response=await ctx.post(ctx.chat,{message,...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})});
 const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
const state=(ctx:any)=>readState(ctx.tables.Conversation[0]);

test('AT05 on Live: name, email and telephone volunteered together are recorded in the conversation state',()=>withLive(()=>'Lovely to meet you, Jo. Yes, we install garden offices across Surrey.',async ctx=>{
 await send(ctx,'Hi, my name is Jo Synthetic, my email is jo@example.invalid and my phone is 07700 900123. Do you install garden offices?');
 assert.deepEqual(currentContacts(state(ctx)),{name:'Jo Synthetic',email:'jo@example.invalid',phone:'07700 900123'});
}));

test('AT65 on Live: "use new, not old" keeps the new address and records the old one as replaced',()=>withLive(()=>'Thanks, noted.',async ctx=>{
 const first=await send(ctx,'Do you install garden offices? My email is old@example.invalid');
 await send(ctx,'Use new@example.invalid, not old@example.invalid',first);
 const now=state(ctx);
 assert.equal(currentContacts(now).email,'new@example.invalid');
 assert.equal(now.facts['contact.email'].superseded[0].value,'old@example.invalid');
 assert.ok(now.events.some((e:any)=>e.type==='fact_corrected'&&e.reason==='visitor_correction'),'The correction keeps the previous engine\'s reason');
}));

test('AT08 on Live: a refused telephone number is recorded as declined, Live is told, and a phone question is removed',()=>withLive(
 (_args,n)=>n===1?'Of course, we will keep to email. What is the best phone number to reach you on?':'Happy to help.',async(ctx,calls)=>{
 const data=await send(ctx,'Do you install garden offices? Please do not phone me.');
 const now=state(ctx);
 assert.equal(now.facts['contact.phone'].status,'declined');
 assert.match(calls[0].instructions,/declined to give: phone number/);
 assert.ok(!/phone number/i.test(data.answer),'The reply does not ask for the declined detail');
 assert.equal(data.answerStatus,'answered','Help continues');
}));

test('AT11 on Live: the question Live asked is recorded, and "What was the question?" repeats it with no model call',()=>withLive(
 ()=>'Yes, we design and install insulated garden offices. What would you mainly like the garden room for?',async(ctx,calls)=>{
 const first=await send(ctx,'Do you install garden offices?');
 const conversation=ctx.tables.Conversation[0];
 assert.equal(conversation.bd_pending_question.wording,'What would you mainly like the garden room for?');
 assert.equal(conversation.bd_pending_question.message_id,first.messageId);
 const asked=readState(conversation).questions.at(-1);
 assert.equal(asked.status,'delivered');assert.equal(asked.wording,'What would you mainly like the garden room for?');
 const before=calls.length;
 const repeat=await send(ctx,'Sorry, what was the question?',first);
 assert.equal(calls.length,before,'Repeating a stored question needs no Live call');
 assert.equal(repeat.answer,'What would you mainly like the garden room for?');
 assert.equal(repeat.answerStatus,'repeat_question');
 assert.equal(repeat.bd.question.wording,'What would you mainly like the garden room for?');
 assert.equal(ctx.tables.Conversation[0].bd_question_repeats.length,1);
 assert.equal(ctx.tables.Conversation[0].bd_question_repeats[0].reason,'visitor_requested_repeat');
 const none=await withNoPending(ctx,first);
 assert.notEqual(none.answerStatus,'repeat_question','No outstanding question is invented');
}));
async function withNoPending(ctx:any,first:any){ctx.tables.Conversation[0].bd_pending_question=null;return send(ctx,'What was the question?',first);}

test('CH02 on Live: an answered question is closed, a settled detail is never asked again, and "I don\'t know" settles it',()=>withLive(async(args,n)=>{
 if(n===1)return 'We do. What budget do you have in mind?';
 if(n===2){await args.tools('record_details',{details:[{detail:'budget',value:'about £8,000'}]});return 'Thank you, that helps. What budget do you have in mind?';}
 return 'Great. When are you hoping to have it installed?';
},async(ctx,calls)=>{
 const first=await send(ctx,'Do you install garden offices?');
 assert.equal(ctx.tables.Conversation[0].bd_pending_question.concept,'purchase.budget');
 const second=await send(ctx,'About £8,000',first);
 const now=state(ctx);
 assert.equal(now.facts['purchase.budget'].value,'about £8,000');
 assert.equal(now.questions.find((q:any)=>q.concept==='purchase.budget').status,'answered');
 assert.equal(second.answer,'Thank you, that helps.','The question about the settled budget is removed');
 await send(ctx,'Do you do electrics?',first);
 assert.match(calls[2].instructions,/never ask about these again: [^\n]*Budget/);
 assert.equal(ctx.tables.Conversation[0].bd_pending_question.concept,'purchase.timeframe');
 await send(ctx,"I don't know",first);
 const after=state(ctx);
 assert.equal(after.facts['purchase.timeframe'].status,'unknown');
 assert.equal(after.questions.find((q:any)=>q.concept==='purchase.timeframe').status,'deferred');
}));

test('Live claim gating: a booking or callback the server has not confirmed is never claimed in the reply',()=>withLive(
 (_args,n)=>n===1?'Lovely! I\'ve booked you in for Tuesday at 10am. You\'ll receive a confirmation email shortly.':'Nothing is booked yet, but I can help you arrange it.',async ctx=>{
 const data=await send(ctx,'Can you book me in for Tuesday?');
 assert.ok(!/booked you in|confirmation email/i.test(data.answer),data.answer);
 assert.equal(data.answer,'Lovely!');
 const agent=ctx.tables.Message.find((m:any)=>m.id===data.messageId);
 assert.deepEqual(agent.turn_trace.claim_gate,['booking','contact']);
 const honest=await send(ctx,'Is it booked?',data);
 assert.equal(honest.answer,'Nothing is booked yet, but I can help you arrange it.','A sentence saying it has not happened is never a claim');
}));

test('Live: handover unavailable is said first, and a content offer is shown and saved only with a reply that asks nothing else',async()=>{
 let mode='prefix';
 const modules={'../../shared/handoff-turn.ts':{liveTurn:async()=>mode==='prefix'?{prefix:'Nobody from the team is free to join a live chat right now.',state:{status:'unavailable'}}:null,
  contentTurn:async()=>mode==='content'?{suffix:'I can also email you Kitchen brochure if that would help. Would you like me to send it?',record:{content_offer:{kind:'content',content_id:'c1',title:'Kitchen brochure',stage:'offered',revision:0}},state:{status:'offered'}}:null}};
 await withLive((_args,n)=>n===3?'We do. What size are you thinking of?':'Yes, we design garden offices.',async(ctx,calls)=>{
  const first=await send(ctx,'Can I speak to a person about garden offices?');
  assert.match(first.answer,/^Nobody from the team is free to join a live chat right now\.\n\nYes, we design garden offices\.$/);
  assert.equal(first.liveHandover.status,'unavailable');
  assert.match(calls[0].instructions,/Do not say anyone will join/);
  mode='content';
  const second=await send(ctx,'Do you design garden offices?',first);
  assert.ok(second.answer.endsWith('Would you like me to send it?'));assert.equal(second.contentEmail.status,'offered');
  assert.equal(ctx.tables.Conversation[0].content_offer.content_id,'c1','Saved with the reply that showed it');
  ctx.tables.Conversation[0].content_offer=null;
  const third=await send(ctx,'Do you design garden offices?',first);
  assert.ok(!third.contentEmail&&!third.answer.includes('brochure'),'Not added to a reply that already asks a question');
  assert.equal(ctx.tables.Conversation[0].content_offer,null,'Never saved when not shown');
 },{modules});
});

test('Live first reply: the turn trace timings are real durations (were Date.now() minus performance.now())',()=>withLive(()=>'Yes.',async ctx=>{
 const data=await send(ctx,'Do you install garden offices?');
 const trace=ctx.tables.Message.find((m:any)=>m.id===data.messageId).turn_trace;
 assert.ok(trace.timings.answer_ready_ms>=0&&trace.timings.answer_ready_ms<60_000,String(trace.timings.answer_ready_ms));
}));

// ---------------------------------------------------------------- server-side Conversation Web decision (CH08)

const GRAPH={routes:[{id:'offices',label:'Garden offices',entry:'welcome'},{id:'prices',label:'Prices',entry:'price'}],
 nodes:[{id:'welcome',purpose:'Welcome and find out what the room is for',phrases:['I want a garden office to work from home'],follow_up_concepts:['service.need','purchase.budget']},
  {id:'size',purpose:'Talk through sizes',follow_up_concepts:['purchase.timeframe']},
  {id:'price',purpose:'Explain how pricing works',intents:['pricing'],phrases:['how much does a garden office cost'],follow_up_concepts:['purchase.budget']}],
 edges:[{id:'e1',from:'welcome',to:'size',priority:1,on:'visitor_input'}]};

test('CH08 on Live: the step, the only detail to ask about, suspension and resume are decided by the server',()=>{
 const engagement={version:3,questions:[]};
 const empty=readState({});
 const enter=liveTurnPlan({conversation:{},engagement,graph:GRAPH,state:empty,position:{route:'',node:'',stack:[]},text:'I want a garden office to work from home'});
 assert.equal(enter.web.route,'offices');assert.equal(enter.guidance.step,'Welcome and find out what the room is for');
 assert.deepEqual(enter.askNext,['service.need','purchase.budget']);
 assert.match(enter.instructions,/ask about only this: What they are looking for\. One question at most\./);
 const settled=recordFacts(empty,[{concept:'service.need',value:'Home office'}]).state;
 const next=liveTurnPlan({conversation:{},engagement,graph:GRAPH,state:settled,position:{route:'offices',node:'welcome',stack:[]},text:'yes that is right'});
 assert.equal(next.web.node,'size','Visitor input moves the route on');
 const side=liveTurnPlan({conversation:{},engagement,graph:GRAPH,state:settled,position:{route:'offices',node:'size',stack:[]},text:'How much does a garden office cost?'});
 assert.equal(side.web.route,'prices');assert.equal(side.guidance.paused_topic,'Garden offices');
 const stack=side.turnOps.reduce((s:any,op:any)=>op(s),settled).web.stack;
 assert.deepEqual(stack,[{route:'offices',node:'size'}],'The route the visitor was on is suspended, not lost');
 const back=liveTurnPlan({conversation:{},engagement,graph:GRAPH,state:settled,position:{route:'prices',node:'price',stack},text:'ok thanks'});
 assert.equal(back.web.route,'offices');assert.equal(back.guidance.back_to_topic,'Garden offices','A finished side route resumes the suspended one');
 const only=liveTurnPlan({conversation:{},engagement,graph:GRAPH,state:empty,position:{route:'',node:'',stack:[]},text:'I only want to know the answer, I am just browsing. I want a garden office to work from home'});
 assert.deepEqual(only.askNext,[],'An answer-only visitor is not qualified');
});

test('the Live instructions carry the server decision and the action rule',()=>{
 const text=buildInstructions({workspace:{business_name:'B'},turn:'THIS TURN (decided by the server):\n- Do not ask a qualifying question this turn.'});
 assert.ok(text.includes('THIS TURN (decided by the server):\n- Do not ask'));
 assert.match(text,/ACTIONS: never say that an appointment, booking, callback, email/);
});

test('claim detection: completed or fixed actions are claims; offers, conditions and denials are not',()=>{
 for(const claim of ['I\'ve booked you in for Tuesday.','Your appointment is confirmed.','You\'re all booked!','I have sent you an email.','Your callback has been arranged.',
  'You\'ll receive a confirmation email shortly.','The team will call you tomorrow at 10.','We\'ve passed your details to the team.'])assert.equal(actionClaims(claim).length,1,claim);
 for(const fine of ['I can book that for you.','Would you like me to arrange a callback?','Nothing has been booked yet.','Once you send the form, the team will call you back.',
  'Please add your details in the form below and I\'ll pass them to the team.','Thank you. I\'ve put your details into the form below for you to check.','The team will confirm a time.',VOICE_CLAIM_CORRECTION])assert.equal(actionClaims(fine).length,0,fine);
 assert.equal(gateClaims('I\'ve booked you in.',confirmedActions({})).text,CLAIM_FALLBACK);
 assert.equal(gateClaims('Your request has been saved.',confirmedActions({lead_id:'lead-1'})).removed.length,0,'A saved request is server confirmation');
 assert.deepEqual(unconfirmedClaims('Your appointment is confirmed.',{callback_request_ids:['c1']}),['booking'],'A callback request does not confirm a booking');
});

test('question records: concepts from the business\'s wording or common phrasing, and an unmapped question is still recorded',()=>{
 const questions=[{key:'room_use',wording:'What would you mainly like the garden room for?',concept_id:'service.intended_use'}];
 assert.equal(questionConcept('So what would you mainly like the garden room for?',questions)?.concept,'service.intended_use');
 assert.equal(questionConcept('When is the big day?')?.concept,'purchase.timeframe');
 assert.equal(questionConcept('What is the best email address for you?')?.concept,'contact.email');
 const s=recordFacts(readState({}),[{concept:'contact.email',value:'a@example.invalid'}]).state;
 assert.equal(withoutSettledQuestions('Great. What is your email address?',s).text,'Great.');
 const patch=questionPatch({conversation:{},plan:{pending:null,askNext:[]},reply:'Lovely. Is there anything else you would like?',messageId:'m1',state:s});
 assert.equal(patch.fields.bd_pending_question.concept,UNMAPPED_QUESTION);
 const answered=questionPatch({conversation:{},plan:{pending:{key:'live_question',concept:UNMAPPED_QUESTION,wording:'x'},askNext:[]},reply:'Thanks.',messageId:'m2',state:s});
 assert.equal(answered.fields.bd_pending_question,null,'An unmapped question is closed by the visitor\'s next message');
 const withQuestion=recordQuestion(s,{key:'email',concept:'contact.email',wording:'Email?'}).state;
 assert.equal(liveTurnPlan({conversation:{bd_pending_question:{key:'email',wording:'Email?',concept:'contact.email'}},engagement:{},graph:null,state:withQuestion,position:{},text:'what was the question?'}).repeat,null,'A settled question is not repeated');
});

test('Live voice: "stop" and safeguarding cancel what Live started, say the fixed reply, and record the guarded turn once',async()=>{
 const workspace={id:'ws-v',owner_email:'owner@example.invalid'},conversation={id:'c-v',message_count:2};
 const stop=guardDecision(workspace,conversation,'Please stop asking me questions')!;
 assert.equal(stop?.stopVoice,true);
 const events=voiceGuardEvents(stop.reply);
 assert.deepEqual(events.map(e=>e.type),['response.cancel','output_audio_buffer.clear','response.create'],'What Live started is cancelled before the fixed reply');
 assert.equal((events[2] as any).response.tool_choice,'none');
 assert.ok((events[2] as any).response.instructions.includes(STOP_REPLY.replace(/"/g,"'")));
 assert.equal(sayExactly('say "this"').response.instructions,'Say exactly this, and nothing else: "say \'this\'"');
 assert.match(GUARDED_VOICE_NOTE,/Do not ask any qualifying question/);
 assert.equal(guardDecision(workspace,conversation,'What are your opening hours?'),null,'A normal spoken turn is not guarded');
 const {service,tables}=memoryService({Conversation:[conversation]});
 const visitor=await service.entities.Message.create({conversation_id:'c-v',role:'visitor',content:'Please stop asking me questions'});
 const saved=await guardTurn({service,workspace,conversation,token:'',visitorMessage:visitor,turnKey:'',inputRevision:-1,decision:stop,channel:'voice'});
 assert.equal(saved.stopVoice,true);
 const agent=tables.Message.filter((m:any)=>m.role==='agent');
 assert.equal(agent.length,1);assert.equal(agent[0].answer_status,'visitor_stop');assert.equal(agent[0].turn_trace.channel,'voice');
 assert.equal(readState(tables.Conversation[0]).facts['engagement.mode'].value,'answer_only','No further questions after "stop" on voice');
});
