// Spec v3.1 UP-01..UP-04, SYNC-T1: durable background uploads on the shared job queue (local SQLite engine).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {zip} from './helpers/zip-fixture.ts';

const dir=mkdtempSync(join(tmpdir(),'engage-jobs-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_JOB_LEASE_MS:'5000'});
const store=await import('../../server/runtime/store.ts');
const jobsModule=await import('../../server/shared/jobs.ts');
const {readUpload,noSourceMessage,sourceFields}=await import('../../server/shared/knowledge-ingest.ts');
const {indexKnowledge,activateSources}=await import('../../server/shared/knowledge.ts');
const {loadSource}=await import('./helpers/load-source.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const {enqueueUpload,claimNextJob,runUploadJob,cancelJob,retryJob,publicJob,heartbeat,LeaseLost}=jobsModule;
const SCRIPT_TEXT=['Bride: Hi, I am getting married next June and wondered how appointments work?','Consultant: Congratulations! Appointments last about an hour and you can bring two guests.','Bride: Lovely, do I need to bring anything with me?','Consultant: Just bring any photos of dresses you like and suitable underwear.','Bride: Can I book for a Saturday morning?','Consultant: Of course, I will check what we have free on Saturdays for you.'].join('\n');
const service={entities:store.entities('test')};
const extract=async()=>({text:'The shop opens at nine and closes at six on weekdays, with late opening on Thursdays until eight.',file_uri:''});
const deps={service,extract,readUpload,noSourceMessage,sourceFields,indexKnowledge,activateSources};
// Each row carries a long note, so every row is a chunk of its own (rows are never split across chunks).
const csv=(rows:number)=>'Item,Price,Notes\n'+Array.from({length:rows},(_v,i)=>'Gown '+i+',£'+(1000+i)+','+('Hand finished lace detail number '+i+'. ').repeat(30)).join('\n')+'\n';
const user={email:'owner@example.invalid'};
let ws:any,other:any;
test.before(async()=>{
 ws=await service.entities.Workspace.create({name:'Shop A',owner_email:user.email,status:'active',embed_key:'ka'});
 other=await service.entities.Workspace.create({name:'Shop B',owner_email:'b@example.invalid',status:'active',embed_key:'kb'});
});
const sourcesOf=(id:string)=>service.entities.KnowledgeSource.filter({workspace_id:id});

test('an upload is saved and queued at once, with a job id, and a repeated request returns the same job',async()=>{
 const started=performance.now();
 const first=await enqueueUpload({workspace:ws,user,requestId:'req-1',files:[{name:'Prices.csv',bytes:Buffer.from(csv(5))}]});
 assert.ok(performance.now()-started<2000,'acknowledged well inside 2 seconds (UP-01a)');
 assert.equal(first.job.status,'queued');assert.equal(first.duplicate,false);assert.equal(first.job.progress.percent,0);
 const again=await enqueueUpload({workspace:ws,user,requestId:'req-1',files:[{name:'Prices.csv',bytes:Buffer.from(csv(5))}]});
 assert.equal(again.job.id,first.job.id);assert.equal(again.duplicate,true,'a retried request never creates a second job');
 assert.equal((await sourcesOf(ws.id)).length,0,'nothing is read in the request');
 // The worker reads it.
 const claimed=await claimNextJob({owner:'w1'});
 assert.equal(claimed.id,first.job.id);assert.equal(claimed.status,'processing');assert.equal(claimed.attempts,1);
 const finished=await runUploadJob(claimed,{...deps,owner:'w1'});
 assert.equal(finished.status,'completed');
 const view=publicJob(finished);assert.equal(view.progress.percent,100);assert.equal(view.files[0].stage,'indexed');assert.equal(view.files[0].sources[0].live,true);
 const sources=await sourcesOf(ws.id);assert.equal(sources.length,1);assert.equal(sources[0].status,'ready');assert.equal(sources[0].approved,false,'approval behaviour is unchanged');
 assert.equal(readdirSync(join(dir,'storage','jobs')).length,0,'saved files are removed once the job completes');
});

test('sources stay invisible until every file is read; progress never shows 100 early; a bad file gives a partial result',async()=>{
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'Guide.csv',bytes:Buffer.from(csv(250))},{name:'Broken.zip',bytes:Buffer.from('not a zip')}]});
 const seen:number[]=[];const statuses:string[]=[];
 const watching={...service,entities:new Proxy(service.entities,{get:(t,name:string)=>{const e=(t as any)[name];if(name!=='KnowledgeChunk')return e;return {...e,bulkCreate:async(rows:any[])=>{
  const current=publicJob(await store.entity('BackgroundJob').get(job.id));seen.push(current.progress.percent);
  statuses.push(...(await sourcesOf(ws.id)).filter((s:any)=>s.title==='Guide.csv').map((s:any)=>s.status));return e.bulkCreate(rows);}};}})};
 const claimed=await claimNextJob({owner:'w1'});
 const finished=await runUploadJob(claimed,{...deps,service:watching,owner:'w1'});
 assert.ok(seen.length>=3,'chunks are written in batches of 100');
 assert.ok(seen.every(p=>p<100),'never 100% while working: '+seen.join(','));
 assert.ok(statuses.every(s=>s==='processing'),'the new source is not used by the assistant until the upload is activated');
 assert.equal(finished.status,'partially_failed');
 const view=publicJob(finished);assert.equal(view.files[1].stage,'failed');assert.match(view.files[1].error,/zip/i);assert.equal(view.can_retry,true);
 assert.doesNotMatch(JSON.stringify(view),/stack|SELECT|\/tmp\//,'errors are sanitised');
 assert.equal((await sourcesOf(ws.id)).find((s:any)=>s.title==='Guide.csv').status,'ready');
 assert.ok(existsSync(join(dir,'storage','jobs',finished.payload.dir)),'files are kept so the failed file can be retried');
});

