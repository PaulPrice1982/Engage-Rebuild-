// Recommendation 8: returning-visitor memory, only with explicit consent. Runs the shipped chat handler and the
// forget endpoint against the in-memory store. Synthetic tenant data only; see helpers/chat-fixture.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as guardrails from '../../server/shared/guardrails.ts';
import {readState,recordFacts,emptyState} from '../../server/shared/conversation-state.ts';
import {memoryDigest,memoryFacts,findMemorySource,welcomeBack,FORGET_CONFIRMED,FORGET_NOTHING,MEMORY_CONCEPTS} from '../../server/shared/visitor-memory.ts';
import {voiceOpening} from '../../server/shared/mode-switch.ts';

const TOKEN='a'.repeat(64),OTHER_TOKEN='b'.repeat(64);
const DAY=86_400_000;
const ago=(days:number)=>new Date(Date.now()-days*DAY).toISOString();
const sourceState=(facts:Record<string,string>)=>recordFacts(emptyState(),Object.entries(facts).map(([concept,value])=>({concept,value})),{at:ago(2)}).state;
const FULL={'service.need':'garden office','booking.preferred_time':'Tuesday mornings','booking.meeting_format':'video call',
 'contact.name':'Sam Example','contact.email':'sam@example.invalid','contact.phone':'01234 567890','purchase.budget':'£8,000','purchase.timeframe':'this spring'};
const source=async({id='source-conversation',workspace='ws-synthetic',token=TOKEN,facts=FULL,days=2,extra={}}:any={})=>({id,workspace_id:workspace,owner_email:'owner@example.invalid',
 memory_digest:await memoryDigest(token),memory_consent_at:ago(days),conversation_state:sourceState(facts),message_count:4,created_date:ago(days),updated_date:ago(days),...extra});
const turn=async(ctx:any,message:string,{memoryToken=undefined,previous=undefined}:any={})=>{
 const response=await ctx.post(ctx.chat,{message,...(memoryToken!==undefined?{memoryToken}:{}),...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})});
 assert.equal(response.status,200);return response.json();
};
const newest=(ctx:any)=>ctx.tables.Conversation.find((row:any)=>row.id.startsWith('Conversation-'));

test('memory needs consent: without a valid memory token nothing is stored or recalled',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({seed:{Conversation:[await source()]}});
 const data=await turn(ctx,'Do you install garden offices?');
 assert.ok(!data.answer.startsWith('Welcome back'));
 const created=newest(ctx);
 assert.equal(created.memory_digest,undefined);
 assert.equal(created.memory_recall,undefined);
 assert.equal(readState(created).facts['booking.preferred_time'],undefined);
 const malformed=await turn(ctx,'Do you install garden offices?',{memoryToken:'not-a-token'});
 assert.ok(!malformed.answer.startsWith('Welcome back'),'A malformed token is ignored, not treated as consent');
 assert.equal(ctx.tables.Conversation.find((row:any)=>row.id===malformed.conversationId).memory_digest,undefined);
}));

test('only service need, preferred time and meeting format are carried, marked as memory, with the welcome-back opening',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({seed:{Conversation:[await source()]}});
 const data=await turn(ctx,'Do you install garden offices?',{memoryToken:TOKEN});
 assert.ok(data.answer.startsWith('Welcome back. Last time you asked about garden office. '),data.answer);
 assert.ok(data.answer.length>welcomeBack('garden office').length+5,'The reply continues normally after the welcome');
 const created=ctx.tables.Conversation.find((row:any)=>row.id===data.conversationId);
 const facts=readState(created).facts;
 for(const concept of MEMORY_CONCEPTS)assert.equal(facts[concept]?.source,'memory',concept);
 assert.equal(facts['booking.preferred_time'].value,'Tuesday mornings');
 assert.equal(facts['booking.meeting_format'].value,'video call');
 for(const concept of Object.keys(facts))assert.ok(!concept.startsWith('contact.')&&!concept.startsWith('purchase.'),'Never carried: '+concept);
 assert.deepEqual([...created.memory_recall.concepts].sort(),[...MEMORY_CONCEPTS].sort());
 assert.equal(created.memory_recall.source_conversation_id,undefined,'The source conversation is not linked');
 // Changed by design (2026.12.02 audit): a need recalled from an earlier visit no longer counts as answered, because the
 // visitor may want something different this time, so 'need' may now be asked. Recalled booking preferences are still
 // not asked again.
 assert.ok(!['preferred','preferred_time','meeting_format'].includes(data.bd?.question?.key),'Recalled preferences are not asked again');
 assert.equal(created.memory_recall.delivered,'chat_opening','The chat path records that the welcome-back was offered');
 // The welcome is the opening only; a later turn does not repeat it.
 const later=await turn(ctx,'What sizes do you install?',{memoryToken:TOKEN,previous:data});
 assert.ok(!later.answer.startsWith('Welcome back'));
}));

