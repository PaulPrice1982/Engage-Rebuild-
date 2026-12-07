// v0.7 uploads: the screen never says ready while the server is still working, and always shows the server's true
// state. Status transitions, a reload and a second server instance (a separate process on the same SQLite file) seeing
// the same state, the stuck-job deadline, duplicates (same request, same file, double save, two people editing at
// once), and the reply path finding new knowledge (and only once it is in use) on every instance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const dir=mkdtempSync(join(tmpdir(),'engage-uploads-'));
const env={DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_JOB_LEASE_MS:'5000',ENGAGE_JOB_STUCK_MS:'60000'};
Object.assign(process.env,env);
const store=await import('../../server/runtime/store.ts');
const jobs=await import('../../server/shared/jobs.ts');
const {workspaceJobsView,POLL}=await import('../../server/shared/upload-status.ts');
const {idempotentSave}=await import('../../server/shared/idempotent-save.ts');
const {readUpload,noSourceMessage,sourceFields}=await import('../../server/shared/knowledge-ingest.ts');
const {indexKnowledge,activateSources}=await import('../../server/shared/knowledge.ts');
const {createWorkspaceSearchCache}=await import('../../server/shared/knowledge-search.ts');
const {approvedWorkspaceSources,workspaceKnowledgeChunks}=await import('../../server/shared/knowledge-review.ts');
const {CORE_TTL_MS}=await import('../../server/shared/live-core.ts');
const {loadSource}=await import('./helpers/load-source.ts');
const {configureAnswerCache,memoryAnswerStore}=await import('../../server/shared/answer-cache.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const {enqueueUpload,claimNextJob,runUploadJob,publicJob,failStuckJobs,dismissJob,retryJob,mutateJob}=jobs;
const service={entities:store.entities('test'),knowledgeSourceRevision:store.knowledgeSourceRevision,atomic:store.atomic};
const deps={service,extract:async()=>{throw new Error('no documents in these tests');},readUpload,noSourceMessage,sourceFields,indexKnowledge,activateSources};
const csv=(seed:string,rows=3)=>'Item,Price,Notes\n'+Array.from({length:rows},(_v,i)=>seed+' item '+i+',£'+(100+i)+',Hand finished detail '+seed+' '+i+'. '.repeat(3)).join('\n')+'\n';
// Each row carries a long note, so every row is a chunk of its own and a large file is written in several batches.
const bigCsv=(rows:number)=>'Item,Price,Notes\n'+Array.from({length:rows},(_v,i)=>'Gown '+i+',£'+(1000+i)+','+('Hand finished lace detail number '+i+'. ').repeat(30)).join('\n')+'\n';
const user={email:'owner@example.invalid'};
const newWorkspace=(name:string,extra:any={})=>service.entities.Workspace.create({name,owner_email:user.email,status:'active',embed_key:'k-'+name,...extra});
const view=async(id:string)=>(await workspaceJobsView(id)).jobs;
const sourcesOf=(id:string)=>service.entities.KnowledgeSource.filter({workspace_id:id});

test('status runs Received, Queued, Processing (percent and step), then Ready; in use only once approved',async()=>{
 const ws=await newWorkspace('transitions');
 const {job}=await enqueueUpload({workspace:ws,user,requestId:'t-1',files:[{name:'Prices.csv',bytes:Buffer.from(bigCsv(250))}]});
 assert.equal(job.state,'queued');assert.equal(job.files[0].state,'received','the file is stored and waiting');assert.equal(job.progress.percent,0);
 let page=await workspaceJobsView(ws.id);
 assert.equal(page.jobs[0].state,'queued');assert.equal(page.poll_after_ms,POLL.queued,'the page is asked to look again while something is queued');
 const seen:any[]=[];
 const watching={...service,entities:new Proxy(service.entities,{get:(t,name:string)=>{const e=(t as any)[name];if(name!=='KnowledgeChunk')return e;return {...e,bulkCreate:async(rows:any[])=>{
  const during=(await view(ws.id))[0];seen.push({state:during.state,file:during.files[0].state,percent:during.progress.percent,stage:during.stage,poll:(await workspaceJobsView(ws.id)).poll_after_ms,
   revision:await store.knowledgeSourceRevision(ws.id),rows:(await sourcesOf(ws.id)).map((s:any)=>s.status)});
  return e.bulkCreate(rows);}};}})};
 const done=await runUploadJob(await claimNextJob({owner:'w1'}),{...deps,service:watching,owner:'w1'});
 assert.ok(seen.length>=3);
 assert.ok(seen.every(s=>s.state==='processing'&&s.file==='processing'&&s.percent<100&&s.poll===POLL.running),'while it works it is processing, never ready, never 100%');
 assert.ok(seen.every(s=>/^reading |^indexing|^starting/.test(s.stage)||s.stage.startsWith('reading')),'the step is reported');
 assert.ok(seen.every(s=>s.revision===''&&s.rows.every((r:string)=>r==='processing')),'nothing the assistant reads changes while processing');
 assert.equal(done.status,'completed');
 page=await workspaceJobsView(ws.id);
 const ready=page.jobs[0];
 assert.equal(ready.state,'ready');assert.equal(ready.files[0].state,'ready');assert.equal(ready.progress.percent,100);
 assert.equal(ready.ready_detail,'awaiting_approval','finished but not in use: it waits for approval, and the page says so');
 assert.equal(ready.files[0].sources[0].in_use,false);assert.equal(page.poll_after_ms,null,'nothing active: the page stops asking');
 assert.equal(await store.knowledgeSourceRevision(ws.id),'','still not used by the reply path');
 const source=(await sourcesOf(ws.id))[0];
 await service.entities.KnowledgeSource.update(source.id,{approved:true,approved_by:user.email,approved_at:new Date().toISOString()});
 const after=(await view(ws.id))[0];
 assert.equal(after.ready_detail,'in_use');assert.equal(after.files[0].sources[0].in_use,true,'in use exactly when the reply path will use it');
 assert.notEqual(await store.knowledgeSourceRevision(ws.id),'');
});

test('with auto approve the finished upload is in use at once; a partial failure is reported per file',async()=>{
 const ws=await newWorkspace('auto',{auto_approve_sources:true});
 await enqueueUpload({workspace:ws,user,files:[{name:'A.csv',bytes:Buffer.from(csv('a'))},{name:'Broken.zip',bytes:Buffer.from('not a zip')},{name:'C.csv',bytes:Buffer.from(csv('c'))}]});
 const done=await runUploadJob(await claimNextJob({owner:'w1'}),{...deps,owner:'w1'});
 assert.equal(done.status,'partially_failed');
 const shown=(await view(ws.id))[0];
 assert.equal(shown.state,'partly_failed');
 assert.deepEqual(shown.files.map((f:any)=>f.state),['ready','failed','ready'],'each file has its own outcome');
 assert.ok(shown.files[1].error.length>10&&!/at |\/|sql/i.test(shown.files[1].error),'the failed file has a plain reason');
 assert.equal(shown.ready_detail,'in_use');assert.equal(shown.can_retry,true);assert.equal(shown.can_remove,true);
});

test('a reload and a second server instance (another process on the same database) show the same true state',async()=>{
 const ws=await newWorkspace('instances');
 const {job}=await enqueueUpload({workspace:ws,user,requestId:'i-1',files:[{name:'Menu.csv',bytes:Buffer.from(csv('menu'))}]});
 // Instance B: a separate Node process with its own memory reads the job, then works it to the end.
 const code=`
  const jobs=await import(${JSON.stringify(resolve('server/shared/jobs.ts'))});
  const status=await import(${JSON.stringify(resolve('server/shared/upload-status.ts'))});
  const store=await import(${JSON.stringify(resolve('server/runtime/store.ts'))});
  const ingest=await import(${JSON.stringify(resolve('server/shared/knowledge-ingest.ts'))});
  const knowledge=await import(${JSON.stringify(resolve('server/shared/knowledge.ts'))});
  const before=(await status.workspaceJobsView(process.env.WS)).jobs.map(j=>[j.id,j.state]);
  const claimed=await jobs.claimNextJob({owner:'instance-b'});
  const done=await jobs.runUploadJob(claimed,{service:{entities:store.entities('b')},owner:'instance-b',extract:async()=>{throw new Error('x');},readUpload:ingest.readUpload,noSourceMessage:ingest.noSourceMessage,sourceFields:ingest.sourceFields,indexKnowledge:knowledge.indexKnowledge,activateSources:knowledge.activateSources});
  const after=(await status.workspaceJobsView(process.env.WS)).jobs.map(j=>[j.id,j.state,j.ready_detail]);
  await store.closeDatabase();
  console.log(JSON.stringify({before,owner:done.lease_owner,events:done.events.map(e=>e.owner||'').filter(Boolean),after}));`;
 const child=spawnSync(process.execPath,['--no-warnings','--import','tsx','--input-type=module','-e',code],{env:{...process.env,...env,WS:ws.id},encoding:'utf8',timeout:120000});
 assert.equal(child.status,0,child.stderr);
 const b=JSON.parse(child.stdout.trim().split('\n').at(-1));
 assert.deepEqual(b.before,[[job.id,'queued']],'instance B saw the job instance A queued');
 assert.ok(b.events.includes('instance-b'),'instance B did the work');
 // Instance A (this process) never ran the job and holds no job state in memory: it reads the same answer.
 const a=(await view(ws.id)).map((j:any)=>[j.id,j.state,j.ready_detail]);
 assert.deepEqual(a,b.after,'both instances report the same state');
 assert.deepEqual(a,[[job.id,'ready','awaiting_approval']]);
 // A reload is just another read: the same again.
 assert.deepEqual((await view(ws.id)).map((j:any)=>[j.id,j.state,j.ready_detail]),a);
});

test('a job no worker is running is marked failed at its deadline, with retry and remove, not left spinning',async()=>{
 const ws=await newWorkspace('stuck');
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'Hours.csv',bytes:Buffer.from(csv('hours'))}]});
 const claimed=await claimNextJob({owner:'ghost'});assert.equal(claimed.id,job.id);
 // The worker staged a source and then stopped (process killed): nothing renews the lease.
 const staged=await service.entities.KnowledgeSource.create({workspace_id:ws.id,title:'Hours.csv',type:'document',status:'processing',approved:false,archived:false,chunk_count:1});
 await service.entities.KnowledgeChunk.create({workspace_id:ws.id,source_id:staged.id,content:'Staged',search_text:'staged',position:0});
 await mutateJob(job.id,(row:any)=>({files:row.files.map((f:any)=>({...f,stage:'indexing',sources:[{id:staged.id,title:'Hours.csv',chunk_count:1,live:false}]}))}));
 const lease=Date.parse(claimed.lease_expires_at);
 const early=publicJob(await store.entity('BackgroundJob').get(job.id),{at:lease+1000});
 assert.equal(early.state,'processing');assert.equal(early.stalled,true,'shown as paused, with its deadline');assert.ok(early.deadline_at);
 assert.equal((await failStuckJobs({workspaceId:ws.id,at:lease+1000})).length,0,'not before the deadline');
 const stopped=await failStuckJobs({workspaceId:ws.id,at:Date.parse(early.deadline_at)+1});
 assert.equal(stopped.length,1);
 const shown=publicJob(stopped[0]);
 assert.equal(shown.state,'failed');assert.match(shown.error,/stopped responding/);assert.match(shown.files[0].error,/Retry it, or remove it/);
 assert.equal(shown.can_retry,true);assert.equal(shown.can_remove,true);
 assert.equal((await sourcesOf(ws.id)).length,0,'what it had staged is removed; it was never in use');
 assert.equal((await service.entities.KnowledgeChunk.filter({source_id:staged.id})).length,0);
 // The worker comes back late: its lease is gone, so it cannot overwrite the failure.
 await assert.rejects(()=>jobs.heartbeat(job.id,'ghost',{}),jobs.LeaseLost);
 // Retry runs it again from the saved file; Remove hides a finished job.
 assert.equal((await retryJob(job.id)).status,'queued');
 const done=await runUploadJob(await claimNextJob({owner:'w2'}),{...deps,owner:'w2'});
 assert.equal(done.status,'completed');
 await dismissJob(job.id);
 assert.equal((await view(ws.id)).length,0,'removed jobs no longer show');
 assert.equal((await sourcesOf(ws.id)).length,1,'removing the job card keeps knowledge that went in');
});

