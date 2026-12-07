// v0.7 cost (spec v3.2 B1, P5, P6): provider rate table, estimated cost per customer per month and channel, and the
// actual OpenAI spend import from the organisation Costs API (tested against a recorded fixture response; no live
// call). Runs on the local SQLite engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-cost-'));
process.env.DB_ENGINE='sqlite';process.env.SQLITE_PATH=join(dir,'engage.sqlite');
const store=await import('../../server/runtime/store.ts');
const rates=await import('../../server/shared/provider-rates.ts');
const {usageCostUsd,usageChannel,parseEcbRates,usdTo}=await import('../../server/shared/usage-cost.ts');
const {estimatedCost,platformCosts,monthBounds}=await import('../../server/shared/provider-cost.ts');
const costs=await import('../../server/shared/openai-costs.ts');
const {handleProviderCosts}=await import('../../server/functions/manageProviderCosts/entry.ts');
const {importIfDue}=await import('../../server/runtime/provider-cost-import.ts');
const {verifyStaffAudit}=await import('../../server/shared/staff-audit.ts');
const service={entities:store.entities('test')};
const lock=store.atomic;
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const KEY='sk-admin-synthetic-FIXTURE-never-shown-0123456789';
const FX={gbpPerUsd:0.8,eurPerUsd:0.9,audPerUsd:null,date:'2026-12-04'};
const near=(a:number|null,b:number,label:string)=>{assert.ok(a!==null&&Math.abs(a-b)<1e-9,label+': expected '+b+', got '+a);};
const fixture=(name:string)=>JSON.parse(readFileSync(new URL('../fixtures/'+name,import.meta.url),'utf8'));
async function usage(entity:string,row:any,at:string){const created=await service.entities[entity].create(row);await store.query('UPDATE [engage].['+entity+'] SET created_date=@p1 WHERE id=@p0',[created.id,at]);return created;}
const fakeCosts=(calls:any[])=>(async(url:string,init:any)=>{calls.push({url,init});const page=new URL(url).searchParams.get('page');return new Response(JSON.stringify(fixture(page?'openai-costs-page2.json':'openai-costs-page1.json')),{status:200,headers:{'Content-Type':'application/json'}});}) as any;

