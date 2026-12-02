// Fast first words: the answer cache. A repeat of a common question is answered from the cache with no model call
// and is otherwise recorded like a generated answer; changed evidence, another tenant, a conditional turn or a reply
// with contact details never gets a cached answer; knowledge and publication changes clear it; the tenant purge
// removes it; and the most-asked cached voice answers are pre-recorded. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as access from '../../server/shared/access.ts';
import * as guards from '../../server/shared/guardrails.ts';
import * as maintenance from '../../server/shared/daily-maintenance.ts';
import * as website from '../../server/shared/website-workflow.ts';
import {recordFacts,readState} from '../../server/shared/conversation-state.ts';
import {setWebPosition,webPosition} from '../../server/shared/conversation-web.ts';
import {applyRetention} from '../../server/shared/retention.ts';
import {approvedSpeech} from '../../server/shared/speech-cache.ts';
import {cachedAnswerSpeech,schedulePrewarm,scheduleAnswerPrewarm} from '../../server/shared/speech-prewarm.ts';
import {memoryAnswerStore,fileAnswerStore,defaultAnswerStore,answerCacheIdle,normaliseQuestion,questionDigest,evidenceFingerprint,answerCacheKey,readAnswer,writeAnswer,listAnswers,
 hasContactDetails,invalidateAnswerCache,purgeAnswerCache,questionCounts,spokenAnswers,configureAnswerCache,answerCacheOptions,ANSWER_CACHE_CAP} from '../../server/shared/answer-cache.ts';

const QUESTION='Do you install garden offices?';
const agentReplies=(ctx:any)=>ctx.tables.Message.filter((row:any)=>row.role==='agent'&&row.grounded===true);
const entryCount=async(store:any,workspace='ws-synthetic')=>(await store.list(workspace)).length;
async function ask(ctx:any,store:any,body:any,options:any={}){
 const response=await ctx.post(ctx.chat,body,{answerCache:store,...options});
 const data=await response.json();await answerCacheIdle();
 return {status:response.status,data};
}
const entry=(over:any={})=>({question:questionDigest('ws-a',normaliseQuestion(QUESTION)),channel:'voice' as const,evidence:'e'.repeat(64),answer:'Yes, we design and install insulated garden offices.',reply_mode:'paraphrase',domain:'related',
 sources:['Services'],knowledge_used:[{sourceId:'source-1',title:'Services',excerpt:'Synthetic excerpt.'}],handoff_source_id:'source-1',handoff_scope_key:'k',next_question:'',...over});

test('normalised questions ignore case, punctuation and spacing; contact details are recognised',()=>{
 assert.equal(normaliseQuestion('  Do you install GARDEN offices?! '),'do you install garden offices');
 assert.equal(normaliseQuestion("What's   included?"),normaliseQuestion('whats included'));
 for(const text of ['Email hello@example.invalid','Call 01234 567890','See www.example.invalid','Visit https://example.invalid/x'])assert.equal(hasContactDetails(text),true,text);
 for(const text of ['We are open 9.00-17.30, Monday to Friday.','Garden offices start from £12,000 including VAT.','Installation takes 3 to 5 days.'])assert.equal(hasContactDetails(text),false,text);
});

