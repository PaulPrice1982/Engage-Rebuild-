// Learning suggestions: editable before adoption and afterwards, informed by approved knowledge, and never thrown
// away while the business has not acted on them.
// Spec v3.1 MIG-01: Suggested behaviour updates are retired by default. These checks cover the old feature, which must
// still work in the 'off' rollback stage, so they run in that stage (changed because the default changed).
process.env.ENGAGE_GUIDANCE_RETIREMENT='off';
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {knowledgeDigest} from '../../server/shared/learning.ts';

const WORKSPACE={id:'A',owner_email:'owner@example.invalid',sector:'bridal'};
const SOURCES=[
 {id:'s1',workspace_id:'A',title:'Alterations guide',status:'ready',approved:true},
 {id:'s2',workspace_id:'A',title:'Appointments',status:'ready',approved:true},
 {id:'draft',workspace_id:'A',title:'Unapproved price list',status:'ready',approved:false},
 {id:'foreign',workspace_id:'B',title:'Other business',status:'ready',approved:true},
];
const CHUNKS=[
 {id:'c1',workspace_id:'A',source_id:'s1',position:0,content:'Alterations are done in house by our seamstress and usually need three fittings.'},
 {id:'c2',workspace_id:'A',source_id:'s2',position:0,content:'Appointments last ninety minutes and you may bring two guests.'},
 {id:'c3',workspace_id:'A',source_id:'draft',position:0,content:'SECRET-DRAFT gowns start at a price not yet approved.'},
 {id:'c4',workspace_id:'B',source_id:'foreign',position:0,content:'SECRET-B another business.'},
];

async function harness({messages=[] as any[],insights=[] as any[],guidance=[] as any[],drafts=[] as any[]}={}){
 const {service,tables}=memoryService({Workspace:[WORKSPACE,{id:'B',owner_email:'b@example.invalid'}],KnowledgeSource:SOURCES,KnowledgeChunk:CHUNKS,Message:messages,LearningInsight:insights,AgentGuidance:guidance,SectorInsight:[]});
 const prompts:string[]=[];let user:any={email:'owner@example.invalid',role:'user'};
 const {default:handler,analyseWorkspace}=await loadSource('server/functions/manageLearning/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/ai.ts':{generateEvidence:async(_service:any,_workspace:any,request:any)=>{prompts.push(request.prompt);return {insights:drafts};}},
 });
 const call=async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageLearning',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:res.status,data:await res.json()};};
 return {tables,call,prompts,analyseWorkspace,service,setUser:(next:any)=>{user=next;}};
}

test('a suggestion can be reworded before it is adopted, and the saved wording is trimmed and limited',async()=>{
 const {tables,call}=await harness({insights:[{id:'i1',workspace_id:'A',title:'Ask about dates',guidance:'Ask for the wedding date early.',status:'suggested'}]});
 const long='  Ask   for the wedding date before   suggesting gowns, then offer an appointment. '+'x'.repeat(800);
 const r=await call({action:'adopt',insightId:'i1',title:'  Wedding   date first  ',guidance:long});
 assert.equal(r.status,200);
 const saved=tables.AgentGuidance[0];
 assert.equal(saved.title,'Wedding date first');
 assert.equal(saved.guidance.length,600,'the same 600 character limit as drafted guidance');
 assert.ok(saved.guidance.startsWith('Ask for the wedding date before suggesting gowns'));
 assert.equal(tables.LearningInsight[0].status,'adopted');assert.equal(tables.LearningInsight[0].edited,true);
 assert.equal((await call({action:'adopt',insightId:'i1',guidance:'Too late.'})).data.status,'adopted','adopting twice changes nothing');
 const empty=await harness({insights:[{id:'i2',workspace_id:'A',title:'T',guidance:'Drafted wording.',status:'suggested'}]});
 assert.equal((await empty.call({action:'adopt',insightId:'i2',title:'T',guidance:'   '})).status,400,'an emptied suggestion cannot be adopted');
 const unchanged=await harness({insights:[{id:'i3',workspace_id:'A',title:'Keep',guidance:'Keep the drafted wording as it is.',status:'suggested'}]});
 await unchanged.call({action:'adopt',insightId:'i3'});
 assert.equal(unchanged.tables.AgentGuidance[0].guidance,'Keep the drafted wording as it is.','without edits the drafted wording is adopted as before');
});

test('adopted guidance can be edited later, only in its own workspace, and shared sector guidance is not edited here',async()=>{
 const {tables,call}=await harness({guidance:[
  {id:'g1',workspace_id:'A',title:'Old',guidance:'Old wording for the assistant.',origin:'client_learning',status:'adopted'},
  {id:'g2',workspace_id:'A',title:'Shared',guidance:'Shared wording.',origin:'sector_learning',status:'adopted'},
  {id:'g3',workspace_id:'B',title:'Foreign',guidance:'Another business.',origin:'client_learning',status:'adopted'},
 ]});
 let r=await call({action:'edit_guidance',guidanceId:'g1',title:'New title',guidance:'  New wording:   offer an appointment after two questions. '});
 assert.equal(r.status,200);
 assert.equal(tables.AgentGuidance[0].guidance,'New wording: offer an appointment after two questions.');
 assert.equal(tables.AgentGuidance[0].title,'New title');assert.equal(tables.AgentGuidance[0].edited_by,'owner@example.invalid');
 r=await call({action:'edit_guidance',guidanceId:'g2',guidance:'Changed shared wording.'});
 assert.equal(r.status,400);assert.equal(tables.AgentGuidance[1].guidance,'Shared wording.');
 r=await call({action:'edit_guidance',guidanceId:'g3',guidance:'Changed by another business.'});
 assert.equal(r.status,404);assert.equal(tables.AgentGuidance[2].guidance,'Another business.');
});

