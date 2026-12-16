// Instant replies page: the business sees the common questions answered straight away and controls each one.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {configureAnswerCache,memoryAnswerStore,writeAnswer,questionDigest,normaliseQuestion,readEvidence,answerCacheKey} from '../../server/shared/answer-cache.ts';
import {businessReply,removedQuestion,unsupportedFigures,setInstantReply,instantReplies,renameConflict,ownerWritten} from '../../server/shared/instant-replies.ts';
import {answerCacheIdle,listAnswers} from '../../server/shared/answer-cache.ts';
import {matchInstantReply,flowEntryFor,liveApprovedTracker,voiceInstantReply,clearAnswerFirstCache} from '../../server/shared/answer-first.ts';
import {usageHits} from '../../server/shared/usage-hits.ts';

test('the chat helpers return the business reply and removed questions by normalised wording',()=>{
 const workspace={instant_replies:[
  {question:'How much does it cost?',answer:'Gowns start at £1,450.',status:'edited',updated_at:'t',updated_by:'owner'},
  {question:'Where are you based?',answer:'',status:'removed',updated_at:'t',updated_by:'owner'},
  {question:'What do you do?',answer:'We sell bridal gowns.',status:'confirmed',updated_at:'t',updated_by:'owner'},
  {question:'Broken',status:'unknown'},
 ]};
 assert.equal(businessReply(workspace,normaliseQuestion('how much does it COST')),'Gowns start at £1,450.');
 assert.equal(businessReply(workspace,'what do you do'),null,'a confirmed reply keeps the normal kept answer');
 assert.equal(businessReply(workspace,'how much does it cost',{approvedText:'Gowns start at £1450.'}),'Gowns start at £1,450.');
 // Changed for 6.1.1 (product owner decision 16/12/2026, so the old expectation is wrong): the business wrote this
 // reply, so it counts as approved and is used as written although £1,450 has left approved knowledge.
 assert.equal(businessReply(workspace,'how much does it cost',{approvedText:'Gowns are priced individually.'}),'Gowns start at £1,450.','an owner-written reply is used as written');
 assert.equal(removedQuestion(workspace,'where are you based'),true);
 assert.equal(removedQuestion(workspace,'how much does it cost'),false);
 assert.equal(removedQuestion({},'where are you based'),false);
 assert.equal(instantReplies(workspace).length,3,'malformed entries are ignored');
 assert.deepEqual(unsupportedFigures('From £1,450 to £2,000, 20% deposit.','Prices from £1450. A 20% deposit applies.'),['£2000']);
 const next=setInstantReply(workspace,'how much does it cost?',{status:null,actor:'owner',now:'t2'});
 assert.equal(next.length,2,'clearing a decision makes the question automatic again');
});

const WORKSPACE={id:'A',owner_email:'owner@example.invalid',embed_key:'public-key-A',status:'active',allowed_origins:['https://bridal.example']};
const KNOWLEDGE={KnowledgeSource:[{id:'s1',workspace_id:'A',title:'Price list',status:'ready',approved:true,approved_at:'2026-11-01'},{id:'s2',workspace_id:'B',title:'Other',status:'ready',approved:true}],
 KnowledgeChunk:[{id:'c1',workspace_id:'A',source_id:'s1',position:0,content:'Gowns start at £1,450.\nDo you offer alterations?'},{id:'c2',workspace_id:'B',source_id:'s2',position:0,content:'Prices from £999.'}]};