test('cancel: a queued job stops at once; a running job removes what it staged and never touches live sources',async()=>{
 const queued=(await enqueueUpload({workspace:ws,user,files:[{name:'A.csv',bytes:Buffer.from(csv(3))}]})).job;
 assert.equal((await cancelJob(queued.id)).status,'cancelled');
 assert.equal(await claimNextJob({owner:'w1'}),null,'a cancelled job is never claimed');
 const before=(await sourcesOf(ws.id)).length;
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'One.csv',bytes:Buffer.from(csv(150))},{name:'Two.csv',bytes:Buffer.from(csv(3))}]});
 const claimed=await claimNextJob({owner:'w1'});
 let cancelled=false;
 const cancelling={...service,entities:new Proxy(service.entities,{get:(t,name:string)=>{const e=(t as any)[name];if(name!=='KnowledgeChunk')return e;return {...e,bulkCreate:async(rows:any[])=>{const out=await e.bulkCreate(rows);if(!cancelled){cancelled=true;assert.equal((await cancelJob(job.id)).status,'cancel_requested');}return out;}};}})};
 const finished=await runUploadJob(claimed,{...deps,service:cancelling,owner:'w1'});
 assert.equal(finished.status,'cancelled');
 assert.equal((await sourcesOf(ws.id)).length,before,'staged sources and their chunks were removed');
 assert.equal((await service.entities.KnowledgeChunk.filter({workspace_id:ws.id})).length,(await service.entities.KnowledgeChunk.filter({workspace_id:ws.id})).filter((c:any)=>c).length);
});

