import test from 'node:test';
import assert from 'node:assert/strict';
import {alternateKnowledgeQuery,customerEvidencePassages} from '../../server/shared/knowledge.ts';
import {buildKnowledgeSearch} from '../../server/shared/knowledge-search.ts';
import {businessOverviewQuestion} from '../../server/shared/conversation.ts';
import {validateEvidence} from '../../server/shared/guardrails.ts';
import {renderApprovedReply} from '../../server/shared/response-quality.ts';

const record=(id:string,content:string)=>({id,source_id:'guide',source_title:'Approved guide',content});

test('service overviews favour what the business offers across a long guide',()=>{
 for(const [wording,sections] of [
  ['What services do you offer on the website?',[
   'We offer a free design appointment. A specialist will discuss how\nto choose appropriate materials for your project.',
   'We sell replacement fixtures and offer fitting and repair services.',
  ]],
  ['Which services are available?',[
   'Our training team offers individual coaching for team leaders.',
   'We provide online consultations and group training for managers.',
  ]],
 ] as const){
  assert.ok(businessOverviewQuestion(wording));
  const noise=Array.from({length:18},(_,i)=>record('product'+i,`Catalogue Model ${i} - Acme £2,375.00`));
  const docs=[...noise,...sections.map((quote,i)=>record('services'+i,quote))];
  const ranked=buildKnowledgeSearch(docs)!(wording,true,8);
  const passages=customerEvidencePassages(ranked,wording,true);
  for(const [i,section] of sections.entries())assert.ok(passages.some(p=>p.quote===section),section);
  assert.ok(passages.every(p=>p.chunk_id.startsWith('services')));
  assert.ok(passages.every(p=>validateEvidence({supported:true,evidence:[p]},ranked).length===1));
 }
 assert.ok(!businessOverviewQuestion('Do you offer design appointments on Sundays?'));
 assert.ok(businessOverviewQuestion('Can you tell me what services you offer as a business, please'));
 assert.ok(businessOverviewQuestion('I just want to know what you do'));
});

test('answer checking can recover with exact approved records when both drafts fail',async()=>{
 const selected=[{quote:'The design team offers appointments.'}];
 const records=[{quote:'There is a ramp at the reception entrance.'},{quote:'For access outside standard hours, call ahead.'}];
 const input={message:'Can I enter with my wheelchair?',draft:'There is a lift to the upper floor.',evidence:selected,recoveryEvidence:records,history:[]};
 const checks=[
  [{approved:false,supported_answer:'You can use the ramp at the reception entrance.',supporting_records:[0]},'You can use the ramp at the reception entrance.'],
  [{approved:false,supported_answer:'You can use ramp 2 at reception.',supporting_records:[0]},''],
  [{approved:false,supported_answer:'You can use the ramp at reception.',supporting_records:[99]},''],
  [{approved:false,supported_answer:'You can use the ramp at reception.',supporting_records:[0,0]},''],
  [{approved:false,supporting_records:[]},''],
 ] as const;
 for(const [verdict,answer] of checks){
  const result=await renderApprovedReply({...input,verify:async request=>{
   const data=JSON.parse(request.prompt.split('\nDATA ')[1]);
   assert.deepEqual(data.approved_records.map(record=>record.text),records.map(record=>record.quote));
   return verdict;
  }});
  assert.equal(result.answer,answer);
  if(answer)assert.deepEqual(result.recoveryIndexes,[0]);
 }
 const misleading=await renderApprovedReply({...input,evidence:[],verify:async()=>({approved:true})});
 assert.equal(misleading.answer,'');
});

test('paraphrased and named questions find evidence without borrowing a neighbouring price',()=>{
 const records=[
  record('catalogue','Juno Elm - Atlas Studio £1,275.00\nJuno Birch - Atlas Studio £1,900.00\nJuno Cedar - Atlas Studio £1,975.00'),
  record('shipping','Dispatch takes three business days.'),
 ];
 const search=buildKnowledgeSearch(records)!;
 const question='How much is the Juno Birch by Atlas Studio?';
 const price=customerEvidencePassages(search(question,false),question,false);
 assert.match(price[0].quote,/Birch.*£1,900\.00/);
 assert.ok(price.every(p=>!p.quote.includes('£1,275')&&!p.quote.includes('£1,975')));
 assert.ok(search(alternateKnowledgeQuery('What does postage take?'),false).some(chunk=>chunk.id==='shipping'));
});

test('a narrower reply is used only when it independently passes the existing verification',async()=>{
 const request={message:'What does the studio offer?',draft:'We offer design appointments and free delivery.',alternative:'We offer design appointments.',evidence:[{quote:'The design team offers one-to-one appointments.'}],history:[]};
 const checked=await renderApprovedReply({...request,verify:async()=>({approved:false,alternative_approved:true})});
 assert.equal(checked.answer,request.alternative);
 const rejected=await renderApprovedReply({...request,verify:async()=>({approved:false,alternative_approved:false})});
 assert.equal(rejected.answer,'');
});
