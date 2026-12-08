// v0.7 scale: 1,000 customers in 12 months and 2,000 in 24, each with hundreds of open conversations at a time.
// These tests run the real API and store on SQLite (the same statements as SQL Server, docs/SCALING.md) and check:
//  - how many database statements a visitor text turn and the widget's configuration check cost, with the
//    configuration cache off (the earlier behaviour, ENGAGE_CONFIG_CACHE=off) and on;
//  - that a change made by one serving process reaches another through the shared configuration epoch;
//  - that the configuration cache never serves one workspace's settings for another's key;
//  - that a daily job split into shards runs each customer once across two processes;
//  - that expired voice and scheduler leases are removed and live ones kept;
//  - the server-paged staff Customers list (paging, filters, search, sorts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-scale-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_INTERNAL_SECRET:'z'.repeat(48),
 ENGAGE_PROVIDER_STUB:'on',PROVIDER_STUB_FIRST_MS:'450',PROVIDER_STUB_ANSWER_MS:'650',ENGAGE_QUERY_TRACE:'on'});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const cache=await import('../../server/runtime/config-cache.ts');
const coord=await import('../../server/runtime/coordination.ts');
const {listCustomers}=await import('../../server/shared/customer-list.ts');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
async function start(){const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);return 'http://127.0.0.1:'+(server.address() as any).port;}

let serial=0;
async function business(extra:any={}){
 serial++;const owner='owner'+serial+'@scale.invalid';
 const ws=await store.entity('Workspace').create({business_name:'Scale Test Garden Rooms '+serial,owner_email:owner,status:'active',customer_state:'active',agent_name:'Sam',
  embed_key:'ek_scale_'+String(serial).padStart(8,'0')+randomUUID().slice(0,8),onboarding:{status:'complete'},daily_message_limit:1000,access_mode:'public',
  allowed_origins:['https://shop.scale.invalid'],access_version:'',...extra});
 const text='Our showroom is open Monday to Saturday, 9am to 5pm. We are closed on Sundays.';
 const source=await store.entity('KnowledgeSource').create({workspace_id:ws.id,owner_email:owner,title:'Opening hours',type:'text',status:'ready',approved:true,archived:false,char_count:text.length,chunk_count:1,approved_by:'scale-test',approved_at:new Date().toISOString()});
 await store.entity('KnowledgeChunk').create({workspace_id:ws.id,source_id:source.id,source_title:'Opening hours',owner_email:owner,content:text,search_text:text.toLowerCase(),position:0});
 return ws;
}
// Workspace lookups by embed key, from the statement shapes ENGAGE_QUERY_TRACE records.
const keyReads=()=>Object.entries<number>(store.queryStats.shapes||{}).filter(([shape])=>/"Workspace"/.test(shape)&&/embed_key/.test(shape)).reduce((n,[,c])=>n+c,0);
const settle=()=>new Promise(r=>setTimeout(r,150));