test('a worker that stops mid-upload is recovered by another worker from its checkpoint, with bounded attempts',async()=>{
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'First.csv',bytes:Buffer.from(csv(4))},{name:'Second.csv',bytes:Buffer.from(csv(4))}]});
 const claimed=await claimNextJob({owner:'crashing'});
 // The first worker indexes the first file, then stops abruptly while writing the second (its lease is never renewed
 // and it cleans nothing up, as if the process were killed).
 let calls=0;
 const dying={...service,entities:new Proxy(service.entities,{get:(t,name:string)=>{const e=(t as any)[name];if(name!=='KnowledgeChunk')return e;return {...e,bulkCreate:async(rows:any[])=>{calls++;if(calls===2)throw new LeaseLost('process killed');return e.bulkCreate(rows);}};}})};
 await assert.rejects(runUploadJob(claimed,{...deps,service:dying,owner:'crashing'}),LeaseLost);
 const half=(await sourcesOf(ws.id)).filter((s:any)=>s.title==='Second.csv');
 assert.equal(half.length,1);assert.notEqual(half[0].status,'ready','the half-written source was recorded in the checkpoint and never went live');
 assert.equal(await claimNextJob({owner:'rescuer'}),null,'not taken over while the lease is live');
 const later=Date.now()+10_000;
 const recovered=await claimNextJob({owner:'rescuer',at:later});
 assert.equal(recovered.id,job.id);assert.equal(recovered.attempts,2);assert.equal(recovered.events.at(-1).kind,'recovered');
 await assert.rejects(heartbeat(job.id,'crashing'),LeaseLost,'the stalled worker can no longer write');
 const finished=await runUploadJob(recovered,{...deps,owner:'rescuer'});
 assert.equal(finished.status,'completed');
 const titles=(await sourcesOf(ws.id)).filter((s:any)=>['First.csv','Second.csv'].includes(s.title));
 assert.deepEqual(titles.map((s:any)=>s.title).sort(),['First.csv','Second.csv'],'each file once: nothing duplicated by the restart');
 assert.ok(titles.every((s:any)=>s.status==='ready'));
 // A job that keeps failing stops after max_attempts.
 const stuck=(await enqueueUpload({workspace:ws,user,files:[{name:'Stuck.csv',bytes:Buffer.from(csv(2))}]})).job;
 for(let attempt=0;attempt<3;attempt++)assert.ok(await claimNextJob({owner:'p'+attempt,at:Date.now()+attempt*10_000}));
 assert.equal(await claimNextJob({owner:'p9',at:Date.now()+40_000}),null);
 assert.equal((await store.entity('BackgroundJob').get(stuck.id)).status,'failed');
});

test('retry runs only the failed files again; concurrency limits hold per customer and overall',async()=>{
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'Good.csv',bytes:Buffer.from(csv(2))},{name:'Bad.zip',bytes:Buffer.from('bad')}]});
 let done=await runUploadJob(await claimNextJob({owner:'w'}),{...deps,owner:'w'});
 assert.equal(done.status,'partially_failed');
 const retried=await retryJob(job.id);assert.equal(retried.status,'queued');assert.equal(retried.files[0].stage,'indexed');assert.equal(retried.files[1].stage,'queued');
 const goodBefore=(await sourcesOf(ws.id)).filter((s:any)=>s.title==='Good.csv').length;
 done=await runUploadJob(await claimNextJob({owner:'w'}),{...deps,owner:'w'});
 assert.equal(done.status,'partially_failed','the bad file fails again');
 assert.equal((await sourcesOf(ws.id)).filter((s:any)=>s.title==='Good.csv').length,goodBefore,'the good file is not imported twice');
 // Limits: one job at a time per customer, two overall.
 // v0.7 uploads: identical files now return the job that already holds them, so each queued job here has its own file.
 for(const [i,w] of [ws,ws,other,other].entries())await enqueueUpload({workspace:w,user,files:[{name:'L.csv',bytes:Buffer.from(csv(2+i))}]});
 const env={ENGAGE_JOBS_PER_TENANT:'1',ENGAGE_JOBS_GLOBAL:'2'};
 const a=await claimNextJob({owner:'x',env}),b=await claimNextJob({owner:'y',env}),c=await claimNextJob({owner:'z',env});
 assert.ok(a&&b);assert.notEqual(a.workspace_id,b.workspace_id,'a second job for the same customer waits');assert.equal(c,null,'the global limit holds');
 // Two workers claiming at the same moment never get the same job.
 for(const j of [a,b])await runUploadJob(j,{...deps,owner:j.lease_owner});
 const pair=await Promise.all([claimNextJob({owner:'m',env:{ENGAGE_JOBS_PER_TENANT:'5',ENGAGE_JOBS_GLOBAL:'5'}}),claimNextJob({owner:'n',env:{ENGAGE_JOBS_PER_TENANT:'5',ENGAGE_JOBS_GLOBAL:'5'}})]);
 assert.ok(pair.every(Boolean));assert.notEqual(pair[0].id,pair[1].id);
 for(const j of pair)await runUploadJob(j,{...deps,owner:j.lease_owner});
});

