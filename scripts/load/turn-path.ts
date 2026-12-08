// Speed (lat-db): the database statements on a typed turn's critical path, in order, with their time on SQLite.
//
// Starts the real API in this process on a temporary local SQLite copy with the text model stubbed (the same settings
// as scripts/load/capacity-mixed.ts), seeds synthetic businesses with scripts/load/seed-local.ts, then sends typed
// turns ONE AT A TIME (no concurrency, so each turn's server time is its own) the way the widget does: earlyAnswer:true,
// then the same turnId again until the full result is recorded. With ENGAGE_QUERY_TRACE=on each request's statements
// are kept (server/runtime/store.ts statementTrace) and split at the moment the reply was sent:
//  - critical: statements started before the reply left the server (the visitor is waiting on these),
//  - after: statements the same request ran after its reply was sent (the rest of an early-answered turn).
// Follow-up requests for the same turn (the widget collecting the full result) are reported separately as polls.
// Measures Engage code-path overhead on one process: not provider latency and not SQL Server.
//
// --delay N adds N ms before each statement (3N per lock: begin, sp_getapplock, commit) to stand in for SQL Server round trips.
// Usage: node --import tsx scripts/load/turn-path.ts [--delay 1] [--conversations 30] [--turns 2] [--tenants 2] [--out report.json] [--list]
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const arg=(name:string,fallback:any)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];};
const DELAY=Math.max(0,Number(arg('delay',0))||0),CONVERSATIONS=Number(arg('conversations',30)),TURNS=Number(arg('turns',2)),TENANTS=Number(arg('tenants',2)),OUT=String(arg('out','')),LIST=process.argv.includes('--list');
const dir=mkdtempSync(join(tmpdir(),'engage-turnpath-'));
const ORIGIN='https://loadtest.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',PUBLIC_ORIGIN:ORIGIN,
 ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-load-not-a-key',PROVIDER_STUB_FIRST_MS:'300',PROVIDER_STUB_ANSWER_MS:'900',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,platform_guardrails',ENGAGE_INTERNAL_SECRET:'c'.repeat(48),ENGAGE_QUERY_TRACE:'on',ENGAGE_QUERY_DELAY_MS:String(DELAY)});
const keys=JSON.parse(execFileSync(process.execPath,['--import','tsx','scripts/load/seed-local.ts',String(TENANTS)],{env:{...process.env},encoding:'utf8',stdio:['ignore','pipe','ignore']}));
const store:any=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const app=await createApp();
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base='http://127.0.0.1:'+(server.address() as any).port;
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const post=async(body:any,ip:string)=>{const id='tp'+randomUUID().replace(/-/g,'');const t=performance.now();const r=await fetch(base+'/api/functions/chatWithAgent',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,'x-forwarded-for':ip,'x-request-id':id},body:JSON.stringify(body)});const data:any=await r.json().catch(()=>({}));return {id,status:r.status,data,ms:performance.now()-t};};

