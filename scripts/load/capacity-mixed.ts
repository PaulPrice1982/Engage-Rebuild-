// v0.7 limits: mixed voice and typed capacity on ONE serving process, with the provider stubbed.
//
// Starts the real API in this process on the local SQLite copy (DB_ENGINE=sqlite, a temporary file), seeds synthetic
// businesses with scripts/load/seed-local.ts, replaces the OpenAI Realtime call with an in-process fake (the same
// useLiveVoiceTransport seam the voice tests use; no OpenAI call is made), then at the same time:
//  - opens V voice calls through manageLiveVoice start (the real admission, lease, timers and heartbeat), and
//  - runs scripts/load/qualify.mjs (spec v3.1 WP4/5 harness) as a child process for U typed conversations.
// Reports voice admission latency (p50/p95/max), refusals and errors, the process's peak memory and CPU, and the
// qualify.mjs report for typed chat. Voice calls are held open (heartbeat every 15 s) until typed chat finishes.
// The qualify child shares the machine's CPU, so CPU figures are for the server process only (process.cpuUsage).
// Measures Engage overhead on one process. Not provider latency, and not SQL Server (production runs SQL Server).
//
// Usage: node --import tsx scripts/load/capacity-mixed.ts --voice 250 --users 1000 [--turns 2] [--tenants 4] [--clients 4]
//   [--cap N] (platform voice cap; default = --voice) [--extra N] (voice starts past the cap, overload) [--hold S] (keep
//   the calls open S seconds after typed chat ends, sampling memory and event-loop lag: soak)
//   [--ramp S] (spread the voice starts evenly over S seconds instead of one instant) [--fail 0.1] (share of voice starts where the fake provider answers 429) [--out report.json]
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir,cpus} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {execFileSync,spawn} from 'node:child_process';