test('the deadline also applies through the page read when no worker runs at all',async()=>{
 const ws=await newWorkspace('noworker');
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'X.csv',bytes:Buffer.from(csv('x'))}]});
 await claimNextJob({owner:'gone',at:Date.now()-10*60_000});
 await mutateJob(job.id,()=>({heartbeat_at:new Date(Date.now()-10*60_000).toISOString()}));
 const page=await workspaceJobsView(ws.id);
 assert.equal(page.jobs[0].state,'failed','the page read stops it');assert.equal(page.poll_after_ms,null);
});

test('duplicates: a resent request, the same file twice, a double save and two people editing at once',async()=>{
 const ws=await newWorkspace('dupes');
 const bytes=Buffer.from(csv('dup'));
 const first=await enqueueUpload({workspace:ws,user,requestId:'d-1',files:[{name:'Dup.csv',bytes}]});
 const resent=await enqueueUpload({workspace:ws,user,requestId:'d-1',files:[{name:'Dup.csv',bytes}]});
 const again=await enqueueUpload({workspace:ws,user,requestId:'d-2',files:[{name:'Dup copy.csv',bytes}]});
 assert.equal(resent.job.id,first.job.id);assert.equal(again.job.id,first.job.id);assert.equal(again.same_content,true,'the same file again while it is processing returns the same upload');
 await runUploadJob(await claimNextJob({owner:'w'}),{...deps,owner:'w'});
 const later=await enqueueUpload({workspace:ws,user,requestId:'d-3',files:[{name:'Dup.csv',bytes}]});
 assert.equal(later.job.id,first.job.id,'still a duplicate while its knowledge is on the Knowledge page');
 assert.equal((await sourcesOf(ws.id)).length,1);
 for(const s of await sourcesOf(ws.id))await service.entities.KnowledgeSource.delete(s.id);
 const fresh=await enqueueUpload({workspace:ws,user,requestId:'d-4',files:[{name:'Dup.csv',bytes}]});
 assert.notEqual(fresh.job.id,first.job.id,'once that knowledge was deleted, uploading it again is allowed');
 const forced=await enqueueUpload({workspace:ws,user,requestId:'d-5',files:[{name:'Dup.csv',bytes}],repeat:true});
 assert.notEqual(forced.job.id,fresh.job.id,'repeat asks for a second copy on purpose');
 for(let next=await claimNextJob({owner:'w'});next;next=await claimNextJob({owner:'w'}))await runUploadJob(next,{...deps,owner:'w'});
 // A double click on Save (two requests with one id, at the same moment) saves once.
 let runs=0;
 const save=()=>idempotentSave(service,ws.id,'ingest_text','save-1',async()=>{runs++;await new Promise(r=>setTimeout(r,20));return {source:{id:'s-'+runs}};});
 const [x,y]=await Promise.all([save(),save()]);
 assert.equal(runs,1);assert.deepEqual(x.response,y.response);assert.equal([x.repeated,y.repeated].filter(Boolean).length,1);
});

