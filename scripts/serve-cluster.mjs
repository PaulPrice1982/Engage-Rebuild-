#!/usr/bin/env node
// Spec v3.1 SCALE-02: runs several Engage serving processes and one or more background workers on one machine.
//
//   node scripts/serve-cluster.mjs --web 2 --workers 1 --port 3101 [--balancer 3001]
//
// - Web process k listens on HOST (default 0.0.0.0, every interface):(port+k) with ENGAGE_ROLE=web. Put every one of them in the IIS ARR server
//   farm (or any reverse proxy) with health test /api/health/ready: a process that is stopping reports 503 there
//   first, so the proxy stops sending it visitors before it closes (ENGAGE_DRAIN_MS, default here 5000).
// - Workers run server/worker.ts: uploads, conversation analysis and the scheduled jobs.
// - Every child gets the same ENGAGE_INTERNAL_SECRET, generated here for this run and never printed, so the processes
//   can forward a live voice request to the process that owns the call.
// - A child that exits unexpectedly is restarted after a short back-off. SIGTERM/SIGINT stop every child in turn.
// - --balancer PORT (optional, local testing only) adds a small least-connections proxy in front of the web processes
//   that only routes to processes whose readiness check passes. Production uses IIS ARR, not this.
//
// Database: every process opens its own pool of SQL_POOL_MAX connections (default 20). Size the SQL Server for
// (web + workers) x SQL_POOL_MAX before raising either (spec SCALE-04).
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import http from 'node:http';

const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];};
const web=Math.max(1,Number(arg('web',2))),workers=Math.max(0,Number(arg('workers',1))),basePort=Number(arg('port',3101)),balancer=arg('balancer','');
const secret=process.env.ENGAGE_INTERNAL_SECRET&&process.env.ENGAGE_INTERNAL_SECRET.length>=32?process.env.ENGAGE_INTERNAL_SECRET:randomBytes(32).toString('hex');
const node=process.execPath,children=new Map();let stopping=false;
// v0.7 fix-staff (security review S1): SQLite (the local copy) has no lock shared between processes, so per-account
// sign-in limits, per-business locks and shared counters would only hold inside each process. Several processes need
// SQL Server, whose application locks hold across all of them.
if(String(process.env.DB_ENGINE||'').trim().toLowerCase()==='sqlite'&&web+workers>1){
 console.error('DB_ENGINE=sqlite runs one serving process only (locks are per process on SQLite). Use SQL Server for several processes, or run --web 1 --workers 0.');
 process.exit(1);
}

function start(name,args,env){
 let failures=0;
 const launch=()=>{
  const child=spawn(node,['--import','tsx',...args],{env:{...process.env,ENGAGE_INTERNAL_SECRET:secret,ENGAGE_DRAIN_MS:process.env.ENGAGE_DRAIN_MS||'5000',...env},stdio:['ignore','inherit','inherit']});
  children.set(name,child);const started=Date.now();
  child.on('exit',(code,signal)=>{
   children.delete(name);if(stopping)return;
   failures=Date.now()-started>60_000?0:failures+1;
   const wait=Math.min(30_000,1000*2**Math.min(failures,5));
   console.error(JSON.stringify({event:'cluster_child_exit',name,code,signal,restart_in_ms:wait}));
   setTimeout(launch,wait).unref();
  });
 };
 launch();
}

const backends=[];
for(let k=0;k<web;k++){
 const port=basePort+k;backends.push({port,healthy:false,open:0});
 start('web'+k,['server/index.ts'],{ENGAGE_ROLE:'web',ENGAGE_INSTANCE:'web'+k,PORT:String(port),ENGAGE_INTERNAL_URL:'http://127.0.0.1:'+port});
}
for(let k=0;k<workers;k++)start('worker'+k,['server/worker.ts'],{ENGAGE_INSTANCE:'worker'+k});

if(balancer){
 const check=()=>{for(const b of backends){const req=http.get({host:'127.0.0.1',port:b.port,path:'/api/health/ready',timeout:2000},res=>{b.healthy=res.statusCode===200;res.resume();});req.on('error',()=>{b.healthy=false;});req.on('timeout',()=>{req.destroy();b.healthy=false;});}};
 setInterval(check,1000).unref();check();
 const server=http.createServer((req,res)=>{
  const ready=backends.filter(b=>b.healthy).sort((a,b)=>a.open-b.open);
  if(!ready.length){res.writeHead(503,{'content-type':'application/json'});return res.end('{"error":"No serving process is ready."}');}
  const target=ready[0];target.open++;
  const upstream=http.request({host:'127.0.0.1',port:target.port,method:req.method,path:req.url,headers:{...req.headers,'x-forwarded-for':req.headers['x-forwarded-for']||req.socket.remoteAddress}},up=>{res.writeHead(up.statusCode||502,up.headers);up.pipe(res);});
  const done=()=>{target.open=Math.max(0,target.open-1);};res.once('close',done);
  upstream.on('error',()=>{if(!res.headersSent){res.writeHead(502,{'content-type':'application/json'});res.end('{"error":"The serving process did not answer."}');}});
  req.pipe(upstream);
 });
 server.listen(Number(balancer),process.env.HOST||'0.0.0.0',()=>console.log(JSON.stringify({event:'cluster_balancer',port:Number(balancer),backends:backends.map(b=>b.port)})));
}
console.log(JSON.stringify({event:'cluster_started',web,workers,ports:backends.map(b=>b.port)}));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(stopping)return;stopping=true;for(const child of children.values())child.kill('SIGTERM');
 const wait=setInterval(()=>{if(!children.size){clearInterval(wait);process.exit(0);}},200);setTimeout(()=>process.exit(1),60_000).unref();});