const arg=(name:string,fallback:any)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];};
const VOICE=Number(arg('voice',250)),USERS=Number(arg('users',1000)),TURNS=Number(arg('turns',2)),TENANTS=Number(arg('tenants',4)),OUT=String(arg('out',''));
const CLIENTS=Math.max(1,Number(arg('clients',Math.ceil(USERS/1000)))),FN=String(arg('fn','chatWithAgent')),THINK=String(arg('think','0-3000')),CAP=Number(arg('cap',VOICE||1)),EXTRA=Number(arg('extra',1)),HOLD=Number(arg('hold',0)),FAIL=Number(arg('fail',0)),RAMP=Number(arg('ramp',0));
const dir=mkdtempSync(join(tmpdir(),'engage-capacity-'));
const ORIGIN='https://loadtest.invalid';
// --db mssql: a disposable SQL Server database (SQL_SERVER, SQL_DATABASE=EngageTest, ... from the environment).
const MSSQL=String(arg('db','sqlite'))==='mssql';
const env:any={NODE_ENV:'development',...(MSSQL?{ENGAGE_LOAD_SQL:'1'}:{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite')}),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',PUBLIC_ORIGIN:ORIGIN,
 ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-load-not-a-key',PROVIDER_STUB_FIRST_MS:'300',PROVIDER_STUB_ANSWER_MS:'900',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,platform_guardrails',ENGAGE_INTERNAL_SECRET:'c'.repeat(48),
 // Platform at its default (250) unless the run asks for more; per customer raised so the platform limit is what is tested.
 LIVE_VOICE_MAX_SESSIONS:String(Math.max(1,CAP)),ENGAGE_VOICE_PLATFORM_CEILING:'1000000'};
Object.assign(process.env,env);
// Seed with the existing script (it refuses anything but SQLite).
const keys=JSON.parse(execFileSync(process.execPath,['--import','tsx','scripts/load/seed-local.ts',String(TENANTS)],{env:{...process.env},encoding:'utf8',stdio:['ignore','pipe','ignore']}));
const store=await import('../../server/runtime/store.ts');
for(const tenant of keys)await store.entity('Workspace').update(tenant.workspaceId,{voice_provider:'openai',assistant_behaviour:{goal:'answer_questions',opening:'Hello.'}});
const {createApp}=await import('../../server/app.ts');
const {useLiveVoiceTransport}=await import('../../server/runtime/live-voice.ts');
class FakeSocket extends EventEmitter{readyState=1;constructor(){super();queueMicrotask(()=>this.emit('open'));}send(){}close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}terminate(){this.close();}}
let providerCalls=0,provider429=0;
useLiveVoiceTransport({Socket:FakeSocket,openLiveCall:async()=>{providerCalls++;if(FAIL>0&&Math.random()<FAIL){provider429++;throw Error('Live voice is unavailable for the configured OpenAI account. Please try again later or type your question.');}return {sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',url:'wss://realtime.invalid/x',hangup:async()=>{}};}});
const app=await createApp();
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base='http://127.0.0.1:'+(server.address() as any).port;
const keysFile=join(dir,'keys.json');writeFileSync(keysFile,JSON.stringify(keys));

// Sampling: memory and this process's CPU every second.
const {monitorEventLoopDelay}=await import('node:perf_hooks');const loop=monitorEventLoopDelay({resolution:20});loop.enable();
const samples:any[]=[];let lastCpu=process.cpuUsage(),lastAt=performance.now();
const sampler=setInterval(()=>{const cpu=process.cpuUsage(lastCpu),now=performance.now();samples.push({rss_mb:Math.round(process.memoryUsage().rss/1048576),heap_mb:Math.round(process.memoryUsage().heapUsed/1048576),cpu_pct:Math.round((cpu.user+cpu.system)/1000/(now-lastAt)*100),loop_p99_ms:Math.round(loop.percentile(99)/1e6),loop_max_ms:Math.round(loop.max/1e6)});loop.reset();lastCpu=process.cpuUsage();lastAt=now;},1000);
const baseline={rss_mb:Math.round(process.memoryUsage().rss/1048576)};

const SDP='v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const post=async(name:string,body:any,ip:string)=>{const t=performance.now();const r=await fetch(base+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,'x-forwarded-for':ip},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({})) as any,ms:performance.now()-t};};

const queriesBefore=(store as any).queryStats.total;
// Typed chat: the existing qualify.mjs harness, as a child process, against this process.
const qualifyOut=join(dir,'qualify.json');
const runClient=(users:number,index:number)=>new Promise<any>(resolve=>{if(users<=0)return resolve(null);const child=spawn(process.execPath,['scripts/load/qualify.mjs','--base',base,'--tenants',keysFile,'--users',String(users),'--turns',String(TURNS),'--think',THINK,'--spread','--fn',FN,'--label','mixed-'+index,'--out',qualifyOut+index],{stdio:['ignore','pipe','ignore']});
 let text='';child.stdout.on('data',d=>{text+=d;});child.on('close',()=>{try{resolve(JSON.parse(readFileSync(qualifyOut+index,'utf8')));}catch{resolve({error:'qualify output unreadable',text:text.slice(0,300)});}});});
const qualify=Promise.all(Array.from({length:CLIENTS},(_,i)=>runClient(Math.floor(USERS/CLIENTS)+(i<USERS%CLIENTS?1:0),i))).then(parts=>{
 const rows=parts.filter(Boolean).flatMap((p:any)=>p.turns_detail||[]);if(!rows.length)return parts[0];
 const pc=(l:number[],p:number)=>{const s=[...l].sort((a,b)=>a-b);return s.length?s[Math.min(s.length-1,Math.ceil(p/100*s.length)-1)]:null;};
 const onset=rows.filter((r:any)=>r.onset_ms!=null).map((r:any)=>r.onset_ms),full=rows.filter((r:any)=>r.full_ms!=null).map((r:any)=>r.full_ms);
 return {users:USERS,offered_turns:rows.length,served_turns:full.length,rejected:rows.filter((r:any)=>r.rejected).length,errors:rows.filter((r:any)=>r.error).length,error_kinds:[...new Set(rows.filter((r:any)=>r.error).map((r:any)=>r.error+':'+r.status))].slice(0,5),
  duration_s:Math.max(...parts.filter(Boolean).map((p:any)=>p.duration_s||0)),first_reply_ms:{p50:pc(onset,50),p95:pc(onset,95),p99:pc(onset,99),max:pc(onset,100)},full_reply_ms:{p50:pc(full,50),p95:pc(full,95)}};});

// Voice: all calls started at once, spread over the businesses.
const voiceStarted=performance.now();
const starts=await Promise.all(Array.from({length:VOICE},async(_,i)=>{if(RAMP>0)await new Promise(r=>setTimeout(r,i*RAMP*1000/Math.max(1,VOICE)));const tenant=keys[i%keys.length];return post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'start',sdp:SDP},'10.200.'+(i>>8)+'.'+(i&255)).then(r=>({...r,tenant:tenant.key}),e=>({status:0,ms:0,error:String(e?.message||e)}));}));
const voiceWallMs=Math.round(performance.now()-voiceStarted);
const typed=await qualify;
const holdSamplesFrom=samples.length;if(HOLD>0)await new Promise(r=>setTimeout(r,HOLD*1000));
// Every admitted call is still open and answers a status request.
const open=starts.filter(s=>s.status===200);
const alive=await Promise.all(open.map((s:any)=>post('manageLiveVoice',{key:s.tenant,hostOrigin:ORIGIN,action:'status',id:s.data.id,secret:s.data.secret,conversationId:s.data.conversationId,sessionToken:s.data.sessionToken},'10.201.1.'+(Math.random()*250|0)).then(r=>r.status===200&&r.data.closed===false)));
// Overload: EXTRA more calls past the platform limit are offered typed chat; the existing calls keep working.
const extras=await Promise.all(Array.from({length:EXTRA},(_,i)=>post('manageLiveVoice',{key:keys[i%keys.length].key,hostOrigin:ORIGIN,action:'start',sdp:SDP},'10.202.'+(i>>8)+'.'+(i&255))));const extra=extras[0];
const aliveAfterOverload=(await Promise.all(open.slice(0,50).map((s:any)=>post('manageLiveVoice',{key:s.tenant,hostOrigin:ORIGIN,action:'status',id:s.data.id,secret:s.data.secret,conversationId:s.data.conversationId,sessionToken:s.data.sessionToken},'10.201.0.3').then(r=>r.status===200&&r.data.closed===false)))).filter(Boolean).length;
for(const s of open)await post('manageLiveVoice',{key:s.tenant,hostOrigin:ORIGIN,action:'stop',id:s.data.id,secret:s.data.secret,conversationId:s.data.conversationId,sessionToken:s.data.sessionToken},'10.201.0.2').catch(()=>{});
clearInterval(sampler);
const pct=(list:number[],p:number)=>{const s=[...list].sort((a,b)=>a-b);return s.length?Math.round(s[Math.min(s.length-1,Math.ceil(p/100*s.length)-1)]):null;};
const lat=open.map(s=>s.ms);
const report={
 process:'one Node process, '+(MSSQL?'SQL Server':'SQLite')+', provider stubbed (Realtime fake in-process; text model stub 300 ms first, 900 ms answer)',machine:{cpus:cpus().length,node:process.version},
 voice:{requested:VOICE,admitted:open.length,refused:starts.filter(s=>s.status===503).length,errors:starts.filter(s=>s.status!==200&&s.status!==503).map(s=>s.status+':'+String((s as any).data?.error||(s as any).error||'')).slice(0,5),
  start_ms:{p50:pct(lat,50),p95:pct(lat,95),max:pct(lat,100)},all_started_in_ms:voiceWallMs,still_open_after_typed_load:alive.filter(Boolean).length,
  provider_429_simulated:provider429,provider_unavailable_offered_typed:starts.filter((s:any)=>s.status===503&&s.data?.providerUnavailable).length,
  past_platform_limit:{tried:EXTRA,offered_typed:extras.filter(e=>e.status===503&&e.data?.voiceBusy).length,other:extras.filter(e=>!(e.status===503&&e.data?.voiceBusy)).map(e=>e.status).slice(0,5),first_status:extra.status,existing_calls_still_open_of_50:aliveAfterOverload}},
 typed,
 queries:{total:(store as any).queryStats.total-queriesBefore,per_served_turn:Math.round(((store as any).queryStats.total-queriesBefore)/Math.max(1,typed?.served_turns||1)*10)/10,
  top_shapes:Object.entries((store as any).queryStats.shapes||{}).sort((a:any,b:any)=>b[1]-a[1]).slice(0,25)},
 lock_waits:Object.fromEntries(Object.entries((store as any).lockStats?.families||{}).map(([k,v]:any)=>[k,{count:v.count,wait_ms_max:Math.round(v.wait_ms_max),wait_ms_mean:Math.round(v.wait_ms_total/Math.max(1,v.count)),hold_ms_max:Math.round(v.hold_ms_max),waits_over_1s:v.waits_over_1s}]).sort((a:any,b:any)=>b[1].count-a[1].count).slice(0,6)),// the voice admission lock has no ':' prefix, so it is in the 'workspace' family
 event_loop:{p99_ms_max:Math.max(...samples.map(s=>s.loop_p99_ms)),max_ms:Math.max(...samples.map(s=>s.loop_max_ms))},
 hold:HOLD?{seconds:HOLD,rss_start_mb:samples[holdSamplesFrom]?.rss_mb,rss_end_mb:samples.at(-1)?.rss_mb,heap_start_mb:samples[holdSamplesFrom]?.heap_mb,heap_end_mb:samples.at(-1)?.heap_mb}:null,
 memory:{baseline_rss_mb:baseline.rss_mb,peak_rss_mb:Math.max(...samples.map(s=>s.rss_mb)),peak_heap_mb:Math.max(...samples.map(s=>s.heap_mb))},
 cpu:{peak_pct_of_one_core:Math.max(...samples.map(s=>s.cpu_pct)),mean_pct_of_one_core:Math.round(samples.reduce((a,s)=>a+s.cpu_pct,0)/Math.max(1,samples.length))},
 seconds:samples.length};
console.log(JSON.stringify(report,null,1));
if(OUT)writeFileSync(OUT,JSON.stringify({...report,samples},null,1));
await new Promise(r=>server.close(r));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});
process.exit(0);