test('a remembered need is carried only when short, without digits and without an email address',()=>{
 const state=(need:string)=>sourceState({'service.need':need,'booking.meeting_format':'video call'});
 assert.equal(memoryFacts(state('garden office')).find(f=>f.concept==='service.need')?.value,'garden office');
 for(const need of ['garden office for 2 people','office for sam@example.invalid','a'.repeat(61)])
  assert.equal(memoryFacts(state(need)).find(f=>f.concept==='service.need'),undefined,need);
 assert.equal(memoryFacts(state('a'.repeat(61))).find(f=>f.concept==='booking.meeting_format')?.value,'video call','Other allowed facts still carry');
 // Unconfirmed or declined values are not remembered.
 const provisional=recordFacts(emptyState(),[{concept:'booking.preferred_time',value:'Friday',status:'provisional'}]).state;
 assert.deepEqual(memoryFacts(provisional),[]);
});

test('memory never crosses workspaces and never matches another device digest',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({seed:{Conversation:[await source({id:'other-tenant',workspace:'ws-other'}),await source({id:'other-device',token:OTHER_TOKEN})]}});
 const data=await turn(ctx,'Do you install garden offices?',{memoryToken:TOKEN});
 assert.ok(!data.answer.startsWith('Welcome back'));
 const created=ctx.tables.Conversation.find((row:any)=>row.id===data.conversationId);
 assert.equal(created.memory_recall,undefined);
 assert.equal(created.memory_digest,await memoryDigest(TOKEN),'Consent is still recorded for future conversations');
 assert.equal(readState(created).facts['booking.preferred_time'],undefined);
}));

test('an anonymised or expired source is never used, and the most recent usable source wins',async()=>{
 const workspace={id:'ws-synthetic',conversation_retention_days:7};
 const digest=await memoryDigest(TOKEN);
 const {service}=memoryService({Conversation:[
  await source({id:'anonymised',days:1,extra:{anonymised:true}}),
  await source({id:'expired',days:8}),
  await source({id:'forgotten',days:1,extra:{memory_forgotten_at:ago(1)}}),
 ]});
 assert.equal(await findMemorySource(service,workspace,digest),null,'Anonymised, forgotten and beyond-retention sources are ignored');
 assert.equal(await findMemorySource(service,{id:'ws-synthetic'},digest).then((row:any)=>row?.id),'expired','The default 30-day retention still covers an eight-day-old source');
 assert.equal(await findMemorySource(service,{id:'ws-synthetic',conversation_retention_days:90},await memoryDigest(TOKEN),{now:Date.now()+25*DAY}),null,'Retention is capped at 30 days');
 const {service:ordered}=memoryService({Conversation:[await source({id:'older',days:5,facts:{'service.need':'garden studio'}}),await source({id:'newer',days:1,facts:{'service.need':'garden office'}})]});
 assert.equal((await findMemorySource(ordered,{id:'ws-synthetic'},digest))?.id,'newer');
});

test('an expired source is ignored by the chat handler as well',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({workspaceExtra:{conversation_retention_days:7},seed:{Conversation:[await source({days:9}),await source({id:'anon',days:1,extra:{anonymised:true}})]}});
 const data=await turn(ctx,'Do you install garden offices?',{memoryToken:TOKEN});
 assert.ok(!data.answer.startsWith('Welcome back'));
 assert.equal(ctx.tables.Conversation.find((row:any)=>row.id===data.conversationId).memory_recall,undefined);
}));

test('only the digest is stored, never the raw memory token, and consent given later is recorded',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({seed:{Conversation:[await source()]}});
 const first=await turn(ctx,'Do you install garden offices?');
 assert.equal(ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId).memory_digest,undefined);
 await turn(ctx,'What sizes do you install?',{memoryToken:OTHER_TOKEN,previous:first});
 const row=ctx.tables.Conversation.find((item:any)=>item.id===first.conversationId);
 assert.equal(row.memory_digest,await memoryDigest(OTHER_TOKEN));
 assert.ok(Number.isFinite(Date.parse(row.memory_consent_at)));
 await turn(ctx,'Do you install garden offices?',{memoryToken:TOKEN});
 const stored=JSON.stringify(ctx.tables);
 assert.ok(!stored.includes(TOKEN)&&!stored.includes(OTHER_TOKEN),'No raw token is stored anywhere');
}));