test('a repeat question is answered from the cache without a model call and recorded like a generated answer',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture(),store=memoryAnswerStore();
 const first=await ask(ctx,store,{message:QUESTION});
 assert.equal(first.status,200);assert.equal(first.data.grounded,true);
 assert.equal(ctx.answerPrompts.length,1);
 assert.equal(await entryCount(store),1,'The checked answer is stored once the turn has committed');
 const [file]=await store.list('ws-synthetic');const saved=(await store.read('ws-synthetic',file))!.toString();
 assert.ok(!saved.toLowerCase().includes('do you install'),'The visitor question is never written, only its hash');
 const released:string[]=[];
 const second=await ask(ctx,store,{message:'do you install garden offices'},{onAnswerReady:(early:any)=>released.push(early.text)});
 assert.equal(second.status,200);
 assert.equal(ctx.answerPrompts.length,1,'No retrieval or answer generation for a hit');
 assert.equal(second.data.answer.startsWith(first.data.answer.split('\n\n')[0]),true);
 assert.equal(second.data.grounded,true);assert.equal(second.data.answerStatus,'answered');assert.deepEqual(second.data.sources,first.data.sources);
 assert.deepEqual(released,['Yes, we design and install insulated garden offices.'],'The voice layer gets the cached answer at once');
 // The turn is recorded exactly like a generated one.
 const replies=agentReplies(ctx);assert.equal(replies.length,2);
 const trace=replies[1].turn_trace;
 assert.equal(trace.delivery,'answer_cache');assert.equal(trace.answer_status,'answered');assert.deepEqual(trace.evidence,['source-1']);
 assert.ok(Number.isInteger(trace.timings.answer_cache_ms));assert.equal(replies[0].turn_trace.delivery,'generated');
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===second.data.conversationId);
 assert.equal(conversation.chat_turns.at(-1).status,'completed');assert.ok(conversation.message_count>=2);
 assert.equal(conversation.approved_handoff_source_id,'source-1','The approved service scope is kept as for a generated answer');
 assert.ok(ctx.prompts.filter(p=>p.includes('intent')).length>=2,'Qualification still runs for a cached answer');
 // Voice and text are cached separately, because voice answers are shorter and styled for speaking.
 await ask(ctx,store,{message:QUESTION,inputMode:'voice'});
 assert.equal(ctx.answerPrompts.length,2);assert.equal(await entryCount(store),2);
}));

test('changed approved knowledge or a new publication is a miss, never a stale answer',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture(),store=memoryAnswerStore();
 await ask(ctx,store,{message:QUESTION});await ask(ctx,store,{message:QUESTION});
 assert.equal(ctx.answerPrompts.length,1);
 ctx.tables.KnowledgeSource[0].approved_at='2026-12-01T09:00:00.000Z';
 await ask(ctx,store,{message:QUESTION});
 assert.equal(ctx.answerPrompts.length,2,'Re-approved knowledge changes the evidence fingerprint');
 await ask(ctx,store,{message:QUESTION});assert.equal(ctx.answerPrompts.length,2);
 ctx.tables.BDConfigVersion[0].version=2;
 await ask(ctx,store,{message:QUESTION});
 assert.equal(ctx.answerPrompts.length,3,'A new BD or Conversation Web publication changes the evidence fingerprint');
 ctx.tables.KnowledgeSource.push({id:'source-2',workspace_id:'ws-synthetic',title:'Prices',approved:true,status:'ready'});
 await ask(ctx,store,{message:QUESTION});
 assert.equal(ctx.answerPrompts.length,4,'Newly approved knowledge changes the evidence fingerprint');
 ctx.tables.KnowledgeSource[0].archived=true;
 await ask(ctx,store,{message:QUESTION});
 assert.equal(ctx.answerPrompts.length,5,'Archived knowledge changes the evidence fingerprint');
}));

