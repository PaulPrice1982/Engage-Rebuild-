// v0.7 e2e-portal stream: breaks found by driving the customer portal and website widget end to end in Chromium
// (scripts/e2e-portal.mjs). Each test here runs the real API on a throwaway SQLite database and pins one fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-e2e-portal-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CUSTOMER_CARE:'off'});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
let base='';
const password='e2e-'+randomBytes(12).toString('hex');
async function start(){if(base)return base;const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);base='http://127.0.0.1:'+(server.address() as any).port;return base;}
async function signIn(email:string,role='user'){
 await store.entity('AuthAccount').create({email,password_hash:await auth.passwordHash(password),role,verified:true,session_version:auth.secret()});
 const response=await fetch(await start()+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 assert.equal(response.status,200);return (await response.json()).access_token as string;
}
const call=async(token:string,name:string,body:any)=>{const response=await fetch(await start()+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});return {status:response.status,data:await response.json()};};

test('onboarding with the default internal calendar can finish while the assistant stays paused',async()=>{
 // Break: "Finish and keep paused" (and "Finish and activate") failed with "The callback request could not be
 // completed" because publishing checked the internal calendar, and the internal calendar refused a paused workspace.
 const staff=await signIn('staff@e2e.invalid','admin');
 let result=await call(staff,'manageCustomerOnboarding',{action:'start',requestId:'e2e-portal-onboarding-0001',values:{business_name:'Ivory Lane Bridal',owner_email:'owner@ivorylane.invalid',website_url:'https://ivorylane.example.invalid'}});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.workspace.status,'paused');
 for(const step of ['access','assistant','knowledge','enquiries','team','calendar']){
  const ws=result.data.workspace;
  const values=step==='assistant'?{...result.data.ai.defaults,...ws}:step==='enquiries'?{fields:result.data.callback.fields}:step==='team'?result.data.bank.meta.team_handover:step==='calendar'?result.data.callback:{};
  result=await call(staff,'manageCustomerOnboarding',{action:'save',workspaceId:ws.id,revision:ws.onboarding.revision,step,values});
  assert.equal(result.status,200,step+': '+JSON.stringify(result.data));
 }
 assert.equal(result.data.callback.provider,'internal');
 const ws=result.data.workspace;
 result=await call(staff,'manageCustomerOnboarding',{action:'finish',workspaceId:ws.id,revision:ws.onboarding.revision,activate:false});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.workspace.onboarding.status,'complete');
 assert.equal(result.data.workspace.status,'paused');
 const published=await store.entity('CallbackConfig').filter({workspace_id:ws.id,kind:'published'});
 assert.equal(published.length,1);assert.equal(published[0].config.provider,'internal');
});

test('an internal calendar still refuses bookings while its workspace is paused',async()=>{
 const {calendarClient}=await import('../../server/shared/callback-calendar.ts');
 const ws=await store.entity('Workspace').create({business_name:'Paused calendar',owner_email:'paused@e2e.invalid',status:'paused',customer_state:'active',embed_key:'kb_e2eportal'+randomBytes(6).toString('hex')});
 const config={provider:'internal',host_workspace_id:ws.id,host_account_id:'internal:'+ws.id};
 await assert.rejects(()=>calendarClient(config),/Calendar is unavailable/);
 const probe=await calendarClient(config,{probe:true});
 assert.deepEqual(await probe.busy(new Date().toISOString(),new Date(Date.now()+86400000).toISOString()),[]);
 await store.entity('Workspace').update(ws.id,{customer_state:'suspended'});
 await assert.rejects(()=>calendarClient(config,{probe:true}),/Calendar is unavailable/,'a suspended customer is never probed as available');
});