test('typing "forget me" clears every digest in the workspace, reports it and stops future recall',()=>withNonGuidedOrigin(async()=>{
 const otherTenant=await source({id:'other-tenant',workspace:'ws-other'});
 const ctx=await fixture({seed:{Conversation:[await source({id:'first-visit',days:6}),await source({id:'second-visit',days:3}),otherTenant]}});
 const recalled=await turn(ctx,'Do you install garden offices?',{memoryToken:TOKEN});
 assert.ok(recalled.answer.startsWith('Welcome back'));
 const forgot=await turn(ctx,'Forget me.',{memoryToken:TOKEN,previous:recalled});
 assert.equal(forgot.answer,FORGET_CONFIRMED);
 assert.equal(forgot.memoryForgotten,true);
 assert.equal(forgot.memoryCleared,3,'Both earlier visits and the current conversation');
 const digest=await memoryDigest(TOKEN);
 assert.ok(!ctx.tables.Conversation.some((row:any)=>row.workspace_id==='ws-synthetic'&&row.memory_digest===digest));
 assert.equal(ctx.tables.Conversation.find((row:any)=>row.id==='other-tenant').memory_digest,otherTenant.memory_digest,'Another workspace is untouched');
 assert.ok(ctx.tables.Message.some((row:any)=>row.role==='agent'&&row.content===FORGET_CONFIRMED),'The outcome is in the transcript');
 // A stale token sent again neither recalls nor re-links the forgotten conversation.
 const again=await turn(ctx,'Do you install garden offices?',{memoryToken:TOKEN});
 assert.ok(!again.answer.startsWith('Welcome back'));
 await turn(ctx,'What sizes do you install?',{memoryToken:TOKEN,previous:recalled});
 assert.equal(ctx.tables.Conversation.find((row:any)=>row.id===recalled.conversationId).memory_digest,'');
 // With nothing remembered the reply says so honestly.
 const nothing=await turn(ctx,'please forget me',{memoryToken:OTHER_TOKEN});
 assert.equal(nothing.answer,FORGET_NOTHING);
 assert.equal(nothing.memoryCleared,0);
}));

test('the Forget me endpoint clears recall for this device in this workspace only',async()=>{
 const workspace={id:'ws-synthetic',status:'active',embed_key:'synthetic-key',owner_email:'owner@example.invalid'};
 const digest=await memoryDigest(TOKEN);
 const {service,tables}=memoryService({Workspace:[workspace],Conversation:[await source({id:'visit'}),await source({id:'other-tenant',workspace:'ws-other'}),await source({id:'other-device',token:OTHER_TOKEN})]});
 const client={asServiceRole:service,auth:{me:async()=>null}};
 const {default:forget}=await loadSource('server/functions/manageVisitorMemory/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>client},
  '../../shared/access.ts':{findWorkspaceByKey:async(_c:any,key:string)=>key===workspace.embed_key?workspace:null},'../../shared/guardrails.ts':{...guardrails,widgetAccess:async()=>true}});
 const call=async(body:any)=>(await forget(new Request('https://api.example.invalid/api/functions/manageVisitorMemory',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:'synthetic-key',hostOrigin:'https://synthetic.example.invalid',...body})}))).json();
 const result=await call({action:'forget',memoryToken:TOKEN});
 assert.deepEqual({cleared:result.cleared,message:result.message},{cleared:1,message:FORGET_CONFIRMED});
 assert.equal(tables.Conversation.find((row:any)=>row.id==='visit').memory_digest,'');
 assert.equal(tables.Conversation.find((row:any)=>row.id==='other-tenant').memory_digest,digest);
 assert.equal(tables.Conversation.find((row:any)=>row.id==='other-device').memory_digest,await memoryDigest(OTHER_TOKEN));
 assert.equal(await findMemorySource(service,workspace,digest),null,'Future recall stops');
 assert.equal((await call({action:'forget',memoryToken:TOKEN})).message,FORGET_NOTHING);
 assert.equal((await call({action:'forget',key:'wrong-key',memoryToken:TOKEN})).error,'Assistant unavailable.');
});

test('the voice opening welcomes a returning visitor only on a new conversation',()=>{
 const greeting='Hello, how can I help today?';
 assert.equal(voiceOpening({message_count:0,memory_recall:{need:'garden office'}},{greeting}),'Welcome back. Last time you asked about garden office. '+greeting);
 assert.equal(voiceOpening({message_count:0},{greeting}),greeting);
 assert.notEqual(voiceOpening({message_count:3,memory_recall:{need:'garden office'}},{greeting}).slice(0,12),'Welcome back');
});
