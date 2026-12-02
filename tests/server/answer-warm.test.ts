// Lag fix: likely questions are answered in the background after a publish or knowledge change, so the first visitor
// to ask one gets a kept answer straight away. The warm-up runs every normal check, writes nothing but the kept
// answer, never keeps an answer a live turn would not keep, and draws questions only from what the business entered.
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {memoryAnswerStore,answerCacheIdle} from '../../server/shared/answer-cache.ts';
import {questionLines,webPhrases,warmQuestions,warmAnswers,warmOrigin,scheduleWarm,pendingWarm,warmLimit,CORE_QUESTIONS} from '../../server/shared/answer-warm.ts';

const QUESTION='Do you install garden offices?';

test('likely questions come from Conversation Web phrases, knowledge FAQ lines and a short general list, in that order',()=>{
 assert.deepEqual(questionLines('Our services\nQ: Do you offer alterations?\n- What sizes do you stock?\nWe open at 9.\nIs parking free'),['Do you offer alterations?','What sizes do you stock?']);
 assert.deepEqual(webPhrases({nodes:[{phrases:['When can I visit?','book a fitting']},{phrases:'not a list'},{}]}),['When can I visit?','book a fitting']);
 const list=warmQuestions({phrases:['When can I visit?','book a fitting'],knowledge:['Do you offer alterations?','when can I visit','Is order 12345 ready?','Email me at a@b.invalid?'],limit:6});
 // Changed by design (2026.12.02 audit): only questions are pre-answered, so the statement 'book a fitting' is no longer
 // warmed and the list moves up by one. The order rule (phrases, then knowledge, then the general list) is unchanged.
 assert.deepEqual(list.slice(0,2),['When can I visit?','Do you offer alterations?'],'Business phrases first, duplicates removed');
 assert.ok(!list.some(q=>/\d|@/.test(q)),'References, numbers and emails are never warmed');
 assert.equal(list.length,6,'The limit caps the list, filled from the general questions');
 assert.equal(list[2],CORE_QUESTIONS[0]);
 assert.equal(warmLimit({}),120);assert.equal(warmLimit({ANSWER_WARM_LIMIT:'500'}),300);assert.equal(warmLimit({ANSWER_WARM_LIMIT:'0'}),0);
});

test('each question is asked once per channel, two at a time, and failures are counted, not thrown',async()=>{
 let active=0,peak=0;const asked:string[]=[];
 const report=await warmAnswers({questions:['a?','b?','c?'],channels:['text','voice'],ask:async(question,channel)=>{active++;peak=Math.max(peak,active);asked.push(question+'/'+channel);await new Promise(r=>setTimeout(r,5));active--;if(question==='c?'&&channel==='voice')throw Error('model down');return {warmed:question!=='b?'};}});
 assert.equal(asked.length,6);assert.equal(peak,2);
 assert.deepEqual(report,{asked:6,kept:3,failed:1});
});

test('warm-ups run only for an active public workspace with an embed key and an allowed origin, once per burst',async()=>{
 assert.equal(warmOrigin({status:'active',access_mode:'public',allowed_origins:['https://shop.example.invalid']}),'https://shop.example.invalid');
 for(const ws of [{status:'paused',allowed_origins:['https://x.invalid']},{status:'active',access_mode:'internal',allowed_origins:['https://x.invalid']},{status:'active',allowed_origins:[]}])assert.equal(warmOrigin(ws),'');
 const ws={id:'ws-warm',embed_key:'public-key-warm',status:'active',allowed_origins:['https://shop.example.invalid']};
 let runs=0;
 assert.equal(scheduleWarm(ws,async()=>{runs++;},{delayMs:20,env:{}}),'scheduled');
 assert.equal(scheduleWarm(ws,async()=>{runs++;},{delayMs:20,env:{}}),'rescheduled');
 assert.equal(pendingWarm('ws-warm'),true);
 await new Promise(r=>setTimeout(r,60));
 assert.equal(runs,1,'A burst of changes gives one run');
 assert.equal(scheduleWarm(ws,async()=>{runs++;},{delayMs:1,env:{ANSWER_WARM:'off'}}),'skipped');
 assert.equal(scheduleWarm({...ws,embed_key:''},async()=>{runs++;},{delayMs:1,env:{}}),'skipped');
});

test('a warm-up keeps the checked answer, writes nothing else, and the first visitor gets it without a model call',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture(),store=memoryAnswerStore();
 const rows=(name:string)=>(ctx.tables[name]||[]).length;
 const before={messages:rows('Message'),conversations:rows('Conversation')};
 const warmed=await (await ctx.post(ctx.chat,{message:QUESTION},{answerCache:store,warm:true})).json();
 await answerCacheIdle();
 assert.equal(warmed.warmed,true);assert.equal(warmed.grounded,true);
 assert.equal(ctx.answerPrompts.length,1);
 assert.equal(rows('Message'),before.messages,'No message is written');
 assert.equal(rows('Conversation'),before.conversations,'No conversation is written');
 assert.equal((await store.list('ws-synthetic')).length,1,'Only the kept answer is stored');
 const visitor=await (await ctx.post(ctx.chat,{message:'do you install garden offices'},{answerCache:store})).json();
 await answerCacheIdle();
 assert.equal(visitor.grounded,true);
 assert.equal(ctx.answerPrompts.length,1,'The first real visitor gets the kept answer with no answer generation');
 assert.equal(ctx.tables.Message.filter((row:any)=>row.role==='agent'&&row.turn_trace).at(-1).turn_trace.delivery,'answer_cache');
}));

test('a warm-up never keeps an answer a live turn would not keep',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture(),store=memoryAnswerStore();
 for(const message of ['I would like to book a call back please','Can I speak to a person please?']){
  const result=await (await ctx.post(ctx.chat,{message},{answerCache:store,warm:true})).json();
  await answerCacheIdle();
  assert.notEqual(result.warmed,true,message);
 }
 assert.equal((await store.list('ws-synthetic').catch(()=>[])).length,0);
 assert.equal((ctx.tables.Message||[]).length,0,'Nothing is written');
}));
