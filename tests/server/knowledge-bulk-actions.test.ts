import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as access from '../../server/shared/access.ts';
import * as guards from '../../server/shared/guardrails.ts';
import * as maintenance from '../../server/shared/daily-maintenance.ts';
import * as website from '../../server/shared/website-workflow.ts';

test('bulk knowledge changes apply only to the selected workspace and delete needs confirmation',async()=>{
 const file='local-private:'+'a'.repeat(48)+'.pdf';
 const source=(id,extra={})=>({id,workspace_id:'A',status:'ready',...extra});
 const {service,tables}=memoryService({
  Workspace:[{id:'A',owner_email:'owner@example.invalid'}],
  KnowledgeSource:[source('a',{approved:true,file_uri:file}),source('b',{archived:true,approved:false,replaces_source_id:'a'}),source('foreign',{workspace_id:'B',approved:true})],
  KnowledgeChunk:[{id:'a-c',workspace_id:'A',source_id:'a'},{id:'b-c',workspace_id:'B',source_id:'a'}],
 });
 const knowledge=service.entities.KnowledgeSource;
 const entities=new Proxy(service.entities,{get(target,key){return key==='KnowledgeSource'?{...knowledge,updateMany:async(filter,changes)=>{
  for(const source of await knowledge.filter(filter,'id',1000))await knowledge.update(source.id,changes);
 }}:target[key];}});
 const {default:handler}=await loadSource('server/functions/manageKnowledgeSource/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities}})},
  '../../shared/pilot.ts':{requestUser:async()=>({email:'owner@example.invalid',role:'user'})},
  '../../shared/access.ts':access,'../../shared/guardrails.ts':guards,
  '../../shared/daily-maintenance.ts':maintenance,'../../shared/website-workflow.ts':website,
 });
 const call=async(action,sourceIds,extra={})=>{
  const res=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageKnowledgeSource',{method:'POST',body:JSON.stringify({action,sourceIds,workspaceId:'A',...extra})}));
  return {status:res.status,data:await res.json()};
 };
 assert.deepEqual((await call('archiveMany',['a','b','foreign'])).data,{ok:true,updated:1,skipped:2});
 assert.equal((await knowledge.get('a')).approved,false);
 assert.deepEqual((await call('restoreMany',['b','foreign'])).data,{ok:true,updated:1,skipped:1});
 assert.equal((await knowledge.get('b')).approved,false);
 assert.equal((await call('deleteMany',['a','foreign'])).status,400);
 assert.equal((await knowledge.get('a')).archived,true);
 assert.deepEqual((await call('deleteMany',['a','foreign'],{confirmed:true})).data,{ok:true,updated:1,skipped:1});
 await assert.rejects(knowledge.get('a'));
 assert.equal((await knowledge.get('b')).replaces_source_id,'');
 assert.equal((await knowledge.get('foreign')).approved,true);
 assert.deepEqual(tables.KnowledgeChunk.map(chunk=>chunk.id),['b-c']);
 assert.deepEqual(tables.CustomerErasure[0].file_keys,[file.slice(14)]);
 assert.equal(tables.CustomerErasure[0].status,'pending_files');
 assert.equal((await call('approveMany',['b','foreign'])).data.approved,1);
});
