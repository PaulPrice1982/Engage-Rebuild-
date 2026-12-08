#!/usr/bin/env node
// v0.7 scale: many customers x many conversations against one or more serving processes on a throwaway local SQLite
// database, with memory and database statements recorded per process. Engineering evidence for docs/SCALING.md.
//
//   node scripts/load/scale-run.mjs --customers 500 --conversations 2 --turns 2 --instances 2 \
//        [--think 2000-6000] [--widget-poll 20000] [--facts 2] [--label name] [--out report.json]
//
// What it does:
//  1. Creates a new SQLite database in a temporary folder (never an existing one) and seeds --customers synthetic
//     businesses with scripts/load/seed-local.ts (invented load-test data only).
//  2. Starts --instances serving processes (server/index.ts, ENGAGE_ROLE=web, as behind IIS ARR in production; the
//     background worker is not started) sharing that database, with the load-test model simulator
//     (shared/provider-stub.ts, ENGAGE_PROVIDER_STUB=on, never in production): no provider key is used or needed.
//  3. Runs scripts/load/qualify.mjs with customers x conversations visitors spread over every customer and every
//     process, each with its own conversation, plus the open page's widget-config check every --widget-poll ms.
//  4. Samples /api/metrics on each process every 2 seconds (the internal secret is generated for this run, passed to
//     the processes in their environment and never printed) and reports per process: peak and final memory, requests
//     and database statements per API route, statements per chat request and configuration cache hits.
// SQLite serialises writes across processes (one writer at a time), so a two-process SQLite run shows correctness and
// per-process cost, not SQL Server throughput. Simulated model times measure Engage's own overhead only.
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);if(i<0)return fallback;const v=process.argv[i+1];return v===undefined||v.startsWith('--')?true:v;};
const customers=Math.max(1,Number(arg('customers',100))),conversations=Math.max(1,Number(arg('conversations',2))),turns=Math.max(1,Number(arg('turns',2)));
const instances=Math.max(1,Math.min(8,Number(arg('instances',2)))),think=String(arg('think','2000-6000')),widgetPoll=Number(arg('widget-poll',20000));
// RC2.1 speed (review F15): --push drives the widget's pushed reply; --poll sets the resend interval (default 150 ms).
const push=arg('push',false)===true,pollMs=Number(arg('poll',150));
const facts=Number(arg('facts',2)),label=String(arg('label','scale-'+customers+'x'+conversations+'-'+instances+'p')),out=String(arg('out',''));
const basePort=Number(arg('port',3401));
const dir=mkdtempSync(join(tmpdir(),'engage-scale-run-')),secret=randomBytes(32).toString('hex');
// RC2.1: pushing is off unless ENGAGE_TURN_PUSH=on (audit H-RC21-2); --push switches it on for the serving processes.
const env={...process.env,...(process.argv.includes('--push')?{ENGAGE_TURN_PUSH:'on'}:{}),DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),NODE_ENV:'development',ENGAGE_PROVIDER_STUB:'on',
 ENGAGE_INTERNAL_SECRET:secret,ENGAGE_ROLE:'web',ENGAGE_DRAIN_MS:'0',HOST:'127.0.0.1'};
