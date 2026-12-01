// CH02 endpoint coverage: the shipped chat handler maintains the shared fact and question record, and
// the voice request form reads it. Synthetic tenant data only; see helpers/chat-fixture.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {readState,currentContacts} from '../../server/shared/conversation-state.ts';
import {newVoiceForm,prepareVoiceForm,beginRequestedForm} from '../../server/shared/voice-form.ts';

const callbackConfig={fields:[],privacy_text:'Synthetic privacy notice.',provider:'manual',timezone:'Europe/London',horizon_days:14,team_handover:{}};
const turn=async(ctx,message,previous)=>{const response=await ctx.post(ctx.chat,{message,...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})});assert.equal(response.status,200);return response.json();};

test('AT04 the answer prompt carries the latest corrected budget, not the superseded one',()=>withNonGuidedOrigin(async()=>{
 const budgets=['£5,000','£8,000'];let call=0;
 const ctx=await fixture({questions:rows=>rows.map(q=>q.key==='budget_range'?{...q,enabled:true}:q),
  extract:()=>{const value=budgets[call++];return value?{intent:'need_stated',answers:[{key:'budget_range',value,confidence:0.9}]}:{intent:'need_stated',answers:[]};}});
 const first=await turn(ctx,'Do you install garden offices for about £5,000?');
 await turn(ctx,'Actually my budget is £8,000. Do you install garden offices?',first);
 await turn(ctx,'What sizes of garden office do you install?',first);
 const prompt=ctx.answerPrompts.at(-1);
 const facts=JSON.parse(prompt.split('VISITOR FACTS (JSON): ')[1].split('Do not ask for a detail listed here again. ')[1].split('\nQUESTION (JSON): ')[0]);
 assert.equal(facts['purchase.budget'],'£8,000');
 assert.ok(!prompt.split('\nQUESTION (JSON): ')[0].split('VISITOR FACTS')[1].includes('£5,000'),'The superseded budget is not presented as current');
 const fact=readState(ctx.tables.Conversation[0]).facts['purchase.budget'];
 assert.equal(fact.superseded[0].value,'£5,000');
 assert.ok(ctx.tables.Message.some(row=>row.id===fact.message_id&&row.role==='visitor'&&row.content.includes('£8,000')),'The correction keeps its source message');
}));

test('AT07 an equivalent question key is not asked once its concept is established',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({questions:rows=>[...rows,{...rows.find(q=>q.key==='need'),key:'project_description',wording:'What project do you have in mind?',priority:99,order:2}],
  extract:()=>({intent:'need_stated',answers:[{key:'need',value:'A garden office for working from home',confidence:0.95}]})});
 const data=await turn(ctx,'I need a garden office to work from home. Do you install them?');
 assert.ok(!['need','project_description'].includes(data.bd?.question?.key),'Neither key for the established need is asked');
 assert.equal(readState(ctx.tables.Conversation[0]).facts['service.need'].value,'A garden office for working from home');
}));

test('AT08 a refused telephone number is kept in the shared record and help continues',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const data=await turn(ctx,'Do you install garden offices? Please do not phone me.');
 assert.equal(data.answerStatus,'answered','Permitted help continues');
 const state=readState(ctx.tables.Conversation[0]);
 assert.equal(state.facts['contact.phone'].status,'declined');
 assert.equal(currentContacts(state).phone,undefined);
}));

test('AT12 "I don\'t know" settles the outstanding question as unknown and it is not asked again',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const first=await turn(ctx,'Do you install garden offices?');
 assert.equal(first.bd.question.key,'need');
 const second=await turn(ctx,"I don't know",first);
 const conversation=ctx.tables.Conversation[0];
 const state=readState(conversation);
 assert.equal(state.facts['service.need'].status,'unknown');
 assert.equal(state.questions.find(q=>q.concept==='service.need').status,'deferred');
 assert.notEqual(second.bd?.question?.key,'need','No loop back to the same question');
 assert.ok(!conversation.bd_pending_question||conversation.bd_pending_question.key!=='need');
}));

test('AT65 a text correction prefills the request form with the new address only',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const first=await turn(ctx,'Do you install garden offices? My email is old@example.invalid');
 await turn(ctx,'Use new@example.invalid, not old@example.invalid',first);
 const conversation=ctx.tables.Conversation[0];
 const state=readState(conversation);
 assert.equal(currentContacts(state).email,'new@example.invalid');
 assert.equal(state.facts['contact.email'].superseded[0].value,'old@example.invalid');
 // The voice form starts from the stored visitor messages and the canonical record, as eligibleForm does.
 const history=ctx.tables.Message.filter(row=>row.role==='visitor');
 const form=await prepareVoiceForm(newVoiceForm('callback',callbackConfig),history,async()=>({answers:[]}),'',currentContacts(state));
 assert.equal(form.prefill.email,'new@example.invalid');
 const started=beginRequestedForm(form);
 assert.equal(started.values.email,'new@example.invalid');
}));

test('AT65 the voice form keeps the rest of a message that contains a negation',async()=>{
 const history=[{id:'a',role:'visitor',content:'My name is Jo Synthetic and my email is old@example.invalid'},{id:'b',role:'visitor',content:'Sorry, not old@example.invalid, it is new@example.invalid. My phone number is 07700 900123'}];
 const form=await prepareVoiceForm(newVoiceForm('callback',callbackConfig),history,async()=>({answers:[]}));
 assert.equal(form.prefill.email,'new@example.invalid');
 assert.equal(form.prefill.phone,'07700 900123','A message containing "not" is no longer discarded wholesale');
 assert.equal(form.prefill.name,'Jo Synthetic');
});

test('AT01 contact details given in text are available when the voice request form starts',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 await turn(ctx,'Do you install garden offices? You can email me at jo@example.invalid');
 const form=await prepareVoiceForm(newVoiceForm('callback',callbackConfig),[],async()=>({answers:[]}),'',currentContacts(readState(ctx.tables.Conversation[0])));
 assert.equal(form.prefill.email,'jo@example.invalid','Voice starts from the shared record, not from an empty form');
}));