test('the knowledge digest uses approved sources only and prefers excerpts that match what visitors asked',()=>{
 const approved=SOURCES.filter(s=>s.workspace_id==='A'&&s.approved);
 const digest=knowledgeDigest(approved,CHUNKS,['Do you do alterations in house?']);
 assert.deepEqual(digest.map(item=>item.title),['Alterations guide']);
 const all=knowledgeDigest(approved,CHUNKS,[]);
 assert.deepEqual(all.map(item=>item.title).sort(),['Alterations guide','Appointments'],'with no signals the opening of each source is used');
 assert.ok(!JSON.stringify(all).includes('SECRET'),'unapproved and foreign knowledge never appears');
});

test('with no conversations yet, suggestions are drafted from approved knowledge alone',async()=>{
 const {tables,call,prompts}=await harness({drafts:[{title:'Point to the alterations guide',guidance:'When visitors ask about alterations, answer from the approved source Alterations guide.',rationale:'Documented service.',evidence_indexes:[],knowledge_indexes:[1,9]}]});
 const r=await call({action:'analyse'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.match(prompts[0],/APPROVED KNOWLEDGE \(JSON\)/);
 assert.match(prompts[0],/Alterations guide/);assert.match(prompts[0],/no visitor conversations yet/);
 assert.ok(!prompts[0].includes('SECRET'),'only approved, own-workspace knowledge reaches the analysis');
 assert.deepEqual(tables.LearningInsight[0].knowledge_titles,['Alterations guide'],'only knowledge entries that exist are recorded');
 assert.equal(r.data.scanned.knowledge,2);
 const none=memoryService({Workspace:[WORKSPACE],KnowledgeSource:[],KnowledgeChunk:[],Message:[],LearningInsight:[]});
 const {default:h2}=await loadSource('server/functions/manageLearning/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:none.service})},
  '../../shared/pilot.ts':{requestUser:async()=>({email:'owner@example.invalid',role:'user'})},
  '../../shared/ai.ts':{generateEvidence:async()=>{throw Error('Not expected.');}},
 });
 const empty=await h2(new Request('https://engage.example/x',{method:'POST',body:JSON.stringify({workspaceId:'A',action:'analyse'})}));
 assert.equal(empty.status,400);assert.match((await empty.json()).error,/no conversations or approved knowledge/);
});

test('a new analysis keeps suggestions not yet acted on and adds only new titles',async()=>{
 const messages=[
  {id:'m1',workspace_id:'A',conversation_id:'c1',role:'visitor',content:'Do you do alterations in house?',created_date:'2026-12-01T10:00:00Z'},
  {id:'m2',workspace_id:'A',conversation_id:'c1',role:'agent',content:'I am not sure.',grounded:false,created_date:'2026-12-01T10:00:01Z'},
 ];
 const {tables,call,prompts}=await harness({messages,
  insights:[
   {id:'old',workspace_id:'A',title:'Ask about dates',guidance:'Ask for the date.',status:'suggested',created_date:'2026-11-01T00:00:00Z'},
   {id:'gone',workspace_id:'A',title:'Offer a call back',guidance:'Offer a call back.',status:'dismissed',created_date:'2026-11-01T00:00:00Z'},
  ],
  drafts:[
   {title:'ask about DATES',guidance:'Duplicate of a waiting suggestion.',rationale:'',evidence_indexes:[]},
   {title:'Offer a call back',guidance:'Duplicate of a dismissed suggestion.',rationale:'',evidence_indexes:[]},
   {title:'Use the alterations guide',guidance:'Answer alteration questions from the Alterations guide.',rationale:'Unanswered alteration questions.',evidence_indexes:[1],knowledge_indexes:[1]},
  ]});
 const r=await call({action:'analyse'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.match(prompts[0],/Do you do alterations in house\?/);assert.match(prompts[0],/Alterations guide/);
 assert.deepEqual(r.data.insights.map((i:any)=>i.title),['Use the alterations guide']);
 assert.equal(r.data.duplicates,2);
 assert.ok(tables.LearningInsight.some((i:any)=>i.id==='old'&&i.status==='suggested'),'the waiting suggestion is kept');
 assert.deepEqual(r.data.insights[0].evidence,['Do you do alterations in house?']);
 const again=await call({action:'analyse'});
 assert.equal(again.status,200);assert.deepEqual(again.data.insights,[],'running again adds nothing already listed');
 assert.equal(tables.LearningInsight.filter((i:any)=>i.status==='suggested').length,2);
});
