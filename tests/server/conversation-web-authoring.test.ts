// CH10 coverage: revision-checked editing, plain-language publication blockers, immutable versions with pinned
// sessions, role separation, side-effect-free simulation, transcript conflicts, rollback and withdrawal.
import test from 'node:test';
import assert from 'node:assert/strict';
import mammoth from 'mammoth';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as access from '../../server/shared/access.ts';
import * as bd from '../../server/shared/bd.ts';
import {routeTree,describeChange,nodeUsage} from '../../src/lib/conversationWebView.js';
// CH11: the environment and the workspace must both enable the Conversation Web.
process.env.ENGAGE_CAPABILITIES='conversation_web_v1';

const QUOTE='Garden offices start from £18,000 excluding VAT.';
const GRAPH={routes:[{id:'pricing',label:'Pricing',entry:'price'}],nodes:[{id:'price',purpose:'Answer prices.',intents:['pricing'],phrases:['How much is a garden office?'],tools:['create_booking','send_email'],
 variants:[{id:'v1',text:QUOTE,evidence:[{source_id:'source-1',quote:QUOTE}]}]}],edges:[]};

async function fixture({workspaceExtra={}}={}){
 const workspace={id:'ws-synthetic',owner_email:'owner@example.invalid',admin_emails:['editor@example.invalid','reviewer@example.invalid'],status:'active',capabilities:['conversation_web_v1'],...workspaceExtra};
 const questions=bd.defaultBank().slice(0,3).map((q,i)=>({id:'q'+i,...bd.rowFor(workspace,q,1,'published','owner@example.invalid')}));
 const {service,tables}=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'published-1',workspace_id:workspace.id,version:1,status:'published',goal:'qualify_and_book',service_label:'Garden office consultation'}],BDQuestion:questions,
  KnowledgeSource:[{id:'source-1',workspace_id:workspace.id,title:'Prices',approved:true,status:'ready'}],KnowledgeChunk:[{id:'c1',workspace_id:workspace.id,source_id:'source-1',position:1,content:'Prices. '+QUOTE}],
  Conversation:[{id:'pinned',workspace_id:workspace.id,bd_version:1}],Booking:[],LeadRequest:[],CallbackRequest:[],Message:[]});
 let user:any={email:'owner@example.invalid',role:'user'};
 const client={asServiceRole:service,auth:{me:async()=>user}};
 const deps={mammoth,'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{atomic:(_k,work)=>work()},'../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':access};
 const {default:web}=await loadSource('server/functions/manageConversationWeb/entry.ts',deps);
 const {default:imports}=await loadSource('server/functions/importConversationTranscript/entry.ts',deps);
 const post=async(handler,body)=>{const response=await handler(new Request('https://api.example.invalid/api/functions/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:workspace.id,...body})}));return {status:response.status,data:await response.json()};};
 return {web:body=>post(web,body),imports:body=>post(imports,body),tables,service,as:(email)=>{user={email,role:'user'};}};
}

test('AT67 two editors saving against the same draft revision: one succeeds, the other gets a conflict',async()=>{
 // v0.13: the Conversation Web is on by default for every business; Detent staff switch it off with capabilities_off.
 // This test previously used an empty capability list to mean "not enabled"; it now switches it off explicitly.
 const ctx=await fixture({workspaceExtra:{capabilities:[],capabilities_off:['conversation_web_v1']}});
 assert.equal((await ctx.web({action:'get'})).status,404,'Not available when switched off for the business');
 ctx.tables.Workspace[0].capabilities_off=[];
 assert.equal((await ctx.web({action:'save',graph:GRAPH,expectedRevision:0})).data.revision,1);
 const stale=await ctx.web({action:'save',graph:{...GRAPH,nodes:[]},expectedRevision:0});
 assert.equal(stale.status,409);
 assert.equal((await ctx.web({action:'get'})).data.graph.nodes.length,1,'No silent overwrite');
});

test('AT38 an invalid draft cannot be published and the reasons are given in plain language',async()=>{
 const ctx=await fixture();
 await ctx.web({action:'save',graph:{...GRAPH,edges:[{id:'next',from:'price',to:'booking',priority:1}]},expectedRevision:0});
 const result=await ctx.web({action:'publish',expectedRevision:1});
 assert.equal(result.status,400);
 assert.ok(result.data.blockers.some(b=>b.includes('Connection next points to a missing node "booking"')));
 assert.equal(ctx.tables.BDConfigVersion.filter(v=>v.status==='published').length,1);
 assert.equal(ctx.tables.BDConfigVersion.find(v=>v.status==='published').version,1,'Nothing new is published');
});

test('AT39 publishing creates an immutable version with its approval record; existing conversations stay pinned',async()=>{
 const ctx=await fixture();
 await ctx.web({action:'save',graph:GRAPH,expectedRevision:0});
 const published=await ctx.web({action:'publish',expectedRevision:1});
 assert.equal(published.status,200);assert.equal(published.data.version,2);
 const v2=ctx.tables.BDConfigVersion.find(v=>v.version===2);
 assert.equal(v2.status,'published');assert.deepEqual(v2.conversation_web,GRAPH);
 assert.equal(v2.service_label,'Garden office consultation','Live settings are copied unchanged');
 assert.equal(v2.conversation_web_publication.approved_by,'owner@example.invalid');
 assert.deepEqual(v2.conversation_web_publication.evidence,['source-1']);
 assert.equal(ctx.tables.BDQuestion.filter(q=>q.config_version===2&&q.status==='published').length,3,'Questions are carried into the new version');
 const pinned=await bd.activeConfig(ctx.service,'ws-synthetic',1);
 assert.equal(pinned.meta.conversation_web,undefined,'A conversation pinned to version 1 does not silently change');
 assert.deepEqual((await bd.activeConfig(ctx.service,'ws-synthetic')).meta.conversation_web,GRAPH,'New conversations use the new version');
});

test('republishing the enquiry questions keeps the live Conversation Web',async()=>{
 const ctx=await fixture();
 await ctx.web({action:'save',graph:GRAPH,expectedRevision:0});await ctx.web({action:'publish',expectedRevision:1});
 const client={asServiceRole:ctx.service,auth:{me:async()=>({email:'owner@example.invalid',role:'user'})}};
 const {default:setup}=await loadSource('server/functions/manageBdSetup/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../shared/pilot.ts':{requestUser:async()=>({email:'owner@example.invalid',role:'user'})},'../../shared/access.ts':access});
 const response=await setup(new Request('https://api.example.invalid/api/functions/manageBdSetup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:'ws-synthetic',action:'publish'})}));
 assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
 const live=ctx.tables.BDConfigVersion.find(v=>v.status==='published');
 assert.equal(live.version,3);assert.deepEqual(live.conversation_web,GRAPH);
});

test('with role separation the last editor cannot approve, and an edit cancels an earlier approval',async()=>{
 const ctx=await fixture({workspaceExtra:{conversation_web_separation:true}});
 ctx.as('editor@example.invalid');await ctx.web({action:'save',graph:GRAPH,expectedRevision:0});
 assert.equal((await ctx.web({action:'approve',expectedRevision:1})).status,403);
 assert.ok((await ctx.web({action:'publish',expectedRevision:1})).data.blockers.some(b=>b.includes('needs to be approved')));
 ctx.as('reviewer@example.invalid');assert.equal((await ctx.web({action:'approve',expectedRevision:1})).status,200);
 ctx.as('editor@example.invalid');await ctx.web({action:'save',graph:{...GRAPH,nodes:[{...GRAPH.nodes[0],purpose:'Changed after approval.'}]},expectedRevision:1});
 assert.ok((await ctx.web({action:'publish',expectedRevision:2})).data.blockers.some(b=>b.includes('needs to be approved')),'The approval covered the earlier revision only');
 ctx.as('reviewer@example.invalid');await ctx.web({action:'approve',expectedRevision:2});
 ctx.as('editor@example.invalid');const published=await ctx.web({action:'publish',expectedRevision:2});
 assert.equal(published.status,200);
 assert.equal(published.data.publication.approved_by,'reviewer@example.invalid');assert.equal(published.data.publication.published_by,'editor@example.invalid');
});

test('AT68 simulating a draft with booking and email steps creates no booking, email, lead or message',async()=>{
 const ctx=await fixture();
 await ctx.web({action:'save',graph:GRAPH,expectedRevision:0});
 const before=JSON.stringify(['Booking','LeadRequest','CallbackRequest','Message','Conversation'].map(name=>ctx.tables[name]));
 const result=await ctx.web({action:'simulate',messages:['How much is a garden office?']});
 assert.equal(result.data.simulated,true);
 const step=result.data.steps[0];
 assert.equal(step.route,'pricing');assert.equal(step.response.text,QUOTE);
 assert.deepEqual(step.tools,[{tool:'create_booking',outcome:'simulated',side_effects:false},{tool:'send_email',outcome:'simulated',side_effects:false}]);
 assert.equal(JSON.stringify(['Booking','LeadRequest','CallbackRequest','Message','Conversation'].map(name=>ctx.tables[name])),before,'No records were written');
});

test('AT35 a transcript price conflict blocks publication until a reviewer resolves it',async()=>{
 const ctx=await fixture();
 const text='Customer: How much does a garden office cost?\nAgent: Offices start from £15,000.\nCustomer: Thanks.';
 const job=(await ctx.imports({action:'import',fileName:'call.txt',contentBase64:Buffer.from(text).toString('base64')})).data.import;
 const routeItem=job.proposal.items.find(i=>i.kind==='add_route'&&i.intent==='pricing');
 assert.equal((await ctx.imports({action:'merge',importId:job.id,itemIds:[routeItem.id],expectedRevision:0})).status,200);
 const blocked=await ctx.web({action:'publish',expectedRevision:1});
 assert.ok(blocked.data.blockers.some(b=>b.includes('£15000')&&b.includes('does not contain')),JSON.stringify(blocked.data));
 const conflict=job.proposal.items.find(i=>i.kind==='conflict');
 assert.equal((await ctx.web({action:'resolveConflict',importId:job.id,itemId:conflict.id})).status,200);
 const after=await ctx.web({action:'get'});
 assert.ok(!after.data.blockers.some(b=>b.includes('£15000')));
});

test('AT40 a version whose approved knowledge was withdrawn cannot be restored; withdrawal removes the live web',async()=>{
 const ctx=await fixture();
 await ctx.web({action:'save',graph:GRAPH,expectedRevision:0});await ctx.web({action:'publish',expectedRevision:1});
 const withdrawn=await ctx.web({action:'withdraw'});
 assert.equal(withdrawn.status,200);
 assert.equal(ctx.tables.BDConfigVersion.find(v=>v.status==='published').conversation_web,null);
 ctx.tables.KnowledgeSource[0].archived=true;
 const restore=await ctx.web({action:'rollback',version:2});
 assert.equal(restore.status,400);
 assert.ok(restore.data.blockers.some(b=>b.includes('not approved for this business')));
 ctx.tables.KnowledgeSource[0].archived=false;
 assert.equal((await ctx.web({action:'rollback',version:2})).status,200);
 assert.deepEqual(ctx.tables.BDConfigVersion.find(v=>v.status==='published').conversation_web,GRAPH);
});

test('the editor shows routes as trees, marks shared steps and summarises changes from the live version',()=>{
 const graph={routes:[{id:'a',label:'A',entry:'start'},{id:'b',label:'B',entry:'other'}],nodes:[{id:'start',purpose:'S'},{id:'other',purpose:'O'},{id:'shared',purpose:'Shared'}],
  edges:[{id:'e1',from:'start',to:'shared',priority:2},{id:'e2',from:'other',to:'shared',priority:1}]};
 const trees=routeTree(graph);
 assert.deepEqual(trees[0].rows.map(r=>[r.id,r.depth,r.shared]),[['start',0,false],['shared',1,true]]);
 assert.deepEqual(nodeUsage(graph).get('shared'),['a','b']);
 assert.deepEqual(describeChange(null,graph),['3 new steps: start, other, shared','+2 routes','+2 connections']);
 assert.deepEqual(describeChange(graph,graph),['No differences from the live version.']);
});