test('two staff editing instant replies at once: neither edit is lost, and the same reply is not overwritten',async(t)=>{
 configureAnswerCache({store:memoryAnswerStore()});t.after(()=>configureAnswerCache(null));
 const ws=await newWorkspace('replies',{allowed_origins:['https://shop.example']});
 const source=await service.entities.KnowledgeSource.create({workspace_id:ws.id,title:'FAQ',type:'text',status:'ready',approved:true,archived:false,approved_at:new Date().toISOString(),chunk_count:1});
 await service.entities.KnowledgeChunk.create({workspace_id:ws.id,source_id:source.id,position:0,content:'Do you offer alterations?\nYes, in house.\nDo you sell veils?\nYes, several styles.',search_text:'x'});
 let who:any={email:user.email,role:'user'};
 const {default:handler}=await loadSource('server/functions/manageInstantReplies/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>who},
  '../../shared/speech-prewarm.ts':{scheduleAnswerWarm:()=>{}},
 });
 const call=async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageInstantReplies',{method:'POST',body:JSON.stringify({workspaceId:ws.id,...body})}));return {status:res.status,data:await res.json()};};
 const listed=await call({action:'list'});assert.equal(listed.status,200);
 const q=(text:string)=>listed.data.items.find((i:any)=>i.question===text);
 assert.ok(q('Do you offer alterations?')&&q('Do you sell veils?'));
 // Two people save different replies at the same moment, each from the page they loaded.
 const [a,b]=await Promise.all([
  call({action:'edit',question:'Do you offer alterations?',answer:'Yes, our team alters in house.',expectedUpdatedAt:''}),
  call({action:'edit',question:'Do you sell veils?',answer:'Yes, we sell several veil styles.',expectedUpdatedAt:''})]);
 assert.equal(a.status,200);assert.equal(b.status,200);
 const stored=(await service.entities.Workspace.get(ws.id)).instant_replies;
 assert.equal(stored.length,2,'both edits are kept');
 // Both edit the same reply from the same version: the second is refused with the current list, not silently lost.
 const shown=(await call({action:'list'})).data.items.find((i:any)=>i.question==='Do you sell veils?');
 who={email:'colleague@example.invalid',role:'admin'};
 const [c,d]=await Promise.all([
  call({action:'edit',question:'Do you sell veils?',answer:'Veils from our own range.',expectedUpdatedAt:shown.updated_at}),
  call({action:'edit',question:'Do you sell veils?',answer:'Veils are available.',expectedUpdatedAt:shown.updated_at})]);
 assert.deepEqual([c.status,d.status].sort(),[200,409]);
 const loser=c.status===409?c:d;
 assert.match(loser.data.error,/Someone else changed this reply/);assert.ok(Array.isArray(loser.data.items),'the refused page gets the current list to show');
});