test('the seed rate table covers every model the code calls, keeps the v0.6 rates and marks the rest as needing a rate',async()=>{
 const seeded=new Set(rates.SEED_RATES.map(row=>row.model));
 // Every model literal in the server code has a row.
 const files:string[]=[];const walk=(path:string)=>{for(const entry of readdirSync(path,{withFileTypes:true})){const full=join(path,entry.name);if(entry.isDirectory())walk(full);else if(/\.(ts|mjs)$/.test(entry.name)&&!full.endsWith('provider-rates.ts'))files.push(full);}};
 walk(new URL('../../server',import.meta.url).pathname);
 const used=new Set<string>();for(const file of files)for(const match of readFileSync(file,'utf8').matchAll(/['"`]((?:gpt-[a-z0-9.\-]+)|(?:claude-[a-z0-9.\-]+)|(?:eleven_[a-z0-9_]+)|(?:scribe_v[0-9a-z_]+)|whisper-1|tts-1(?:-hd)?|elevenlabs-natural-voice)['"`]/g))used.add(match[1]);
 for(const model of used)assert.ok(seeded.has(model),'the rate table has a row for '+model);
 assert.ok(used.has('gpt-realtime-2')&&used.has('gpt-live-1')&&used.has('eleven_flash_v2_5'),'the Live voice models and ElevenLabs are among them');
 const table=rates.rateTable(rates.seedRows());
 assert.equal(rates.rateFor(table,'openai','gpt-realtime-2','minute','2026-12-01')?.rate_usd,null,'the realtime voice model is known but needs a rate');
 assert.equal(usageCostUsd({operation:'live_voice_session',provider:'openai',model:'gpt-realtime-2',duration_seconds:60,created_date:'2026-12-01T10:00:00Z'},table),null,'usage on a model that needs a rate is unpriced, not zero');
 // Same results as the v0.6 hard-coded rates.
 near(usageCostUsd({operation:'model',provider:'openai',model:'gpt-4.1-mini-2025-04-14',tokens_reported:true,input_tokens:1e6,cached_tokens:2e5,output_tokens:1e5},table),0.5,'gpt-4.1-mini with a date suffix');
 near(usageCostUsd({operation:'model',provider:'anthropic',model:'claude-haiku-5-5',tokens_reported:true,input_tokens:200000,cached_tokens:0,output_tokens:1000,cache_write_tokens:0},table),(200000*0.5+1000*2.5)/1e6,'haiku long-context tier');
 near(usageCostUsd({operation:'model',provider:'anthropic',model:'claude-haiku-5-5',tokens_reported:true,input_tokens:1000,cached_tokens:0,output_tokens:1000,cache_write_tokens:0},table),(1000*0.1+1000*0.5)/1e6,'haiku standard tier');
 near(usageCostUsd({operation:'speech_recognition',provider:'elevenlabs',model:'scribe_v2',duration_seconds:3600},table),0.22,'scribe per hour');
 near(usageCostUsd({operation:'speech_recognition',provider:'openai',model:'whisper-1',duration_seconds:120},table),0.012,'whisper per minute');
 assert.equal(usageCostUsd({operation:'live_session',provider:'openai',model:'gpt-live-1',duration_seconds:60,active_seconds:null,paused_seconds:null},table),null,'gpt-live-1 without the active and paused breakdown is unpriced');
 assert.equal(usageChannel({operation:'live_voice_session'}),'voice','the live brain voice path counts as voice');
});

test('rates are seeded once, applied from their valid-from day, and every staff change is audited',async()=>{
 const first=await handleProviderCosts(service,'staff@detent.example',{action:'rates'},{lock});
 assert.equal(first.rates.length,rates.SEED_RATES.length,'the empty table is seeded with the code rates');
 assert.ok(first.needsRate>0&&first.units.minute.perLabel==='per minute');
 assert.equal((await handleProviderCosts(service,'staff@detent.example',{action:'rates'},{lock})).rates.length,first.rates.length,'reading again does not seed twice');
 assert.match((await handleProviderCosts(service,'staff@detent.example',{action:'saveRate',rate:{provider:'openai',model:'gpt-realtime-2',unit:'minute',rate_usd:-1,valid_from:'2026-12-01'}},{lock})).error,/0 or more/);
 assert.match((await handleProviderCosts(service,'staff@detent.example',{action:'saveRate',rate:{provider:'openai',model:'gpt-realtime-2',unit:'litre',rate_usd:1,valid_from:'2026-12-01'}},{lock})).error,/Choose a unit/);
 assert.match((await handleProviderCosts(service,'staff@detent.example',{action:'saveRate',rate:{provider:'openai',model:'gpt-4.1-mini',unit:'input_token',rate_usd:1,valid_from:rates.SEED_VALID_FROM}},{lock})).error,/already starts on that date/);
 // A new rate from 10/12/2026: earlier usage keeps the old rate.
 const saved=await handleProviderCosts(service,'staff@detent.example',{action:'saveRate',rate:{provider:'openai',model:'gpt-4.1-mini',unit:'input_token',rate_usd:0.8,valid_from:'2026-12-10'},reason:'Price change'},{lock});
 assert.equal(saved.rate.rate_usd,0.8);
 const table=await rates.loadRateTable(service,{force:true});
 const row=(day:string)=>({operation:'model',provider:'openai',model:'gpt-4.1-mini',tokens_reported:true,input_tokens:1e6,cached_tokens:0,output_tokens:0,created_date:day+'T12:00:00Z'});
 near(usageCostUsd(row('2026-12-09'),table),0.4,'before the change');near(usageCostUsd(row('2026-12-10'),table),0.8,'from the change');
 const removed=await handleProviderCosts(service,'staff@detent.example',{action:'deleteRate',id:saved.rate.id,reason:'Entered in error'},{lock});
 assert.equal(removed.deleted,saved.rate.id);
 const audit=await service.entities.StaffAuditEvent.filter({},'created_date',100);
 assert.deepEqual(audit.map(e=>e.action),['provider_rate.create','provider_rate.delete']);
 assert.equal(JSON.parse(audit[0].detail).after.rate_usd,0.8);assert.equal(audit[0].actor,'staff@detent.example');assert.equal(audit[0].reason,'Price change');
 assert.equal(JSON.parse(audit[1].detail).before.valid_from,'2026-12-10');
 assert.equal(verifyStaffAudit(audit).ok,true,'the audit chain is intact');
});

let A:any,B:any;
test('estimated cost per customer per month and channel matches a hand calculation, with unpriced usage counted',async()=>{
 A=await service.entities.Workspace.create({business_name:'Alpha Bridal',owner_email:'a@example.invalid',display_timezone:'Europe/London'});
 B=await service.entities.Workspace.create({business_name:'Beta Legal',owner_email:'b@example.invalid',display_timezone:'Australia/Sydney'});
 await usage('AgentUsage',{workspace_id:A.id,provider:'openai',model:'gpt-4.1-mini',operation:'model',channel:'text',tokens_reported:true,input_tokens:1e6,cached_tokens:2e5,output_tokens:1e5,total_tokens:1.1e6},'2026-12-01T10:00:00.000Z');// 0.50
 await usage('AgentUsage',{workspace_id:A.id,provider:'openai',model:'gpt-live-1',operation:'live_session',channel:'voice',tokens_reported:false,active_seconds:120,paused_seconds:60,duration_seconds:180,duration_reported:true},'2026-12-02T10:00:00.000Z');// 0.12
 await usage('AgentUsage',{workspace_id:A.id,provider:'elevenlabs',model:'eleven_flash_v2_5',operation:'speech',tokens_reported:false,characters_submitted:2000,status:'completed'},'2026-12-02T11:00:00.000Z');// 0.10
 await usage('AgentUsage',{workspace_id:A.id,provider:'openai',model:'gpt-realtime-2',operation:'live_voice_session',duration_seconds:300},'2026-12-03T10:00:00.000Z');// needs a rate
 await usage('VoiceUsage',{workspace_id:A.id,owner_email:'a@example.invalid',operation:'transcribe'},'2026-12-03T11:00:00.000Z');// no measurement
 await usage('AgentUsage',{workspace_id:A.id,provider:'openai',model:'gpt-4.1-mini',operation:'model',channel:'text',tokens_reported:true,input_tokens:5e6,cached_tokens:0,output_tokens:0},'2026-11-15T10:00:00.000Z');// another month
 await usage('AgentUsage',{workspace_id:B.id,provider:'openai',model:'gpt-4.1',operation:'model',channel:'text',tokens_reported:true,input_tokens:100000,cached_tokens:0,output_tokens:10000},'2026-11-30T14:00:00.000Z');// 01:00 on 1 December in Sydney: 0.28
 await usage('AgentUsage',{workspace_id:B.id,provider:'openai',model:'gpt-4.1',operation:'model',channel:'text',tokens_reported:true,input_tokens:100000,cached_tokens:0,output_tokens:0},'2026-12-31T14:00:00.000Z');// January in Sydney

 const a=await estimatedCost(service,A.id,'2026-12','GBP',{fx:FX});
 near(a.totalUsd,0.72,'A total USD');near(a.total,0.576,'A total GBP');near(a.voice,0.176,'A voice GBP');near(a.text,0.4,'A text GBP');
 assert.equal(a.unpricedCount,2,'the realtime call and the unmeasured standard voice request are unpriced, not zero');
 assert.equal(a.perChannel.voice.unpriced,2);assert.equal(a.perChannel.voice.priced,2);assert.equal(a.perChannel.text.priced,1);
 assert.ok(a.unpricedByModel.some(row=>row.model==='gpt-realtime-2'&&row.count===1));
 assert.equal(a.rateDate,'2026-12-04','the ECB rate date is returned');assert.equal(a.currency,'GBP');
 const eur=await estimatedCost(service,A.id,'2026-12','EUR',{fx:FX});near(eur.total,0.648,'EUR');
 const aud=await estimatedCost(service,A.id,'2026-12','AUD',{fx:FX});assert.equal(aud.total,null,'no AUD rate means no AUD figure, never a guess');assert.equal(aud.currencyAvailable,false);
 const audKnown=await estimatedCost(service,A.id,'2026-12','AUD',{fx:{...FX,audPerUsd:1.5}});near(audKnown.total,1.08,'AUD');
 const b=await estimatedCost(service,B.id,'2026-12','USD',{fx:FX});near(b.total,0.28,'B counts its own time-zone month');assert.equal(b.rateDate,null);
 assert.equal(monthBounds('2026-12','Australia/Sydney').from,'2026-11-30T13:00:00.000Z');
 // Staff price the realtime model: the call is now priced and the unpriced count drops.
 await handleProviderCosts(service,'staff@detent.example',{action:'saveRate',rate:{provider:'openai',model:'gpt-realtime-2',unit:'minute',rate_usd:0.1,valid_from:'2026-12-01'}},{lock});
 const priced=await estimatedCost(service,A.id,'2026-12','USD',{fx:FX,rates:await rates.loadRateTable(service,{force:true})});
 near(priced.total,1.22,'A after the realtime rate');assert.equal(priced.unpricedCount,1);
 assert.equal(priced.actual,null,'no OpenAI project means estimate only');
});

test('the OpenAI Costs API import reads the recorded fixture, is idempotent and never stores or logs the key',async()=>{
 const pending=await handleProviderCosts(service,'staff@detent.example',{action:'import'},{lock,env:{}});
 assert.equal(pending.status,409);assert.match(pending.error,/waiting for OPENAI_ADMIN_KEY/);
 assert.deepEqual(await importIfDue(service,new Date('2026-12-04T12:00:00Z'),{}),{ran:false,reason:'pending_key'});
 const parsed=costs.parseCostsPage(fixture('openai-costs-page1.json'));
 assert.deepEqual(parsed.days,['2026-12-01','2026-12-02']);assert.equal(parsed.hasMore,true);assert.equal(parsed.lines[0].project_id,'proj_fixtureAlpha01');
 assert.throws(()=>costs.parseCostsPage({object:'list',data:[]}),/unexpected response/);

 const logged:string[]=[];const original={log:console.log,error:console.error,warn:console.warn};
 for(const k of ['log','error','warn'] as const)(console as any)[k]=(...args:any[])=>logged.push(args.map(String).join(' '));
 const calls:any[]=[];let run,skipped,fx;
 try{
  // The scheduled path, with the recorded fixture in place of OpenAI.
  run=await importIfDue(service,new Date('2026-12-04T12:00:00Z'),{OPENAI_ADMIN_KEY:KEY},fakeCosts([]));
  skipped=await importIfDue(service,new Date('2026-12-04T18:00:00Z'),{OPENAI_ADMIN_KEY:KEY},fakeCosts([]));
  fx=await handleProviderCosts(service,'staff@detent.example',{action:'import',reason:'Check estimates'},{lock,env:{OPENAI_ADMIN_KEY:KEY},fetchImpl:fakeCosts(calls),now:new Date('2026-12-04T12:00:00Z')});
 }finally{Object.assign(console,original);}
 assert.deepEqual(run,{ran:true,status:'ok'});assert.deepEqual(skipped,{ran:false,reason:'done_today'},'the daily job imports once a day');
 assert.equal(fx.run.status,'ok');assert.equal(fx.run.rows,7);assert.equal(fx.run.from_date,'2026-11-28');assert.equal(fx.run.to_date,'2026-12-04');
 assert.equal(calls.length,2,'both pages are read');
 const url=new URL(calls[0].url);assert.equal(url.origin+url.pathname,'https://api.openai.com/v1/organization/costs');
 assert.deepEqual(url.searchParams.getAll('group_by'),['project_id','line_item']);assert.equal(url.searchParams.get('bucket_width'),'1d');
 assert.equal(url.searchParams.get('start_time'),String(Date.parse('2026-11-28T00:00:00Z')/1000));
 assert.equal(new URL(calls[1].url).searchParams.get('page'),'page_AAAAAGdGxdEiJdKOAAAAAGcqsYA=');
 assert.equal(calls[0].init.headers.Authorization,'Bearer '+KEY,'the key goes in the Authorization header');
 assert.ok(calls.every(call=>!call.url.includes(KEY)),'and never in the URL');
 const again=await handleProviderCosts(service,'staff@detent.example',{action:'import'},{lock,env:{OPENAI_ADMIN_KEY:KEY},fetchImpl:fakeCosts([]),now:new Date('2026-12-04T13:00:00Z')});
 assert.equal(again.run.rows,7);
 const stored=await service.entities.ProviderCostDaily.filter({},'date',100);
 assert.equal(stored.length,7,'importing twice replaces the days, it does not double them');
 near(stored.reduce((n,row)=>n+row.amount,0),8.2345,'imported total');
 assert.equal(stored.filter(row=>row.date==='2026-12-03').length,0,'an empty day has no rows');

 // A refused key: a failed run with the status only.
 const refused=await handleProviderCosts(service,'staff@detent.example',{action:'import'},{lock,env:{OPENAI_ADMIN_KEY:KEY},fetchImpl:(async()=>new Response('{"error":{"message":"Incorrect API key provided: '+KEY+'"}}',{status:401})) as any,now:new Date('2026-12-04T14:00:00Z')});
 assert.equal(refused.run.status,'failed');assert.match(refused.run.error,/HTTP 401/);assert.ok(!refused.run.error.includes(KEY));
 assert.equal((await service.entities.ProviderCostDaily.filter({},'date',100)).length,7,'a failed run keeps the imported costs');

 // The key is in no log line, no table and no audit record.
 assert.ok(logged.every(line=>!line.includes(KEY)),'no log line holds the key');
 await store.closeDatabase();
 for(const file of [process.env.SQLITE_PATH!,process.env.SQLITE_PATH+'-wal'])if(existsSync(file))assert.ok(!readFileSync(file).includes(Buffer.from(KEY)),'the database never holds the key: '+file);
 assert.ok(!readFileSync(process.env.SQLITE_PATH!).includes(Buffer.from('sk-admin')));
});

test('platform actual against estimate per day and month, and exact actual cost for a customer on its own OpenAI project',async()=>{
 assert.match((await handleProviderCosts(service,'staff@detent.example',{action:'saveProject',workspaceId:A.id,openaiProjectId:'not-a-project'},{lock})).error,/starting proj_/);
 const set=await handleProviderCosts(service,'staff@detent.example',{action:'saveProject',workspaceId:A.id,openaiProjectId:'proj_fixtureAlpha01',reason:'Own project from December'},{lock});
 assert.equal(set.openaiProjectId,'proj_fixtureAlpha01');
 assert.equal((await handleProviderCosts(service,'staff@detent.example',{action:'saveProject',workspaceId:B.id,openaiProjectId:'proj_fixtureAlpha01'},{lock})).status,409,'one project cannot belong to two customers');
 const events=await service.entities.StaffAuditEvent.filter({action:'workspace.openai_project'},'created_date',10);
 assert.equal(events.length,1);assert.equal(events[0].workspace_id,A.id);assert.deepEqual(JSON.parse(events[0].detail),{before:{openai_project_id:''},after:{openai_project_id:'proj_fixtureAlpha01'}});

 const a=await estimatedCost(service,A.id,'2026-12','GBP',{fx:FX});
 near(a.actual.totalUsd,3.7345,'A actual from its project');near(a.actual.total,3.7345*0.8,'converted');assert.equal(a.actual.days,2);

 const report=await platformCosts(service,'2026-12','USD',{fx:FX,env:{}});
 const day1=report.days.find(d=>d.date==='2026-12-01');
 near(day1.actualUsd,2.4845,'1 December actual');near(day1.estimatedUsd,0.5,'1 December estimate (OpenAI usage only)');
 near(day1.gapPercent,(0.5-2.4845)/2.4845*100,'1 December gap');
 const day3=report.days.find(d=>d.date==='2026-12-03');assert.equal(day3.imported,true);assert.equal(day3.actualUsd,0);assert.equal(day3.gapPercent,null,'no percentage against a zero actual');
 near(day3.estimatedUsd,0.5,'3 December: the realtime call at the staff rate');
 assert.equal(report.days.find(d=>d.date==='2026-12-20').actual,null,'a day not yet imported shows no actual');
 assert.equal(report.totals.importedDays,4);near(report.totals.actualUsd,8.2345,'month actual');
 near(report.totals.comparedEstimatedUsd,1.12,'estimate over the imported days');near(report.totals.gapPercent,(1.12-8.2345)/8.2345*100,'month gap');
 near(report.totals.unattributedActualUsd,0.4,'cost with no project');
 const rowA=report.customers.find(c=>c.id===A.id),rowB=report.customers.find(c=>c.id===B.id);
 near(rowA.total,1.22,'customer A estimate');near(rowA.actual,3.7345,'customer A actual');near(rowB.total,0.28,'customer B estimate in its own month');assert.equal(rowB.actual,null);
 assert.equal(report.importStatus.keyConfigured,false,'the page says the live import is waiting for the key');
 assert.equal(report.importStatus.last.status,'failed');assert.ok(report.importStatus.lastSuccessAt);
 assert.equal((await handleProviderCosts(service,'staff@detent.example',{action:'costs',month:'2026-13'},{lock})).status,400);
});

test('ECB rates convert USD to GBP, EUR and AUD from the same day',()=>{
 const xml="<Cube time='2026-12-04'><Cube currency='USD' rate='1.0500'/><Cube currency='GBP' rate='0.8400'/><Cube currency='AUD' rate='1.6800'/></Cube>";
 const fx=parseEcbRates(xml)!;assert.equal(fx.date,'2026-12-04');near(fx.gbpPerUsd,0.8,'GBP');near(fx.eurPerUsd,1/1.05,'EUR');near(fx.audPerUsd!,1.6,'AUD');
 assert.equal(usdTo('USD',null),1);assert.equal(usdTo('AUD',{...fx,audPerUsd:null}),null);assert.equal(parseEcbRates('<Cube/>'),null);
});