async function harness(workspace:any=WORKSPACE,extra:any={}){
 const {service,tables}=memoryService({Workspace:[structuredClone(workspace),{id:'B',owner_email:'b@example.invalid',embed_key:'public-key-B'}],...structuredClone(KNOWLEDGE),BDConfigVersion:[],Message:[],...structuredClone(extra)});
 const store=memoryAnswerStore();configureAnswerCache({store});
 const warmed:any[]=[],recorded:any[]=[];let user:any={email:'owner@example.invalid',role:'user'};
 const {default:handler}=await loadSource('server/functions/manageInstantReplies/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/speech-prewarm.ts':{scheduleAnswerWarm:(_service:any,ws:any)=>warmed.push(ws.id),schedulePrewarm:(_service:any,ws:any,options:any)=>recorded.push({id:ws.id,invalidate:options?.invalidate})},
 });
 const call=async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageInstantReplies',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:res.status,data:await res.json()};};
 const keep=async(question:string,answer:string,{channel='text' as 'text'|'voice',stale=false}={})=>{
  const evidence=stale?'0'.repeat(64):(await readEvidence(service,'A')).fingerprint,normalised=normaliseQuestion(question);
  await writeAnswer(store,'A',answerCacheKey('A',channel,normalised,'context-'+channel,evidence),{question:questionDigest('A',normalised),channel,evidence,answer,reply_mode:'answer',domain:'related',sources:['s1'],knowledge_used:[],handoff_source_id:'',handoff_scope_key:'',next_question:''});
 };
 return {tables,call,keep,warmed,recorded,store,service,setUser:(next:any)=>{user=next;}};
}

test('the list shows the pre-answer questions with the kept text answer for each',async(t)=>{
 t.after(()=>configureAnswerCache(null));
 const {call,keep}=await harness();
 await keep('What are your opening hours?','We are open Tuesday to Saturday.');
 await keep('How much does it cost?','A spoken version.',{channel:'voice'});
 await keep('Where are you based?','An answer kept before knowledge changed.',{stale:true});
 const r=await call({action:'list'});
 assert.equal(r.status,200);assert.equal(r.data.live,true);
 const by=(q:string)=>r.data.items.find((item:any)=>item.question===q);
 assert.ok(by('Do you offer alterations?'),'question lines in approved knowledge are listed');
 assert.equal(by('What are your opening hours?').kept_answer,'We are open Tuesday to Saturday.');
 assert.equal(by('What are your opening hours?').status,'automatic');
 assert.equal(by('How much does it cost?').kept,false,'only the text channel answer is shown');
 assert.equal(by('Where are you based?').kept,false,'an answer from older evidence is not shown as current');
});

