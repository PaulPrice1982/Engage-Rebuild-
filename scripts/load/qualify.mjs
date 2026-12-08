#!/usr/bin/env node
// Spec v3.1 capacity and deadline harness (PERF-01..05, CAP-01..02, TEST-02..03).
//
// Drives N concurrent virtual visitors through the real HTTP API exactly as the widget does (chatWithAgent with
// earlyAnswer, then the same turnId resent until the full turn is recorded). Each visitor has its own conversation,
// visitorId and client address, so every one has independent state and per-visitor limits.
//
// Measured on the client, per turn:
//   onset_ms   submit -> first MEANINGFUL answer text. A holding line ("Let me find that for you.") is filler and never
//              counts; the clock keeps running until real answer text arrives.
//   full_ms    submit -> the complete recorded turn (answer plus any follow-up).
// Deadlines: instant class strictly < 1000 ms, verified class strictly < 2000 ms (PERF-01). A turn's class is the one the
// server reports (responseClass), or the scenario's expectation when the server does not report one (older builds).
// Rejections (429, 503) are admission failures and are counted separately from errors.
//
// Usage:
//   node scripts/load/qualify.mjs --base http://127.0.0.1:3001 --tenants keys.json --users 300 --turns 4 \
//        --think 2000-6000 [--burst] [--label changed] [--out report.json]
//   --tenants: JSON from scripts/load/seed-local.ts (or the same shape for a target environment): [{key, instant[], verified[]}]
//   --spread: share users across all tenants (multi-tenant / noisy-neighbour). Default: all users on the first tenant.
//   --burst: every visitor sends each turn at the same moment (synchronised turn burst).
//   v0.7 scale:
//   --bases URL1,URL2: share visitors across several serving processes (visitor i uses base i mod N), as a load
//        balancer would. Overrides --base.
//   --widget-poll MS: while a visitor's page is open it also checks /api/widget-config every MS milliseconds, as the
//        embed script does (20000 in production). Counted separately; never part of the turn timings.
//   RC2.1 speed (review F15):
//   --push: ask for the rest of the turn on the same reply, as the widget now does (push:true). The reply is then two
//        JSON lines; if the second never arrives the visitor falls back to resending the turn every --poll ms.
//        Each turn records messageId and how it was completed (pushed, or polls), so scale-run.mjs can measure the
//        gap between the server's answer being ready and the visitor's browser having it.
// Text only. Spoken onset needs real audio and is measured by scripts/load/voice-probe.mjs (target environment).
import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);if(i<0)return fallback;const v=process.argv[i+1];return v===undefined||v.startsWith('--')?true:v;};
const bases=String(arg('bases','')||arg('base','http://127.0.0.1:3001')).split(',').map(b=>b.trim().replace(/\/$/,'')).filter(Boolean),base=bases[0];// v0.7 scale
const widgetPollMs=Number(arg('widget-poll',0))||0;let widgetChecks=0,widgetErrors=0;
const tenants=JSON.parse(readFileSync(String(arg('tenants','keys.json')),'utf8'));
const users=Number(arg('users',50)),turns=Number(arg('turns',4));
const [thinkMin,thinkMax]=String(arg('think','2000-6000')).split('-').map(Number);
const burst=arg('burst',false)===true,spread=arg('spread',false)===true;
const label=String(arg('label','run')),out=String(arg('out',''));
const pollMs=Number(arg('poll',150)),turnTimeout=Number(arg('timeout',30000)),push=arg('push',false)===true;
// v0.7 limits: --fn converseWithAgent drives the function the widget uses when spoken forms are on.
const FN=String(arg('fn','chatWithAgent'))==='converseWithAgent'?'converseWithAgent':'chatWithAgent';
const DEADLINE={instant:1000,verified:2000};

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pick=list=>list[Math.floor(Math.random()*list.length)];
let inFlight=0,maxInFlight=0,activeSessions=0,maxSessions=0;
const results=[];

