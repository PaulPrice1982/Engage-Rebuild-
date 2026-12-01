// CH02 deterministic coverage of the canonical fact and question record.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as cs from '../../server/shared/conversation-state.ts';
import {applicableQuestions,defaultBank} from '../../server/shared/bd.ts';
import {formDigest} from '../../server/shared/voice-form.ts';

const config=()=>({version:1,questions:defaultBank().map(q=>({...q,enabled:true}))});

test('AT04 a later correction supersedes the earlier value with provenance, however many messages apart',()=>{
 let {state}=cs.recordFacts(null,[{concept:'purchase.budget',value:'£5,000',raw:'about five grand'}],{messageId:'m2',channel:'text'});
 for(let i=0;i<14;i++)state=cs.recordFacts(state,[{concept:'service.intended_use',value:'Home office '+(i%2)}],{messageId:'filler-'+i}).state;
 const corrected=cs.recordFacts(state,[{concept:'purchase.budget',value:'£8,000',raw:'actually the budget is £8,000',reason:'visitor_correction'}],{messageId:'m40',channel:'voice'});
 assert.deepEqual(corrected.changed,['purchase.budget']);
 const fact=corrected.state.facts['purchase.budget'];
 assert.equal(fact.value,'£8,000');
 assert.equal(fact.message_id,'m40');
 assert.equal(fact.channel,'voice');
 assert.equal(fact.superseded[0].value,'£5,000');
 assert.equal(fact.superseded[0].message_id,'m2');
 assert.equal(cs.factsContext(corrected.state)['purchase.budget'],'£8,000');
 assert.ok(!JSON.stringify(cs.factsContext(corrected.state)).includes('£5,000'),'Superseded values never reach model context');
 assert.ok(corrected.state.events.some(e=>e.type==='fact_corrected'&&e.concept==='purchase.budget'&&e.reason==='visitor_correction'));
});

test('an extraction derived from older input never overwrites a newer correction',()=>{
 const newer=cs.recordFacts(null,[{concept:'booking.preferred_time',value:'Friday',inputSeq:9}]).state;
 const stale=cs.recordFacts(newer,[{concept:'booking.preferred_time',value:'Thursday',inputSeq:4}]);
 assert.deepEqual(stale.changed,[]);
 assert.equal(stale.state.facts['booking.preferred_time'].value,'Friday');
 assert.equal(stale.state.state_version,newer.state_version);
});

test('a provisional guess never replaces a confirmed fact, and repeating a value is not a change',()=>{
 const confirmed=cs.recordFacts(null,[{concept:'service.need',value:'Garden office'}]).state;
 assert.deepEqual(cs.recordFacts(confirmed,[{concept:'service.need',value:'Summer house',status:'provisional'}]).changed,[]);
 assert.deepEqual(cs.recordFacts(confirmed,[{concept:'service.need',value:'garden office'}]).changed,[]);
});

test('AT05 name, email and telephone volunteered together are all captured',()=>{
 const found=cs.contactStatements('Sure, it is Jo Synthetic, jo@example.invalid and 07700 900123.');
 assert.deepEqual(found.map(item=>[item.concept,item.value]),[['contact.email','jo@example.invalid'],['contact.phone','07700 900123']]);
});

test('AT65 and AT06 field-level negation keeps the new address and rejects the old one',()=>{
 for(const text of ['Use new@example.invalid, not old@example.invalid','Not old@example.invalid, use new@example.invalid please','old@example.invalid is wrong, it is new@example.invalid','Please use new@example.invalid instead of old@example.invalid']){
  const [email]=cs.contactStatements(text);
  assert.equal(email.value,'new@example.invalid',text);
  assert.deepEqual(email.rejected,['old@example.invalid'],text);
 }
 const before=cs.recordFacts(null,[{concept:'contact.email',value:'old@example.invalid'}],{messageId:'m1'}).state;
 const after=cs.recordFacts(before,[{concept:'contact.email',value:'new@example.invalid',reason:'visitor_correction'}],{messageId:'m9'}).state;
 assert.equal(cs.currentContacts(after).email,'new@example.invalid');
 assert.equal(after.facts['contact.email'].superseded[0].value,'old@example.invalid','The original remains in the authorised audit trail');
 const review=(email:string)=>formDigest({kind:'callback',values:{name:'Jo',email,phone:'07700 900123'},start:'',consent:true});
 assert.notEqual(review('new@example.invalid'),review('old@example.invalid'),'A reviewed summary digest no longer matches after the correction');
});