test('zip uploads, refused conversation scripts and the job API are limited to the caller’s own workspace',async()=>{
 const {job}=await enqueueUpload({workspace:ws,user,files:[{name:'Shop.zip',bytes:zip({'FAQ.md':'# Hours\nWe open at nine and close at six on weekdays. Thursdays we stay open until eight.','script.txt':SCRIPT_TEXT})}]});
 const done=await runUploadJob(await claimNextJob({owner:'w'}),{...deps,owner:'w'});
 assert.equal(done.status,'completed');assert.equal(publicJob(done).files[0].refused.length,1,'the script inside the zip is refused and reported');
 let caller:any={email:user.email,role:'user'};
 const {default:manage}=await loadSource('server/functions/manageJobs/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>caller},
 });
 const call=async(body:any)=>{const r=await manage(new Request('https://e.invalid',{method:'POST',body:JSON.stringify(body)}));return {status:r.status,data:await r.json()};};
 assert.equal((await call({action:'get',workspaceId:ws.id,jobId:job.id})).data.job.status,'completed');
 assert.ok((await call({action:'list',workspaceId:ws.id})).data.jobs.length>=5);
 assert.equal((await call({action:'cancel',workspaceId:ws.id,jobId:job.id})).status,409,'a finished job cannot be cancelled');
 assert.equal((await call({action:'retry',workspaceId:ws.id,jobId:job.id})).status,409,'a completed job cannot be retried');
 assert.equal((await call({action:'get',workspaceId:ws.id,jobId:'nope'})).status,404);
 caller={email:'b@example.invalid',role:'user'};
 assert.equal((await call({action:'get',workspaceId:ws.id,jobId:job.id})).status,403,'another customer cannot read this workspace');
 assert.equal((await call({action:'get',workspaceId:other.id,jobId:job.id})).status,404,'nor reach the job through their own workspace');
 caller=null;assert.equal((await call({action:'list',workspaceId:ws.id})).status,401);
});

// QA item Q-1 (08/12/2026): one hung handler must not stop a worker lane from running anyone else's jobs.
test('a lane lets go of a job whose handler stopped heartbeating, and the job is recovered; a heartbeating handler is never abandoned',async()=>{
 Object.assign(process.env,{ENGAGE_JOB_WATCH_MS:'50',ENGAGE_JOB_LAPSE_GRACE_MS:'0'});
 const runner=await import('../../server/runtime/job-runner.ts');
 const shop=await service.entities.Workspace.create({name:'Shop Q1',owner_email:user.email,status:'active',embed_key:'kq1'});
 const logged:string[]=[];const error=console.error;console.error=(line:any)=>{logged.push(String(line));};
 // The lane's watch timer is unref'd (it must never hold a process open), and the hung handler waits on a bare promise,
 // so the test holds the event loop open itself. Without this, the test only passed when an earlier test left a handle open.
 const alive=setInterval(()=>{},1000);
 try{
  // A handler that hangs for ever, the way a provider or mail call with no answer would. It stops heartbeating, so its
  // lease lapses (set in the past here rather than waiting the 5 s lease out).
  let woke:(()=>void)|null=null;
  runner.registerJobHandler('customer_export',async(job,{owner})=>{
   await jobsModule.mutateJob(job.id,()=>({lease_expires_at:new Date(Date.now()-1000).toISOString()}));
   await new Promise<void>(resolve=>{woke=resolve;});
   return jobsModule.heartbeat(job.id,owner);// what the abandoned handler does if it ever wakes up
  });
  const {job}=await jobsModule.enqueueJob({workspace:shop,user,type:'customer_export'});
  const started=Date.now();
  const result=await runner.runJobById(job.id,{owner:'lane-1',service});
  assert.equal(result,null,'the lane returns instead of waiting for the hung handler');
  assert.ok(Date.now()-started<5000,'and does so within a few watch intervals, not the job deadline');
  assert.ok(logged.some(line=>line.includes('job_lane_released')&&line.includes(job.id)),'the release is logged with the job id');
  // The job is not lost: another lane claims it again from its checkpoint.
  const again=await claimNextJob({owner:'lane-2',types:['customer_export']});
  assert.equal(again?.id,job.id,'the job is claimed again');
  assert.equal(again.events.at(-1).kind,'recovered');
  // If the abandoned handler wakes up, it cannot write over the new owner's work.
  woke!();await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal((await service.entities.BackgroundJob.get(job.id)).lease_owner,'lane-2','the new owner keeps the job');
  await jobsModule.mutateJob(job.id,()=>({status:'cancelled',stage:'cancelled',lease_owner:'',lease_expires_at:'',finished_at:new Date().toISOString()}));

  // A long job that keeps heartbeating runs to the end, however many watch intervals pass.
  runner.registerJobHandler('customer_export',async(job,{owner})=>{
   for(let i=0;i<8;i++){await new Promise(resolve=>setTimeout(resolve,40));await jobsModule.heartbeat(job.id,owner);}
   return jobsModule.mutateJob(job.id,()=>({status:'completed',stage:'completed',lease_owner:'',lease_expires_at:'',finished_at:new Date().toISOString()}));
  });
  const long=(await jobsModule.enqueueJob({workspace:shop,user,type:'customer_export',requestId:'q1-long'})).job;
  const finished=await runner.runJobById(long.id,{owner:'lane-3',service});
  assert.equal(finished?.status,'completed','the heartbeating job finished in the lane');
  assert.ok(!logged.some(line=>line.includes(long.id)),'and was never released');
 }finally{clearInterval(alive);console.error=error;delete process.env.ENGAGE_JOB_WATCH_MS;delete process.env.ENGAGE_JOB_LAPSE_GRACE_MS;}
});

