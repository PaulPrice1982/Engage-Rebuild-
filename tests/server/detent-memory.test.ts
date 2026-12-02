// Detent Memory (v0.9): the assistant learns from the workspace's own conversations. Repeated visitor questions become
// pre-answered instant replies; follow-up questions are re-ranked by how often visitors answer them and reach an
// outcome, within fixed limits. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {learnedQuestions,questionPerformance,learnedAdjustment,applyDetentMemory,refreshMemory,learnedQuestionTexts,MIN_SAMPLE,MAX_ADJUST} from '../../server/shared/detent-memory.ts';

const visitor=(conversation:string,content:string,created='2026-12-01T10:00:00Z')=>({role:'visitor',conversation_id:conversation,content,created_date:created,workspace_id:'ws'});

test('questions asked in several conversations are learned, grouped by meaning, without figures, contact details or test conversations',()=>{
 const messages=[visitor('c1','Do you do alterations?'),visitor('c2','Do you offer alterations?'),visitor('c3','do you do alterations?'),
  visitor('c1','Can I bring my mum?'),visitor('c1','Can I bring my mum?'),
  visitor('c4','Is the £900 dress available?'),visitor('c5','Is the £900 dress available?'),
  visitor('c6','Email me at a@example.invalid?'),visitor('c7','Email me at a@example.invalid?'),
  visitor('t1','What fabrics do you stock?'),visitor('t2','What fabrics do you stock?'),
  visitor('c8','I like lace'),visitor('c9','I like lace')];
 const learned=learnedQuestions(messages,{exclude:new Set(['t1','t2'])});
 assert.deepEqual(learned.map(item=>item.count),[3]);
 assert.ok(['Do you do alterations?','Do you offer alterations?'].includes(learned[0].question));
});

test('question performance counts asked, answered and outcomes per question, excluding test conversations',()=>{
 const perf=questionPerformance([
  {bd_asked_keys:['style','budget'],bd_answered_keys:['style'],lead_id:'l1'},
  {bd_asked_keys:['style'],bd_answered_keys:[]},
  {bd_asked_keys:['style'],bd_answered_keys:['style'],test_harness:true},
 ]);
 assert.deepEqual(perf.style,{asked:2,answered:1,converted:1});
 assert.deepEqual(perf.budget,{asked:1,answered:0,converted:1});
});

test('learning starts only after enough conversations and is bounded',()=>{
 assert.equal(learnedAdjustment({asked:MIN_SAMPLE-1,answered:0,converted:0}),0);
 assert.ok(learnedAdjustment({asked:40,answered:38,converted:20})>0);
 assert.ok(learnedAdjustment({asked:40,answered:4,converted:0})<0);
 assert.equal(learnedAdjustment({asked:100,answered:100,converted:100}),MAX_ADJUST);
 assert.ok(learnedAdjustment({asked:100,answered:0,converted:0})>=-MAX_ADJUST);
});

test('applying memory re-ranks questions, stops asking ignored optional ones, and never touches protected questions',()=>{
 const config={version:3,questions:[
  {key:'style',priority:50,required_mode:'optional'},{key:'colour',priority:50,required_mode:'optional'},{key:'ignored',priority:50,required_mode:'optional'},
  {key:'need',priority:100,required_mode:'required_qualification'},{key:'handoff_interest',priority:10}]};
 const memory={performance:{style:{asked:40,answered:36,converted:16},colour:{asked:40,answered:12,converted:0},ignored:{asked:40,answered:2,converted:0},
  need:{asked:40,answered:0,converted:0},handoff_interest:{asked:40,answered:0,converted:0}}};
 const applied=applyDetentMemory(config,memory),by=(key:string)=>applied.questions.find((q:any)=>q.key===key);
 assert.ok(by('style').priority>50);assert.ok(by('colour').priority<50);
 assert.equal(by('ignored').enabled,false,'An optional question visitors almost never answer stops being asked');
 assert.equal(by('need'),config.questions[3],'Required questions are never changed');
 assert.equal(by('handoff_interest'),config.questions[4],'The appointment offer is never changed');
 assert.equal(applyDetentMemory(config,null),config,'No memory: exactly as before');
 assert.equal(applyDetentMemory(config,{performance:{style:{asked:3,answered:3,converted:3}}}),config,'Too few conversations: exactly as before');
});

test('refreshing memory reads only this workspace and stores what was learned on it',async()=>{
 const now=new Date('2026-12-02T12:00:00Z');
 const {service,tables}=memoryService({Workspace:[{id:'ws',status:'active'},{id:'other',status:'active'}],
  Conversation:[{id:'c1',workspace_id:'ws',created_date:'2026-12-01T09:00:00Z',bd_asked_keys:['style'],bd_answered_keys:['style']},{id:'c2',workspace_id:'ws',created_date:'2026-12-01T09:00:00Z'},
   {id:'x1',workspace_id:'other',created_date:'2026-12-01T09:00:00Z'}],
  Message:[visitor('c1','Do you do alterations?'),visitor('c2','Do you offer alterations?'),{...visitor('x1','Do you do alterations?'),workspace_id:'other'},{...visitor('x2','Do you do alterations?'),workspace_id:'other'}]});
 const {memory,newQuestions}=await refreshMemory(service,tables.Workspace[0],{now,config:{questions:[{key:'style',label:'Style'}]}});
 assert.equal(memory.conversations,2);assert.equal(memory.learned_questions[0].count,2,'Other workspaces never count');
 assert.equal(newQuestions,1);
 assert.deepEqual(tables.Workspace[0].detent_memory.learned_questions,memory.learned_questions);
 assert.equal(tables.Workspace[1].detent_memory,undefined);
 assert.equal(learnedQuestionTexts(tables.Workspace[0]).length,1);
});
