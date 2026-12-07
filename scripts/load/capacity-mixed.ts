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
// Usage: node --import tsx scripts/load/capacity-mixed.ts --voice 250 --users 1000 [--turns 2] [--tenants 4] [--out report.json]
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir,cpus} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {execFileSync,spawn} from 'node:child_process';

const arg=(name:string,fallback:any)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];};
const VOICE=Number(arg('voice',250)),USERS=Number(arg('users',1000)),TURNS=Number(arg('turns',2)),TENANTS=Number(arg('tenants',4)),OUT=String(arg('out',''));
const dir=mkdtempSync(join(tmpdir(),'engage-capacity-'));
const ORIGIN='https://loadtest.invalid';
const env={NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',PUBLIC_ORIGIN:ORIGIN,
 ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-load-not-a-key',PROVIDER_STUB_FIRST_MS:'300',PROVIDER_STUB_ANSWER_MS:'900',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,platform_guardrails',ENGAGE_INTERNAL_SECRET:'c'.repeat(48),
 // Platform at its default (250) unless the run asks for more; per customer raised so the platform limit is what is tested.
 LIVE_VOICE_MAX_SESSIONS:String(Math.max(250,VOICE)),ENGAGE_VOICE_TENANT_CEILING:'10000'};
Object.assign(process.env,env);
// Seed with the existing script (it refuses anything but SQLite).
const keys=JSON.parse(execFileSync(process.execPath,['--import','tsx','scripts/load/seed-local.ts',String(TENANTS)],{env:{...process.env},encoding:'utf8',stdio:['ignore','pipe','ignore']}));
const store=await import('../../server/runtime/store.ts');
for(const tenant of keys)await store.entity('Workspace').update(tenant.workspaceId,{voice_provider:'openai',live_voice_session_limit:Math.ceil(VOICE/TENANTS)+5,assistant_behaviour:{goal:'answer_questions',opening:'Hello.'}});
const {createApp}=await import('../../server/app.ts');
const {useLiveVoiceTransport}=await import('../../server/runtime/live-voice.ts');
class FakeSocket extends EventEmitter{readyState=1;constructor(){super();queueMicrotask(()=>this.emit('open'));}send(){}close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}terminate(){this.close();}}
useLiveVoiceTransport({Socket:FakeSocket,openLiveCall:async()=>({sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',url:'wss://realtime.invalid/x',hangup:async()=>{}})});
const app=await createApp();
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base='http://127.0.0.1:'+(server.address() as any).port;
const keysFile=join(dir,'keys.json');writeFileSync(keysFile,JSON.stringify(keys));

// Sampling: memory and this process's CPU every second.
const samples:any[]=[];let lastCpu=process.cpuUsage(),lastAt=performance.now();
const sampler=setInterval(()=>{const cpu=process.cpuUsage(lastCpu),now=performance.now();samples.push({rss_mb:Math.round(process.memoryUsage().rss/1048576),heap_mb:Math.round(process.memoryUsage().heapUsed/1048576),cpu_pct:Math.round((cpu.user+cpu.system)/1000/(now-lastAt)*100)});lastCpu=process.cpuUsage();lastAt=now;},1000);
const baseline={rss_mb:Math.round(process.memoryUsage().rss/1048576)};

const SDP='v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const post=async(name:string,body:any,ip:string)=>{const t=performance.now();const r=await fetch(base+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,'x-forwarded-for':ip},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({})) as any,ms:performance.now()-t};};

// Typed chat: the existing qualify.mjs harness, as a child process, against this process.
const qualifyOut=join(dir,'qualify.json');
const qualify=new Promise<any>(resolve=>{const child=spawn(process.execPath,['scripts/load/qualify.mjs','--base',base,'--tenants',keysFile,'--users',String(USERS),'--turns',String(TURNS),'--think','0-3000','--spread','--label','mixed-'+USERS,'--out',qualifyOut],{stdio:['ignore','pipe','inherit']});
 let text='';child.stdout.on('data',d=>{text+=d;});child.on('close',()=>{try{resolve(JSON.parse(text));}catch{resolve({error:'qualify output unreadable',text:text.slice(0,500)});}});});

// Voice: all calls started at once, spread over the businesses.
const voiceStarted=performance.now();
const starts=await Promise.all(Array.from({length:VOICE},(_,i)=>{const tenant=keys[i%keys.length];return post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'start',sdp:SDP},'10.200.'+(i>>8)+'.'+(i&255)).then(r=>({...r,tenant:tenant.key}),e=>({status:0,ms:0,error:String(e?.message||e)}));}));
const voiceWallMs=Math.round(performance.now()-voiceStarted);
const typed=await qualify;
// Every admitted call is still open and answers a status request.
const open=starts.filter(s=>s.status===200);
const alive=await Promise.all(open.map((s:any)=>post('manageLiveVoice',{key:s.tenant,hostOrigin:ORIGIN,action:'status',id:s.data.id,secret:s.data.secret,conversationId:s.data.conversationId,sessionToken:s.data.sessionToken},'10.201.0.1').then(r=>r.status===200&&r.data.closed===false)));
// One more call past the platform limit is offered typed chat.
const extra=await post('manageLiveVoice',{key:keys[0].key,hostOrigin:ORIGIN,action:'start',sdp:SDP},'10.202.0.1');
for(const s of open)await post('manageLiveVoice',{key:s.tenant,hostOrigin:ORIGIN,action:'stop',id:s.data.id,secret:s.data.secret,conversationId:s.data.conversationId,sessionToken:s.data.sessionToken},'10.201.0.2').catch(()=>{});
clearInterval(sampler);
const pct=(list:number[],p:number)=>{const s=[...list].sort((a,b)=>a-b);return s.length?Math.round(s[Math.min(s.length-1,Math.ceil(p/100*s.length)-1)]):null;};
const lat=open.map(s=>s.ms);
const report={
 process:'one Node process, SQLite, provider stubbed (Realtime fake in-process; text model stub 300 ms first, 900 ms answer)',machine:{cpus:cpus().length,node:process.version},
 voice:{requested:VOICE,admitted:open.length,refused:starts.filter(s=>s.status===503).length,errors:starts.filter(s=>s.status!==200&&s.status!==503).map(s=>s.status+':'+String((s as any).data?.error||(s as any).error||'')).slice(0,5),
  start_ms:{p50:pct(lat,50),p95:pct(lat,95),max:pct(lat,100)},all_started_in_ms:voiceWallMs,still_open_after_typed_load:alive.filter(Boolean).length,
  past_platform_limit:{status:extra.status,voiceBusy:extra.data?.voiceBusy===true}},
 typed:typed.summary?{users:typed.users,turns:typed.offered_turns,served:typed.served_turns,duration_s:typed.duration_s,max_in_flight:typed.max_in_flight_turns,summary:typed.summary}:typed,
 memory:{baseline_rss_mb:baseline.rss_mb,peak_rss_mb:Math.max(...samples.map(s=>s.rss_mb)),peak_heap_mb:Math.max(...samples.map(s=>s.heap_mb))},
 cpu:{peak_pct_of_one_core:Math.max(...samples.map(s=>s.cpu_pct)),mean_pct_of_one_core:Math.round(samples.reduce((a,s)=>a+s.cpu_pct,0)/Math.max(1,samples.length))},
 seconds:samples.length};
console.log(JSON.stringify(report,null,1));
if(OUT)writeFileSync(OUT,JSON.stringify({...report,samples},null,1));
await new Promise(r=>server.close(r));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});
process.exit(0);
