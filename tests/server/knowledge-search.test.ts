import test from 'node:test';
import assert from 'node:assert/strict';
import {buildKnowledgeSearch,directKnowledgeSearch} from '../../server/shared/knowledge-search.ts';
import {workspaceKnowledgeSearch} from '../../server/shared/knowledge-review.ts';
import {readableChunks} from '../../server/shared/knowledge.ts';

test('indexed search preserves ranked passages, substrings, title matches, ties and broad fallback',()=>{
 const chunks=readableChunks([
  {id:'shop',source_id:'boutique',source_title:'Bridal boutique',content:'<p>We help brides choose wedding dresses and offer bridal appointments.</p>'},
  {id:'marion',source_id:'marion',source_title:'Marion — WONA Concept',content:'An embroidered gown with a detachable train. Listed fixture price: £1,234.'},
  {id:'dress',source_id:'dress',source_title:'Another gown',content:'A wedding dress with a simple train.'},
  {id:'tie',source_id:'tie',source_title:'Another gown',content:'A wedding dress with a simple train.'},
 ]);
 const direct=directKnowledgeSearch(chunks),indexed=buildKnowledgeSearch(chunks)!;
 for(const [query,broad] of [['What do you do?',true],['what dresses have you got',false],['Marion Wona Concept dress',false],['embroider',false],['phantom',false],['simple train',false]] as const){
  assert.deepEqual(indexed(query,broad),direct(query,broad),query);
 }
 assert.equal(indexed('Marion Wona Concept',false)[0].id,'marion');
});

test('workspace search reflects approval, archival, restoration, replacement and deletion without sharing evidence',async()=>{
 type Source={id:string;workspace_id:string;title:string;content:string;status:string;approved:boolean;archived:boolean;replaces_source_id?:string};
 const original:Source={id:'original',workspace_id:'search-A',title:'Marion',content:'A gown described as satin.',status:'ready',approved:true,archived:false};
 const replacement:Source={...original,id:'replacement',content:'A gown described as lace.',approved:false,replaces_source_id:original.id};
 const other:Source={...original,id:'elsewhere',workspace_id:'search-B',content:'A gown described as velvet.'};
 let sources=[original,replacement,other], sourceReads=0;
 const service={entities:{KnowledgeSource:{filter:async()=>{sourceReads++;return sources;}},KnowledgeChunk:{filter:async()=>[]}},
  knowledgeSourceRevision:async id=>JSON.stringify(sources.filter(s=>s.workspace_id===id&&s.status==='ready'&&s.approved&&!s.archived))};
 const search=async(id='search-A')=>workspaceKnowledgeSearch(service,id);
 const contents=lookup=>lookup.search('gown',false).map(chunk=>chunk.content);
 assert.deepEqual(contents(await search()),[original.content]);
 assert.equal((await search()).indexStatus,'reused');
 assert.equal(sourceReads,1);
 assert.deepEqual(contents(await search('search-B')),[other.content]);
 original.archived=true;original.approved=false;
 assert.deepEqual(contents(await search()),[]);
 original.archived=false;
 assert.deepEqual(contents(await search()),[]);
 original.approved=true;
 assert.deepEqual(contents(await search()),[original.content]);
 replacement.approved=true;
 assert.deepEqual(contents(await search()),[replacement.content]);
 sources=sources.filter(s=>s.workspace_id!=='search-A');
 assert.deepEqual(contents(await search()),[]);
 assert.equal((await search('search-B')).indexStatus,'reused');
});