test('opening Shop and payments with commerce off is a normal answer, and changes are still refused',async()=>{
 // Break: the page showed "not switched on" correctly but its first read was a 403, which the browser logs as a
 // console error on every visit for every customer without commerce (the default).
 const email='shop-off@e2e.invalid';
 await store.entity('Workspace').create({business_name:'No shop',owner_email:email,status:'active',customer_state:'active',embed_key:'kb_e2eportal'+randomBytes(6).toString('hex')});
 const token=await signIn(email);
 const ws=(await store.entity('Workspace').filter({owner_email:email}))[0];
 const read=await call(token,'manageCommerce',{workspaceId:ws.id,action:'get'});
 assert.equal(read.status,200);assert.equal(read.data.featureOff,true);assert.equal(read.data.settings,undefined,'no settings are returned while the feature is off');
 const save=await call(token,'manageCommerce',{workspaceId:ws.id,action:'save',settings:{purchases_enabled:true}});
 assert.equal(save.status,403);assert.equal(save.data.featureOff,true);
});

test('no em dash in text the portal or the widget can show',async()=>{
 // Break: toasts such as "Document imported — review and approve it to go live", the widget's callback choice "None of
 // these suit me — ask the team…" and empty-value placeholders used em dashes. Comment lines are ignored.
 const {readdirSync,readFileSync,statSync}=await import('node:fs');
 const walk=(folder:string):string[]=>readdirSync(folder).flatMap(name=>{const path=join(folder,name);return statSync(path).isDirectory()?walk(path):/\.(jsx?|tsx?)$/.test(name)?[path]:[];});
 const found=walk(join(process.cwd(),'src')).flatMap(path=>readFileSync(path,'utf8').split(/\r?\n/).map((line,index)=>({path,index,line})))
  .filter(({line})=>line.includes('—')&&!/^\s*(\/\/|\*|\/\*)/.test(line)).map(({path,index,line})=>path.slice(process.cwd().length+1)+':'+(index+1)+' '+line.trim().slice(0,80));
 assert.deepEqual(found,[]);
});

test('portal dates never follow the browser locale (DD/MM/YYYY, not MM/DD/YYYY on a US machine)',async()=>{
 // Break: Knowledge ("Checked …"), Enquiry setup publish times, Calendar bookings and connection checks used
 // new Date(x).toLocaleString(), which shows 12/7/2026 in a US-English browser. They now use formatDateTime.
 const {readdirSync,readFileSync,statSync}=await import('node:fs');
 const walk=(folder:string):string[]=>readdirSync(folder).flatMap(name=>{const path=join(folder,name);return statSync(path).isDirectory()?walk(path):/\.jsx?$/.test(name)?[path]:[];});
 const found=walk(join(process.cwd(),'src')).filter(path=>/new Date\([^\n]*?\)\.toLocale(?:Date|Time)?String\(\s*\)/.test(readFileSync(path,'utf8'))).map(path=>path.slice(process.cwd().length+1));
 assert.deepEqual(found,[]);
});

// Runs last on purpose: it uses up the sign-in attempt limit for this test client's address, so a test after it
// that signs in (Shop and payments with commerce off) would get 429. The order was wrong after the local-int merge.
test('checking who is signed in does not use up the sign-in attempt limit; real attempts still do',async()=>{
 // Break: the browser run was signed out part way through. Every portal page load and every widget load asks
 // /api/auth/me, and the sign-in limit (40 per 15 minutes per address) counted those, so the 41st page view from one
 // address (for example a shop testing its own website) answered 429 and the portal showed the sign-in page.
 const email='limit@e2e.invalid',token=await signIn(email),root=await start();
 for(let i=0;i<45;i++){const r=await fetch(root+'/api/auth/me',{headers:{Authorization:'Bearer '+token}});assert.equal(r.status,200,'me call '+(i+1));}
 const good=await fetch(root+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 assert.equal(good.status,200,'a real sign-in still works after many "who am I" checks');
 const statuses:number[]=[];
 for(let i=0;i<45;i++)statuses.push((await fetch(root+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'nobody'+i+'@e2e.invalid',password:'wrong-password-1234'})})).status);
 assert.ok(statuses.includes(429),'repeated failed sign-ins are still limited');
});