test('a cached answer never crosses workspaces',()=>withNonGuidedOrigin(async()=>{
 const store=memoryAnswerStore();
 const a=await fixture({workspaceExtra:{id:'ws-a',embed_key:'key-a'}}),b=await fixture({workspaceExtra:{id:'ws-b',embed_key:'key-b'}});
 await ask(a,store,{message:QUESTION});await ask(a,store,{message:QUESTION});
 assert.equal(a.answerPrompts.length,1);
 await ask(b,store,{message:QUESTION});
 assert.equal(b.answerPrompts.length,1,'The other workspace generates its own answer');
 assert.deepEqual([...store.folders.keys()].sort(),['ws-a','ws-b']);
 // Even an entry copied into another workspace's folder under that workspace's own key is refused.
 const evidence=evidenceFingerprint([{id:'source-1'}],null),key=answerCacheKey('ws-b','text','q','c',evidence);
 await writeAnswer(store,'ws-a',key,entry({evidence}));
 await store.write('ws-b',key+'.json',(await store.read('ws-a',key+'.json'))!);
 assert.equal(await readAnswer(store,'ws-b',key,{evidence}),null);
 assert.ok(await readAnswer(store,'ws-a',key,{evidence}));
 assert.notEqual(answerCacheKey('ws-a','text','q','c',evidence),answerCacheKey('ws-b','text','q','c',evidence));
 await assert.rejects(store.write('../escape',key+'.json',Buffer.from('x')));
}));

test('requests, references to earlier messages and contact details are never cached or served; kept answers serve later turns',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture(),store=memoryAnswerStore();
 await ask(ctx,store,{message:QUESTION});assert.equal(await entryCount(store),1);
 let generated=ctx.answerPrompts.length;
 const expectGenerated=async(body:any,label:string)=>{const before=await entryCount(store);await ask(ctx,store,body);assert.equal(ctx.answerPrompts.length,++generated,label);assert.equal(await entryCount(store),before,label+': nothing new is stored');};
 // Lag fix (2026.12.02v0.8): a kept answer was worked out with no earlier conversation, so a self-contained question
 // later in a conversation is served from it even with a pending question, recorded facts or a Conversation Web
 // position; those still decide the follow-up, chosen fresh. Nothing new is stored from a conversation part-way through.
 const expectServed=async(body:any,label:string)=>{const before=await entryCount(store);const reply=await ask(ctx,store,body);assert.equal(ctx.answerPrompts.length,generated,label+': served from the kept answer');assert.equal(reply.data.grounded,true,label);assert.equal(await entryCount(store),before,label+': nothing new is stored');};
 const start=await ask(ctx,store,{message:'Hello'});
 const conversation=()=>ctx.tables.Conversation.find((row:any)=>row.id===start.data.conversationId);
 const same={conversationId:start.data.conversationId,sessionToken:start.data.sessionToken};
 const reset=()=>{const row=conversation();delete row.bd_pending_question;delete row.voice_form;delete row.conversation_state;delete row.approved_handoff_source_id;delete row.approved_handoff_scope_key;};
 reset();conversation().bd_pending_question={key:'timeframe',wording:'When would you like it?',message_id:'m-1'};
 await expectServed({...same,message:QUESTION},'Pending question');
 reset();conversation().conversation_state=recordFacts({},[{concept:'purchase.budget',value:'£12,000',inputSeq:1}],{messageId:'m-1',channel:'text'}).state;
 await expectServed({...same,message:QUESTION},'Recorded facts');
 reset();conversation().voice_form={phase:'field',kind:'callback'};
 await expectGenerated({...same,message:QUESTION},'Open request form');
 reset();conversation().conversation_state=setWebPosition(readState({}),{version:1,route:'pricing',node:'n1',stack:[]});assert.equal(webPosition(conversation()).route,'pricing');
 await expectServed({...same,message:QUESTION},'Conversation Web route part-way through');
 reset();
 // A follow-up that refers to earlier messages depends on them.
 await expectGenerated({...same,message:'Do you install them in Surrey too?'},'Reference to earlier messages');
 // Handoff, booking and contact requests.
 await expectGenerated({message:'Can I speak to someone about garden offices?'},'Human request');
 await expectGenerated({message:'Can I book an appointment for a garden office?'},'Booking request');
 // A reply that carries contact details is answered but never stored.
 const contact=await fixture({render:()=>({method:'paraphrase',answer:'Yes, we install garden offices. Call 01234 567890 to arrange a survey.'})});
 await ask(contact,store,{message:'Do you survey gardens?'});
 assert.equal(await entryCount(store),1,'A reply with a telephone number is not stored');
 // A self-contained question later in a conversation with nothing built up uses the cache, but only answers
 // worked out with no earlier conversation are stored.
 reset();
 await ask(ctx,store,{...same,message:QUESTION});
 assert.equal(ctx.answerPrompts.length,generated,'A self-contained question later in a conversation can still use the cache');
 reset();
 await ask(ctx,store,{...same,message:'What sizes of garden office do you install?'});
 assert.equal(await entryCount(store),1,'An answer worked out with earlier conversation is not stored');
}));