delete env.SQL_SERVER;delete env.OPENAI_API_KEY;delete env.ANTHROPIC_API_KEY;delete env.ELEVENLABS_API_KEY;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const run=(args,extra={})=>new Promise((resolve,reject)=>{let stdout='',stderr='';const child=spawn(process.execPath,args,{env:{...env,...extra},stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.on('exit',code=>code===0?resolve(stdout):reject(new Error(args.join(' ')+' exited '+code+': '+stderr.slice(-2000))));});

const children=[];
async function stopAll(){for(const c of children)c.kill('SIGTERM');await sleep(1500);for(const c of children)if(c.exitCode===null)c.kill('SIGKILL');}
process.on('SIGINT',async()=>{await stopAll();rmSync(dir,{recursive:true,force:true});process.exit(130);});

try{
 const seedStarted=Date.now();
 // The first process creates the schema; seeding starts once it is ready.
 const ports=Array.from({length:instances},(_,k)=>basePort+k),bases=ports.map(p=>'http://127.0.0.1:'+p);
 const startProcess=k=>{const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...env,PORT:String(ports[k]),ENGAGE_INSTANCE:'web'+k,ENGAGE_INTERNAL_URL:bases[k]},stdio:['ignore','ignore','pipe']});
  let tail='';child.stderr.on('data',d=>{tail=(tail+d).slice(-4000);});child.on('exit',code=>{if(code&&code!==0&&!stopping)console.error(JSON.stringify({event:'scale_run_process_exit',instance:k,code,tail:tail.slice(-800)}));});children.push(child);};
 let stopping=false;
 const ready=async base=>{for(let i=0;i<240;i++){try{const r=await fetch(base+'/api/health/ready');if(r.status===200)return;}catch{}await sleep(500);}throw new Error('not ready: '+base);};
 startProcess(0);await ready(bases[0]);
 const keys=JSON.parse(await run(['--import','tsx','scripts/load/seed-local.ts',String(customers),String(facts)]));
 const keysFile=join(dir,'keys.json');writeFileSync(keysFile,JSON.stringify(keys));
 const seedSeconds=(Date.now()-seedStarted)/1000;
 for(let k=1;k<instances;k++)startProcess(k);
 await Promise.all(bases.map(ready));
 const metrics=async base=>{const r=await fetch(base+'/api/metrics',{headers:{'x-engage-internal':secret}});return r.json();};
 const baseline=await Promise.all(bases.map(metrics));
 const peaks=bases.map(()=>({rss_mb:0,heap_mb:0,samples:0}));
 let sampling=true;
 const sampler=(async()=>{while(sampling){await Promise.all(bases.map(async(b,k)=>{try{const m=await metrics(b);peaks[k].rss_mb=Math.max(peaks[k].rss_mb,m.rss_mb);peaks[k].heap_mb=Math.max(peaks[k].heap_mb,m.heap_mb);peaks[k].samples++;}catch{}}));await sleep(2000);}})();
 const users=customers*conversations;
 const loadStarted=Date.now();
 const qualifyOut=join(dir,'qualify.json');
 await run(['scripts/load/qualify.mjs','--bases',bases.join(','),'--tenants',keysFile,'--users',String(users),'--turns',String(turns),'--think',think,'--spread','--widget-poll',String(widgetPoll),'--label',label,'--out',qualifyOut,'--poll',String(pollMs),...(push?['--push']:[])]);
 sampling=false;await sampler;
 const finals=await Promise.all(bases.map(metrics));
 const load=JSON.parse(readFileSync(qualifyOut,'utf8'));
 // RC2.1 speed (review F15): the gap between the server having the full reply (the reply's own turn trace, answer_ready_ms
 // and total_ms from the start of the request) and the visitor's browser having it (qualify's full_ms from sending).
 const screen=(()=>{try{const db=new DatabaseSync(join(dir,'engage.sqlite'),{readOnly:true});const read=db.prepare('SELECT json_extract([data],\'$.turn_trace.timings.answer_ready_ms\') AS ready,json_extract([data],\'$.turn_trace.timings.total_ms\') AS total FROM "Message" WHERE [id]=?');
  const gaps=[],readyGaps=[];for(const row of load.turns_detail||[]){if(!row.messageId||row.full_ms==null)continue;const t=read.get(row.messageId);if(t?.total==null)continue;gaps.push(row.full_ms-Number(t.total));if(t.ready!=null)readyGaps.push(row.full_ms-Number(t.ready));}
  db.close();const p=(list,q)=>{const s=[...list].sort((a,b)=>a-b);return s.length?s[Math.min(s.length-1,Math.ceil(q/100*s.length)-1)]:null;};
  return {turns_measured:gaps.length,after_total_ms:{p50:p(gaps,50),p95:p(gaps,95),max:p(gaps,100)},after_answer_ready_ms:{p50:p(readyGaps,50),p95:p(readyGaps,95),max:p(readyGaps,100)}};}catch(error){return {error:String(error?.message||error)};}})();
 delete load.turns_detail;load.screen_gap=screen;
 const routeDelta=(after,before,name)=>{const a=after.queries?.routes?.[name]||{requests:0,queries:0},b=before.queries?.routes?.[name]||{requests:0,queries:0};return {requests:a.requests-b.requests,statements:a.queries-b.queries};};
 const perInstance=bases.map((b,k)=>{
  const chat=routeDelta(finals[k],baseline[k],'chatWithAgent'),widget=routeDelta(finals[k],baseline[k],'widget-config');
  return {instance:'web'+k,base:b,memory:{baseline_rss_mb:baseline[k].rss_mb,peak_rss_mb:peaks[k].rss_mb,final_rss_mb:finals[k].rss_mb,peak_heap_mb:peaks[k].heap_mb,final_heap_mb:finals[k].heap_mb,samples:peaks[k].samples},
   chat_requests:chat.requests,chat_statements:chat.statements,statements_per_chat_request:chat.requests?+(chat.statements/chat.requests).toFixed(2):null,
   widget_checks:widget.requests,widget_statements:widget.statements,statements_per_widget_check:widget.requests?+(widget.statements/widget.requests).toFixed(3):null,
   config_cache:finals[k].config_cache,lock_families:Object.fromEntries(Object.entries(finals[k].locks?.families||{}).map(([f,v])=>[f,{count:v.count,failed:v.failed,wait_ms_max:Math.round(v.wait_ms_max),waits_over_1s:v.waits_over_1s}]))};
 });
 const served=load.served_turns||0,chatStatements=perInstance.reduce((n,p)=>n+(p.chat_statements||0),0),chatRequests=perInstance.reduce((n,p)=>n+(p.chat_requests||0),0);
 load.per_turn={chat_requests:served?+(chatRequests/served).toFixed(2):null,statements:served?+(chatStatements/served).toFixed(2):null};
 const report={label,engine:'sqlite',push,poll_ms:pollMs,customers,conversations_per_customer:conversations,visitors:users,turns_per_visitor:turns,instances,think_ms:think,widget_poll_ms:widgetPoll,facts_per_customer:facts,
  seed_seconds:+seedSeconds.toFixed(1),load_seconds:+((Date.now()-loadStarted)/1000).toFixed(1),node:process.version,per_instance:perInstance,load,
  note:'Local SQLite with the simulated model (never production evidence). SQLite allows one writer at a time across processes, so throughput here is not SQL Server throughput; memory and statements per request are per process and carry over.'};
 console.log(JSON.stringify(report,null,1));
 if(out)writeFileSync(out,JSON.stringify(report,null,1)+'\n');
 stopping=true;
}finally{
 await stopAll();
 rmSync(dir,{recursive:true,force:true});
}
