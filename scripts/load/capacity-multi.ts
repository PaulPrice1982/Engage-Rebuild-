// v0.7 limits: several serving processes against one shared store (spec v3.1 WP2 multi-process mode), with the
// provider stubbed. Each server process runs the real API with an in-process Realtime fake and its own
// ENGAGE_INTERNAL_URL, so voice leases, shared counters and cross-process forwarding are real. The driver (this
// process) seeds the shared SQLite store with scripts/load/seed-local.ts, starts N servers, opens V voice calls
// spread over the processes (optionally over --ramp seconds), runs scripts/load/qualify.mjs against each process for
// U typed visitors, then optionally kills one process (--kill) and checks: calls on the other processes keep working;
// a visitor whose call was on the killed process gets a clean "start voice again" answer; their conversation is kept.
// Local SQLite stands in for SQL Server here; treat figures as relative.
//
// Usage: node --import tsx scripts/load/capacity-multi.ts --procs 2 --voice 1000 --users 2000 [--ramp 30] [--kill] [--out report.json]
// Internal: --serve PORT (a server process; started by the driver).
import {mkdtempSync,writeFileSync,readFileSync,rmSync,openSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {execFileSync,spawn} from 'node:child_process';

const arg=(name:string,fallback:any)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:(process.argv[i+1]===undefined||process.argv[i+1].startsWith('--')?true:process.argv[i+1]);};
const ORIGIN='https://loadtest.invalid';
const SDP='v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';

