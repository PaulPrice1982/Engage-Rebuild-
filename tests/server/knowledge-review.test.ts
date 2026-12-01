import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as review from '../../server/shared/knowledge-review.ts';
import * as handoff from '../../server/shared/handoff.ts';
import * as access from '../../server/shared/access.ts';
import * as maintenance from '../../server/shared/daily-maintenance.ts';

test('test harness reviews all readable approved workspace content and rejects unrelated access',async()=>{
 const workspace={id:'blackcaster-test',business_name:'Blackcaster Test',owner_email:'owner@example.invalid'};
 const source=(id,title,extra={})=>({id,title,workspace_id:workspace.id,approved:true,status:'ready',...extra});
 const sources=[
  ...Array.from({length:500},(_,i)=>source('a-'+i,'Reference '+i,{content:'Reference paragraph '+i})),
  source('z-current','Current prices',{replaces_source_id:'z-old'}),
  source('z-old','Old prices',{content:'Old price'}),
  source('z-draft','Draft',{approved:false,content:'Draft price'}),
  source('z-archived','Archived',{archived:true,content:'Archived price'}),
  source('z-empty','Empty source'),
  source('z-foreign','Foreign source',{workspace_id:'foreign',content:'Another customer'}),
 ];
 const {service}=memoryService({Workspace:[workspace],KnowledgeSource:sources,KnowledgeChunk:[
  {id:'1',workspace_id:workspace.id,source_id:'z-current',position:1,content:'<p>First paragraph.</p>'},
  {id:'2',workspace_id:workspace.id,source_id:'z-current',position:2,content:'Second paragraph.'},
  {id:'3',workspace_id:'foreign',source_id:'z-current',position:3,content:'Another customer'},
 ]});
 let user={email:workspace.owner_email,role:'user'};
 const client={auth:{me:async()=>user},asServiceRole:service};
 const {default:handler}=await loadSource('server/functions/getWorkspaceData/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>client},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/access.ts':access,
  '../../shared/persona.ts':{},
  '../../shared/daily-maintenance.ts':maintenance,
  '../../shared/handoff.ts':handoff,
  '../../shared/knowledge-review.ts':review,
 });
 const old=process.env.PUBLIC_ORIGIN;
 const call=()=>handler(new Request('https://engage-dev.mialab.co.uk/api/functions/getWorkspaceData',{method:'POST',body:JSON.stringify({action:'knowledgeReview',workspaceId:workspace.id})}));
 try{
  process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
  const result=await call();
  assert.equal(result.status,200);
  const data=await result.json();
  assert.equal(data.workspaceName,workspace.business_name);
  assert.equal(data.groups.length,502);
  assert.deepEqual(data.groups.find(group=>group.title==='Current prices').paragraphs,['First paragraph.','Second paragraph.']);
  assert.deepEqual(data.groups.find(group=>group.title==='Empty source').paragraphs,[]);
  assert.doesNotMatch(JSON.stringify(data),/Old price|Draft price|Archived price|Another customer/);
  const command=new Request('https://engage-dev.mialab.co.uk/api/functions/chatWithAgent',{headers:{Origin:process.env.PUBLIC_ORIGIN}});
  assert.equal((await (await review.knowledgeReviewTurn(command,{testHarness:true,message:'Please review knowledge.'},client,workspace.id)).json()).knowledgeReview,true);
  assert.equal(await review.knowledgeReviewTurn(command,{message:'Review knowledge'},client,workspace.id),null);
  assert.equal(await review.knowledgeReviewTurn(new Request(command.url,{headers:{Origin:'https://example.invalid'}}),{testHarness:true,message:'Review knowledge'},client,workspace.id),null);
  user={email:'outsider@example.invalid',role:'user'};
  assert.equal((await call()).status,403);
  assert.equal((await review.knowledgeReviewTurn(command,{testHarness:true,message:'Review knowledge'},client,workspace.id)).status,403);
  user={email:workspace.owner_email,role:'user'};
  process.env.PUBLIC_ORIGIN='https://engage.example.invalid';
  assert.equal((await call()).status,404);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