const turns:any[]=[];
for(let c=0;c<CONVERSATIONS;c++){
 const tenant=keys[c%keys.length],ip='10.9.'+(c>>8)+'.'+(c&255);let conversationId:any,sessionToken:any;const visitorId='tp'+randomUUID().slice(0,12);
 for(let t=0;t<TURNS;t++){
  const kind=(c+t)%2?'verified':'instant',list=kind==='instant'?tenant.instant:tenant.verified,message=list[(c+t)%list.length];
  const body:any={key:tenant.key,message,turnId:randomUUID().replace(/-/g,''),conversationId,sessionToken,visitorId,inputMode:'text',earlyAnswer:true,hostOrigin:ORIGIN};
  const first=await post(body,ip);let last=first;const polls:any[]=[];
  while(last.status===200&&last.data?.partial||last.status===409){await sleep(150);last=await post({...body,conversationId:first.data.conversationId||conversationId,sessionToken:first.data.sessionToken||sessionToken,earlyAnswer:false},ip);polls.push(last);if(polls.length>100)break;}
  conversationId=first.data.conversationId||conversationId;sessionToken=first.data.sessionToken||sessionToken;
  turns.push({kind,turn:t,first,polls,status:first.status,early:!!first.data?.partial});
  await sleep(400);// let any work after the reply finish before the next turn, so turns do not overlap
 }
}
await sleep(1000);
const traces=new Map(store.statementTraces.map((s:any)=>[s.id,s]));
const pct=(list:number[],p:number)=>{const s=[...list].sort((a,b)=>a-b);return s.length?Math.round(s[Math.min(s.length-1,Math.ceil(p/100*s.length)-1)]*10)/10:null;};
// Wall time the database was busy on the critical path (overlapping statements counted once).
const busy=(rows:any[])=>{const spans=rows.filter(r=>!r.lock).map(r=>[r.at,r.at+(r.ms||0)]).sort((a,b)=>a[0]-b[0]);let total=0,end=-1;for(const [a,b] of spans){if(a>end){total+=b-a;end=b;}else if(b>end){total+=b-end;end=b;}}return total;};
const rows=turns.map(t=>{const trace:any=traces.get(t.first.id);if(!trace)return null;const sent=trace.sent??Infinity;
 const critical=trace.rows.filter((r:any)=>r.at<sent&&!r.off),after=trace.rows.filter((r:any)=>r.at>=sent||r.off);
 const pollRows=t.polls.map((p:any)=>traces.get(p.id)).filter(Boolean).flatMap((p:any)=>p.rows);
 return {kind:t.kind,turn:t.turn,early:t.early,status:t.status,server_ms:trace.sent,client_ms:t.first.ms,
  critical_statements:critical.filter((r:any)=>!r.lock).length,critical_locks:critical.filter((r:any)=>r.lock).length,critical_db_ms:busy(critical),
  after_statements:after.filter((r:any)=>!r.lock).length,after_locks:after.filter((r:any)=>r.lock).length,polls:t.polls.length,poll_statements:pollRows.filter((r:any)=>!r.lock).length,trace};});
const ok=rows.filter(Boolean) as any[];
const summary=(list:any[])=>({turns:list.length,early_answered:list.filter(r=>r.early).length,
 server_ms:{p50:pct(list.map(r=>r.server_ms),50),p95:pct(list.map(r=>r.server_ms),95)},
 critical_statements:{p50:pct(list.map(r=>r.critical_statements),50),p95:pct(list.map(r=>r.critical_statements),95),mean:Math.round(list.reduce((a,r)=>a+r.critical_statements,0)/Math.max(1,list.length)*10)/10},
 critical_locks:{p50:pct(list.map(r=>r.critical_locks),50),p95:pct(list.map(r=>r.critical_locks),95)},
 critical_db_ms:{p50:pct(list.map(r=>r.critical_db_ms),50),p95:pct(list.map(r=>r.critical_db_ms),95)},
 after_statements:{p50:pct(list.map(r=>r.after_statements),50),p95:pct(list.map(r=>r.after_statements),95)},
 poll_statements_per_turn:Math.round(list.reduce((a,r)=>a+r.poll_statements,0)/Math.max(1,list.length)*10)/10});
const groups:any={all:summary(ok)};for(const r of ok){const k=(r.turn===0?'first':'follow_up')+'/'+r.kind;(groups[k]??=[]).push(r);}
for(const k of Object.keys(groups))if(k!=='all')groups[k]=summary(groups[k]);
// One example of each kind, in order: what ran, from where, when (ms after arrival) and for how long.
const example=(r:any)=>r&&r.trace.rows.map((x:any)=>({phase:x.off?'beside':x.at<(r.trace.sent??Infinity)?'critical':'after',at_ms:Math.round(x.at*10)/10,ms:Math.round((x.ms||0)*100)/100,statement:x.shape,from:x.from}));
const examples:any={};for(const k of ['first/instant','first/verified','follow_up/instant','follow_up/verified']){const r=ok.find(x=>(x.turn===0?'first':'follow_up')+'/'+x.kind===k);if(r)examples[k]={server_ms:Math.round(r.server_ms),early:r.early,statements:example(r)};}
const report={process:'one Node process, SQLite, provider stubbed (300 ms first, 900 ms answer), turns sent one at a time'+(DELAY?', '+DELAY+' ms added before each statement and 3x that per lock (a stand-in for SQL Server round trips)':''),errors:turns.filter(t=>t.status!==200).map(t=>t.status+':'+String(t.first.data?.error||'')).slice(0,5),summary:groups,...(LIST?{examples}:{})};
console.log(JSON.stringify(report,null,1));
if(OUT)writeFileSync(OUT,JSON.stringify({...report,examples},null,1));
await new Promise(r=>server.close(r));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});
process.exit(0);