// One visitor text turn exactly as the widget sends it: the question, then the same turn resent every 150 ms until it is
// complete. The simulated model (shared/provider-stub.ts) takes its default 450 ms and 650 ms, so a turn polls as it would live.
async function textTurn(origin:string,ws:any,state:any,message:string){
 const body:any={key:ws.embed_key,message,turnId:randomUUID().replace(/-/g,'').slice(0,32),conversationId:state.conversationId,sessionToken:state.token,visitorId:state.visitorId,inputMode:'text',earlyAnswer:true,hostOrigin:'https://shop.scale.invalid'};
 let requests=0;
 for(let i=0;i<200;i++){
  const r=await fetch(origin+'/api/functions/chatWithAgent',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':state.ip},body:JSON.stringify(i?{...body,earlyAnswer:false}:body)});requests++;
  const data:any=await r.json().catch(()=>({}));
  if(data?.conversationId){state.conversationId=data.conversationId;state.token=data.sessionToken||state.token;body.conversationId=state.conversationId;body.sessionToken=state.token;}
  if(r.status===200&&!data.partial&&data.answer!==undefined)return {requests,data};
  assert.ok(r.status===200||r.status===202||r.status===409,'turn status '+r.status+' '+JSON.stringify(data).slice(0,200));
  await new Promise(res=>setTimeout(res,150));// the widget's polling interval
 }
 throw new Error('turn did not complete');
}
async function measureTurns(origin:string,ws:any,turns:number){
 const state:any={visitorId:'v'+randomUUID().slice(0,10),ip:'10.9.'+(serial%250)+'.'+(1+turns)};
 await textTurn(origin,ws,state,'Hello, are you open on Saturday?');await settle();// first turn creates the conversation
 const before=store.queryStats.total,keysBefore=keyReads();let requests=0;
 for(let t=0;t<turns;t++){requests+=(await textTurn(origin,ws,state,'What time do you close on Saturday?')).requests;}
 await settle();
 const statements=store.queryStats.total-before;
 return {statements:+(statements/turns).toFixed(1),requests:+(requests/turns).toFixed(1),perRequest:+(statements/requests).toFixed(2),keyReads:+((keyReads()-keysBefore)/requests).toFixed(2)};
}

test('statements per visitor text turn and per widget check, configuration cache off (before) and on (after)',async()=>{
 const origin=await start();const ws=await business();
 process.env.ENGAGE_CONFIG_CACHE='off';
 const off=await measureTurns(origin,ws,3);
 let before=store.queryStats.total;for(let i=0;i<20;i++)await fetch(origin+'/api/widget-config?key='+ws.embed_key);const widgetOff=(store.queryStats.total-before)/20;
 process.env.ENGAGE_CONFIG_CACHE='on';cache.clearConfigCache();
 const on=await measureTurns(origin,ws,3);
 before=store.queryStats.total;for(let i=0;i<20;i++)await fetch(origin+'/api/widget-config?key='+ws.embed_key);const widgetOn=(store.queryStats.total-before)/20;
  console.log(JSON.stringify({event:'scale_statements',per_turn:{cache_off:off,cache_on:on},per_widget_check:{cache_off:widgetOff,cache_on:widgetOn}}));
 assert.ok(off.keyReads>=2,'without the cache each request reads its workspace by key more than once: '+off.keyReads);
 assert.equal(on.keyReads,0,'with a warm cache no request reads its workspace by key');
 assert.ok(on.perRequest<off.perRequest,'each request costs fewer statements with the cache on: '+on.perRequest+' vs '+off.perRequest);
 assert.ok(widgetOn<=0.2&&widgetOff>=1,'a widget check is answered from the cache: '+widgetOn+' (cache on) vs '+widgetOff+' (off)');
});

// v0.7 RC2.1 speed (Live review F17): the configuration a typed Live turn reads is cached for a few seconds per process.
const turnCache=await import('../../server/shared/turn-config-cache.ts');
const shapeReads=(table:string)=>Object.entries<number>(store.queryStats.shapes||{}).filter(([shape])=>shape.startsWith('SELECT')&&shape.includes('"'+table+'"')).reduce((n,[,c])=>n+c,0);
async function liveTurns(origin:string,ws:any,turns:number){
 const state:any={visitorId:'v'+randomUUID().slice(0,10),ip:'10.8.'+(serial%250)+'.'+(1+turns)};
 await textTurn(origin,ws,state,'Hello, are you open on Saturday?');await settle();
 const guidance=shapeReads('AgentGuidance'),calendar=shapeReads('CalendarConnection');
 for(let t=0;t<turns;t++)await textTurn(origin,ws,state,'What time do you close on Saturday?');
 await settle();
 return {guidance:shapeReads('AgentGuidance')-guidance,calendar:shapeReads('CalendarConnection')-calendar,state};
}

test('F17 a typed Live turn reads adopted guidance and calendar connections from the turn cache; a change is read on the next turn',async()=>{
 const origin=await start();const ws=await business();
 process.env.ENGAGE_CONFIG_CACHE='off';
 const off=await liveTurns(origin,ws,3);
 process.env.ENGAGE_CONFIG_CACHE='on';turnCache.clearTurnConfigCache();
 const on=await liveTurns(origin,ws,3);
 console.log(JSON.stringify({event:'turn_config_reads',cache_off:{guidance:off.guidance,calendar:off.calendar},cache_on:{guidance:on.guidance,calendar:on.calendar}}));
 assert.ok(off.guidance>=3&&off.calendar>=3,'without the cache every Live turn reads them: '+JSON.stringify(off));
 assert.equal(on.guidance,0,'with a warm cache no Live turn reads the adopted guidance');
 assert.equal(on.calendar,0,'with a warm cache no Live turn reads the calendar connections');
 // Guidance adopted by staff (a write through the store) is read again on the very next turn in this process.
 await store.entity('AgentGuidance').create({workspace_id:ws.id,owner_email:ws.owner_email,status:'adopted',origin:'client_learning',title:'Weekend hours',guidance:'Mention late opening on Fridays.'});
 const guidance=shapeReads('AgentGuidance');
 await textTurn(origin,ws,on.state,'Do you open late on Fridays?');await settle();
 assert.ok(shapeReads('AgentGuidance')>guidance,'the new guidance is read on the next turn, not after the cache expires');
});

test('F17 the turn cache: store service only, one read per burst, copies, write invalidation, rollback switch',async()=>{
 const id='ws-f17-'+randomUUID().slice(0,8);let loads=0,release:any=null;
 const table={filter:async(..._args:any[])=>{loads++;if(release)await new Promise(r=>{release=r;});return [{id:'g1',workspace_id:id,guidance:'Be kind.'}];},get:async(rowId:string)=>{loads++;return {id:rowId};}};
 const messages={filter:async()=>{loads++;return [];}};
 const plain={entities:{AgentGuidance:table,Message:messages}};
 assert.equal(turnCache.cachedConfigReads(plain),plain,'a service that is not the store (a test or rehearsal service) is not wrapped');
 const service=turnCache.cachedConfigReads({...plain,[turnCache.STORE_BACKED]:true});
 const [a,b]=await Promise.all([service.entities.AgentGuidance.filter({workspace_id:id}),service.entities.AgentGuidance.filter({workspace_id:id})]);
 assert.equal(loads,1,'two reads at once share one database round trip');
 a[0].guidance='changed by a caller';
 assert.equal((await service.entities.AgentGuidance.filter({workspace_id:id}))[0].guidance,'Be kind.','each caller gets its own copy');
 assert.equal(b[0].guidance,'Be kind.');assert.equal(loads,1);
 await service.entities.Message.filter({workspace_id:id});await service.entities.Message.filter({workspace_id:id});
 assert.equal(loads,3,'tables outside the configuration list are read every time');
 // A write to the table through the store drops what this process holds.
 const row=await store.entity('AgentGuidance').create({workspace_id:id,owner_email:'f17@scale.invalid',status:'adopted',origin:'client_learning',title:'F17',guidance:'Draft.'});
 await service.entities.AgentGuidance.filter({workspace_id:id});
 assert.equal(loads,4,'a write through the store is seen on the next read');
 // A read already in flight when a write lands is not kept.
 release=true;loads=0;turnCache.clearTurnConfigCache();
 const inFlight=service.entities.AgentGuidance.filter({workspace_id:id,status:'adopted'});
 await new Promise(r=>setTimeout(r,10));
 await store.entity('AgentGuidance').update(row.id,{status:'retired'});
 const resume=release;release=null;resume();await inFlight;
 await service.entities.AgentGuidance.filter({workspace_id:id,status:'adopted'});
 assert.equal(loads,2,'a read started before the write is read again afterwards');
 process.env.ENGAGE_CONFIG_CACHE='off';
 try{loads=0;const direct=turnCache.cachedConfigReads({...plain,[turnCache.STORE_BACKED]:true});await direct.entities.AgentGuidance.get('x');await direct.entities.AgentGuidance.get('x');assert.equal(loads,2,'ENGAGE_CONFIG_CACHE=off reads every time');}
 finally{process.env.ENGAGE_CONFIG_CACHE='on';}
});

test('a change made by another serving process reaches this one through the shared configuration epoch',async()=>{
 const origin=await start();const ws=await business();
 cache.clearConfigCache();
 assert.equal((await cache.workspaceByEmbedKey(ws.embed_key)).business_name,ws.business_name);
 assert.equal((await (await fetch(origin+'/api/widget-config?key='+ws.embed_key)).json()).status,'on');
 // A write made outside the store (no epoch bump) is not seen while the entry is fresh: the cache really is serving.
 await store.query('UPDATE "Workspace" SET [data]=json_set([data],\'$.business_name\',@p1) WHERE [id]=@p0',[ws.id,'Changed outside the store']);
 assert.equal((await cache.workspaceByEmbedKey(ws.embed_key)).business_name,ws.business_name);
 // A second process (its own module instances and cache, sharing only the database) switches the assistant off.
 const script=join(dir,'other-process.mts');
 const {writeFileSync}=await import('node:fs');
 writeFileSync(script,"const store=await import("+JSON.stringify(new URL('../../server/runtime/store.ts',import.meta.url).href)+");\nawait import("+JSON.stringify(new URL('../../server/runtime/config-cache.ts',import.meta.url).href)+");\n"
  +"await store.entity('Workspace').update(process.argv[2],{status:'paused',business_name:'Renamed by the other process'});\nawait new Promise(r=>setTimeout(r,100));await store.closeDatabase();\n");
 const epochBefore=await cache.readConfigEpoch();
 const code=await new Promise(resolve=>spawn(process.execPath,['--import','tsx',script,ws.id],{cwd:process.cwd(),env:process.env,stdio:'ignore'}).on('exit',resolve));
 assert.equal(code,0,'the other process ran');
 assert.ok(await cache.readConfigEpoch()>epochBefore,'the other process moved the shared epoch');
 const changed=Date.now();let seen=0;
 for(;;){const current=await cache.workspaceByEmbedKey(ws.embed_key);if(current.status==='paused'){seen=Date.now()-changed;break;}assert.ok(Date.now()-changed<cache.EPOCH_CHECK_MS*3,'seen within a few seconds');await new Promise(r=>setTimeout(r,50));}
 assert.ok(seen<=cache.EPOCH_CHECK_MS+500,'seen within about a second: '+seen+' ms');
 assert.equal((await cache.workspaceByEmbedKey(ws.embed_key)).business_name,'Renamed by the other process');
 assert.equal((await (await fetch(origin+'/api/widget-config?key='+ws.embed_key)).json()).status,'off','the website hears the switch from this process too');
 assert.ok(cache.configCacheStats.invalidations>=1);
});

test('the configuration cache never serves one workspace for another key or id',async()=>{
 cache.clearConfigCache();
 const a=await business({business_name:'Isolation A'}),b=await business({business_name:'Isolation B'});
 const reads=await Promise.all(Array.from({length:60},(_v,i)=>i%3===0?cache.workspaceByEmbedKey(a.embed_key):i%3===1?cache.workspaceByEmbedKey(b.embed_key):cache.workspaceById(i%2?a.id:b.id)));
 reads.forEach((ws:any,i)=>assert.equal(ws.id,i%3===0?a.id:i%3===1?b.id:(i%2?a.id:b.id),'read '+i));
 const copy=await cache.workspaceByEmbedKey(a.embed_key);copy.business_name='Changed by a handler';copy.allowed_origins.push('https://evil.invalid');
 const again=await cache.workspaceByEmbedKey(a.embed_key);
 assert.equal(again.business_name,'Isolation A','a handler that changes its copy cannot change the cache');assert.deepEqual(again.allowed_origins,['https://shop.scale.invalid']);
 assert.equal(await cache.workspaceByEmbedKey(' '+b.embed_key+' ').then((w:any)=>w.id),b.id,'surrounding spaces are ignored, as before');
 assert.equal(await cache.workspaceByEmbedKey(a.embed_key.toUpperCase()),null,'keys are exact');
 assert.equal(await cache.workspaceByEmbedKey(a.embed_key.slice(0,-1)),null,'a shorter key is not a match');
 const unknown='ek_scale_unknown_'+randomUUID().slice(0,8);
 assert.equal(await cache.workspaceByEmbedKey(unknown),null);
 const c=await business({embed_key:unknown,business_name:'Isolation C'});
 assert.equal((await cache.workspaceByEmbedKey(unknown))?.id,c.id,'a new workspace is found straight away, not after the cached "unknown"');
 assert.equal((await cache.workspaceByEmbedKey(a.embed_key)).id,a.id);
});

test('a daily job split into shards runs each customer once across two processes, and is taken over after a crash',async()=>{
 const ids=Array.from({length:200},(_v,i)=>'ws'+String(i).padStart(4,'0'));
 const now=Date.UTC(2026,11,7,6,0,0),periodMs=24*60*60*1000,shards=8,seen:string[]=[],by:Record<string,number>={};
 const work=(owner:string)=>async(shard:number,n:number)=>{for(const id of ids.filter(id=>coord.shardOf(id,n)===shard)){seen.push(id);by[owner]=(by[owner]||0)+1;}await new Promise(r=>setTimeout(r,5));return shard;};
 const [x,y]=await Promise.all([coord.runShards('scale-test',{shards,periodMs,now,owner:'web0',work:work('web0')}),coord.runShards('scale-test',{shards,periodMs,now,owner:'web1',work:work('web1')})]);
 assert.equal(x.done.length+y.done.length,shards,'every shard ran once');
 assert.deepEqual([...seen].sort(),ids,'every customer once, none twice');
 assert.equal((await coord.runShards('scale-test',{shards,periodMs,now:now+60_000,owner:'web2',work:work('web2')})).done.length,0,'nothing runs again in the same day');
 // A failed shard is released, and the next run in the same day takes it.
 seen.length=0;const later=now+periodMs;
 const failing=await coord.runShards('scale-test',{shards,periodMs,now:later,owner:'web0',work:async(shard:number,n:number)=>{if(shard===3)throw new Error('boom');return work('web0')(shard,n);}});
 assert.deepEqual(failing.failed,[3]);assert.equal(failing.done.length,shards-1);
 const retry=await coord.runShards('scale-test',{shards,periodMs,now:later+1000,owner:'web1',work:work('web1')});
 assert.deepEqual(retry.done,[3],'only the failed shard runs again');
 assert.deepEqual([...seen].sort(),ids,'still every customer once that day');
 // A process that stopped mid-shard holds its lease until it expires; then another process takes the shard over.
 const day3=later+periodMs,period=new Date(Math.floor(day3/periodMs)*periodMs).toISOString();
 assert.ok(await coord.leaseAcquire('scale-test:'+period+':5/'+shards,{owner:'crashed',ttlMs:60_000,meta:{shard:5},now:day3}));
 const blocked=await coord.runShards('scale-test',{shards,periodMs,now:day3+1000,owner:'web0',work:async(s:number)=>s});
 assert.ok(!blocked.done.includes(5),'a shard another process is still working on is left alone');
 const takeover=await coord.runShards('scale-test',{shards,periodMs,now:day3+120_000,owner:'web1',work:async(s:number)=>s});
 assert.deepEqual(takeover.done,[5],'after the lease expires the shard is taken over');
});

test('housekeeping removes expired voice and scheduler leases and keeps live ones',async()=>{
 const count=async()=>Number((await store.query('SELECT COUNT(*) AS n FROM "ProcessLease"')).recordset[0].n);
 const now=Date.now();
 await coord.leaseAcquire('voice-call:live',{owner:'web0',ttlMs:5*60_000,now});
 await coord.leaseAcquire('voice-call:ended',{owner:'web0',ttlMs:60_000,now:now-3*60*60*1000});
 await coord.leaseAcquire('customer-health:2026-12-01T00:00:00.000Z:1/16',{owner:'web1',ttlMs:60_000,meta:{shard:1,done:true},now:now-2*24*60*60*1000});
 await coord.leaseAcquire('memory-and-warm:recent',{owner:'web1',ttlMs:60_000,now:now-5*60_000});
 const before=await count();
 const removed=await coord.pruneLeases(now);
 assert.ok(removed>=2,'the call that ended hours ago and the old shard marker are removed: '+removed);
 assert.equal(await count(),before-removed);
 assert.equal((await coord.leaseHolder('voice-call:live'))?.owner,'web0','a live call keeps its lease');
 const recent=(await store.query('SELECT COUNT(*) AS n FROM "ProcessLease" WHERE [id]=@p0',[(await import('node:crypto')).createHash('sha256').update('lease\nmemory-and-warm:recent').digest('hex').slice(0,40)])).recordset[0].n;
 assert.equal(Number(recent),1,'a lease that expired within the last hour is kept, so a late reader still sees who held it');
});

test('the staff Customers list pages, filters, searches and sorts on the server across every customer',async()=>{
 const service={entities:store.entities()};
 const made:any[]=[];
 for(let i=0;i<130;i++){
  const state=i<10?'archived':i<15?'suspended':'active';
  const ws=await store.entity('Workspace').create({business_name:'List Customer '+String(i).padStart(3,'0'),owner_email:'list'+i+'@scale.invalid',status:'active',customer_state:state,agent_name:'Sam',embed_key:'ek_list_'+String(i).padStart(6,'0')+randomUUID().slice(0,6)});
  made.push(ws);
  if(i%4===0)await store.entity('CustomerProfile').create({workspace_id:ws.id,trading_name:'Trading '+i,legal_name:'Legal '+i+' Ltd',account_manager:i%8===0?'am@detent.invalid':'',tags:i%12===0?['priority','tag'+i]:['tag'+i],lifecycle_stage:i%8===0?'live':'onboarding',region:i%8===0?'UK':'EU'});
  if(i%10===5)await store.entity('CustomerHealth').create({workspace_id:ws.id,rating:i%20===5?'red':'green',score:i%20===5?20+i/10:80,at_risk_suggested:false});
 }
 const list=(q:any={})=>listCustomers(service,q);
 const all=await list({pageSize:100});
 const current=(await store.entity('Workspace').count({customer_state:{$nin:['archived','deleted']}}));
 assert.equal(all.total,current,'every current customer is counted, beyond the first page');
 assert.equal(all.items.length,100);assert.equal(all.pages,Math.ceil(current/100));
 assert.deepEqual(all.items.map((w:any)=>w.id),all.records.map((r:any)=>r.workspace_id),'company-record summaries line up with the page');
 assert.ok(all.items[0].embed_key&&all.items[0].agent_name,'the page has whole workspaces');
 const dates=all.items.map((w:any)=>w.created_date);assert.deepEqual(dates,[...dates].sort().reverse(),'newest first');
 const p1=await list({pageSize:25}),p2=await list({pageSize:25,page:2}),last=await list({pageSize:25,page:999});
 assert.equal(p1.items.length,25);assert.equal(new Set([...p1.items,...p2.items].map((w:any)=>w.id)).size,50,'pages do not overlap');
 assert.equal(last.page,last.pages,'a page past the end shows the last page');
 assert.equal((await list({pageSize:7})).pageSize,50,'only 25, 50 or 100 a page');
 const archived=await list({state:'archived'});assert.equal(archived.total,10);assert.ok(archived.items.every((w:any)=>w.customer_state==='archived'));
 assert.equal((await list({state:'suspended'})).total,5);
 const search=await list({search:'trading 124'});assert.deepEqual(search.items.map((w:any)=>w.business_name),['List Customer 124'],'search reaches the company record');
 assert.equal((await list({search:'LIST CUSTOMER 12'})).total,10,'search ignores case (List Customer 120 to 129)');
 const tagged=await list({tag:'Priority'});assert.ok(tagged.total>0&&tagged.records.every((r:any)=>r.tags.includes('priority')),'tag filter ignores case');
 assert.ok(all.tags.includes('tag128')&&all.tags.includes('priority'),'the tag list covers every customer, not only the page');
 const managed=await list({manager:'am@detent.invalid'});assert.ok(managed.total>0&&managed.records.every((r:any)=>r.account_manager==='am@detent.invalid'));
 const none=await list({manager:'none',pageSize:100});assert.equal(none.total+managed.total,current);
 const every:any[]=[];for(let page=1;page<=all.pages;page++)every.push(...(await list({pageSize:100,page})).records);
 assert.equal(every.length,current);
 for(const [q,rule] of [[{region:'UK'},(r:any)=>r.region==='UK'],[{region:'EU'},(r:any)=>r.region==='EU'],[{stage:'live'},(r:any)=>r.lifecycle_stage==='live']] as any[]){
  const result=await list({...q,pageSize:100});assert.equal(result.total,every.filter(rule).length,JSON.stringify(q));assert.ok(result.records.every(rule));
 }
 const risk=await list({riskOnly:true});assert.ok(risk.total>0);
 const healthRows=await store.entity('CustomerHealth').filter({},'id',1000);const red=new Set(healthRows.filter((h:any)=>h.rating==='red').map((h:any)=>h.workspace_id));
 assert.ok(risk.items.every((w:any)=>red.has(w.id)),'At risk is only red customers');
 const byHealth=await list({sort:'health',pageSize:100});assert.ok(red.has(byHealth.items[0].id),'health sort puts the worst first');
 const unscoredFrom=byHealth.items.findIndex((w:any)=>!healthRows.some((h:any)=>h.workspace_id===w.id));assert.ok(byHealth.items.slice(unscoredFrom).every((w:any)=>!healthRows.some((h:any)=>h.workspace_id===w.id)),'unscored customers come last');
 const byName=await list({sort:'name',search:'list customer',pageSize:100});const names=byName.items.map((w:any)=>w.business_name);assert.deepEqual(names,[...names].sort((a:string,b:string)=>a.localeCompare(b)));
 assert.ok(made.length===130);
});

test('the hourly operations run reads the window a page at a time, counts every row once and keeps no ceiling',async()=>{
 const operations=await import('../../server/shared/operations.ts');
 const {DEFAULT_CARE_SETTINGS}=await import('../../server/shared/customer-care-settings.ts');
 const settings=structuredClone(DEFAULT_CARE_SETTINGS);settings.operations.min_sample=1;
 const service={entities:store.entities()};
 const now=new Date(),recent=(ms:number)=>new Date(now.getTime()-ms).toISOString();
 const a=await business({business_name:'Operations A'}),b=await business({business_name:'Operations B'});
 const usage:any[]=[],replies:any[]=[];
 for(let i=0;i<53;i++){
  const ws=i%2?a:b,row={workspace_id:ws.id,operation:'model',provider:'openai',status:i%5===0?'failed':'completed',channel:'text'};
  const made=await store.entity('AgentUsage').create(row);
  // Groups of rows share one creation time, so pages must not skip or repeat rows that tie on created_date.
  const at=recent(60_000*(1+Math.floor(i/4)));await store.query('UPDATE "AgentUsage" SET [created_date]=@p1 WHERE [id]=@p0',[made.id,at]);usage.push({...row,id:made.id,created_date:at});
 }
 const old=await store.entity('AgentUsage').create({workspace_id:a.id,operation:'model',provider:'openai',status:'failed'});
 await store.query('UPDATE "AgentUsage" SET [created_date]=@p1 WHERE [id]=@p0',[old.id,recent(3*24*3600_000)]);
 for(let i=0;i<23;i++){
  const ws=i%3?a:b,trace={channel:'text',timings:{total_ms:i%4===0?9000:600}};
  const made=await store.entity('Message').create({workspace_id:ws.id,conversation_id:'c'+i,role:'agent',content:'Reply '+i,turn_trace:trace} as any);
  replies.push({workspace_id:ws.id,turn_trace:trace,created_date:made.created_date});
 }
 const all=(await store.entity('Workspace').filter({},'id',10000)).filter((w:any)=>!['archived','deleted'].includes(w.customer_state));
 const expected=operations.computeOperations({usage:usage.filter(u=>u.created_date>=recent(settings.operations.window_hours*3600_000)),replies,workspaces:all,settings,now,env:{OPENAI_API_KEY:'x'}});
 const run=await operations.runOperations(service,settings,{now,env:{OPENAI_API_KEY:'x'},pageSize:7});
 assert.equal(run.rows.usage,53,'every usage row in the window, none twice, across 8 pages of 7');
 assert.ok(run.rows.replies>=23);
 const snapshot=await operations.readOperations(service,a.id);
 assert.deepEqual(snapshot.metrics,expected.workspaces.find((w:any)=>w.workspace_id===a.id).metrics,'paged figures equal the figures over all rows at once');
 const view=await operations.readOperations(service);
 const platform=view.find((r:any)=>r.scope==='platform');
 assert.ok(platform&&platform.metrics.model_calls>=53,'the platform row is always in the staff view');
 assert.equal(view.filter((r:any)=>r.scope!=='platform').length,all.length,'one row for every current customer');
 assert.ok(view.filter((r:any)=>r.scope!=='platform').every((r:any)=>r.history===undefined),'the customer list leaves out the history');
 await operations.runOperations(service,settings,{now:new Date(now.getTime()+3600_000),env:{OPENAI_API_KEY:'x'},pageSize:7});
 assert.equal((await store.entity('OperationsSnapshot').count({scope:'workspace:'+a.id})),1,'one snapshot per customer, updated in place');
 assert.equal((await operations.readOperations(service,a.id)).history.length,2);
});

// v0.7 fix-sql: created_date keyset pages must seek to the previous page's last row. The fake store below behaves like
// a SQL Server index seek on (created_date, id): it starts at the first row allowed by the top-level created_date range
// bounds (a sargable range, reached through any $and) and reads forward until the page is full. A $or is not a range,
// so without a created_date >= last bound every page started again at the window start and re-read earlier pages.
test('created_date keyset pages seek to the last row read: no page is re-read from the start of the window',async()=>{
 const {forEachPage}=await import('../../server/shared/scan-rows.ts');
 const at=(i:number)=>new Date(Date.UTC(2026,11,7,9,0,Math.floor(i/4))).toISOString();// groups of 4 share a creation time
 const rows=Array.from({length:53},(_,i)=>({id:'r'+String(1000-i),created_date:at(i)})).sort((x,y)=>x.created_date<y.created_date?-1:x.created_date>y.created_date?1:x.id<y.id?-1:x.id>y.id?1:0);
 const cmp=(v:any,c:any)=>c&&typeof c==='object'&&!Array.isArray(c)?Object.entries(c).every(([op,x]:any)=>op==='$gt'?v>x:op==='$gte'?v>=x:op==='$lt'?v<x:op==='$lte'?v<=x:false):v===c;
 const match=(row:any,w:any):boolean=>Object.entries(w||{}).every(([k,v]:any)=>k==='$and'?v.every((x:any)=>match(row,x)):k==='$or'?v.some((x:any)=>match(row,x)):cmp(row[k],v));
 const seekFrom=(w:any):string=>{let low='';const walk=(x:any)=>{for(const [k,v] of Object.entries(x||{}) as any){if(k==='$and')v.forEach(walk);else if(k==='created_date'&&v&&typeof v==='object'){for(const op of ['$gte','$gt'])if(v[op]!==undefined&&v[op]>low)low=v[op];}}};walk(w);return low;};
 const pages:{examined:number,ids:string[],where:any}[]=[];
 const entity={select:async(where:any,_fields:string[],sort:string,limit:number)=>{
  assert.equal(sort,'created_date');const low=seekFrom(where);let i=rows.findIndex(r=>r.created_date>=low);if(i<0)i=rows.length;
  const out:any[]=[];let examined=0;for(;i<rows.length&&out.length<limit;i++){examined++;if(match(rows[i],where))out.push(rows[i]);}
  pages.push({examined,ids:out.map(r=>r.id),where});return out;}};
 const windowStart=rows[0].created_date,seen:string[]=[];
 const result=await forEachPage(entity,{created_date:{$gte:windowStart}},page=>{seen.push(...page.map((r:any)=>r.id));},{order:'created_date',pageSize:7,fields:['id']});
 assert.equal(result.rows,53);assert.equal(seen.length,53);assert.equal(new Set(seen).size,53,'every row once, ties on created_date included');
 assert.deepEqual(seen,rows.map(r=>r.id),'in (created_date, id) order');
 for(const [n,page] of pages.entries())assert.ok(page.examined<=7+4,'page '+(n+1)+' read '+page.examined+' rows for '+page.ids.length+': it started again before the previous page ended');
 const total=pages.reduce((sum,p)=>sum+p.examined,0);
 assert.ok(total<=53+4*pages.length,'all pages together read about the window once ('+total+' rows), not once per page');
 for(const page of pages.slice(1))assert.ok(seekFrom(page.where)>windowStart,'each later page carries a created_date >= last bound');
});

test('the earlier Customers list summaries and the go-live check cover every customer, past the old 1,000 ceiling',async()=>{
 const {loadSource}=await import('./helpers/load-source.ts');
 const {runCustomerCare}=await import('../../server/runtime/customer-care.ts');
 const service={entities:store.entities()};
 // 1,100 extra customers, written straight to the table (oldest first) so the test stays quick.
 const base=Date.UTC(2025,0,1),ids:string[]=[];
 for(let chunk=0;chunk<1100;chunk+=100){
  const values:string[]=[],params:any[]=[];
  for(let i=chunk;i<chunk+100;i++){const id='bulk'+String(i).padStart(6,'0'),at=new Date(base+i*60_000).toISOString();ids.push(id);
   values.push('(@p'+params.length+',@p'+(params.length+1)+',@p'+(params.length+1)+',@p'+(params.length+2)+',@p'+(params.length+2)+',@p'+(params.length+3)+')');
   params.push(id,at,'scale-test',JSON.stringify({business_name:'Bulk Customer '+i,owner_email:'bulk'+i+'@scale.invalid',status:'active',customer_state:'active'}));}
  await store.query('INSERT INTO "Workspace" (id,created_date,updated_date,created_by,created_by_id,data) VALUES '+values.join(','),params);
 }
 await store.entity('CustomerProfile').create({workspace_id:ids[0],trading_name:'Oldest Customer Trading',tags:['oldest'],lifecycle_stage:'live',region:'EU'});
 const total=await store.entity('Workspace').count({});
 assert.ok(total>1100);
 const user={role:'admin',email:'owner@detent.invalid',id:'owner'};
 const mod=await loadSource('server/functions/manageCustomerRecord/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service,auth:{me:async()=>user}})},'../../shared/pilot.ts':{requestUser:async()=>user}});
 const response=await mod.default(new Request('https://engage.invalid/api/functions/manageCustomerRecord',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'summaries'})}));
 const data:any=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.items.length,total,'a summary for every customer, not only the newest 1,000');
 const oldest=data.items.find((item:any)=>item.workspace_id===ids[0]);
 assert.equal(oldest.trading_name,'Oldest Customer Trading');assert.deepEqual(oldest.tags,['oldest']);assert.equal(oldest.region,'EU');
 // Go-live: one customer has just gone live; the check reads it in full and records it once.
 const live=await store.entity('Workspace').create({business_name:'Just Live',owner_email:'live@scale.invalid',status:'active',customer_state:'active',onboarding:{status:'complete',completed_at:'2026-12-06T10:00:00.000Z',completed:[]}});
 const first=await runCustomerCare(service,{now:new Date(),send:async()=>({sent:true}),health:false});
 assert.ok(first.went_live>=1,'every live customer without a go-live date is recorded, including this one');
 assert.equal((await store.entity('OnboardingChecklist').filter({workspace_id:live.id}))[0].went_live_at,'2026-12-06T10:00:00.000Z');
 const before=store.queryStats.total;
 const second=await runCustomerCare(service,{now:new Date(),send:async()=>({sent:true}),health:false});// the 15-minute run (operations ran in the first)
 const statements=store.queryStats.total-before;console.log(JSON.stringify({event:'scale_care_run',customers:total+1,statements}));
 assert.equal(second.went_live,0,'recorded once');assert.equal(second.operations,undefined);
 assert.ok(statements<60,'the 15-minute care run over '+(total+1)+' customers costs a few dozen statements, not one or more per customer: '+statements);
});

