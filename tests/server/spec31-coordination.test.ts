// Spec v3.1 SCALE-02, SCALE-07, SCALE-09, CAP-01, UP-01c: shared coordination for several serving processes.
// Runs on the local SQLite engine: the same SQL statements, counters, leases and locks as SQL Server.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-coord-'));
process.env.DB_ENGINE='sqlite';process.env.SQLITE_PATH=join(dir,'engage.sqlite');
const store=await import('../../server/runtime/store.ts');
const coord=await import('../../server/runtime/coordination.ts');
const {sharedRateLimit}=await import('../../server/runtime/shared-rate-limit.ts');
const {lockKeyFor}=await import('../../server/runtime/lock-policy.ts');
const {counterAdmission,admissionLimits,admissionCeilings}=await import('../../server/shared/chat-admission.ts');
const {isInternalRequest}=await import('../../server/runtime/internal.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

test('a shared counter admits exactly the limit, even when 60 hits arrive at once',async()=>{
 const results=await Promise.all(Array.from({length:60},()=>coord.counterHit('t','visitor-a',{windowMs:60_000,limit:20})));
 assert.equal(results.filter(r=>r.allowed).length,20);
 assert.equal(await coord.counterValue('t','visitor-a',{windowMs:60_000}),20,'refused hits are not counted');
 assert.equal((await coord.counterHit('t','visitor-b',{windowMs:60_000,limit:20})).allowed,true,'keys are independent');
 await coord.counterRelease('t','visitor-a',{windowMs:60_000});
 assert.equal((await coord.counterHit('t','visitor-a',{windowMs:60_000,limit:20})).allowed,true,'a released hit can be used again');
 const next=Date.now()+60_000;
 assert.equal((await coord.counterHit('t','visitor-a',{windowMs:60_000,limit:20,now:next})).allowed,true,'a new window starts from zero');
 assert.ok(await coord.pruneCounters(Date.now()+10*60_000)>=1,'expired windows are removed');
});

test('the API rate limit is shared: two processes together allow the limit once, not once each',async()=>{
 // Two middleware instances stand for two serving processes; they share only the database.
 const a=sharedRateLimit({name:'api-test',windowMs:60_000,limit:5}),b=sharedRateLimit({name:'api-test',windowMs:60_000,limit:5});
 const call=async(mw:any,ip='203.0.113.9',headers:any={})=>{let status=200;const res:any={setHeader(){},status(code:number){status=code;return res;},send(){return res;}};let passed=false;
  await mw({ip,get:(name:string)=>headers[name],socket:{remoteAddress:'127.0.0.1'}},res,()=>{passed=true;});return passed?200:status;};
 const statuses=[];for(let i=0;i<10;i++)statuses.push(await call(i%2?a:b));
 assert.deepEqual(statuses,[200,200,200,200,200,429,429,429,429,429]);
 assert.equal(await call(a,'203.0.113.10'),200,'another visitor has their own allowance');
 // Internal requests between Engage processes are not counted twice; a wrong or short secret is not internal.
 process.env.ENGAGE_INTERNAL_SECRET='x'.repeat(40);
 assert.equal(await call(a,'203.0.113.9',{'x-engage-internal':'x'.repeat(40)}),200);
 assert.equal(await call(a,'203.0.113.9',{'x-engage-internal':'y'.repeat(40)}),429);
 assert.equal(isInternalRequest('x'.repeat(40),'198.51.100.7'),false,'only loopback (or ENGAGE_INTERNAL_HOSTS) is trusted');
 process.env.ENGAGE_INTERNAL_SECRET='short';assert.equal(isInternalRequest('short','127.0.0.1'),false,'a secret under 32 characters is never accepted');
 delete process.env.ENGAGE_INTERNAL_SECRET;
 // A database fault never switches the limit off: the process falls back to counting in memory.
 const broken=sharedRateLimit({name:'x',windowMs:60_000,limit:2,hit:async()=>{throw new Error('database down');}});
 assert.deepEqual([await call(broken),await call(broken),await call(broken)],[200,200,429]);
});

test('leases: one holder at a time, renewable by the holder, taken over only after expiry',async()=>{
 assert.equal(await coord.leaseAcquire('job-x',{owner:'p1',ttlMs:1000}),true);
 assert.equal(await coord.leaseAcquire('job-x',{owner:'p2',ttlMs:1000}),false,'another process cannot take a live lease');
 assert.equal(await coord.leaseAcquire('job-x',{owner:'p1',ttlMs:1000}),true,'the holder renews');
 assert.equal((await coord.leaseHolder('job-x'))?.owner,'p1');
 assert.equal(await coord.leaseAcquire('job-x',{owner:'p2',ttlMs:1000,now:Date.now()+5000}),true,'an expired lease can be taken over');
 await coord.leaseRelease('job-x',{owner:'p1'});assert.equal((await coord.leaseHolder('job-x',Date.now()+5000-1))?.owner,'p2','only the holder can release');
 const runs:string[]=[];
 const [first,second]=await Promise.all([coord.onlyOne('daily',60_000,async()=>{runs.push('a');await new Promise(r=>setTimeout(r,50));return 1;}),coord.onlyOne('daily',60_000,async()=>{runs.push('b');return 2;})]);
 assert.equal(runs.length,1,'a scheduled job runs in one process at a time');assert.equal([first.ran,second.ran].filter(Boolean).length,1);
 assert.equal((await coord.onlyOne('daily',60_000,async()=>3)).ran,true,'released when finished');
});

test('compare-and-set refuses a write based on a stale read',async()=>{
 const jobs=store.entity('BackgroundJob');
 const row=await jobs.create({workspace_id:'w',type:'knowledge_upload',status:'queued'});
 const won=await coord.casUpdate('BackgroundJob',row,{status:'processing',lease_owner:'p1'});
 assert.equal(won?.status,'processing');
 assert.equal(await coord.casUpdate('BackgroundJob',row,{status:'processing',lease_owner:'p2'}),null,'the second claimer loses');
 assert.equal((await jobs.get(row.id)).lease_owner,'p1');
});

test('lock policy: uploads, chat and reads take no workspace lock; feature areas and sources lock only themselves',()=>{
 const body={workspaceId:'w1'};
 for(const name of ['chatWithAgent','ingestDocument','manageJobs','getWidgetConfig','resumeConversation','recordDisplayTiming'])assert.equal(lockKeyFor(name,body,'w1'),null,name);
 assert.equal(lockKeyFor('manageInstantReplies',body,'w1'),'instant-replies:w1');
 assert.equal(lockKeyFor('manageConversationWeb',body,'w1'),'conversation-web:w1');
 assert.notEqual(lockKeyFor('manageInstantReplies',body,'w1'),lockKeyFor('manageConversationWeb',body,'w1'),'an instant-reply decision does not wait for a flow edit');
 assert.equal(lockKeyFor('manageKnowledgeSource',{sourceId:'s9'},'/functions/manageKnowledgeSource'),'knowledge-source:s9','a source-only call no longer falls back to a platform-wide key');
 assert.equal(lockKeyFor('manageLiveVoice',{action:'status',workspaceId:'w1'},'w1'),null);
 assert.equal(lockKeyFor('manageLiveVoice',{action:'start',workspaceId:'w1'},'w1'),'voice:w1','voice start no longer takes the whole workspace lock');
 assert.equal(lockKeyFor('updateAgentSettings',body,'w1'),'w1','everything else keeps the workspace lock');
});

test('an upload holding its locks does not delay a visitor turn or a settings change',async()=>{
 let release:any;const held=new Promise(r=>{release=r;});
 // The worker's per-source lock, held while it indexes.
 const indexing=store.atomic('knowledge-source:s1',()=>held);
 const started=performance.now();
 await store.atomic('conversation:c1',async()=>{});// visitor turn admission
 await store.atomic(lockKeyFor('manageInstantReplies',{workspaceId:'w1'},'w1')!,async()=>{});// owner decision
 assert.ok(performance.now()-started<500,'neither waited for the upload');
 release();await indexing;
 const stats=store.lockStats.families;
 assert.ok(stats['knowledge-source']&&stats.conversation&&stats['instant-replies'],'lock waits are measured per lock family');
 assert.ok(!JSON.stringify(stats).includes('s1'),'lock keys are never recorded, only their family');
});

test('chat admission: shared counters keep the old default limits, add a per-visitor limit, and give hits back on refusal',async()=>{
 assert.deepEqual(admissionLimits({},{}),{minute:20,day:500,visitor:12},'defaults unchanged');
 assert.deepEqual(admissionLimits({daily_message_limit:5000,minute_message_limit:900},{}),{minute:20,day:1000,visitor:12},'customer settings cannot pass the platform ceilings');
 assert.deepEqual(admissionLimits({daily_message_limit:50000,minute_message_limit:900},{ENGAGE_MAX_DAILY_MESSAGES:'100000',ENGAGE_MAX_MINUTE_MESSAGES:'5000'}),{minute:900,day:50000,visitor:12},'the account owner can raise the ceilings for a high-volume customer');
 assert.deepEqual(admissionCeilings({ENGAGE_MAX_DAILY_MESSAGES:'10'}),{minute:20,day:1000},'ceilings never go below the old limits');
 const admit=counterAdmission({hit:coord.counterHit,release:coord.counterRelease},{ENGAGE_VISITOR_MINUTE_LIMIT:'3'});
 const workspace={id:'ws-admission',minute_message_limit:20};
 const visitor=[];for(let i=0;i<5;i++)visitor.push((await admit(workspace,'v1')).refused);
 assert.deepEqual(visitor,[null,null,null,'visitor','visitor'],'one visitor cannot use the whole allowance');
 // 17 more visitors use the rest of the workspace's minute: 3 + 17 = 20.
 const others=await Promise.all(Array.from({length:20},(_v,i)=>admit(workspace,'other'+i)));
 assert.equal(others.filter(r=>!r.refused).length,17);
 assert.equal(others.filter(r=>r.refused==='workspace').length,3);
 assert.equal(await coord.counterValue('chat-visitor','ws-admission\nother19',{windowMs:60_000})+await coord.counterValue('chat-visitor','ws-admission\nother18',{windowMs:60_000}),others.slice(18).filter(r=>!r.refused).length,'a visitor refused by the workspace limit gets their visitor hit back');
 const ok:any=(await admit({id:'ws-other'},'v1'));assert.equal(ok.refused,null,'another customer is unaffected');
 await ok.release();assert.equal(await coord.counterValue('chat-minute','ws-other',{windowMs:60_000}),0,'a turn that is not recorded gives its hits back');
});

test('staff can raise a customer’s message limits only up to the ceilings the account owner set',async()=>{
 const {staffChanges,limitsFor}=await import('../../server/functions/manageStaffControls/entry.ts');
 assert.deepEqual(limitsFor({}).minute_message_limit,[1,20,20]);assert.deepEqual(limitsFor({}).daily_message_limit,[1,1000,500],'defaults unchanged');
 assert.deepEqual(staffChanges({},{daily_message_limit:5000,minute_message_limit:900},{}).changes,{daily_message_limit:1000,minute_message_limit:20});
 const env={ENGAGE_MAX_DAILY_MESSAGES:'200000',ENGAGE_MAX_MINUTE_MESSAGES:'15000'};
 assert.deepEqual(staffChanges({},{daily_message_limit:150000,minute_message_limit:12000},env).changes,{daily_message_limit:150000,minute_message_limit:12000});
 assert.match(staffChanges({},{minute_message_limit:'lots'},env).error,/number/);
});
