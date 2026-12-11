// Spec v3.1 SCALE-01, SCALE-02, SCALE-07, SCALE-09: serving readiness with several processes. Two app instances stand
// for two serving processes: they share only the database, exactly as two processes behind IIS ARR would.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const dir=mkdtempSync(join(tmpdir(),'engage-serving-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_INTERNAL_SECRET:'s'.repeat(48)});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const servers:any[]=[];
const start=async()=>{const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);return {app,origin:'http://127.0.0.1:'+(server.address() as any).port};};
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

test('readiness, draining, request ids and operator metrics',async()=>{
 const {app,origin}=await start();
 let r=await fetch(origin+'/api/health/ready');const ready=await r.json();
 assert.equal(r.status,200);assert.ok(ready.capabilities.includes('shared-coordination-v1')&&ready.capabilities.includes('background-jobs-v1'));
 assert.ok(r.headers.get('x-request-id'),'every response carries a request id');
 r=await fetch(origin+'/api/health/live',{headers:{'x-request-id':'abcdef12-trace'}});assert.equal(r.headers.get('x-request-id'),'abcdef12-trace','a caller’s request id is kept for tracing');
 assert.equal((await fetch(origin+'/api/metrics')).status,404,'metrics are hidden from the public');
 r=await fetch(origin+'/api/metrics',{headers:{'x-engage-internal':'s'.repeat(48)}});const metrics=await r.json();
 assert.equal(r.status,200);assert.ok(metrics.process&&typeof metrics.inflight==='number'&&metrics.locks.families,'process, in-flight requests and lock waits are reported');
 app.locals.draining=true;
 r=await fetch(origin+'/api/health/ready');assert.equal(r.status,503,'a stopping process fails readiness so the proxy sends visitors elsewhere');
 assert.equal((await r.json()).status,'draining');
 assert.equal((await fetch(origin+'/api/health/live')).status,200,'requests already arriving are still served while draining');
});

// v0.7 limits: the default per-address limit is now 3,000 a minute (ENGAGE_API_ADDRESS_LIMIT; 300 cut off a second
// voice caller on one network address). This test checks the limit is shared across processes, so it sets 300 and
// keeps every count it had.
test('the per-address API limit holds across two serving processes',async()=>{
 const saved=process.env.ENGAGE_API_ADDRESS_LIMIT;process.env.ENGAGE_API_ADDRESS_LIMIT='300';
 let a:any,b:any;try{a=await start();b=await start();}finally{if(saved===undefined)delete process.env.ENGAGE_API_ADDRESS_LIMIT;else process.env.ENGAGE_API_ADDRESS_LIMIT=saved;}
 // The API limit counts fixed one-minute windows (server/runtime/shared-rate-limit.ts; only credential limits slide).
 // A burst that crossed a minute boundary started a fresh window and let up to 320 through, which happened when the
 // suite ran under load and the burst took longer. The clock is held in the middle of one window for the burst.
 const now=Date.now();test.mock.timers.enable({apis:['Date'],now:Math.floor(now/60000)*60000+30000});
 const statuses:number[]=[];
 try{
  for(let i=0;i<320;i+=20)statuses.push(...await Promise.all(Array.from({length:20},(_v,j)=>fetch(((i+j)%2?a:b).origin+'/api/settings',{headers:{'x-forwarded-for':'198.51.100.77'}}).then(r=>r.status))));
  assert.equal(statuses.filter(s=>s===200).length,300,'300 a minute in total, not 300 per process');
  assert.equal(statuses.filter(s=>s===429).length,20);
  assert.equal((await fetch(a.origin+'/api/settings',{headers:{'x-forwarded-for':'198.51.100.78'}})).status,200,'another visitor is unaffected');
 }finally{test.mock.timers.reset();}
});

test('a live voice request that reaches the wrong process is forwarded once to the process that owns the call',async()=>{
 const forwarded:any[]=[];
 const context=vm.createContext({Response,Request,JSON,Number,String,Date,Object,AbortSignal,process,
  createClientFromRequest:()=>({}),voiceAccess:async()=>({workspace:{id:'w1',voice_provider:'openai'}}),liveEngineEnabled:()=>true,liveVoiceEnabled:()=>true,
  bridalSpeechEngine:()=>false,BRIDAL_REALTIME_PROVIDER:'x',guidedHandoffEnabled:()=>false,normaliseOrigin:(v:any)=>v,
  validVoiceSession:async()=>({id:'c1',workspace_id:'w1'}),findLiveVoice:()=>null,findSpeechEngine:()=>null,
  voiceOwner:async(id:string)=>id==='call-1'?{owner:'web1',meta:{url:'http://127.0.0.1:9'}}:null,internalHeaders:()=>({'x-engage-internal':'secret'}),
  fetch:async(url:string,init:any)=>{forwarded.push({url,headers:init.headers,body:JSON.parse(init.body)});return new Response(JSON.stringify({closed:false,turns:[]}),{status:200});}});
 const source=readFileSync(new URL('../../server/functions/manageLiveVoice/entry.ts',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replace('export default async function(req)','async function handler(req)');
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+'\nthis.handler=handler',context);
 const call=(id:string,headers:any={})=>context.handler(new Request('https://e.invalid/api/functions/manageLiveVoice',{method:'POST',headers:{'content-type':'application/json',origin:'https://shop.example',cookie:'sid=1',...headers},body:JSON.stringify({action:'status',id,secret:'s',conversationId:'c1',sessionToken:'t',key:'k'})}));
 let r=await call('call-1');
 assert.equal(r.status,200);assert.equal(forwarded.length,1);
 assert.equal(forwarded[0].url,'http://127.0.0.1:9/api/functions/manageLiveVoice');
 assert.equal(forwarded[0].headers['x-engage-forwarded'],'1');assert.equal(forwarded[0].headers.origin,'https://shop.example','the owner repeats every access check with the visitor’s own origin and cookie');
 assert.equal(forwarded[0].headers.cookie,'sid=1');assert.equal(forwarded[0].body.secret,'s');
 r=await call('call-1',{'x-engage-forwarded':'1'});assert.equal(r.status,403,'a forwarded request is never forwarded again');
 r=await call('unknown');assert.equal(r.status,403,'a call no process owns has ended');assert.equal(forwarded.length,1);
});
