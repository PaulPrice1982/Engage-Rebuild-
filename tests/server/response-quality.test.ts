import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedContactRoute,renderApprovedReply} from '../../server/shared/response-quality.ts';

const quote='Written consultations start at £149 including VAT and are available only for existing business customers.';
const evidence=[{quote}];
const draft='If you’re already a business customer, a written consultation starts at £149 including VAT.';
const request={message:'How much is a written consultation?',evidence,draft,history:[]};

test('the assistant may lead with one verified and relevant follow-up',async()=>{
 const question='Which part of the consultation would help you most?';
 const result=await renderApprovedReply({...request,nextQuestion:question,verify:async input=>{
  const data=JSON.parse(input.prompt.split('\nDATA ')[1]);
  assert.equal(data.next_question,question);
  return {approved:true,next_question_approved:true};
 }});
 assert.equal(result.nextQuestion,question);
 for(const input of [{question,history:[{role:'agent',content:question}]},{question:'Can I have your phone number?',history:[]},{question:'What matters most to you? Which option fits?',history:[]}]){
  const result=await renderApprovedReply({...request,nextQuestion:input.question,history:input.history,verify:async data=>{
   assert.equal(JSON.parse(data.prompt.split('\nDATA ')[1]).next_question,undefined);
   return {approved:true,next_question_approved:true};
  }});
  assert.equal(result.nextQuestion,undefined);
 }
});

test('short explanations can be published only after an independent check of the selected source',async()=>{
  const checked=await renderApprovedReply({...request,verify:async input=>{
    const data=JSON.parse(input.prompt.split('\nDATA ')[1]);
    assert.deepEqual(data.passages,[quote]);
    assert.equal(data.answer,draft);
    assert.equal(input.add_context_from_internet,false);
    return {approved:true};
  }});
  assert.deepEqual(checked,{answer:draft,method:'summary'});
  const unsafe=await renderApprovedReply({...request,draft:'A consultation costs £149 including VAT.',verify:async()=>({approved:false})});
  assert.deepEqual(unsafe,{answer:'',method:'unavailable'});
  const failure=await renderApprovedReply({...request,verify:async()=>{throw Error('provider unavailable');}});
  assert.deepEqual(failure,{answer:'',method:'unavailable'});
});

test('a focused recovery can return a supported partial answer after the draft is rejected',async()=>{
 let calls=0;
 const result=await renderApprovedReply({...request,draft:'Consultations cost £99.',recoveryEvidence:evidence,verify:async input=>{
  calls++;
  if(calls===1)return {approved:false,supporting_records:[]};
  assert.match(input.prompt,/supported part/);
  return {supported_answer:draft,supporting_records:[0]};
 }});
 assert.equal(calls,2);
 assert.deepEqual(result,{answer:draft,method:'recovered',recoveryIndexes:[0]});
});

test('a verified replacement follow-up is a direct question and can accompany a recovered answer',async()=>{
 const question='What would you like the consultation to cover?';
 const result=await renderApprovedReply({...request,leadConversation:true,evidence:[],recoveryEvidence:evidence,
  nextQuestion:'It would help to know your priorities.',verify:async input=>{
   assert.match(input.prompt,/checked replacement question/);
   assert.equal(JSON.parse(input.prompt.split('\nDATA ')[1]).next_question,undefined);
   return {approved:false,supported_answer:draft,supporting_records:[0],checked_next_question:question};
  }});
 assert.equal(result.nextQuestion,question);
 assert.equal(result.method,'recovered');
 const statement=await renderApprovedReply({...request,leadConversation:true,verify:async()=>({
  approved:true,checked_next_question:'Tell me your priorities.',
 })});
 assert.equal(statement.nextQuestion,undefined);
 const answerOnly=await renderApprovedReply({...request,verify:async()=>({approved:true,checked_next_question:question})});
 assert.equal(answerOnly.nextQuestion,undefined);
});

test('new figures and long copied text cannot reach a visitor',async()=>{
  for(const proposed of [quote,'A written consultation starts at £99 including VAT.']){
    const result=await renderApprovedReply({...request,draft:proposed,verify:async()=>assert.fail('invalid draft reached the verifier')});
    assert.deepEqual(result,{answer:'',method:'unavailable'});
  }
});

test('an explicit quotation returns only one bounded, exact source excerpt',async()=>{
  const verify=async()=>assert.fail('exact source text does not need a generated verification');
  const result=await renderApprovedReply({...request,message:'Can you give me the exact wording?',evidence:[...evidence,{quote:'Another fact.'}],verify});
  assert.deepEqual(result,{answer:quote,method:'quotation'});
  const long=await renderApprovedReply({...request,message:'Please quote that word for word.',evidence:[{quote:quote.repeat(10)}],verify});
  assert.deepEqual(long,{answer:'',method:'unavailable'});
});

test('contact routes use the literal approved contact value',()=>{
  assert.equal(approvedContactRoute('For enquiries, email team@example.invalid.'),'team@example.invalid');
  assert.equal(approvedContactRoute('Call the team on 020 1234 5678 for support.'),'020 1234 5678');
  assert.equal(approvedContactRoute('Contact us at https://example.invalid/contact-us.'),'https://example.invalid/contact-us');
  assert.equal(approvedContactRoute('The reference is 02012345678.'),'');
});

test('platform rules can cap checked answers and allow summaries instead of exact quotations',async()=>{
  const short=await renderApprovedReply({...request,draft:'Written consultations start at £149. They are available to existing business customers only.',maxSentences:1,verify:async()=>assert.fail('overlong draft reached verification')});
  assert.equal(short.answer,'');
  const chinese=await renderApprovedReply({...request,draft:'我们提供书面咨询。该服务仅面向现有企业客户。',maxSentences:1,verify:async()=>assert.fail('overlong Chinese draft reached verification')});
  assert.equal(chinese.answer,'');
  const summary=await renderApprovedReply({...request,message:'Can you give me the exact wording?',allowExactQuotes:false,verify:async()=>({approved:true})});
  assert.deepEqual(summary,{answer:draft,method:'summary'});
});

test('registered price formatting permits exact monetary equivalents and rejects different amounts',async()=>{
  const product={message:'How much is Marion by Wona Concept?',evidence:[{quote:'Marion - Wona Concept: £ 2,900.00.'}],history:[]};
  const checked=await renderApprovedReply({...product,draft:'The Marion dress is listed at £2,900.',verify:async()=>({approved:true})});
  assert.equal(checked.method,'summary');
  for(const wrong of ['£2,900.01','£2,990.00','€2,900']){
    const result=await renderApprovedReply({...product,draft:'The dress costs '+wrong+'.',verify:async()=>assert.fail('changed price reached verification')});
    assert.equal(result.answer,'');
  }
});