// RC2 fix: accepting suggested quick replies (proposals.ts acceptQuickReplies) and adding a reply by hand
// (manageInstantReplies 'add') use the same locked save as an edit, so saves made at the same moment are all kept and
// one suggestion accepted twice at once is saved once.
test('accepting suggestions, adding a reply and editing at the same moment keep every change; a double accept saves once',async(t)=>{
 configureAnswerCache({store:memoryAnswerStore()});t.after(()=>configureAnswerCache(null));
 const ws=await newWorkspace('replies-locked',{allowed_origins:['https://shop.example']});
 const source=await service.entities.KnowledgeSource.create({workspace_id:ws.id,title:'FAQ',type:'text',status:'ready',approved:true,archived:false,approved_at:new Date().toISOString(),chunk_count:1});
 await service.entities.KnowledgeChunk.create({workspace_id:ws.id,source_id:source.id,position:0,content:'Do you offer alterations?\nYes, in house.\nDo you sell veils?\nYes, several styles.\nDo you open on Sundays?\nYes, by appointment.',search_text:'x'});
 const proposal=(question:string,answer:string)=>service.entities.ConversationProposal.create({workspace_id:ws.id,type:'quick_reply',status:'ready',title:question,canonical_intent:question,proposed_answer:answer,revision:1,
  knowledge_refs:[{source_id:source.id,quote:answer}],aliases:[],audit:[]});
 const sundays=await proposal('Do you open on Sundays?','Yes, by appointment.');
 const veils=await proposal('Do you sell veils?','Yes, several styles.');
 const {default:handler}=await loadSource('server/functions/manageInstantReplies/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>({email:user.email,role:'user'})},
  '../../shared/speech-prewarm.ts':{scheduleAnswerWarm:()=>{}},
 });
 const call=async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageInstantReplies',{method:'POST',body:JSON.stringify({workspaceId:ws.id,...body})}));return {status:res.status,data:await res.json()};};
 // An accept, a hand-added reply and an edit of a third question, all at once.
 const [accepted,added,edited]=await Promise.all([
  call({action:'accept',ids:[sundays.id],idempotencyKey:'accept-sundays'}),
  call({action:'add',question:'Do you sell veils?',answer:'Yes, several styles.'}),
  call({action:'edit',question:'Do you offer alterations?',answer:'Yes, in house.',expectedUpdatedAt:''})]);
 assert.equal(accepted.status,200);assert.equal(accepted.data.accepted,1);assert.equal(added.status,200,JSON.stringify(added.data));assert.equal(edited.status,200);
 const stored=(await service.entities.Workspace.get(ws.id)).instant_replies.map((r:any)=>r.question).sort();
 assert.deepEqual(stored,['Do you offer alterations?','Do you open on Sundays?','Do you sell veils?'],'no save overwrote another');
 // The veils suggestion now duplicates the hand-added reply, so accepting it is refused, not saved over it.
 const dup=await call({action:'accept',ids:[veils.id],idempotencyKey:'accept-veils'});
 assert.equal(dup.data.accepted,0);assert.equal(dup.data.results[0].code||dup.data.results[0].outcome,'duplicate');
 // The same new suggestion accepted twice at once (two tabs, different request ids): it is saved once.
 const fitting=await proposal('Do you offer alterations in house?','Yes, in house.');
 const [one,two]=await Promise.all([call({action:'accept',ids:[fitting.id],idempotencyKey:'tab-1'}),call({action:'accept',ids:[fitting.id],idempotencyKey:'tab-2'})]);
 assert.equal(one.data.accepted+two.data.accepted,1,'only one of the two accepts saves the reply');
 const after=(await service.entities.Workspace.get(ws.id)).instant_replies;
 assert.equal(after.filter((r:any)=>r.question==='Do you offer alterations in house?').length,1);
 assert.equal(after.length,4);
});

