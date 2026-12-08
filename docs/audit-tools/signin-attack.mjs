// Auditor's independent sign-in limiter attack. Two API processes share one SQLite file.
import {spawn} from 'node:child_process';import {mkdtempSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
const root=process.argv[2];const dir=mkdtempSync(join(tmpdir(),'auditlimit-'));
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'e.sqlite'),STORAGE_PATH:join(dir,'u'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',HOST:'127.0.0.1',PUBLIC_ORIGIN:'http://127.0.0.1:3141',ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'',TOKEN_ENCRYPTION_KEY:'a'.repeat(64),ENGAGE_INTERNAL_SECRET:'b'.repeat(40)};
const seed=spawn(process.execPath,['--import','tsx','--input-type=module','-e',"import {seedBridalWorkspace} from './scripts/e2e-booking-seed.ts';await seedBridalWorkspace({origin:'http://127.0.0.1:3141'});const s=await import('./server/runtime/store.ts');await s.closeDatabase();console.log('seeded');"],{cwd:root,env,stdio:'inherit'});
await new Promise(r=>seed.on('exit',r));
const procs=[3141,3142].map(port=>spawn(process.execPath,['--import','tsx','server/index.ts'],{cwd:root,env:{...env,PORT:String(port)},stdio:['ignore','ignore','inherit']}));
const up=async port=>{for(let i=0;i<120;i++){try{await fetch(`http://127.0.0.1:${port}/api/auth/me`);return;}catch{}await new Promise(r=>setTimeout(r,500));}throw Error('no server '+port)};
await up(3141);await up(3142);
const login=(port,ip,pw='wrong-'+Math.random())=>fetch(`http://127.0.0.1:${port}/api/functions/unifiedLogin`,{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':ip,origin:'http://127.0.0.1:3141'},body:JSON.stringify({email:'owner@bridal-e2e.invalid',password:pw})}).then(async r=>{const t=await r.text();if(r.status===503&&!globalThis.shown){globalThis.shown=1;console.log('503 body:',t.slice(0,200))}return r.status});
const tally=a=>a.reduce((m,s)=>(m[s]=(m[s]||0)+1,m),{});
const runs=[];for(const n of [50,20]){const r=tally(await Promise.all(Array.from({length:n},(_,i)=>login(i%2?3142:3141,'203.0.'+n+'.'+(i+10)))));runs.push(r);console.log('fresh-account burst',n,'IPs:',JSON.stringify(r));break;}
for(const p of procs)p.kill();process.exit(0);