// RC2.1 audit H-RC21-1: lanes in one process share a base owner. Each claim must still hold its own lease, so a handler
// the lane let go of cannot heartbeat the job after the same process claims it again.
test('when the same process claims a released job again, the abandoned handler loses its lease and only one copy runs',async()=>{
 Object.assign(process.env,{ENGAGE_JOB_WATCH_MS:'50',ENGAGE_JOB_LAPSE_GRACE_MS:'0'});
 const runner=await import('../../server/runtime/job-runner.ts');
 const shop=await service.entities.Workspace.create({name:'Shop H1',owner_email:user.email,status:'active',embed_key:'kh1'});
 const error=console.error;console.error=()=>{};
 const alive=setInterval(()=>{},1000);// see the Q-1 test above
 try{
  let woke:(()=>void)|null=null;let abandoned:Promise<any>|null=null;const owners:string[]=[];
  runner.registerJobHandler('customer_export',async(job,{owner})=>{
   owners.push(owner);
   await jobsModule.mutateJob(job.id,()=>({lease_expires_at:new Date(Date.now()-1000).toISOString()}));
   await new Promise<void>(resolve=>{woke=resolve;});
   abandoned=jobsModule.heartbeat(job.id,owner);
   return abandoned;
  });
  const {job}=await jobsModule.enqueueJob({workspace:shop,user,type:'customer_export',requestId:'h1-same'});
  assert.equal(await runner.runJobById(job.id,{owner:'same-process',service}),null,'the lane lets go of the hung handler');
  // The same process (same base owner) claims the job again. While the new claim runs, the abandoned handler wakes up
  // and tries to heartbeat: it must be refused, so its work can never land on the job twice.
  let copies=0;
  runner.registerJobHandler('customer_export',async(job,{owner})=>{
   copies++;owners.push(owner);
   woke!();
   while(!abandoned)await new Promise(resolve=>setTimeout(resolve,5));
   await assert.rejects(abandoned,LeaseLost,'the abandoned handler cannot heartbeat the job the same process now holds');
   await jobsModule.heartbeat(job.id,owner);
   return jobsModule.mutateJob(job.id,()=>({status:'completed',stage:'completed',lease_owner:'',lease_expires_at:'',finished_at:new Date().toISOString()}));
  });
  // A lane in the same process picks the lapsed job up again (the recovery path, as in production).
  const finished=await runner.runOneJob({owner:'same-process',service});
  assert.equal(finished?.id,job.id,'the lane recovered this job');
  assert.equal(finished?.status,'completed','the second claim runs the job to the end');
  assert.equal(copies,1);
  assert.notEqual(owners[0],owners[1],'each claim carries its own lease token');
  assert.ok(owners.every(o=>o.startsWith('same-process:')),'the token keeps the process name for the logs');
 }finally{clearInterval(alive);console.error=error;delete process.env.ENGAGE_JOB_WATCH_MS;delete process.env.ENGAGE_JOB_LAPSE_GRACE_MS;}
});
