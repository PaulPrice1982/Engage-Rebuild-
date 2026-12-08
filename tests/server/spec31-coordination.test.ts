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
const {counterAdmission,admissionLimits,admissionCeilings,dailyUsage}=await import('../../server/shared/chat-admission.ts');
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
 // v0.7 limits: start no longer takes the customer's voice lock either (it serialised one customer's starts behind each
 // provider call); the old assertion of 'voice:w1' described the replaced behaviour.
 assert.equal(lockKeyFor('manageLiveVoice',{action:'start',workspaceId:'w1'},'w1'),null,'voice start takes no transaction lock');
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

// v0.7 limits: these two tests were written for the hard customer-wide limits (a refusal at 20 a minute and 500 a day,
// ceilings of 20 and 1,000). The product owner's requirement is now "no hard limit" for a customer's genuine visitors:
// those numbers are alert thresholds and only the per-visitor and per-address abuse limits refuse. The assertions on the
// old refusals and ceilings were therefore wrong and now check the new rule.
test('chat admission: the customer allowances are alerts only; per-visitor and per-address abuse limits refuse and give hits back',async()=>{
 assert.deepEqual(admissionLimits({},{}),{minute:20,day:500,conversation:60,visitor:30,address:1000},'defaults (one source of truth)');
 assert.deepEqual(admissionLimits({daily_message_limit:5000,minute_message_limit:900,visitor_minute_limit:30,conversation_message_alert:200},{}),{minute:900,day:5000,conversation:200,visitor:30,address:1000},'staff overrides apply');
 assert.deepEqual(admissionCeilings({ENGAGE_MAX_DAILY_MESSAGES:'10'}),{minute:10_000,day:1_000_000},'ceilings never go below the alert bounds');
 const admit=counterAdmission({hit:coord.counterHit,release:coord.counterRelease,value:coord.counterValue},{ENGAGE_VISITOR_MINUTE_LIMIT:'3',ENGAGE_ADDRESS_MINUTE_LIMIT:'100'});
 const workspace={id:'ws-admission',minute_message_limit:20,daily_message_limit:10};
 const visitor=[];for(let i=0;i<5;i++)visitor.push((await admit(workspace,'v1')).refused);
 assert.deepEqual(visitor,[null,null,null,'visitor','visitor'],'one visitor sending too fast is slowed down');
 const others=await Promise.all(Array.from({length:30},(_v,i)=>admit(workspace,'other'+i)));
 assert.equal(others.filter(r=>!r.refused).length,30,'past the customer minute and day numbers every genuine visitor is still admitted');
 assert.ok(others.some((r:any)=>r.usage.minuteOver),'the busy minute is reported for an alert');
 assert.ok(Math.max(...others.map((r:any)=>r.usage.day))>=33,'the day is counted past the allowance (an alert, not a stop)');
 const byAddress=counterAdmission({hit:coord.counterHit,release:coord.counterRelease},{ENGAGE_ADDRESS_MINUTE_LIMIT:'2'});
 const address=[];for(let i=0;i<3;i++)address.push((await byAddress({id:'ws-address'},'bot'+i,'203.0.113.9')).refused);
 assert.deepEqual(address,[null,null,'visitor'],'a script rotating visitor ids is stopped by its network address');
 assert.equal(await coord.counterValue('chat-visitor','ws-address\nbot2',{windowMs:60_000}),0,'a refused message gives its visitor hit back');
 const ok:any=(await admit({id:'ws-other'},'v1'));assert.equal(ok.refused,null,'another customer is unaffected');
 // v0.7 limits: the daily usage counter is sharded (one customer's messages no longer queue on one row), so it is read with dailyUsage.
 await ok.release();assert.equal(await dailyUsage(coord.counterValue,'ws-other'),0,'a turn that is not recorded gives its hits back');
});

test('staff can set a customer’s message alert thresholds within the bounds the account owner set',async()=>{
 const {staffChanges,limitsFor}=await import('../../server/functions/manageStaffControls/entry.ts');
 assert.deepEqual(limitsFor({}).minute_message_limit,[1,10_000,20]);assert.deepEqual(limitsFor({}).daily_message_limit,[1,1_000_000,500],'defaults unchanged');
 assert.deepEqual(staffChanges({},{daily_message_limit:5000,minute_message_limit:900},{}).changes,{daily_message_limit:5000,minute_message_limit:900});
 const env={ENGAGE_MAX_DAILY_MESSAGES:'2000000',ENGAGE_MAX_MINUTE_MESSAGES:'15000'};
 assert.deepEqual(staffChanges({},{daily_message_limit:1_500_000,minute_message_limit:12000},env).changes,{daily_message_limit:1_500_000,minute_message_limit:12000});
 assert.match(staffChanges({},{minute_message_limit:'lots'},env).error,/number/);
});

// Speed (lat-db): the usage count (alerts only, never a refusal) no longer delays the reply. It still always happens,
// a failure is logged, the abuse limits still refuse before anything is counted, and release() gives every hit back.
test('chat admission with deferred usage: counted beside the reply, still refused by the abuse limit, released in full',async()=>{
 const counter={hit:coord.counterHit,release:coord.counterRelease,value:coord.counterValue};
 const admit=counterAdmission(counter,{ENGAGE_VISITOR_MINUTE_LIMIT:'2'},{deferUsage:true});
 const first:any=await admit({id:'ws-defer'},'v1','198.51.100.7');
 assert.equal(first.refused,null);assert.equal(first.usage,null,'no usage is waited for');
 const usage=await first.pendingUsage;assert.equal(usage.day,8,'the message is counted (one shard times the shard count)');
 assert.equal(await dailyUsage(coord.counterValue,'ws-defer'),1,'the day counter holds the message');
 await admit({id:'ws-defer'},'v1','198.51.100.7');
 const third:any=await admit({id:'ws-defer'},'v1','198.51.100.7');
 assert.equal(third.refused,'visitor','the per-visitor abuse limit still refuses on the reply path');
 assert.equal(await dailyUsage(coord.counterValue,'ws-defer'),2,'a refused message is not counted');
 const fourth:any=await admit({id:'ws-defer'},'v2','198.51.100.7');
 await fourth.release();
 assert.equal(await dailyUsage(coord.counterValue,'ws-defer'),2,'a turn that is not recorded gives its usage hits back too');
 assert.equal(await coord.counterValue('chat-visitor','ws-defer\nv2',{windowMs:60_000}),0,'and its abuse hit');
 const logged:string[]=[];const error=console.error;console.error=(line:any)=>{logged.push(String(line));};
 try{
  const failing=counterAdmission({hit:async(scope:string,key:string,o:any)=>{if(scope.startsWith('chat-minute'))throw new Error('counter down');return coord.counterHit(scope,key,o);},release:coord.counterRelease,value:coord.counterValue},{},{deferUsage:true});
  const result:any=await failing({id:'ws-defer-fail'},'v1');
  assert.equal(result.refused,null,'a usage count failure never refuses a visitor');
  assert.equal(await result.pendingUsage,null);
 }finally{console.error=error;}
 assert.ok(logged.some(line=>/usage_count_failed/.test(line)&&/ws-defer-fail/.test(line)),'and it is logged');
});
