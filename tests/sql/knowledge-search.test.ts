import test from 'node:test';
import assert from 'node:assert/strict';
import {closeDatabase,entities,knowledgeSourceRevision} from '../../server/runtime/store.ts';
import {workspaceKnowledgeSearch} from '../../server/shared/knowledge-review.ts';
import {indexKnowledge} from '../../server/shared/knowledge.ts';

test('SQL source revision controls search over imported and inline approved knowledge',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Knowledge search tests require a disposable EngageTest database.');
 const workspace={id:'synthetic-sql-search-'+crypto.randomUUID(),auto_approve_sources:true};
 const service={entities:entities(),knowledgeSourceRevision};
 const sources=service.entities.KnowledgeSource,chunks=service.entities.KnowledgeChunk;
 const search=()=>workspaceKnowledgeSearch(service,workspace.id);
 try{
  assert.equal((await search()).indexStatus,'empty');
  const imported=await indexKnowledge({asServiceRole:service},workspace,{type:'document',title:'Synthetic collection',text:'Our sample Isolde gown has satin sleeves.'});
  const built=await search();
  assert.equal(built.indexStatus,'built');
  assert.equal(built.search('Isolde',false)[0].source_id,imported.id);
  assert.equal((await search()).indexStatus,'reused');
  await sources.update(imported.id,{approved:false,archived:true});
  assert.equal((await search()).indexStatus,'empty');
  await sources.update(imported.id,{archived:false});
  assert.equal((await search()).indexStatus,'empty');
  await sources.update(imported.id,{approved:true});
  const replacement=await sources.create({workspace_id:workspace.id,type:'text',title:'Synthetic collection',content:'The sample Isolde gown has lace sleeves.',status:'ready',approved:true,replaces_source_id:imported.id});
  const updated=(await search()).search('Isolde',false);
  assert.deepEqual(updated.map(chunk=>chunk.source_id),[replacement.id]);
  await sources.update(replacement.id,{content:'The sample Isolde gown has embroidered sleeves.'});
  assert.match((await search()).search('Isolde',false)[0].content,/embroidered/);
  await sources.deleteMany({workspace_id:workspace.id});
  assert.equal((await search()).indexStatus,'empty');
 }finally{
  await chunks.deleteMany({workspace_id:workspace.id});
  await sources.deleteMany({workspace_id:workspace.id});
  await closeDatabase();
 }
});