test('confirm, edit with the evidence rule, remove and restore are stored on the workspace',async(t)=>{
 t.after(()=>configureAnswerCache(null));
 const {tables,call,keep}=await harness();
 await keep('What are your opening hours?','We are open Tuesday to Saturday.');
 let r=await call({action:'confirm',question:'what are your opening hours'});
 assert.equal(r.status,200);
 let saved=tables.Workspace[0].instant_replies;
 assert.deepEqual({question:saved[0].question,answer:saved[0].answer,status:saved[0].status,updated_by:saved[0].updated_by},{question:'What are your opening hours?',answer:'We are open Tuesday to Saturday.',status:'confirmed',updated_by:'owner@example.invalid'});
 assert.equal((await call({action:'confirm',question:'How do I book an appointment?'})).status,400,'nothing to confirm without a kept answer');

 // Changed for 6.1.1 (product owner decision 16/12/2026): the business's own wording counts as approved, so a figure not
 // in approved knowledge no longer stops the save (it was refused with 400 before).
 r=await call({action:'edit',question:'How much does it cost?',answer:'Our gowns start at £1,200.'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.deepEqual(r.data.items.find((i:any)=>i.question==='How much does it cost?').needs_check,[],'an owner-written reply is not flagged');
 r=await call({action:'edit',question:'How much does it cost?',answer:'Our gowns start at £1,450, and we will happily talk you through the options.'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.equal(r.data.items.find((i:any)=>i.question==='How much does it cost?').business_answer,'Our gowns start at £1,450, and we will happily talk you through the options.');
 saved=tables.Workspace[0].instant_replies;
 assert.equal(businessReply(tables.Workspace[0],normaliseQuestion('How much does it cost')),'Our gowns start at £1,450, and we will happily talk you through the options.');

 r=await call({action:'remove',question:'Where are you based?'});
 assert.equal(r.status,200);assert.equal(removedQuestion(tables.Workspace[0],'where are you based'),true);
 r=await call({action:'restore',question:'Where are you based?'});
 assert.equal(r.status,200);assert.equal(removedQuestion(tables.Workspace[0],'where are you based'),false);
 assert.equal((await call({action:'edit',question:'Tell me a secret?',answer:'No.'})).status,404,'only listed questions can be changed');
 assert.equal(tables.Workspace[1].instant_replies,undefined,'another workspace is never changed');
});

test('refresh asks the server to pre-answer again only for a live assistant, and access is checked',async(t)=>{
 t.after(()=>configureAnswerCache(null));
 const {call,warmed,setUser}=await harness();
 let r=await call({action:'refresh'});
 assert.equal(r.status,200);assert.deepEqual(warmed,['A']);
 const offline=await harness({...WORKSPACE,allowed_origins:[]});
 r=await offline.call({action:'refresh'});
 assert.equal(r.status,400);assert.match(r.data.error,/live on your website/);assert.deepEqual(offline.warmed,[]);
 assert.equal((await offline.call({action:'list'})).data.live,false);
 setUser({email:'intruder@example.invalid',role:'user'});
 assert.equal((await call({action:'list'})).status,403);
 assert.equal((await call({action:'list',workspaceId:'B'})).status,403);
 setUser(null);
 assert.equal((await call({action:'list'})).status,401);
});

test('the background pre-answer run skips questions the business removed',async()=>{
 // scheduleAnswerWarm runs the real chat handler, so its filter is checked in the source rather than by running it.
 const {readFile}=await import('node:fs/promises');
 const source=await readFile('server/shared/speech-prewarm.ts','utf8');
 // RC2.1: the collected list is first handed to the instant matcher (which skips removed questions itself), then filtered.
 assert.match(source,/const all=await warm\.collectWarmQuestions\(service,fresh\);[\s\S]*?const questions=all\.filter\(question=>!removedQuestion\(fresh,question\)\)/);
});

// 6.1.1 (product owner, 16/12/2026): "When editing an instant reply, it's not providing the option to update the rest of
// the fields that are required to deliver that instant reply." Edit now changes the question, the answer and the other
// ways visitors ask it, like Add instant reply.
const ALTERATIONS={question:'Do you offer alterations?',answer:'Yes, our seamstress alters every gown in house.',status:'edited',source:'manual',proposal_id:'p-alter',
 aliases:['Can you alter my dress?'],updated_at:'2026-12-10T09:00:00.000Z',updated_by:'owner@example.invalid'};
const PARKING={question:'Where can I park?',answer:'There is street parking outside.',status:'confirmed',aliases:['Is there parking nearby?'],evidence:[{source_id:'s1'}],fingerprint:'f1',
 updated_at:'2026-12-10T09:00:00.000Z',updated_by:'owner@example.invalid'};

test('Edit changes the question, answer and other wordings of the same reply, live at once in typed chat and voice',async(t)=>{
 t.after(()=>{configureAnswerCache(null);clearAnswerFirstCache();});
 const {tables,call,keep,recorded,store,service}=await harness({...WORKSPACE,instant_replies:[structuredClone(ALTERATIONS),structuredClone(PARKING)],instant_reply_version:4});
 // Answers kept under the old wording (typed and spoken), and one under another question that must survive.
 await keep('Do you offer alterations?','An answer kept for the old wording.');
 await keep('Do you offer alterations?','A spoken answer kept for the old wording.',{channel:'voice'});
 await keep('Can you alter my dress?','An answer kept for a wording taken out.');
 await keep('What are your opening hours?','We are open Tuesday to Saturday.');
 const before=tables.Workspace[0];
 const tracker=await liveApprovedTracker(service,before);
 assert.ok(voiceInstantReply({workspace:tracker.workspace(),approved:tracker.approved(),message:'Do you offer alterations?'}),'voice answers the old wording before the edit');

 let r=await call({action:'list'});
 const shown=r.data.items.find((i:any)=>i.question==='Do you offer alterations?');
 assert.deepEqual(shown.aliases,['Can you alter my dress?'],'the page is given the other wordings to fill in Edit');
 r=await call({action:'edit',question:'Do you offer alterations?',newQuestion:'  Do you alter   wedding dresses? ',answer:ALTERATIONS.answer,aliases:['Can you take my dress in?','Do you alter wedding dresses?',''],expectedUpdatedAt:shown.updated_at});
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.equal(r.data.question,'Do you alter wedding dresses?','the response names the new question');
 const rows=tables.Workspace[0].instant_replies;
 assert.equal(rows.length,2,'no duplicate is left under the old question');
 const reply=rows.find((row:any)=>row.question==='Do you alter wedding dresses?');
 assert.deepEqual({status:reply.status,source:reply.source,proposal_id:reply.proposal_id,aliases:reply.aliases,previous:reply.previous_questions,answer:reply.answer},
  {status:'edited',source:'manual',proposal_id:'p-alter',aliases:['Can you take my dress in?'],previous:['Do you offer alterations?'],answer:ALTERATIONS.answer},
  'the same reply keeps its status, history and source; the question itself is not stored again as another wording');
 assert.ok(!rows.some((row:any)=>normaliseQuestion(row.question)===normaliseQuestion('Do you offer alterations?')));
 assert.equal(tables.Workspace[0].instant_reply_version,5,'the saved replies carry a new version');
 // The list shows the reply once, under its new question, although the old wording is still a question line in knowledge.
 assert.ok(r.data.items.some((i:any)=>i.question==='Do you alter wedding dresses?'));
 assert.ok(!r.data.items.some((i:any)=>i.question==='Do you offer alterations?'),'the old wording is not listed again as an automatic reply');

 // Typed chat: matching reads the saved replies on the next turn.
 const after=tables.Workspace[0];
 assert.equal(matchInstantReply(after,'Do you alter wedding dresses?')?.reply.question,'Do you alter wedding dresses?');
 assert.equal(matchInstantReply(after,'Can you take my dress in?')?.reply.question,'Do you alter wedding dresses?','a new other wording matches at once');
 assert.equal(matchInstantReply(after,'Do you offer alterations?'),null,'the old question no longer brings up the reply');
 assert.equal(matchInstantReply(after,'Can you alter my dress?'),null,'a wording taken out no longer matches');
 // Voice: the call's approved answers follow the saved replies at the next check, and the new wording is answered.
 assert.equal(await tracker.refresh(after),true,'a live call sees the edit');
 assert.equal(voiceInstantReply({workspace:tracker.workspace(),approved:tracker.approved(),message:'Do you alter wedding dresses?'})?.answer,ALTERATIONS.answer);
 assert.equal(voiceInstantReply({workspace:tracker.workspace(),approved:tracker.approved(),message:'Do you offer alterations?'}),null);

 // Kept answers (and so spoken pre-recordings made from them) under wordings the reply gave up are removed; others stay.
 await answerCacheIdle();
 const kept=await listAnswers(store,'A');
 assert.deepEqual(kept.map((entry:any)=>entry.answer),['We are open Tuesday to Saturday.']);
 assert.deepEqual(recorded,[{id:'A',invalidate:false}],'recordings are refreshed without clearing every kept answer');
});

test('Edit refuses a question or wording another reply has, and a colleague\u2019s change, with nothing saved',async(t)=>{
 t.after(()=>configureAnswerCache(null));
 const {tables,call}=await harness({...WORKSPACE,instant_replies:[structuredClone(ALTERATIONS),structuredClone(PARKING),{question:'Do you sell veils?',answer:'',status:'removed',updated_at:'t',updated_by:'owner'}]});
 const saved=JSON.stringify(tables.Workspace[0].instant_replies);
 const edit=(extra:any)=>call({action:'edit',question:'Where can I park?',answer:PARKING.answer,expectedUpdatedAt:PARKING.updated_at,...extra});
 let r=await edit({newQuestion:'do you OFFER alterations'});
 assert.equal(r.status,409);assert.match(r.data.error,/already have an instant reply for "Do you offer alterations\?"\. Edit that reply instead/);
 r=await edit({newQuestion:'Can you alter my dress?'});
 assert.equal(r.status,409,'another reply\u2019s other wording is taken too');assert.match(r.data.error,/Do you offer alterations\?/);
 r=await edit({newQuestion:'Do you sell veils?'});
 assert.equal(r.status,409);assert.match(r.data.error,/a disabled instant reply for "Do you sell veils\?"/);
 r=await edit({newQuestion:'Where do I park?',aliases:['Can you alter my dress?']});
 assert.equal(r.status,409);assert.match(r.data.error,/"Can you alter my dress\?" is already used by your instant reply for "Do you offer alterations\?"/);
 r=await edit({newQuestion:'What are your opening hours?'});
 assert.equal(r.status,409,'a question the assistant has prepared a reply for is another reply');assert.match(r.data.error,/"What are your opening hours\?"/);
 r=await edit({newQuestion:'Hi'});
 assert.equal(r.status,400);assert.match(r.data.error,/Write the question visitors ask/);
 r=await edit({newQuestion:'Where do I park?',expectedUpdatedAt:'2026-01-01T00:00:00.000Z'});
 assert.equal(r.status,409);assert.match(r.data.error,/Someone else changed this reply/);
 assert.equal(JSON.stringify(tables.Workspace[0].instant_replies),saved,'nothing was saved by a refused edit');
 // Changing only the wording of a reviewed reply keeps it reviewed, with its evidence; capitalisation alone is no rename.
 r=await edit({newQuestion:'Where do I park?',aliases:['Is there parking nearby?','Where is the car park?']});
 assert.equal(r.status,200,JSON.stringify(r.data));
 let row=tables.Workspace[0].instant_replies.find((x:any)=>x.question==='Where do I park?');
 assert.deepEqual({status:row.status,evidence:row.evidence,fingerprint:row.fingerprint,aliases:row.aliases,previous:row.previous_questions},
  {status:'confirmed',evidence:[{source_id:'s1'}],fingerprint:'f1',aliases:['Is there parking nearby?','Where is the car park?'],previous:['Where can I park?']});
 // A new answer is the business's own wording; a page that sends no wordings keeps the reply's other wordings.
 r=await call({action:'edit',question:'Where do I park?',answer:'There is street parking outside the shop.',expectedUpdatedAt:row.updated_at});
 assert.equal(r.status,200,JSON.stringify(r.data));
 row=tables.Workspace[0].instant_replies.find((x:any)=>x.question==='Where do I park?');
 assert.deepEqual({status:row.status,evidence:row.evidence,aliases:row.aliases,previous:row.previous_questions},
  {status:'edited',evidence:undefined,aliases:['Is there parking nearby?','Where is the car park?'],previous:['Where can I park?']});
 assert.equal(tables.Workspace[0].instant_replies.length,3,'still one row per reply');
});

test('a renamed reply keeps its flow step and its use counts from before the change',async()=>{
 const reply={question:'Do you alter wedding dresses?',answer:'Yes.',status:'edited',previous_questions:['Do you offer alterations?']};
 const graph={nodes:[{id:'n1',aliases:['Do you offer alterations?']}],routes:[{id:'r1',entry:'n1'}]};
 assert.deepEqual(flowEntryFor(graph,reply),{route:'r1',node:'n1'},'the step the old wording led into is kept');
 assert.equal(flowEntryFor(graph,{...reply,previous_questions:[]}),null);
 // setInstantReply keeps the history when another writer (Mark as reviewed, Disable) changes the reply later.
 const next=setInstantReply({instant_replies:[reply]},'Do you alter wedding dresses?',{status:'removed',answer:'',actor:'owner',now:'t'});
 assert.deepEqual(next[0].previous_questions,['Do you offer alterations?']);
 assert.equal(renameConflict({instant_replies:[reply]},'Do you alter wedding dresses?','Do you offer alterations?'),'','a reply may take back its own earlier wording');
 const back=setInstantReply({instant_replies:[reply]},'Do you offer alterations?',{status:'edited',answer:'Yes.',actor:'owner',now:'t',renameFrom:'Do you alter wedding dresses?'});
 assert.deepEqual(back.map((row:any)=>[row.question,row.previous_questions]),[['Do you offer alterations?',['Do you alter wedding dresses?']]]);
 // Use counts recorded under the old question are counted for the reply under its new one.
 const {instantReplyDigest}=await import('../../server/shared/usage-hits.ts');
 const {service}=memoryService({Message:[
  {id:'m1',workspace_id:'A',conversation_id:'c1',role:'visitor',content:'Do you offer alterations?',created_date:'2026-12-05T10:00:00.000Z'},
  {id:'m2',workspace_id:'A',conversation_id:'c1',role:'agent',content:'Yes.',created_date:'2026-12-05T10:00:01.000Z',turn_trace:{engine:'instant',instant_reply:instantReplyDigest('A','Do you offer alterations?')}},
 ],Conversation:[{id:'c1',workspace_id:'A'}],KnowledgeSource:[],BDConfigVersion:[]});
 const result=await usageHits(service,{id:'A',instant_replies:[reply]},'2026-12');
 assert.equal(result.hits.instant.get('do you alter wedding dresses?'),1);
});

// 6.1.1 (product owner decision 16/12/2026): a reply the business wrote counts as approved, as for Conversation Web, and is
// used as written in typed chat and voice; a reply the assistant drafted still needs knowledge behind every figure.
test('an owner-written reply with a price not in knowledge is used as written; a drafted one is still skipped',async(t)=>{
 t.after(()=>{configureAnswerCache(null);clearAnswerFirstCache();});
 const owner={question:'How much is a veil?',answer:'Veils are £95.',status:'edited',source:'manual',updated_at:'t',updated_by:'owner'};
 const imported={question:'Is delivery free?',answer:'Delivery is free of charge.',status:'edited',source:'import',updated_at:'t',updated_by:'owner'};
 const drafted={question:'How much is a tiara?',answer:'Tiaras are £60.',status:'confirmed',updated_at:'t',updated_by:'owner'};
 const {tables,call,service}=await harness({...WORKSPACE,instant_replies:[owner,imported,drafted]});
 const ws=tables.Workspace[0];
 const {instantAnswer}=await import('../../server/shared/answer-first.ts');
 // Typed chat.
 const typed=await instantAnswer(service,ws,{},'How much is a veil?');
 assert.equal(typed?.answer,'Veils are £95.');assert.equal(typed?.owner_written,true,'the turn records the reply as owner-written');
 assert.equal((await instantAnswer(service,ws,{},'Is delivery free?'))?.answer,'Delivery is free of charge.','an imported reply with a claim word is used as written');
 assert.deepEqual(await instantAnswer(service,ws,{},'How much is a tiara?'),{skipped:'evidence_changed'},'a drafted reply with a price not in knowledge is skipped');
 // Voice: the call is given the owner-written replies and answers with them; the drafted one is left out.
 const tracker=await liveApprovedTracker(service,ws);
 assert.deepEqual(tracker.approved().map((a:any)=>a.question).sort(),['How much is a veil?','Is delivery free?']);
 assert.equal(voiceInstantReply({workspace:ws,approved:tracker.approved(),message:'How much is a veil?'})?.answer,'Veils are £95.');
 assert.deepEqual(voiceInstantReply({workspace:ws,approved:tracker.approved(),message:'How much is a tiara?'}),{skipped:'evidence_changed'});
 // Recordings: owner-written replies are pre-recorded, the unsupported drafted one is not.
 const {approvedSpeech}=await import('../../server/shared/speech-cache.ts');
 const texts=approvedSpeech(ws,{chunks:[{content:'Gowns start at £1,450.'}]});
 assert.ok(texts.includes('Veils are £95.')&&!texts.includes('Tiaras are £60.'));
 // The console: only the drafted reply is flagged; Add saves the owner's wording and says it is used as written.
 let r=await call({action:'list'});
 const by=(q:string)=>r.data.items.find((i:any)=>i.question===q);
 assert.deepEqual(by('How much is a veil?').needs_check,[]);assert.deepEqual(by('How much is a tiara?').needs_check,['£60']);
 r=await call({action:'add',question:'How much is a belt?',answer:'Belts are £40.'});
 assert.equal(r.status,200,JSON.stringify(r.data));assert.match(r.data.message,/£40.*used as written, because you wrote it/);
 assert.equal(tables.Workspace[0].instant_replies[0].question,'How much is a belt?');
});

// v0.91 (release audit of v0.90): a suggestion's drafted answer saved unchanged through Create instant reply is the
// assistant's draft, not the business's own wording, so the knowledge rule still applies to it.
test('Create instant reply from a suggestion: an unchanged draft still needs knowledge; the owner\u2019s own wording is used',async(t)=>{
 t.after(()=>{configureAnswerCache(null);clearAnswerFirstCache();});
 const proposal=(id:string,answer:string,origin='')=>({id,workspace_id:'A',type:'quick_reply',status:'ready',title:'Alterations',canonical_intent:'How much are alterations?',proposed_answer:answer,answer_origin:origin,
  knowledge_refs:[{source_id:'s1',quote:'Gowns start at £1,450.'}],revision:1});
 const {tables,call,service}=await harness(WORKSPACE,{ConversationProposal:[proposal('p1','Alterations are £150.'),proposal('p2','Gowns start at £1,450.'),proposal('p3','Hems are £40.','business')]});
 const {instantAnswer}=await import('../../server/shared/answer-first.ts');
 // Unchanged (case, spacing and closing punctuation aside) with a price not in approved knowledge: refused, as in 6.1.
 let r=await call({action:'add',question:'How much are alterations?',answer:'alterations are   £150',proposalId:'p1'});
 assert.equal(r.status,400);assert.match(r.data.error,/£150.*not in your approved knowledge/);
 assert.equal(instantReplies(tables.Workspace[0]).length,0,'nothing is saved');
 assert.equal(await instantAnswer(service,tables.Workspace[0],{},'How much are alterations?'),null,'and nothing is used');
 // Edited by the owner: their own wording, used as written.
 r=await call({action:'add',question:'How much are alterations?',answer:'Alterations start at £150 for a simple hem.',proposalId:'p1'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 let row=instantReplies(tables.Workspace[0])[0];
 assert.deepEqual({status:row.status,source:row.source,proposal:row.proposal_id},{status:'edited',source:'manual',proposal:'p1'});
 assert.equal((await instantAnswer(service,tables.Workspace[0],{},'How much are alterations?'))?.answer,'Alterations start at £150 for a simple hem.');
 // Unchanged and backed by knowledge: saved as a reviewed draft with its knowledge, still checked at answer time.
 r=await call({action:'add',question:'How much is a gown?',answer:'Gowns start at £1,450',proposalId:'p2'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 row=instantReplies(tables.Workspace[0]).find((x:any)=>x.question==='How much is a gown?')!;
 assert.deepEqual({status:row.status,source:row.source,evidence:row.evidence?.[0]?.source_id,fingerprint:!!row.fingerprint},{status:'confirmed',source:'suggestion',evidence:'s1',fingerprint:true});
 const withdrawn={...tables.Workspace[0]};
 tables.KnowledgeChunk[0].content='Gowns are priced individually.';clearAnswerFirstCache();
 assert.deepEqual(await instantAnswer(service,withdrawn,{},'How much is a gown?'),{skipped:'evidence_changed'},'a draft whose price leaves knowledge is not used');
 // An answer the business supplied itself (Supply answer) is its own wording even when saved unchanged.
 r=await call({action:'add',question:'How much is a hem?',answer:'Hems are £40.',proposalId:'p3'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 row=instantReplies(tables.Workspace[0]).find((x:any)=>x.question==='How much is a hem?')!;
 assert.equal(row.status,'edited');assert.equal(row.source,'manual');
});

test('Edit: a stray full stop or capital does not make a drafted reply the owner\u2019s own wording',async(t)=>{
 t.after(()=>{configureAnswerCache(null);clearAnswerFirstCache();});
 const drafted={question:'How much is a tiara?',answer:'Tiaras are £60.',status:'confirmed',source:'suggestion',proposal_id:'p7',evidence:[{source_id:'s1'}],fingerprint:'f',updated_at:'2026-12-10T09:00:00.000Z',updated_by:'owner'};
 const {tables,call,keep}=await harness({...WORKSPACE,instant_replies:[drafted]});
 let r=await call({action:'edit',question:'How much is a tiara?',newQuestion:'What does a tiara cost?',answer:'tiaras are £60',expectedUpdatedAt:drafted.updated_at});
 assert.equal(r.status,200,JSON.stringify(r.data));
 let row=instantReplies(tables.Workspace[0])[0];
 assert.deepEqual({status:row.status,source:row.source,evidence:row.evidence},{status:'confirmed',source:'suggestion',evidence:[{source_id:'s1'}]});
 assert.equal(ownerWritten(row),false);
 r=await call({action:'edit',question:'What does a tiara cost?',answer:'Our tiaras are £60 each.',expectedUpdatedAt:row.updated_at});
 assert.equal(r.status,200);row=instantReplies(tables.Workspace[0])[0];
 assert.deepEqual({status:row.status,source:row.source,owner:ownerWritten(row)},{status:'edited',source:'manual',owner:true},'a real rewrite is the owner\u2019s wording');
 // Saving the assistant's prepared answer unchanged on an automatic row is reviewing it, not writing it.
 await keep('What are your opening hours?','We are open Tuesday to Saturday.');
 r=await call({action:'edit',question:'What are your opening hours?',answer:'We are open Tuesday to Saturday',expectedUpdatedAt:''});
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.equal(instantReplies(tables.Workspace[0]).find((x:any)=>x.question==='What are your opening hours?')?.status,'confirmed');
});

// Restored from the v0.90 change (release audit): another business's knowledge never backs a figure in a drafted reply.
test('a drafted reply is never backed by another business\u2019s knowledge at answer time',async(t)=>{
 t.after(()=>{configureAnswerCache(null);clearAnswerFirstCache();});
 const drafted={question:'How much is a gown?',answer:'Prices from £999.',status:'confirmed',updated_at:'t',updated_by:'owner'};
 const {tables,service}=await harness({...WORKSPACE,instant_replies:[drafted]});
 const {instantAnswer}=await import('../../server/shared/answer-first.ts');
 assert.ok(tables.KnowledgeChunk.some((c:any)=>c.workspace_id==='B'&&c.content.includes('£999')),'workspace B states the figure');
 assert.deepEqual(await instantAnswer(service,tables.Workspace[0],{},'How much is a gown?'),{skipped:'evidence_changed'});
 assert.equal(businessReply({instant_replies:[{...drafted,status:'edited',source:'suggestion'}]},'how much is a gown',{approvedText:'Gowns start at £1,450.'}),null);
});

// Engage 6.1.1: the workspace's optional closing message, set on the Instant replies page and stored on this workspace.
test('the closing message is saved on this workspace only, within its limits, and blank switches it off',async(t)=>{
 t.after(()=>configureAnswerCache(null));
 const {tables,call}=await harness();
 const PAUL='It has been great talking to you. We are really excited to help you with your wedding, and we look forward to meeting you in person.';
 const empty=await call({action:'closing_get'});
 assert.equal(empty.status,200);assert.equal(empty.data.closing.text,'');assert.equal(empty.data.limit,400);
 const saved=await call({action:'closing_save',text:'  '+PAUL+'  '});
 assert.equal(saved.status,200);assert.equal(saved.data.closing.text,PAUL,'trimmed and kept word for word');
 const a=tables.Workspace.find((w:any)=>w.id==='A'),b=tables.Workspace.find((w:any)=>w.id==='B');
 assert.equal(a.closing_message.text,PAUL);assert.equal(a.closing_message.updated_by,'owner@example.invalid');
 assert.equal(b.closing_message,undefined,'another workspace is untouched');
 assert.equal((await call({action:'closing_get'})).data.closing.text,PAUL);
 const long=await call({action:'closing_save',text:'x'.repeat(401)});
 assert.equal(long.status,400);assert.match(long.data.error,/400 characters or fewer/);
 assert.equal((await call({action:'closing_save',text:'x'.repeat(400)})).status,200,'exactly the limit is allowed');
 const link=await call({action:'closing_save',text:'See you at https://example.invalid'});
 assert.equal(link.status,400);assert.match(link.data.error,/web address/);
 assert.equal((await call({action:'closing_save',text:{bad:true}})).status,400,'only text is accepted');
 assert.equal(tables.Workspace.find((w:any)=>w.id==='A').closing_message.text,'x'.repeat(400),'a refused save changes nothing');
 const off=await call({action:'closing_save',text:''});
 assert.equal(off.status,200);assert.equal(off.data.closing.text,'');assert.match(off.data.message,/switched off/);
});