if(arg('serve',false)){
 // ---- server process ----
 const port=Number(arg('serve',0));
 const {useLiveVoiceTransport}=await import('../../server/runtime/live-voice.ts');
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();queueMicrotask(()=>this.emit('open'));}send(){}close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}terminate(){this.close();}}
 useLiveVoiceTransport({Socket:FakeSocket,openLiveCall:async()=>({sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',url:'wss://realtime.invalid/x',hangup:async()=>{}})});
 const {createApp}=await import('../../server/app.ts');
 const app=await createApp();
 const {monitorEventLoopDelay}=await import('node:perf_hooks');const loop=monitorEventLoopDelay({resolution:20});loop.enable();
 let lastCpu=process.cpuUsage(),lastAt=performance.now();const samples:any[]=[];
 setInterval(()=>{const cpu=process.cpuUsage(lastCpu),now=performance.now();samples.push({rss:Math.round(process.memoryUsage().rss/1048576),cpu:Math.round((cpu.user+cpu.system)/1000/(now-lastAt)*100),loop:Math.round(loop.percentile(99)/1e6)});lastCpu=process.cpuUsage();lastAt=now;loop.reset();if(samples.length>3600)samples.shift();},1000).unref();
 app.get('/__stats',(_req:any,res:any)=>res.json({rss_peak:Math.max(0,...samples.map(s=>s.rss)),cpu_peak:Math.max(0,...samples.map(s=>s.cpu)),cpu_mean:Math.round(samples.reduce((a,s)=>a+s.cpu,0)/Math.max(1,samples.length)),loop_p99_peak:Math.max(0,...samples.map(s=>s.loop)),rss_now:samples.at(-1)?.rss}));
 // Start-up and exit diagnostics (stderr goes to the server's log file): what this process did, and why it stopped.
 const note=(event:string,extra:any={})=>process.stderr.write(JSON.stringify({event,pid:process.pid,port,at:new Date().toISOString(),...extra})+'\n');
 process.on('beforeExit',(code)=>note('server_before_exit',{code,handles:(process as any)._getActiveHandles?.().map((h:any)=>h?.constructor?.name)}));
 process.on('exit',(code)=>note('server_exit',{code}));
 process.on('uncaughtException',(error:any)=>{note('server_uncaught',{message:String(error?.message||error),stack:String(error?.stack||'').slice(0,800)});process.exit(1);});
 process.on('unhandledRejection',(error:any)=>{note('server_unhandled_rejection',{message:String(error?.message||error),stack:String(error?.stack||'').slice(0,800)});});
 // Root cause of the earlier silent exits: a random port inside the ephemeral range was sometimes already taken; Express 5
 // hands the EADDRINUSE to this callback, which printed 'ready' anyway, then the process had nothing to run and exited
 // with code 0. The port now comes from the operating system (0) and a listen failure exits with code 1.
 const listener=app.listen(port,'127.0.0.1',(error?:any)=>{if(error){note('server_listen_error',{message:String(error?.message||error)});process.exit(1);}
  const actual=(listener.address() as any)?.port;process.env.PORT=String(actual);process.env.ENGAGE_INTERNAL_URL='http://127.0.0.1:'+actual;note('server_listening',{actual});process.stdout.write('ready '+actual+'\n');});
 listener.on('close',()=>note('server_closed'));
}else{
 // ---- driver ----
 const PROCS=Number(arg('procs',2)),VOICE=Number(arg('voice',1000)),USERS=Number(arg('users',2000)),RAMP=Number(arg('ramp',0)),KILL=arg('kill',false)===true,OUT=String(arg('out','')),TENANTS=Number(arg('tenants',1));
 const PER_PROCESS=Number(arg('per-process',1000));
 const dir=mkdtempSync(join(tmpdir(),'engage-multi-'));
 const server_exits:any[]=[];
 const MSSQL=String(arg('db','sqlite'))==='mssql';
 const env:any={...process.env,NODE_ENV:'development',...(MSSQL?{ENGAGE_LOAD_SQL:'1'}:{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite')}),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',PUBLIC_ORIGIN:ORIGIN,
  ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-load-not-a-key',PROVIDER_STUB_FIRST_MS:'300',PROVIDER_STUB_ANSWER_MS:'900',ANSWER_CACHE:'off',ANSWER_WARM:'off',
  ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,platform_guardrails',ENGAGE_INTERNAL_SECRET:'m'.repeat(48),
  ENGAGE_VOICE_PER_PROCESS:String(PER_PROCESS),ENGAGE_SERVING_PROCESSES:String(PROCS)};
 const keys=JSON.parse(execFileSync(process.execPath,['--import','tsx','scripts/load/seed-local.ts',String(TENANTS)],{env,encoding:'utf8',stdio:['ignore','pipe','ignore']}));
 Object.assign(process.env,env);
 const store=await import('../../server/runtime/store.ts');
 for(const tenant of keys)await store.entity('Workspace').update(tenant.workspaceId,{voice_provider:'openai',assistant_behaviour:{goal:'answer_questions',opening:'Hello.'}});
 await store.closeDatabase();
 const ports=Array.from({length:PROCS},()=>0);// the operating system chooses each server's port
 const servers=await Promise.all(ports.map((port,i)=>new Promise<any>((resolve,reject)=>{
  const log=openSync(String(arg('logs',dir))+'/server'+i+'.log','w');
  const child=spawn(process.execPath,['--import','tsx','scripts/load/capacity-multi.ts','--serve',String(port)],{env:{...env,ENGAGE_INSTANCE:'proc'+i},stdio:['ignore','pipe',log]});
  child.on('exit',(code:any,signal:any)=>{server_exits.push({process:i,code,signal});});
  child.stdout.on('data',(d:any)=>{const m=String(d).match(/ready (\d+)/);if(m)resolve({child,port:Number(m[1]),base:'http://127.0.0.1:'+m[1]});});child.on('exit',(code:any)=>reject(Error('server exited '+code)));})));
 const keysFile=join(dir,'keys.json');writeFileSync(keysFile,JSON.stringify(keys));
 const post=async(base:string,name:string,body:any,ip:string)=>{const t=performance.now();try{const r=await fetch(base+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,'x-forwarded-for':ip},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});return {status:r.status,data:await r.json().catch(()=>({})) as any,ms:performance.now()-t};}catch(e:any){return {status:0,data:{error:String(e?.message||e)},ms:performance.now()-t};}};
 const pct=(list:number[],p:number)=>{const s=[...list].sort((a,b)=>a-b);return s.length?Math.round(s[Math.min(s.length-1,Math.ceil(p/100*s.length)-1)]):null;};
 // Typed chat on every process (one qualify client per process).
 const qualifyOut=join(dir,'q');
 const typed=Promise.all(servers.map((server,i)=>new Promise<any>(resolve=>{const users=Math.floor(USERS/PROCS)+(i<USERS%PROCS?1:0);if(!users)return resolve(null);
  const child=spawn(process.execPath,['scripts/load/qualify.mjs','--base',server.base,'--tenants',keysFile,'--users',String(users),'--turns','1','--think','0-3000','--spread','--out',qualifyOut+i],{stdio:['ignore','ignore','ignore']});
  child.on('close',()=>{try{resolve(JSON.parse(readFileSync(qualifyOut+i,'utf8')));}catch{resolve(null);}});})));
 const t0=performance.now();
 const starts=await Promise.all(Array.from({length:VOICE},async(_,i)=>{if(RAMP>0)await new Promise(r=>setTimeout(r,i*RAMP*1000/Math.max(1,VOICE)));const server=servers[i%PROCS],tenant=keys[i%keys.length];
  const r=await post(server.base,'manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'start',sdp:SDP},'10.210.'+(i>>8)+'.'+(i&255));return {...r,server:i%PROCS,tenant:tenant.key};}));
 const startWall=Math.round(performance.now()-t0);
 const typedParts=(await typed).filter(Boolean);
 const rows=typedParts.flatMap((p:any)=>p.turns_detail||[]);
 const open=starts.filter(s=>s.status===200);
 const statusOf=(s:any,base:string,ip:string)=>post(base,'manageLiveVoice',{key:s.tenant,hostOrigin:ORIGIN,action:'status',id:s.data.id,secret:s.data.secret,conversationId:s.data.conversationId,sessionToken:s.data.sessionToken},ip);
 // Cross-process: ask a DIFFERENT process for each call's status (forwarded to the owner over the shared lease).
 const forwarded=await Promise.all(open.slice(0,200).map((s,i)=>statusOf(s,servers[(s.server+1)%PROCS].base,'10.211.0.'+(i%250)).then(r=>r.status===200&&r.data.closed===false)));
 const statsBefore=await Promise.all(servers.map(s=>fetch(s.base+'/__stats').then(r=>r.json()).catch(()=>null)));
 let kill:any=null;
 if(KILL&&PROCS>1){
  servers[0].child.kill('SIGKILL');await new Promise(r=>setTimeout(r,1500));
  const others=open.filter(s=>s.server!==0),victims=open.filter(s=>s.server===0);
  const survive=await Promise.all(others.slice(0,200).map((s,i)=>statusOf(s,servers[s.server].base,'10.212.0.'+(i%250)).then(r=>r.status===200&&r.data.closed===false)));
  const victimAnswers=await Promise.all(victims.slice(0,50).map((s,i)=>statusOf(s,servers[1].base,'10.213.0.'+(i%250))));
  Object.assign(process.env,env);const st=await import('../../server/runtime/store.ts');
  const kept=await Promise.all(victims.slice(0,50).map(s=>st.entity('Conversation').get(s.data.conversationId).then(()=>true,()=>false)));
  // A new call after the kill goes to a live process.
  const fresh=await post(servers[1].base,'manageLiveVoice',{key:keys[0].key,hostOrigin:ORIGIN,action:'start',sdp:SDP},'10.214.0.1');
  kill={killed_process_calls:victims.length,other_calls_still_working:survive.filter(Boolean).length+' of '+Math.min(200,others.length),
   killed_call_answers:[...new Set(victimAnswers.map(r=>r.status+': '+String(r.data?.error||'')))].slice(0,3),conversations_kept:kept.filter(Boolean).length+' of '+kept.length,new_call_after_kill:fresh.status};
 }
 const stats=await Promise.all(servers.map(s=>fetch(s.base+'/__stats').then(r=>r.json()).catch(()=>null)));
 const onset=rows.filter((r:any)=>r.onset_ms!=null).map((r:any)=>r.onset_ms);
 const report={server_exits:server_exits.filter(e=>!(KILL&&e.process===0&&e.signal==='SIGKILL')),processes:PROCS,platform_cap:PER_PROCESS*PROCS,voice:{requested:VOICE,admitted:open.length,offered_typed:starts.filter(s=>s.status===503).length,errors:[...new Set(starts.filter(s=>s.status!==200&&s.status!==503).map(s=>s.status+':'+String(s.data?.error||'')))].slice(0,3),
   start_ms:{p50:pct(open.map(s=>s.ms),50),p95:pct(open.map(s=>s.ms),95),max:pct(open.map(s=>s.ms),100)},ramp_s:RAMP,all_started_in_ms:startWall,
   per_process:servers.map((_,i)=>open.filter(s=>s.server===i).length),status_via_another_process_ok:forwarded.filter(Boolean).length+' of '+forwarded.length},
  typed:{users:USERS,turns:rows.length,served:rows.filter((r:any)=>r.full_ms!=null).length,errors:rows.filter((r:any)=>r.error).length,rejected:rows.filter((r:any)=>r.rejected).length,first_reply_ms:{p50:pct(onset,50),p95:pct(onset,95),max:pct(onset,100)}},
  per_process_stats:statsBefore,kill,after_kill_stats:kill?stats:undefined};
 console.log(JSON.stringify(report,null,1));
 if(OUT)writeFileSync(OUT,JSON.stringify(report,null,1));
 for(const s of servers)try{s.child.kill('SIGKILL');}catch{}
 rmSync(dir,{recursive:true,force:true});process.exit(0);
}