test('a cached entry that has expired, belongs to other evidence or holds contact details is ignored',async()=>{
 const store=memoryAnswerStore(),evidence='e'.repeat(64),key=answerCacheKey('ws-a','voice','q','c',evidence),now=Date.parse('2026-12-01T12:00:00Z');
 assert.equal(await writeAnswer(store,'ws-a',key,entry({answer:'Email hello@example.invalid for prices.'}),{now}),false);
 assert.equal(await writeAnswer(store,'ws-a',key,entry(),{now}),true);
 assert.ok(await readAnswer(store,'ws-a',key,{evidence,now}));
 assert.equal(await readAnswer(store,'ws-a',key,{evidence:'f'.repeat(64),now}),null);
 assert.equal(await readAnswer(store,'ws-a',key,{evidence,now:now+8*24*60*60*1000}),null,'Entries expire');
 // The cap keeps the newest entries.
 for(let i=0;i<4;i++)await writeAnswer(store,'ws-a',answerCacheKey('ws-a','voice','q'+i,'c',evidence),entry(),{now:now+i,cap:3});
 assert.equal(await entryCount(store,'ws-a'),3);assert.ok(ANSWER_CACHE_CAP>=100);
});

test('knowledge, BD setup and Conversation Web changes clear the workspace cache',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'answer-cache-')),saved={storage:process.env.STORAGE_PATH,speech:process.env.SPEECH_CACHE};
 process.env.STORAGE_PATH=root;process.env.SPEECH_CACHE='off';
 try{
  const store=defaultAnswerStore(),evidence='e'.repeat(64),key=answerCacheKey('A','text','q','c',evidence);
  const seed=async(workspace:string)=>{await writeAnswer(store,workspace,key,entry());};
  await seed('A');await seed('B');
  invalidateAnswerCache('A');await answerCacheIdle();
  await assert.rejects(stat(path.join(root,'answer-cache','A')));
  assert.equal((await readdir(path.join(root,'answer-cache','B'))).length,1,'Other workspaces keep their answers');
  // BD setup and Conversation Web publication call schedulePrewarm, which clears the cache first.
  await seed('A');schedulePrewarm({},{id:'A'});await answerCacheIdle();
  await assert.rejects(stat(path.join(root,'answer-cache','A')));
  // A refresh after a newly cached answer keeps the cache.
  await seed('A');schedulePrewarm({},{id:'A'},{invalidate:false});await answerCacheIdle();
  assert.equal((await readdir(path.join(root,'answer-cache','A'))).length,1);
  // Approving, withdrawing, archiving, restoring and deleting knowledge clear it through manageKnowledgeSource.
  const {service}=memoryService({Workspace:[{id:'A',owner_email:'owner@example.invalid'}],KnowledgeSource:[{id:'a',workspace_id:'A',status:'ready',approved:true},{id:'b',workspace_id:'A',status:'ready',approved:false}]});
  const {default:handler}=await loadSource('server/functions/manageKnowledgeSource/entry.ts',{
   '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
   '../../shared/pilot.ts':{requestUser:async()=>({email:'owner@example.invalid',role:'user'})},
   '../../shared/access.ts':access,'../../shared/guardrails.ts':guards,'../../shared/daily-maintenance.ts':maintenance,'../../shared/website-workflow.ts':website});
  const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageKnowledgeSource',{method:'POST',body:JSON.stringify(body)}));await answerCacheIdle();return response.status;};
  for(const body of [{action:'withdraw',sourceId:'a'},{action:'approve',sourceId:'b'},{action:'archive',sourceId:'b'},{action:'restore',sourceId:'b'},{action:'deleteMany',workspaceId:'A',sourceIds:['b'],confirmed:true}]){
   await seed('A');
   assert.equal(await call(body),200,body.action);
   await assert.rejects(stat(path.join(root,'answer-cache','A')),body.action+' clears the cache');
  }
 }finally{
  for(const [name,value] of [['STORAGE_PATH',saved.storage],['SPEECH_CACHE',saved.speech]] as const){if(value===undefined)delete process.env[name];else process.env[name]=value;}
  await rm(root,{recursive:true,force:true});
 }
});

