// CH14 release compatibility: stored records survive a rollout and a rollback. A record this release cannot read is
// kept, never replaced with an empty one; the console hides a workflow its backend does not report as ready; and
// the help customers read after the release refresh is the updated text. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readState,recordFacts,stateProblems,emptyState} from '../../server/shared/conversation-state.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {memoryService} from './helpers/memory-service.ts';
import {workflowAvailable,loadBackendCapabilities,resetBackendCapabilities} from '../../src/lib/backendCapabilities.js';
import {refreshSuppliedHelp} from '../../server/shared/refresh-help.ts';
import {helpLibrary} from '../../server/shared/ask-detent.ts';
import {HELP_ARTICLES} from '../../server/content/help-library.ts';

const NEWER={schema:2,state_version:7,facts:{'purchase.budget':{value:'£9,000',status:'confirmed',evidence_kind:'future'}},questions:[],events:[],workflow:{step:'quote'}};

test('the stored state contract accepts current records and names what is wrong with others',()=>{
 let state=recordFacts(emptyState(),[{concept:'service.need',value:'Garden office'}]).state;
 assert.deepEqual(stateProblems(state),[]);
 assert.deepEqual(stateProblems({...state,unknown_later_field:{x:1}}),[],'Fields added by later features are allowed');
 assert.match(stateProblems(NEWER).join(),/schema 2/);
 assert.match(stateProblems({...state,facts:{'service.need':{value:'Office',status:'certain'}}}).join(),/fact service\.need/);
 assert.match(stateProblems({...state,facts:{'Not A Concept':{value:'x',status:'confirmed'}}}).join(),/fact/);
 assert.match(stateProblems({...state,questions:'q1'}).join(),/questions/);
 assert.match(stateProblems({...state,sequence:-1}).join(),/sequence/);
 assert.deepEqual(stateProblems([]),['not an object']);
});

test('a state written by a newer release is kept intact through this release reading and writing it',()=>{
 const read=readState({conversation_state:NEWER});
 assert.deepEqual(read.facts,{},'Unrecognised facts are never used');
 assert.deepEqual(read.preserved_unreadable.data,NEWER);
 assert.equal(read.preserved_unreadable.schema,2);
 const next=recordFacts(NEWER,[{concept:'contact.email',value:'jo@example.invalid'}]).state;
 assert.equal(next.facts['contact.email'].value,'jo@example.invalid');
 assert.deepEqual(next.preserved_unreadable.data,NEWER,'The next write still carries the original record');
 const again=recordFacts(next,[{concept:'service.need',value:'Studio'}]).state;
 assert.deepEqual(again.preserved_unreadable.data,NEWER,'It survives later writes too');
 assert.equal(readState({conversation_state:undefined}).preserved_unreadable,undefined,'A conversation without state starts clean');
});

test('rollback: a chat turn on a conversation written by a newer release keeps the newer record and its accepted facts',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({questions:rows=>rows.map(q=>q.key==='budget_range'?{...q,enabled:true}:q),
  extract:prompt=>/twelve/.test(prompt.split('VISITOR MESSAGE')[1]||'')?{intent:'need_stated',answers:[{key:'budget_range',value:'£12,000',confidence:0.9}]}:{intent:'need_stated',answers:[]}});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const conversation=ctx.tables.Conversation[0];
 conversation.conversation_state=structuredClone(NEWER);
 conversation.action_attempts=[{id:'attempt-1-1',action:'callback_booking',review_digest:'reviewed',idempotency_key:'conversation:x',status:'running',started_at:new Date().toISOString(),later_release_field:'kept'}];
 const response=await ctx.post(ctx.chat,{message:'My budget is about twelve thousand pounds.',conversationId:first.conversationId,sessionToken:first.sessionToken});
 assert.equal(response.status,200);
 const stored=ctx.tables.Conversation[0];
 assert.deepEqual(stored.conversation_state.preserved_unreadable.data,NEWER,'The newer record is not discarded');
 assert.equal(stored.conversation_state.facts['purchase.budget'].value,'£12,000','New facts are still recorded');
 assert.deepEqual(stored.action_attempts.map(a=>[a.status,a.later_release_field]),[['running','kept']],'A pending action is left for reconciliation, unchanged');
}));

// v0.13: the Conversation Web is on by default for every business; Detent staff switch it off with capabilities_off.
// This test previously used an empty capability list to mean "not enabled"; it now switches it off explicitly.
test('the console shows a new workflow only when the tenant has it and the backend reports it ready',async()=>{
 const workspace={capabilities:['conversation_web_v1']};
 const ready=new Set(['conversation-web-v1','transcript-import-store-v1']);
 assert.equal(workflowAvailable('conversation_web',workspace,ready),true);
 assert.equal(workflowAvailable('conversation_web',workspace,new Set(['conversation-web-v1'])),false,'Backend without the transcript table: hidden');
 assert.equal(workflowAvailable('conversation_web',workspace,null),false,'Readiness not yet known: hidden');
 assert.equal(workflowAvailable('conversation_web',{capabilities:[]},ready),true,'On by default');
 assert.equal(workflowAvailable('conversation_web',{capabilities:[],capabilities_off:['conversation_web_v1']},ready),false,'Switched off for this business: hidden');
 assert.equal(workflowAvailable('unknown_workflow',workspace,ready),false);
 resetBackendCapabilities();
 let calls=0;
 const caps=await loadBackendCapabilities(async(url)=>{calls++;assert.equal(url,'/api/health/ready');return new Response(JSON.stringify({status:'ready',capabilities:[...ready]}),{status:200});});
 assert.deepEqual([...caps].sort(),[...ready].sort());
 await loadBackendCapabilities(async()=>{calls++;return new Response('{}');});
 assert.equal(calls,1,'Readiness is read once per page');
 resetBackendCapabilities();
 assert.equal((await loadBackendCapabilities(async()=>new Response('down',{status:503}))).size,0,'An unready backend exposes nothing');
 resetBackendCapabilities();
 assert.equal((await loadBackendCapabilities(async()=>{throw Error('offline');})).size,0);
 resetBackendCapabilities();
});

test('the release help refresh publishes the updated Conversation Web guide over an earlier published copy',async()=>{
 const article=HELP_ARTICLES.find(row=>row.key==='conversation-web');
 assert.match(article.body,/stored separately from your settings, expire after 30 days and are then deleted/);
 // Rule changed by design in v0.13: the Conversation Web is on by default with its own page, and when it is off it is
 // no longer hidden silently; a note explains why (ConversationWebUnavailable). The guide now says so.
 assert.match(article.body,/a note on the page explains why and who can change it, instead of showing controls that would not work/);
 const {service,lock}=memoryService({KnowledgeSource:[{id:'help-row',workspace_id:'__detent_help_engage__',help_key:'conversation-web',help_version:1,
  help_published:{title:article.title,category:article.category,body:'Imports expire after 30 days and are then no longer shown or used.'}}]});
 const report=await refreshSuppliedHelp(service,'release-test',lock);
 assert.equal(report.updated,1);
 const published=(await helpLibrary(service)).find((row:any)=>row.key==='conversation-web').published;
 assert.equal(published.body,article.body,'Customers read the updated guide');
});