test('a message that only rejects a value leaves no current value for that field',()=>{
 const [email]=cs.contactStatements('That is not jo@example.invalid');
 assert.equal(email.value,'');
 assert.deepEqual(email.rejected,['jo@example.invalid']);
});

test('AT07 two question keys for the same need share one concept and the second is suppressed',()=>{
 const base=config();
 const imported={...base.questions.find(q=>q.key==='need'),key:'project_description',wording:'Tell me about the project you have in mind.',priority:95,order:2};
 const bank={...base,questions:[...base.questions,imported]};
 assert.equal(cs.conceptFor(imported),'service.need');
 const state=cs.recordFacts(null,[{concept:'service.need',value:'A garden office'}]).state;
 const settled=cs.settledKeys(bank,state);
 assert.ok(settled.includes('need')&&settled.includes('project_description'));
 const known=cs.knownWithConcepts(bank,{},state);
 const next=applicableQuestions(bank,known,{askedKeys:settled});
 assert.ok(!next.some(q=>['need','project_description'].includes(q.key)));
 assert.ok(next.some(q=>q.key==='timeframe'),'A condition on need:answered is satisfied through the shared concept');
});

test('a tenant-only key keeps its own concept unless an approved mapping says otherwise',()=>{
 assert.equal(cs.conceptFor({key:'Roof Type'}),'custom.roof_type');
 assert.equal(cs.conceptFor({key:'roof',concept_id:'property.roof_type'}),'property.roof_type');
 assert.equal(cs.conceptFor({key:'roof',concept_id:'not a concept'}),'custom.roof');
});

test('AT08 a declined telephone number is retained and suppresses the phone question',()=>{
 assert.deepEqual(cs.declinedContacts('Please do not phone me, email is fine'),['contact.phone']);
 assert.deepEqual(cs.declinedContacts('No, email me instead'),[]);
 const state=cs.recordFacts(null,[{concept:'contact.phone',status:'declined',reason:'visitor_declined'}]).state;
 assert.equal(state.facts['contact.phone'].status,'declined');
 assert.ok(cs.settledKeys(config(),state).includes('phone'));
 assert.equal(cs.currentContacts(state).phone,undefined,'A refusal is never turned into a value');
});

test('AT12 "I don\'t know" is recorded as unknown rather than an answer or a missing value',()=>{
 assert.equal(cs.nonAnswer("I don't know"),'unknown');
 assert.equal(cs.nonAnswer('Not sure yet.'),'unknown');
 assert.equal(cs.nonAnswer("I'd rather not say"),'declined');
 assert.equal(cs.nonAnswer('I do not know the exact size but it is about 3 metres'),null);
 let state=cs.recordQuestion(null,{key:'timeframe',concept:'purchase.timeframe',wording:'When are you hoping to start?',messageId:'q1'}).state;
 state=cs.recordFacts(state,[{concept:'purchase.timeframe',status:'unknown'}]).state;
 state=cs.setQuestionStatus(state,'purchase.timeframe','deferred');
 assert.equal(state.questions[0].status,'deferred');
 assert.ok(cs.settledKeys(config(),state).includes('timeframe'),'The question is not asked again in a loop');
 assert.equal(cs.factsContext(state)['purchase.timeframe'],'(visitor does not know yet)');
});

test('state is bounded, versioned and ignores unrecognised stored shapes',()=>{
 assert.deepEqual(cs.readState({conversation_state:{schema:99,facts:{x:1}}}).facts,{});
 let state=cs.emptyState();
 for(let i=0;i<260;i++)state=cs.recordFacts(state,[{concept:'service.intended_use',value:'use '+i}]).state;
 assert.equal(state.events.length,cs.EVENT_LIMIT);
 assert.equal(state.facts['service.intended_use'].superseded.length,cs.SUPERSEDED_LIMIT);
 assert.equal(state.state_version,260);
});
