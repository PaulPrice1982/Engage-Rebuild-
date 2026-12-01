// P2-06 flexible conversation: several intents and early booking preferences in one message, preferences kept
// across text and the request form, no qualifying for visitors who only want an answer, and Conversation Web steps
// that are options with exit conditions, memory and a return to suspended goals. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {splitTurn,bookingPreferences,answerOnly} from '../../server/shared/turn-intents.ts';
import {validateGraph,advance,applyMemory,classifyIntents,selectRoute,conditionHolds,resumeRoute,suspendRoute,finished} from '../../server/shared/conversation-web.ts';
import {readState,recordFacts,emptyState,currentBookingPreferences} from '../../server/shared/conversation-state.ts';
import {newVoiceForm,prepareVoiceForm,formatField,formatValue} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

test('P2-06 one message separates its question from its booking preferences, in unseen wordings',()=>{
 const cases:[string,string[],any][]=[
  ['Next week would be good — what does the consultation involve? Video would suit me.',['what does the consultation involve?'],{time:'next week',format:'video'}],
  ['Could we do Thursday afternoon, actually Friday morning. In person please.',[],{time:'friday morning',format:'in person'}],
  ['Mornings are best for me and I’d rather do it over the phone. How long does it take?',['How long does it take?'],{time:'mornings',format:'phone'}],
  ['I would rather not do video, phone is fine',[],{format:'phone'}],
  ['Is video possible?',['Is video possible?'],{}],
 ];
 for(const [said,questions,expected] of cases){
  const facts=Object.fromEntries(bookingPreferences(said).map(f=>[f.concept==='booking.preferred_time'?'time':'format',f.value]));
  assert.deepEqual(facts,expected,said);
  if(questions.length)assert.deepEqual(splitTurn(said).questions,questions,said);
 }
});

test('P2-06 the typed channel keeps both preferences and a request form started later does not ask for them',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const data=await (await ctx.post(ctx.chat,{message:'Next week would be good, what does a garden office consultation involve? Video would suit me.'})).json();
 assert.equal(data.grounded,true,'The question is answered');
 const state=readState(ctx.tables.Conversation[0]);
 assert.deepEqual(currentBookingPreferences(state),{preferred:'next week',meeting_format:'video'});
 const config={...DEFAULT_CALLBACK,provider:'internal',fields:[{key:'question_2',label:'How would you like to meet?',type:'single_select',required:true,options:[{value:'Video call',label:'Video call'},{value:'In person',label:'In person'}]}]};
 const form=await prepareVoiceForm(newVoiceForm('callback',config),[],async()=>({}),'',currentBookingPreferences(state));
 assert.equal(form.preferenceHint,'next week','The time preference is carried into the booking');
 assert.equal(form.prefill.question_2,'Video call','The format preference maps onto the business’s own option');
 assert.equal(formatValue(formatField(form),'phone'),undefined,'An option the business does not offer is never invented');
}));

test('P2-06 a visitor who only wants an answer is not qualified until they ask to book',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 let data=await (await ctx.post(ctx.chat,{message:'Just wondering, do you install garden offices?'})).json();
 assert.equal(data.grounded,true);assert.equal(data.bd?.question??null,null,'No qualifying question');
 const session={conversationId:data.conversationId,sessionToken:data.sessionToken};
 data=await (await ctx.post(ctx.chat,{message:'Do you install them in winter?',...session})).json();
 assert.equal(data.bd?.question??null,null,'Still none on the next question');
 assert.equal(readState(ctx.tables.Conversation[0]).facts['engagement.mode'].value,'answer_only');
 await ctx.post(ctx.chat,{message:'Can I book a consultation?',...session});
 assert.equal(readState(ctx.tables.Conversation[0]).facts['engagement.mode'].value,'open','Asking to book lifts it');
 assert.equal(answerOnly('Can I book a call?'),false);
}));

const GRAPH={routes:[{id:'booking',label:'Booking',entry:'want'},{id:'info',label:'What happens',entry:'explain'}],
 nodes:[
  {id:'want',purpose:'Visitor wants a consultation',intents:['appointment'],memory:[{key:'stage',value:'booking'}]},
  {id:'when',purpose:'Ask when suits',follow_up_concepts:['booking.preferred_time'],exit:[{fact:'booking.preferred_time',op:'exists'}]},
  {id:'how',purpose:'Ask how to meet',follow_up_concepts:['booking.meeting_format'],exit:[{fact:'booking.meeting_format',op:'exists'}]},
  {id:'confirm',purpose:'Offer times',entry:[{fact:'memory.stage',op:'eq',value:'booking'}]},
  {id:'explain',purpose:'Explain what the consultation involves',intents:['service']},
 ],
 edges:[{id:'e1',from:'want',to:'when',priority:1,on:'automatic'},{id:'e2',from:'when',to:'how',priority:1,on:'visitor_input'},{id:'e3',from:'how',to:'confirm',priority:1,on:'visitor_input'}]};

test('P2-06 Conversation Web steps are options: a step whose purpose is met is passed through, and memory is not a visitor fact',()=>{
 assert.equal(validateGraph(GRAPH).valid,true,validateGraph(GRAPH).errors.join('; '));
 let state=applyMemory(emptyState(),GRAPH.nodes[0]);
 assert.equal(state.web_memory.stage,'booking');assert.equal(state.facts['memory.stage'],undefined);
 assert.equal(advance(GRAPH,'want',state).node.id,'when','Nothing known yet: ask when');
 state=recordFacts(state,[{concept:'booking.preferred_time',value:'next week'},{concept:'booking.meeting_format',value:'video'}]).state;
 assert.equal(advance(GRAPH,'want',state).node.id,'confirm','Both preferences already given: skip straight to offering times');
 assert.equal(conditionHolds({fact:'memory.stage',op:'eq',value:'booking'},state),true);
 assert.equal(advance(GRAPH,'want',{...state,web_memory:{}}).node.id,'how','A step whose entry condition fails is not entered');
 const bad=validateGraph({...GRAPH,nodes:[{...GRAPH.nodes[0],memory:[{key:'Bad Key',value:'x'}]},{...GRAPH.nodes[1],exit:'x'},...GRAPH.nodes.slice(2)]});
 assert.ok(bad.errors.some(e=>/memory/.test(e))&&bad.errors.some(e=>/exit/.test(e)));
});

test('P2-06 several intents in one message are all recognised; a side question is answered and the booking resumes after',()=>{
 assert.deepEqual(classifyIntents('Can I book a consultation next week? And also how much does it cost?'),['appointment','pricing'],'In the order they were said');
 assert.ok(classifyIntents('What does the consultation involve? Also, can I book one?').includes('appointment'));
 assert.equal(selectRoute(GRAPH,{message:'What do you offer for consultations, and could I book?',intent:'service',intents:['service','appointment'],state:emptyState()}).id,'info','The first intent leads');
 let stack=suspendRoute([],{route:'booking',node:'how'});
 assert.equal(finished(GRAPH,'explain'),true);
 const back=resumeRoute(stack);assert.deepEqual(back.resume,{route:'booking',node:'how'});assert.deepEqual(back.stack,[]);
});
