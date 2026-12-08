// The local container copy (DB_ENGINE=sqlite): the same entity layer, filters and locks the product uses, on SQLite.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-sqlite-'));
process.env.DB_ENGINE='sqlite';process.env.SQLITE_PATH=join(dir,'engage.sqlite');
const store=await import('../../server/runtime/store.ts');
const {compileFilter}=await import('../../server/runtime/sql-filter.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

test('entities save, filter, count, update and delete on SQLite',async()=>{
 const sources=store.entity('KnowledgeSource');
 const a=await sources.create({workspace_id:'w1',title:'Gown catalogue',status:'ready',approved:true,archived:false,chunk_count:12,page_urls:['https://a.example/x']});
 const b=await sources.create({workspace_id:'w1',title:'FAQs',status:'processing',approved:false,chunk_count:3});
 await sources.create({workspace_id:'w2',title:'Other tenant',status:'ready',approved:true,chunk_count:40});
 assert.ok(a.id&&a.created_date&&a.updated_date);
 assert.deepEqual((await sources.filter({workspace_id:'w1'},'title')).map((s:any)=>s.title),['FAQs','Gown catalogue']);
 assert.equal((await sources.filter({workspace_id:'w1',approved:true})).length,1,'booleans match as SQL Server does');
 assert.equal((await sources.filter({workspace_id:'w1',chunk_count:{$gte:10}})).length,1,'numbers compare as numbers');
 assert.equal((await sources.filter({title:{$regex:'gown'}})).length,1,'searches ignore case');
 assert.equal((await sources.filter({title:{$regex:'50%_off'}})).length,0,'search wildcards are literal');
 assert.equal((await sources.filter({status:{$in:['ready','processing']},workspace_id:'w1'})).length,2);
 assert.equal((await sources.filter({page_urls:{$in:['https://a.example/x']}})).length,1,'array membership');
 assert.equal((await sources.filter({archived:{$ne:true},workspace_id:'w1'})).length,2,'$ne includes missing fields');
 assert.equal((await sources.filter({},'-created_date',2,1)).length,2,'limit and skip');
 assert.equal(await sources.count({workspace_id:'w1'}),2);
 const updated=await sources.update(b.id,{status:'ready',approved:true});
 assert.equal(updated.status,'ready');assert.equal(updated.title,'FAQs','update merges fields');
 assert.ok(await store.knowledgeSourceRevision('w1'),'approved ready knowledge has a fingerprint');
 const before=await store.knowledgeSourceRevision('w1');
 await sources.update(b.id,{title:'FAQs v2'});
 assert.notEqual(await store.knowledgeSourceRevision('w1'),before,'the fingerprint changes when knowledge changes');
 assert.equal(await store.knowledgeSourceRevision('nobody'),'');
 assert.deepEqual(await sources.delete(b.id),{id:b.id});
 await assert.rejects(sources.get(b.id),/Record not found/);
 const many=await store.entity('KnowledgeChunk').bulkCreate([{workspace_id:'w1',source_id:a.id,content:'one',position:0},{workspace_id:'w1',source_id:a.id,content:'two',position:1}]);
 assert.equal(many.length,2);
 assert.deepEqual(await store.entity('KnowledgeChunk').deleteMany({source_id:a.id}),{deleted_count:2});
});

test('atomic serialises work on the same key and nests without deadlock',async()=>{
 const order:string[]=[];
 const slow=store.atomic('k',async()=>{order.push('a start');await new Promise(r=>setTimeout(r,30));order.push('a end');});
 const fast=store.atomic('k',async()=>{order.push('b');});
 const other=store.atomic('other',async()=>{order.push('other');});
 await Promise.all([slow,fast,other]);
 assert.deepEqual(order.filter(x=>x!=='other'),['a start','a end','b']);
 assert.ok(order.indexOf('other')<order.indexOf('a end'),'a different key does not wait');
 assert.equal(await store.atomic('outer',()=>store.atomic('outer',async()=>'nested')),'nested');
});

test('hand-written health checks run on SQLite',async()=>{
 const result=await store.query('SELECT TOP 1 id FROM [engage].[Workspace]');
 assert.ok(Array.isArray(result.recordset));
});

test('SQL Server filters are unchanged',()=>{
 assert.equal(compileFilter({workspace_id:'w1'}).text,"(JSON_VALUE([data], '$.workspace_id') = @p0)");
});

// Speed (lat-db): create and update return the row as written instead of reading it straight back; what they return
// must be exactly what a read returns, and a write is one statement fewer.
test('create and update return exactly what a read returns, without reading the row back',async()=>{
 const items=store.entity('KnowledgeSource');
 const before=store.queryStats.total;
 const made=await items.create({workspace_id:'w9',title:'Price list',status:'ready',approved:true,chunk_count:2,page_urls:['https://a.example/p'],archived:false});
 assert.equal(store.queryStats.total-before,1,'a create is one statement (the insert)');
 assert.deepEqual(made,await items.get(made.id),'a create returns what a read returns');
 assert.deepEqual(Object.keys(made),Object.keys(await items.get(made.id)),'in the same order');
 await new Promise(r=>setTimeout(r,5));
 const mid=store.queryStats.total;
 const changed=await items.update(made.id,{title:'Price list 2026',chunk_count:3});
 assert.equal(store.queryStats.total-mid,2,'an update is two statements (the read it merges into, and the write)');
 assert.deepEqual(changed,await items.get(made.id),'an update returns what a read returns');
 assert.equal(changed.created_date,made.created_date,'the creation time is kept');
 assert.ok(changed.updated_date>made.updated_date,'the update time moves on');
 assert.equal(changed.page_urls[0],'https://a.example/p','fields not in the update are kept');
 await items.delete(made.id);
 await assert.rejects(()=>items.update(made.id,{title:'gone'}),/Record not found/,'a missing row is still a 404');
});