// Speed (lat-db): what a typed turn's reply waits for in the database, from the per-request statement trace.
test('a typed turn: usage counting runs beside the reply, writes are not read back, config is read beside admission, the turn is saved',async()=>{
 const origin=await start();const ws=await business();
 const send=async(body:any)=>{const id='lat'+randomUUID().replace(/-/g,'');const r=await fetch(origin+'/api/functions/chatWithAgent',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':'10.77.0.1','x-request-id':id},body:JSON.stringify(body)});return {id,status:r.status,data:await r.json() as any};};
 const body={key:ws.embed_key,message:'What are your opening hours?',turnId:randomUUID().replace(/-/g,'').slice(0,32),visitorId:'vlat'+randomUUID().slice(0,8),inputMode:'text',hostOrigin:'https://shop.scale.invalid'};
 const first=await send(body);assert.equal(first.status,200);await settle();
 const trace:any=store.statementTraces.find((t:any)=>t.id===first.id);assert.ok(trace,'the request was traced');
 const before=trace.rows.filter((r:any)=>r.at<trace.sent&&!r.off),beside=trace.rows.filter((r:any)=>r.off);
 const fromAdmission=(rows:any[])=>rows.filter((r:any)=>/shared\/chat-admission\.ts/.test(r.from));
 assert.ok(fromAdmission(before).length>=2,'the per-visitor and per-address abuse limits are still taken before the reply');
 assert.ok(fromAdmission(beside).length>=2,'the usage counters run beside the reply, not before it');
 for(let i=1;i<trace.rows.length;i++){const a=trace.rows[i-1],b=trace.rows[i];
  if(/^(INSERT INTO|UPDATE) "(Message|Conversation)"/.test(a.shape)&&a.from===b.from)assert.ok(!/^SELECT \* FROM "(Message|Conversation)" WHERE id=@p0/.test(b.shape),'a written row is not read straight back: '+a.shape+' then '+b.shape);}
 const admission=trace.rows.findIndex((r:any)=>/shared\/chat-admission\.ts/.test(r.from)),config=trace.rows.findIndex((r:any)=>/"(BDConfigVersion|CallbackConfig)"/.test(r.shape)&&/bd\.ts|callback-config\.ts/.test(r.from));
 assert.ok(config>=0&&config<admission,'a new conversation reads its configuration beside admission, not after it');
 // CH03: the visitor's message and the reply are saved before the reply is returned (no early answer asked for here).
 const messages=await store.entity('Message').filter({conversation_id:first.data.conversationId},'created_date',10);
 assert.deepEqual(messages.map((m:any)=>m.role),['visitor','agent'],'both messages are saved when the reply arrives');
 assert.equal(messages[1].id,first.data.messageId);
 // Usage is still counted (it never refuses): the day counter holds the message once the turn is done.
 const {dailyUsage}=await import('../../server/shared/chat-admission.ts');
 assert.equal(await dailyUsage(coord.counterValue,ws.id),1,'the message is counted');
});
