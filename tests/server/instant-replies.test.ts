// Instant replies page: the business sees the common questions answered straight away and controls each one.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {configureAnswerCache,memoryAnswerStore,writeAnswer,questionDigest,normaliseQuestion,readEvidence,answerCacheKey} from '../../server/shared/answer-cache.ts';
import {businessReply,removedQuestion,unsupportedFigures,setInstantReply,instantReplies} from '../../server/shared/instant-replies.ts';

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
 assert.equal(businessReply(workspace,'how much does it cost',{approvedText:'Gowns are priced individually.'}),null,'a figure withdrawn from knowledge stops the reply being used');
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

async function harness(workspace:any=WORKSPACE){
 const {service,tables}=memoryService({Workspace:[structuredClone(workspace),{id:'B',owner_email:'b@example.invalid',embed_key:'public-key-B'}],...structuredClone(KNOWLEDGE),BDConfigVersion:[],Message:[]});
 const store=memoryAnswerStore();configureAnswerCache({store});
 const warmed:any[]=[];let user:any={email:'owner@example.invalid',role:'user'};
 const {default:handler}=await loadSource('server/functions/manageInstantReplies/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/speech-prewarm.ts':{scheduleAnswerWarm:(_service:any,ws:any)=>warmed.push(ws.id)},
 });
 const call=async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageInstantReplies',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:res.status,data:await res.json()};};
 const keep=async(question:string,answer:string,{channel='text' as 'text'|'voice',stale=false}={})=>{
  const evidence=stale?'0'.repeat(64):(await readEvidence(service,'A')).fingerprint,normalised=normaliseQuestion(question);
  await writeAnswer(store,'A',answerCacheKey('A',channel,normalised,'context-'+channel,evidence),{question:questionDigest('A',normalised),channel,evidence,answer,reply_mode:'answer',domain:'related',sources:['s1'],knowledge_used:[],handoff_source_id:'',handoff_scope_key:'',next_question:''});
 };
 return {tables,call,keep,warmed,setUser:(next:any)=>{user=next;}};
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

 r=await call({action:'edit',question:'How much does it cost?',answer:'Our gowns start at £1,200.'});
 assert.equal(r.status,400);assert.match(r.data.error,/£1200.*not in your approved knowledge/);
 r=await call({action:'edit',question:'How much does it cost?',answer:'Our gowns start at £999.'});
 assert.equal(r.status,400,'another business’s knowledge never counts as evidence');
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
