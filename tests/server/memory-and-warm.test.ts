// v0.12: after the API starts, and daily, every active workspace's Detent Memory is relearned and its likely questions
// pre-answered, on any host. A failure in one workspace never stops the others. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {refreshAll} from '../../server/runtime/memory-and-warm.ts';

test('every active workspace is relearned and warmed; a failing one is counted and skipped',async()=>{
 const {service}=memoryService({Workspace:[{id:'a',status:'active'},{id:'b',status:'active'},{id:'c',status:'archived'}]});
 const warmed:string[]=[];
 const result=await refreshAll(service,{
  refresh:async(_s:any,workspace:any)=>{if(workspace.id==='b')throw Error('boom');return {memory:{learned_questions:[{question:'Do you do alterations?',count:2}]}};},
  config:async()=>null,
  warm:(_s:any,workspace:any)=>warmed.push(workspace.id+':'+workspace.detent_memory.learned_questions.length)});
 assert.deepEqual(result,{workspaces:1,failed:1});
 assert.deepEqual(warmed,['a:1'],'Archived workspaces are left alone; the warm-up sees the fresh memory');
});
