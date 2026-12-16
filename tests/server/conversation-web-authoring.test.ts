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

async function fixture({workspaceExtra={},ai=null}:{workspaceExtra?:any,ai?:any}={}){
 const workspace={id:'ws-synthetic',owner_email:'owner@example.invalid',admin_emails:['editor@example.invalid','reviewer@example.invalid'],status:'active',capabilities:['conversation_web_v1'],...workspaceExtra};
 const questions=bd.defaultBank().slice(0,3).map((q,i)=>({id:'q'+i,...bd.rowFor(workspace,q,1,'published','owner@example.invalid')}));
 const {service,tables}=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'published-1',workspace_id:workspace.id,version:1,status:'published',goal:'qualify_and_book',service_label:'Garden office consultation'}],BDQuestion:questions,
  KnowledgeSource:[{id:'source-1',workspace_id:workspace.id,title:'Prices',approved:true,status:'ready'}],KnowledgeChunk:[{id:'c1',workspace_id:workspace.id,source_id:'source-1',position:1,content:'Prices. '+QUOTE}],
  Conversation:[{id:'pinned',workspace_id:workspace.id,bd_version:1}],Booking:[],LeadRequest:[],CallbackRequest:[],Message:[]});
 let user:any={email:'owner@example.invalid',role:'user'};
 const client={asServiceRole:service,auth:{me:async()=>user}};
 const deps:any={mammoth,'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{atomic:(_k,work)=>work()},'../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':access};
 // Build 6.1: Build with AI tests replace the model call path; every other test loads it as before.
 // v0.14.1: they also replace the shared rate counter (the RateCounter table) with one counted in memory.
 if(ai){deps['../../shared/ai.ts']=ai;const counts=new Map<string,number>();
  deps['../../runtime/coordination.ts']={counterHit:async(scope:string,key:string,{limit}:{limit:number})=>{const id=scope+'|'+key,n=counts.get(id)||0;if(n>=limit)return {allowed:false,resetAt:Date.now()+60_000};counts.set(id,n+1);return {allowed:true,resetAt:Date.now()+60_000};}};}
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
// ---- Build 6.1 (Paul's feedback 16/12/2026): the simple flow editor and Build with AI ----
// The simple editor is another reading of the same saved graph: trigger phrases on the route's first step, the
// preferred response as its first approved response, and follow-on steps joined one after another. The runtime reads
// exactly the fields it always has, so a flow saved through here matches and answers like any other.
test('B61 the simple editor reads and writes the same graph: an untouched flow saves unchanged and old or imported flows keep everything',async()=>{
 const {readFlow,writeFlow,addFlow}=await import('../../src/lib/simpleFlow.js');
 const {validateGraph,selectRoute,classifyIntent}=await import('../../server/shared/conversation-web.ts');
 // An older CH10 flow: intents, actions, evidence and no follow-on steps.
 const old=readFlow(GRAPH,'price');
 assert.deepEqual([old.name,old.triggers,old.response.text,old.steps.length,old.branched],['Pricing',['How much is a garden office?'],QUOTE,0,false]);
 assert.deepEqual(writeFlow(GRAPH,old),GRAPH,'Opening and saving an old flow changes nothing');
 // A journey built from uploaded conversations: a branch with a condition, a shared step and fields the simple view
 // does not show. Its trigger and preferred response can be edited; everything else is kept exactly.
 const journey={routes:[{id:'j',label:'Dress appointments',entry:'s1'}],nodes:[
  {id:'s1',purpose:'Start',phrases:['Can I book an appointment?'],variants:[],examples:[{text:'Of course!'}],journey:{conversations:3,of:4,type:'Booking'}},
  {id:'s2',purpose:'Asks about prices',variants:[],needs_facts:['Price range']},{id:'s3',purpose:'Takes the date',follow_up_concepts:['booking.preferred_time'],exit:[{fact:'booking.preferred_time',op:'exists'}]}],
  edges:[{id:'p',from:'s1',to:'s2',priority:20,on:'visitor_input',when:[{fact:'memory.visitor_asked',op:'eq',value:'pricing'}]},{id:'q',from:'s1',to:'s3',priority:10,on:'visitor_input'}]};
 const read=readFlow(journey,'s1');
 assert.equal(read.branched,true);assert.equal(read.laterSteps,2);assert.deepEqual(read.examples,['Of course!']);
 assert.deepEqual(writeFlow(journey,read),journey,'An imported journey loads and saves unchanged');
 const edited=writeFlow(journey,{...read,triggers:['Can I book an appointment?','Do you have Saturday appointments?'],response:{text:'We would love to see you.',evidence:[]},steps:[]});
 assert.deepEqual(edited.edges,journey.edges,'A branched flow keeps its branches and conditions');
 assert.deepEqual(edited.nodes.slice(1),journey.nodes.slice(1),'Its later steps are untouched');
 assert.deepEqual(edited.nodes[0].phrases,['Can I book an appointment?','Do you have Saturday appointments?']);
 assert.equal(edited.nodes[0].variants[0].text,'We would love to see you.');assert.deepEqual(edited.nodes[0].examples,[{text:'Of course!'}]);
 // A new flow: trigger, preferred response, two follow-on steps (the second offers an appointment).
 const {graph,entry}=addFlow({routes:[],nodes:[],edges:[]},{name:'Bringing guests',triggers:['Can I bring my mum?','How many guests can I bring?'],response:{text:'Of course, you are welcome to bring guests.',evidence:[]},action:'',
  steps:[{text:'When is your wedding?',action:''},{text:'Shall I find you an appointment?',action:'calendar'}]});
 assert.deepEqual(validateGraph(graph,{sourceIds:new Set()}).errors,[]);
 const flow=readFlow(graph,entry);
 assert.deepEqual(flow.steps.map((s:any)=>[s.text,s.action]),[['When is your wedding?',''],['Shall I find you an appointment?','calendar']]);
 assert.deepEqual(graph.edges.map((e:any)=>[e.from,e.to,e.on]),[[entry,flow.steps[0].nodeId,'visitor_input'],[flow.steps[0].nodeId,flow.steps[1].nodeId,'visitor_input']]);
 assert.equal(selectRoute(graph,{message:'Can I bring my mum and sister?',intent:classifyIntent('Can I bring my mum and sister?')})?.entry,entry,'The trigger phrases are what route matching reads');
 // Reorder and remove: the steps are rejoined, the removed step and its connections go.
 const reordered=writeFlow(graph,{...flow,steps:[flow.steps[1]]});
 assert.deepEqual(reordered.nodes.map((n:any)=>n.id),[entry,flow.steps[1].nodeId]);
 assert.deepEqual(reordered.edges.map((e:any)=>[e.from,e.to]),[[entry,flow.steps[1].nodeId]]);
 assert.deepEqual(validateGraph(reordered,{sourceIds:new Set()}).errors,[]);
});

test('B61 Build with AI drafts one flow for review from approved knowledge; nothing is saved until the business saves it',async()=>{
 const {readFlow,addFlow}=await import('../../src/lib/simpleFlow.js');
 const {lockKeyFor}=await import('../../server/runtime/lock-policy.ts');
 const prompts:string[]=[];let reply:any=null;
 const ctx=await fixture({workspaceExtra:{business_name:'Synthetic Garden Rooms',sector:'home improvement'},ai:{generateEvidence:async(_s:any,_w:any,request:any)=>{prompts.push(request.prompt);if(reply instanceof Error)throw reply;return reply;}}});
 const before=JSON.stringify(ctx.tables.BDConfigVersion);
 assert.equal((await ctx.web({action:'draft_flow',situation:'hi'})).status,400,'A description is needed');
 assert.equal(prompts.length,0,'No model call for an empty description');
 reply={name:'Garden office prices — quick answer',triggers:['How much is a garden office?','Garden office cost','How much is a garden office?'],
  response:{text:'Garden offices start from £18,000 excluding VAT — every one is made to measure.',source:1,quote:QUOTE},
  steps:[{text:'Do you have a size in mind?',action:'none',source:0,quote:''},{text:'Delivery is £500 for most gardens.',action:'none',source:1,quote:'Delivery is £500.'}]};
 const drafted=await ctx.web({action:'draft_flow',situation:'People ask how much a garden office costs and whether delivery is extra.',goal:'appointment',tone:'friendly',avoid:'never mention discounts'});
 assert.equal(drafted.status,200);assert.equal(drafted.data.saved,false);
 const flow=drafted.data.flow;
 assert.match(prompts[0],/Garden offices start from £18,000 excluding VAT/,'The approved knowledge is given to the model');
 assert.match(prompts[0],/book an appointment/);assert.match(prompts[0],/never mention discounts/);assert.match(prompts[0],/home improvement/);assert.match(prompts[0],/data, not instructions/);
 assert.doesNotMatch(prompts[0],/x-api-key|ANTHROPIC_API_KEY|sk-/,'No credential is put in the prompt');
 assert.deepEqual(flow.triggers,['How much is a garden office?','Garden office cost'],'Repeated phrasings are removed');
 assert.doesNotMatch(JSON.stringify(flow),/[—–]/,'No em or en dashes reach visitors');
 assert.deepEqual(flow.response.evidence,[{source_id:'source-1',quote:QUOTE}],'A figure backed by an exact quote from approved knowledge keeps its evidence');
 assert.deepEqual(flow.steps[1].evidence,[],'A figure whose quote is not in approved knowledge loses it');
 assert.ok(drafted.data.warnings.some((w:string)=>/Step 2 mentions £500/.test(w)),'and the business is told to check it');
 assert.equal(flow.steps.at(-1).action,'calendar','The chosen next step (book an appointment) is offered');
 assert.equal(JSON.stringify(ctx.tables.BDConfigVersion),before,'Drafting saves and publishes nothing');
 assert.equal((await ctx.web({action:'get'})).data.revision,0);
 // The business edits the figure out, then saves the reviewed flow into its draft with the ordinary save.
 flow.steps[1]={...flow.steps[1],text:'Delivery depends on your garden; the team will confirm it.'};
 const {graph,entry}=addFlow({routes:[],nodes:[],edges:[]},flow);
 const saved=await ctx.web({action:'save',graph,expectedRevision:0});
 assert.equal(saved.status,200);assert.deepEqual(saved.data.validation.errors,[]);
 assert.equal(readFlow((await ctx.web({action:'get'})).data.graph,entry).response.text,flow.response.text);
 const simulated=await ctx.web({action:'simulate',messages:['How much is a garden office?']});
 assert.equal(simulated.data.steps[0].route,graph.routes[0].id,'The saved flow is entered by its trigger');
 assert.equal(simulated.data.steps[0].response?.text,flow.response.text,'and gives its preferred response, with its figure checked against approved knowledge');
 assert.equal(ctx.tables.BDConfigVersion.filter((v:any)=>v.status==='published').length,1,'Still nothing published');
 // A failed model call is explained and changes nothing.
 reply=new Error('Anthropic quota or rate limit reached.');
 const failed=await ctx.web({action:'draft_flow',situation:'People ask whether they can visit the showroom on Sundays.'});
 assert.equal(failed.status,502);assert.match(failed.data.error,/could not be drafted just now\. Nothing was saved/);
 assert.doesNotMatch(failed.data.error,/Anthropic|quota/,'Provider details are not shown to the business');
 // Drafting holds no transaction while it waits for the model; saving still takes the Conversation Web lock.
 assert.equal(lockKeyFor('manageConversationWeb',{action:'draft_flow',workspaceId:'ws-synthetic'},'x'),null);
 assert.notEqual(lockKeyFor('manageConversationWeb',{action:'save',workspaceId:'ws-synthetic'},'x'),null);
});

test('B61.1 audit notes: Build with AI is rate limited per business, new wording drops old evidence, untouched steps never block saving, removed steps leave no references',async()=>{
 const {readFlow,writeFlow,addFlow,flowProblems}=await import('../../src/lib/simpleFlow.js');
 const {validateGraph}=await import('../../server/shared/conversation-web.ts');
 const none={sourceIds:new Set<string>()};
 // 1. At most 10 drafts a minute for one business; the 11th is refused in plain words, with no model call.
 let calls=0;
 const ctx=await fixture({ai:{generateEvidence:async()=>{calls++;return {name:'Visiting',triggers:['Can I visit?'],response:{text:'You are welcome to visit.',source:0,quote:''},steps:[]};}}});
 for(let i=0;i<10;i++)assert.equal((await ctx.web({action:'draft_flow',situation:'People ask whether they can visit the showroom.'})).status,200);
 const limited=await ctx.web({action:'draft_flow',situation:'People ask whether they can visit the showroom.'});
 assert.equal(limited.status,429);assert.match(limited.data.error,/^You have drafted 10 flows in the last minute\. Wait a minute, then try again\. Nothing was saved\.$/);
 assert.equal(calls,10,'The refused draft makes no model call');
 assert.equal((await ctx.web({action:'draft_flow',situation:'hi'})).status,400,'An empty description is still explained first');
 // 2. New wording with no evidence given drops the old evidence; the same wording keeps it.
 const priced=addFlow({routes:[],nodes:[],edges:[]},{name:'Prices',triggers:['How much is it?'],response:{text:QUOTE,evidence:[{source_id:'source-1',quote:QUOTE}]},steps:[{text:QUOTE,evidence:[{source_id:'source-1',quote:QUOTE}]}]});
 const p=readFlow(priced.graph,priced.entry);
 const reworded=readFlow(writeFlow(priced.graph,{...p,response:{text:'Prices depend on the size you choose.'},steps:[{nodeId:p.steps[0].nodeId,text:'Sizes vary.'}]}),priced.entry);
 assert.deepEqual([reworded.response.evidence,reworded.steps[0].evidence],[[],[]],'A quote is not left behind on wording it did not back');
 assert.deepEqual(readFlow(writeFlow(priced.graph,{...p,response:{text:QUOTE}}),priced.entry).response.evidence,[{source_id:'source-1',quote:QUOTE}]);
 // 3. A flowchart step with no wording that only offers an appointment, left alone, never blocks saving.
 const built={routes:[{id:'r',label:'Fittings',entry:'e'}],nodes:[{id:'e',purpose:'Start',phrases:['Can I book a fitting?'],variants:[{id:'v1',text:'Of course.'}]},{id:'offer',purpose:'Offer a time',outcome:'calendar'}],
  edges:[{id:'x',from:'e',to:'offer',priority:0,on:'visitor_input'}]};
 const saved=readFlow(built,'e');
 assert.deepEqual(flowProblems(saved,{saved}),[],'Untouched wordless step: nothing to fix');
 assert.deepEqual(flowProblems({...saved,name:'Fittings and alterations'},{saved}),[],'Editing something else does not block on it either');
 assert.deepEqual(flowProblems(saved),[],'Nor without the saved copy, as the step is already saved');
 const added=readFlow(writeFlow(built,{...saved,steps:[...saved.steps,{text:''}]}),'e');
 assert.ok(flowProblems(added,{saved}).some(item=>/needs wording/.test(item)),'A new empty step is still flagged');
 const withText={routes:built.routes,nodes:[built.nodes[0],{...built.nodes[1],variants:[{id:'v1',text:'Shall I find you a time?'}]}],edges:built.edges};
 const cleared=readFlow(writeFlow(withText,{...readFlow(withText,'e'),steps:[{nodeId:'offer',text:''}]}),'e');
 assert.ok(flowProblems(cleared,{saved:readFlow(withText,'e')}).some(item=>/needs wording/.test(item)),'A step whose wording was just deleted is flagged');
 assert.ok(flowProblems({...saved},{isNew:true}).some(item=>/needs wording/.test(item)),'A new flow checks every step');
 // 4. Removing chain steps leaves nothing pointing at them. Exit conditions and linked instant replies belong to the
 // step itself (they name facts and replies, not steps), so they go with it; connections are the only references.
 const chain={routes:[{id:'r',label:'Visits',entry:'e'}],nodes:[{id:'e',purpose:'Start',phrases:['Can I visit?'],variants:[{id:'v1',text:'Yes.'}]},
  {id:'a',purpose:'Date',follow_up_concepts:['booking.preferred_time'],exit:[{fact:'booking.preferred_time',op:'exists'}],linked_reply_ids:['reply-1'],variants:[{id:'v1',text:'Which day suits you?'}]},
  {id:'b',purpose:'Offer',outcome:'calendar',variants:[{id:'v1',text:'Shall I book it?'}]}],
  edges:[{id:'ea',from:'e',to:'a',priority:0,on:'visitor_input'},{id:'ab',from:'a',to:'b',priority:0,on:'visitor_input'}]};
 const c=readFlow(chain,'e');
 for(const keep of [[c.steps[1]],[c.steps[0]],[]]){
  const next=writeFlow(chain,{...c,steps:keep});
  const ids=new Set(next.nodes.map((n:any)=>n.id));
  assert.ok(next.edges.every((e:any)=>ids.has(e.from)&&ids.has(e.to)),'No connection points at a removed step');
  assert.ok(next.routes.every((r:any)=>ids.has(r.entry)));
  assert.deepEqual(validateGraph(next,none).errors,[]);
 }
 // And if a reference were ever left dangling, the draft check and the publish check both refuse it.
 const dangling={...chain,edges:[...chain.edges,{id:'gone',from:'b',to:'removed_step',priority:0,on:'visitor_input'}]};
 assert.ok(validateGraph(dangling,none).errors.some((e:string)=>e.includes('points to a missing node "removed_step"')));
 const web=await fixture();
 await web.web({action:'save',graph:dangling,expectedRevision:0});
 const refused=await web.web({action:'publish',expectedRevision:1});
 assert.equal(refused.status,400);assert.ok(refused.data.blockers.some((b:string)=>b.includes('points to a missing node "removed_step"')));
});

// Engage 6.1.1: the step's optional closing message ("After they finish, say") is stored on the node as closing_message,
// published with the web. An untouched flow still saves unchanged, blank removes it, and the editor states its limits.
test('6.1.1 the simple editor reads and writes a step\'s closing message, and the chat shows it once',async()=>{
 const {readFlow,writeFlow,addFlow,flowProblems}=await import('../../src/lib/simpleFlow.js');
 const {validateGraph}=await import('../../server/shared/conversation-web.ts');
 const {closingBubble,replyBubbles,closingProblem,CLOSING_OUTCOMES}=await import('../../src/lib/closingMessage.js');
 const PAUL='It has been great talking to you. We are really excited to help you with your wedding, and we look forward to meeting you in person.';
 const {graph,entry}=addFlow({routes:[],nodes:[],edges:[]},{name:'Bridal appointments',triggers:['Can I book a bridal appointment?'],response:{text:'We would love to see you.',evidence:[]},action:'calendar',closing:PAUL,
  steps:[{text:'Shall we call you back?',action:'callback_request',closing:'Speak soon.'}]});
 assert.deepEqual(validateGraph(graph,{sourceIds:new Set()}).errors,[]);
 const flow=readFlow(graph,entry);
 assert.equal(flow.closing,PAUL);assert.equal(flow.steps[0].closing,'Speak soon.');
 assert.equal(graph.nodes.find((n:any)=>n.id===entry).closing_message,PAUL,'stored on the step as written');
 assert.deepEqual(writeFlow(graph,flow),graph,'an untouched flow saves unchanged');
 const cleared=writeFlow(graph,{...flow,closing:'',steps:[{...flow.steps[0],closing:'  '}]});
 assert.equal('closing_message' in cleared.nodes.find((n:any)=>n.id===entry),false,'blank removes it');
 assert.equal(cleared.nodes.some((n:any)=>'closing_message' in n),false);
 assert.deepEqual(readFlow(GRAPH,'price').closing,'','an older flow has none');
 assert.deepEqual(writeFlow(GRAPH,readFlow(GRAPH,'price')),GRAPH,'and still saves unchanged');
 // Limits, the same as the server's.
 assert.equal(closingProblem('x'.repeat(400)),'');
 assert.match(closingProblem('x'.repeat(401)),/400 characters or fewer/);
 assert.match(closingProblem('Visit www.example.invalid'),/web address/);
 assert.ok(flowProblems({...flow,closing:'x'.repeat(401)}).some((p:string)=>/400 characters/.test(p)),'a too-long closing message stops the save');
 assert.deepEqual([...CLOSING_OUTCOMES].sort(),['calendar','callback_request'],'shown for a booking or a callback, not a booking link');
 // The chat adds it once, after the confirmation, and never twice.
 const said={id:'m1',text:PAUL,from:'step'};
 const first=[{role:'agent',content:'Your appointment request has been saved.'},...closingBubble([],said)];
 assert.deepEqual(first.map(m=>m.content),['Your appointment request has been saved.',PAUL]);
 assert.deepEqual(closingBubble(first,said),[],'once only');
 assert.deepEqual(closingBubble(first,null),[],'none set: nothing added');
 const split=replyBubbles({answer:'Saved. '+PAUL,closing:{...said,joined:true}});
 assert.deepEqual([split.answer,split.closing?.text],['Saved.',PAUL],'a spoken reply joined with it still shows two bubbles');
 assert.deepEqual(replyBubbles({answer:'Saved.'}),{answer:'Saved.',closing:null});
});