async function post(ip,body,target=base){
 const started=performance.now();
 const response=await fetch(target+'/api/functions/'+FN,{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':ip},body:JSON.stringify(body),signal:AbortSignal.timeout(turnTimeout)});
 let data={};try{data=await response.json();}catch{}
 return {status:response.status,data,ms:performance.now()-started};
}

// RC2.1 speed: a pushed reply is read line by line; onLine sees each line the moment it arrives.
async function postPushed(ip,body,target,onLine){
 const response=await fetch(target+'/api/functions/'+FN,{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':ip},body:JSON.stringify(body),signal:AbortSignal.timeout(turnTimeout)});
 if(!/ndjson/.test(response.headers.get('content-type')||'')){let data={};try{data=await response.json();}catch{}onLine({status:response.status,data});return;}
 const decoder=new TextDecoder();let buffered='';
 const emit=line=>{if(!line.trim())return;const parsed=JSON.parse(line);onLine(parsed.final===true?{status:parsed.status,data:parsed.body,pushed:true}:{status:response.status,data:parsed});};
 for await(const chunk of response.body){buffered+=decoder.decode(chunk,{stream:true});let at;while((at=buffered.indexOf('\n'))>=0){emit(buffered.slice(0,at));buffered=buffered.slice(at+1);}}
 emit(buffered);
}

async function turn(user,expected,message){
 const turnId=randomUUID().replace(/-/g,'').slice(0,32);
 const body={key:user.tenant.key,message,turnId,conversationId:user.conversationId,sessionToken:user.token,visitorId:user.visitorId,inputMode:'text',earlyAnswer:true,hostOrigin:'https://loadtest.invalid'};
 const t0=performance.now();let onset=0,full=0,status=0,data={},holding=false,error='',polls=0,pushed=false;
 inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);
 try{
  let r;
  if(push){
   // Onset is taken when the first line arrives, not when the whole reply has ended.
   await postPushed(user.ip,{...body,push:true},user.base,line=>{const meaningful=line.data&&typeof line.data.answer==='string'&&line.data.answer.trim()&&line.data.holding!==true&&line.data.answerStatus!=='holding';if(line.data?.holding)holding=true;if(meaningful&&!onset)onset=performance.now()-t0;if(line.pushed)pushed=true;r=line;});
   if(!r)throw new Error('empty reply');
   if(pushed&&r.status===200&&r.data&&!r.data.partial)full=performance.now()-t0;
  }else r=await post(user.ip,body,user.base);
  status=r.status;data=r.data;
  while(true){
   if(status===429||status===503)break;
   if(status>=400&&status!==409){error='http_'+status;break;}
   const meaningful=data&&typeof data.answer==='string'&&data.answer.trim()&&data.holding!==true&&data.answerStatus!=='holding';
   if(data?.holding)holding=true;
   if(meaningful&&!onset)onset=performance.now()-t0;
   if(data?.conversationId){user.conversationId=data.conversationId;user.token=data.sessionToken||user.token;body.conversationId=user.conversationId;body.sessionToken=user.token;}
   const complete=status===200&&data&&!data.partial&&data.answer!==undefined;
   if(complete){if(!full)full=performance.now()-t0;break;}
   if(performance.now()-t0>turnTimeout){error='timeout';break;}
   await sleep(pollMs);polls++;
   r=await post(user.ip,{...body,earlyAnswer:false},user.base);status=r.status;data=r.data;
   if(status===409&&/still being answered|in progress/i.test(String(data?.error||'')))status=202;
  }
 }catch(e){error=e?.name==='TimeoutError'?'timeout':'network';}
 finally{inFlight--;}
 const reported=data?.responseClass;
 const responseClass=reported==='instant'||reported==='verified'?reported:expected;
 results.push({tenant:user.tenant.name,base:user.base,channel:'text',expected,responseClass,classSource:reported?'server':'scenario',onset_ms:onset?Math.round(onset):null,full_ms:full?Math.round(full):null,
  status,rejected:status===429||status===503,error,holding,polls,pushed,messageId:data?.messageId||'',stage:users,simulatedProvider:!!data?.simulated,answerStatus:data?.answerStatus||''});
}

async function visitor(index,gate){
 const tenant=spread?tenants[index%tenants.length]:tenants[0];
 const user={tenant,base:bases[index%bases.length],visitorId:'lt'+randomUUID().slice(0,12),ip:'10.'+((index>>16)&255)+'.'+((index>>8)&255)+'.'+(index&255),conversationId:undefined,token:undefined};
 activeSessions++;maxSessions=Math.max(maxSessions,activeSessions);
 // v0.7 scale: the open page's widget configuration check, every widgetPollMs while the visitor is here.
 let open=true;const poller=widgetPollMs?(async()=>{await sleep(Math.random()*widgetPollMs);while(open){try{const r=await fetch(user.base+'/api/widget-config?key='+encodeURIComponent(tenant.key),{headers:{'x-forwarded-for':user.ip},signal:AbortSignal.timeout(10000)});widgetChecks++;if(r.status!==200)widgetErrors++;await r.arrayBuffer();}catch{widgetErrors++;}await sleep(widgetPollMs);}})():null;
 for(let t=0;t<turns;t++){
  if(burst)await gate(t);else await sleep(t===0?Math.random()*thinkMax:thinkMin+Math.random()*(thinkMax-thinkMin));
  const expected=Math.random()<0.5?'instant':'verified';
  await turn(user,expected,pick(expected==='instant'?tenant.instant:tenant.verified));
 }
 open=false;await poller;
 activeSessions--;
}

// Synchronised burst: every visitor waits until all have finished the previous turn, then all send together.
function barrier(){const waiting=new Map();return t=>new Promise(resolve=>{const list=waiting.get(t)||[];list.push(resolve);waiting.set(t,list);if(list.length===users)for(const r of list)r();});}

const pct=(sorted,p)=>sorted.length?sorted[Math.min(sorted.length-1,Math.ceil(p/100*sorted.length)-1)]:null;
function summarise(rows){
 const groups={};
 for(const r of rows){const k=r.channel+'/'+r.responseClass;(groups[k]??=[]).push(r);}
 const summary={};
 for(const [k,list] of Object.entries(groups)){
  const deadline=DEADLINE[k.split('/')[1]];
  const answered=list.filter(r=>r.onset_ms!=null),onset=answered.map(r=>r.onset_ms).sort((a,b)=>a-b),full=list.filter(r=>r.full_ms!=null).map(r=>r.full_ms).sort((a,b)=>a-b);
  const misses=answered.filter(r=>r.onset_ms>=deadline).length+list.filter(r=>r.onset_ms==null&&!r.rejected).length;
  summary[k]={turns:list.length,answered:answered.length,deadline_ms:deadline,onset:{p50:pct(onset,50),p95:pct(onset,95),p99:pct(onset,99),max:onset.at(-1)??null},
   full:{p50:pct(full,50),p95:pct(full,95),p99:pct(full,99),max:full.at(-1)??null},
   deadline_misses:misses,miss_rate:list.length?+(misses/list.length).toFixed(4):0,rejected:list.filter(r=>r.rejected).length,errors:list.filter(r=>r.error).length,
   holding_lines:list.filter(r=>r.holding).length,class_from_server:list.filter(r=>r.classSource==='server').length};
 }
 return summary;
}

const started=Date.now();
const gate=burst?barrier():null;
await Promise.all(Array.from({length:users},(_,i)=>visitor(i,gate)));
const seconds=(Date.now()-started)/1000;
const report={label,base,bases,users,turns,burst,spread,push,poll_ms:pollMs,turns_pushed:results.filter(r=>r.pushed).length,resends:results.reduce((n,r)=>n+r.polls,0),tenants:tenants.length,think_ms:[thinkMin,thinkMax],started_at:new Date(started).toISOString(),duration_s:+seconds.toFixed(1),
 offered_turns:results.length,served_turns:results.filter(r=>r.full_ms!=null).length,turns_per_second:+(results.length/seconds).toFixed(2),max_in_flight_turns:maxInFlight,max_active_sessions:maxSessions,
 simulated_provider:results.some(r=>r.simulatedProvider),summary:summarise(results),
 widget_checks:widgetChecks,widget_errors:widgetErrors,by_base:Object.fromEntries(bases.map(b=>{const rows=results.filter(r=>r.base===b);return [b,{turns:rows.length,errors:rows.filter(r=>r.error).length,rejected:rows.filter(r=>r.rejected).length}];})),
 note:'Client-side text measurements. Voice onset is not measured by this harness. A simulated provider run measures Engage overhead plus an assumed model time, not provider latency.'};
console.log(JSON.stringify(report,null,1));
if(out)writeFileSync(out,JSON.stringify({...report,turns_detail:results},null,1));