// RC2: the instant reply CSV import is in the shared uploads feed with honest states: read is only a preview, and
// it says live only once the server has saved it.
test('an instant reply import shows in the uploads feed as a preview until it is saved, then as saved',async()=>{
 const {statusLine}=await import('../../src/lib/workspaceJobs.js');
 const ws=await newWorkspace('reply-import-feed');
 const at=new Date().toISOString();
 const job=await service.entities.BackgroundJob.create({workspace_id:ws.id,type:'instant_reply_import',status:'completed',stage:'completed',files:[{name:'replies.csv',format:'csv',stage:'indexed'}],
  progress:{done:3,total:3},attempts:1,max_attempts:3,created_by:user.email,finished_at:at,result:{file_name:'replies.csv',rows:[],counts:{new:2},saved_at:''}});
 let shown=(await view(ws.id)).find((j:any)=>j.id===job.id);
 assert.ok(shown,'the import is in the workspace feed');
 assert.equal(shown.ready_detail,'preview_ready');
 assert.match(statusLine(shown),/Nothing is saved until you check the preview and choose Save/);
 assert.doesNotMatch(statusLine(shown),/live|in use|Finished/i);
 await service.entities.BackgroundJob.update(job.id,{result:{...job.result,saved_at:at,saved:2,held:[]}});
 shown=(await view(ws.id)).find((j:any)=>j.id===job.id);
 assert.equal(shown.ready_detail,'saved');
 assert.equal(statusLine(shown),'2 instant replies saved and live for visitors');
});