test('the retention purge removes the tenant cache with its records',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'answer-cache-'));
 try{
  const store=fileAnswerStore(()=>root),key=answerCacheKey('tenant-a','text','q','c','e'.repeat(64));
  await writeAnswer(store,'tenant-a',key,entry());await writeAnswer(store,'tenant-b',key,entry());
  const table=(rows:any[]=[])=>({filter:async()=>rows,list:async()=>rows,deleteMany:async()=>{},create:async()=>({}),update:async()=>({}),delete:async()=>({})});
  const archived={id:'tenant-a',customer_state:'archived',purge_after:new Date(0).toISOString()};
  const service={entities:{Workspace:{...table([archived]),get:async()=>archived},KnowledgeSource:table(),CustomerErasure:table(),Conversation:table()}};
  const report=await applyRetention({service,lock:async(_id:string,work:any)=>work(),tenantEntities:['Conversation'],eraseFiles:async()=>{},eraseAnswers:(id:string)=>purgeAnswerCache(id,store)});
  assert.equal(report.purged,1);
  await assert.rejects(stat(path.join(root,'tenant-a')),'The tenant folder is gone');
  assert.equal((await readdir(path.join(root,'tenant-b'))).length,1,'Other tenants keep their answers');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('the top 20 cached voice answers are pre-recorded, ranked by counts only',async()=>{
 const ws='ws-a',evidence=evidenceFingerprint([{id:'source-1',approved_at:'x'}],{id:'cfg',version:1});
 const visitor=(content:string)=>({workspace_id:ws,role:'visitor',content});
 const messages=[...Array(5).fill(visitor('What do you do?')),...Array(3).fill(visitor('Do you install garden offices?')),visitor('Call me on 07000 000000'),visitor('sam@example.invalid'),visitor('Is SW1A 1AA covered?'),visitor('Is SW1A 1AA covered?'),
  {workspace_id:'ws-b',role:'visitor',content:'Do you install garden offices?'},{workspace_id:ws,role:'agent',content:'What do you do?'}];
 const counts=questionCounts(ws,messages);
 assert.equal(counts.size,2,'Questions with digits or an @, other tenants and replies are not counted');
 assert.equal(counts.get(questionDigest(ws,normaliseQuestion('what do you do'))),5);
 assert.ok([...counts.keys()].every(key=>/^[a-f0-9]{64}$/.test(key)),'Only hashed keys and counts are held');
 const store=memoryAnswerStore(),write=(question:string,over:any)=>writeAnswer(store,ws,answerCacheKey(ws,over.channel||'voice',question,'c',over.evidence||evidence),entry({question:questionDigest(ws,normaliseQuestion(question)),evidence,...over}));
 await write('What do you do?',{answer:'We design and install **garden rooms** across Surrey.'});
 await write('Do you install garden offices?',{answer:'Yes, we install insulated garden offices.'});
 await write('Do you install garden offices?',{channel:'text',answer:'Text wording is not spoken.'});
 await write('What do you do?',{evidence:'f'.repeat(64),answer:'Stale wording from old evidence.'});
 const spoken=spokenAnswers(await listAnswers(store,ws),counts,{evidence});
 assert.deepEqual(spoken,['We design and install garden rooms across Surrey.','Yes, we install insulated garden offices.'],'Most asked first, spoken as the early release speaks it');
 assert.equal(spokenAnswers(await listAnswers(store,ws),counts,{evidence,limit:1}).length,1);
 // From recent conversations within retention.
 const now=Date.parse('2026-12-01T12:00:00Z'),old=new Date(now-40*24*60*60*1000).toISOString(),recent=new Date(now-60*1000).toISOString();
 const {service}=memoryService({Message:[...messages.map((m,i)=>({id:'m'+i,created_date:recent,...m})),...Array(9).fill(0).map((_,i)=>({id:'old'+i,created_date:old,...visitor('Do you install garden offices?')}))]});
 const fromService=await cachedAnswerSpeech(service,{id:ws},{sources:[{id:'source-1',approved_at:'x'}],published:{id:'cfg',version:1},store,now});
 assert.deepEqual(fromService,spoken,'Messages older than retention are not counted');
 const texts=approvedSpeech({id:ws},{answers:fromService});
 for(const text of ['We design and install garden rooms across Surrey.','Yes, we install insulated garden offices.'])assert.ok(texts.includes(text));
});

test('a cached voice answer refreshes recordings at most once per interval, and only with voice on',()=>{
 let runs=0;const run=()=>{runs++;};
 assert.equal(scheduleAnswerPrewarm({},{id:'voice-a',voice_enabled:false},{run}),'skipped');
 assert.equal(scheduleAnswerPrewarm({},{id:'voice-a',voice_enabled:true},{run,now:1_000}),'now');
 assert.equal(scheduleAnswerPrewarm({},{id:'voice-a',voice_enabled:true},{run,now:2_000}),'later');
 assert.equal(scheduleAnswerPrewarm({},{id:'voice-a',voice_enabled:true},{run,now:3_000}),'pending');
 assert.equal(runs,1);
 assert.equal(scheduleAnswerPrewarm({},{id:'voice-a',voice_enabled:true},{run,now:1_000+10*60*1000}),'now','The folded run is replaced once the interval has passed');
 assert.equal(runs,2);
});

test('the API process turns the cache on; tests and tools run without it unless configured',()=>{
 assert.deepEqual(answerCacheOptions(),{});
 const store=memoryAnswerStore(),onCached=()=>{};
 configureAnswerCache({store,onCached});
 try{
  assert.deepEqual(answerCacheOptions(),{answerCache:store,onAnswerCached:onCached});
  const saved=process.env.ANSWER_CACHE;process.env.ANSWER_CACHE='off';
  try{assert.deepEqual(answerCacheOptions(),{},'ANSWER_CACHE=off turns it off');}finally{if(saved===undefined)delete process.env.ANSWER_CACHE;else process.env.ANSWER_CACHE=saved;}
 }finally{configureAnswerCache(null);}
});

test('a grounded answer is released to the voice layer before the scope update, Conversation Web step and storage',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture(),events:string[]=[];
 const lock=async(key:string,work:any)=>{events.push('lock:'+key.split(':')[0]);return work();};
 const onAnswerReady=(early:any)=>events.push('released:'+early.text);
 const response=await ctx.post(ctx.chat,{message:QUESTION},{lock,onAnswerReady});
 assert.equal(response.status,200);
 assert.equal(events[0],'released:Yes, we design and install insulated garden offices.','Released before any conversation write after admission');
 assert.ok(events.slice(1).includes('lock:conversation'),'The scope update and the commit still run');
 // Replies that are not grounded answers are never released early.
 events.length=0;
 await ctx.post(ctx.chat,{message:'Can I speak to someone about garden offices?'},{lock,onAnswerReady});
 assert.ok(!events.some(event=>event.startsWith('released:')));
}));