test('cache: content becomes visible to the reply path on every instance as soon as it is in use, with no purge needed',async()=>{
 const ws=await newWorkspace('cache');
 // Two instances, each with its own in-memory search cache (as two server processes would have).
 const instanceA=createWorkspaceSearchCache(),instanceB=createWorkspaceSearchCache();
 const search=(cache:any)=>cache(ws.id,async()=>{const sources=await approvedWorkspaceSources(service,ws.id);return {hasSources:sources.length>0,chunks:await workspaceKnowledgeChunks(service,ws.id,sources)};},store.knowledgeSourceRevision);
 assert.equal((await search(instanceA)).hasSources,false);assert.equal((await search(instanceB)).hasSources,false);
 await enqueueUpload({workspace:ws,user,files:[{name:'Parking.csv',bytes:Buffer.from('Item,Price,Notes\nParking permit,£0,Free parking behind the shop for customers all day long every day of the week.\n')}]});
 const finished=await runUploadJob(await claimNextJob({owner:'w'}),{...deps,owner:'w'});
 assert.equal(finished.status,'completed',JSON.stringify(finished.files));
 assert.equal((await search(instanceA)).hasSources,false,'ready but not approved: the reply path does not use it');
 const source=(await sourcesOf(ws.id))[0];
 await service.entities.KnowledgeSource.update(source.id,{approved:true,approved_at:new Date().toISOString()});
 for(const cache of [instanceA,instanceB]){
  const found=await search(cache);
  assert.equal(found.hasSources,true);
  assert.ok(found.search('where can I park the car',false).some((c:any)=>/parking/i.test(c.content)),'each instance finds it on its next reply');
 }
 assert.equal((await search(instanceA)).indexStatus,'reused','and then reuses its index until knowledge changes again');
 assert.ok(CORE_TTL_MS<=2*60_000,'live voice sessions pick it up within the stated two minutes');
 assert.ok(!existsSync(join(dir,'storage','answer-cache',ws.id)),'no stored answers to clear for this workspace');
});
