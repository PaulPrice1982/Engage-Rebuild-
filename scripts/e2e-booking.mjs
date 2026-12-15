// Bookings and callbacks end-to-end check in a real browser (Chrome through playwright-core). Not part of CI.
//
// Local (default): seeds a throwaway SQLite database with the bridal test workspace (scripts/e2e-booking-seed.ts:
// Europe/London, open Monday to Saturday, internal calendar published), starts the API on 0.0.0.0:3121 and Vite on
// 5221 with the provider stub (no OpenAI, no email sent: mail is written to the local outbox), drives the chat widget,
// checks the console Calendar page, and stops everything it started, pass or fail.
//
//   node --import tsx scripts/e2e-booking.mjs
//
// Against a deployed site (production or staging), with a test workspace's public embed key:
//
//   E2E_BASE_URL=https://engage.example E2E_KEY=ek_... node --import tsx scripts/e2e-booking.mjs
//
// By default the remote run stops at the review step, so nothing is booked in the business's diary. E2E_CONFIRM=1 also
// confirms one appointment and one callback; with E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD (a console sign-in for that
// workspace, E2E_WORKSPACE_ID its id) the script then checks the Calendar page and cancels both bookings it made.
// The remote assistant is the real model, so the check waits for the form rather than for exact words.
//
// Other environment (all optional): E2E_API_PORT (3121), E2E_WEB_PORT (5221), CHROME_PATH (/usr/bin/google-chrome),
// E2E_DIR (a fresh folder under the system temp folder), E2E_KEEP=1 keeps it, E2E_SHOTS=<folder> saves screenshots.
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readdirSync,readFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
// 15/12/2026: Chromium starts in UK English (--lang=en-GB, LANG=en_GB.UTF-8), so navigator.language, Intl defaults and
// native date fields read as they do for a UK owner, and screenshots match. A context's own locale still wins.
const UK_BROWSER={args:['--lang=en-GB'],env:{...process.env,LANG:'en_GB.UTF-8',LANGUAGE:'en_GB:en'}};

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const remote=!!process.env.E2E_BASE_URL;
const apiPort=Number(process.env.E2E_API_PORT||3121),webPort=Number(process.env.E2E_WEB_PORT||5221);
const dir=remote?'':process.env.E2E_DIR||mkdtempSync(join(tmpdir(),'engage-booking-e2e-'));
const origin=remote?String(process.env.E2E_BASE_URL).replace(/\/+$/,''):'http://localhost:'+webPort;
const confirm=!remote||process.env.E2E_CONFIRM==='1';
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir||'.','engage.sqlite'),STORAGE_PATH:join(dir||'.','uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),PROVIDER_STUB_FIRST_MS:'50',PROVIDER_STUB_ANSWER_MS:'50',ANSWER_CACHE:'off',ANSWER_WARM:'off'};
const started=[];
let failures=0,passes=0;
const check=(ok,label)=>{if(ok){passes++;console.log('ok   '+label);}else{failures++;console.log('FAIL '+label);}};
const shot=async(page,name)=>{if(shots)await page.screenshot({path:join(shots,name+'.png'),fullPage:true}).catch(()=>{});};

function run(args,{wait=false}={}){
 const child=spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!wait){started.push(child);return {child,output:()=>out};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+out.slice(-2000)))));
}
async function until(test,ms,label){
 const end=Date.now()+ms;let last;
 while(Date.now()<end){try{if(await test())return;}catch(error){last=error;}await new Promise(r=>setTimeout(r,250));}
 throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));
}
async function stopAll(){
 for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}
}
const outbox=()=>{try{return readdirSync(join(dir,'outbox')).map(name=>JSON.parse(readFileSync(join(dir,'outbox',name),'utf8')));}catch{return [];}};
const apiBase=()=>remote?origin:'http://127.0.0.1:'+apiPort;
async function staffCall(token,name,body){const r=await fetch(apiBase()+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin,authorization:'Bearer '+token},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({}))};}
async function signIn(email,password){const r=await fetch(apiBase()+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email,password})});return (await r.json().catch(()=>({}))).access_token||'';}

const SEED=`
import {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD} from './scripts/e2e-booking-seed.ts';
import {closeDatabase} from './server/runtime/store.ts';
const {workspace}=await seedBridalWorkspace({origin:process.env.PUBLIC_ORIGIN});
console.log(JSON.stringify({key:workspace.embed_key,workspaceId:workspace.id,owner:BRIDAL_OWNER,password:BRIDAL_PASSWORD}));
await closeDatabase();
`;

// One visitor journey in a fresh browser context: ask in chat, fill the form that opens, choose the first offered time,
// review, and (when confirming) confirm. Returns what the widget showed.
async function journey(browser,key,{ask,heading,name,email,phone,type}){
 const context=await browser.newContext({viewport:{width:420,height:900}});
 const page=await context.newPage();
 try{
  await page.goto(origin+'/widget?key='+encodeURIComponent(key),{waitUntil:'domcontentloaded'});
  const box=page.locator('textarea');await box.waitFor({timeout:60000});
  await box.fill(ask);await box.press('Enter');
  const form=page.locator('section[aria-label="'+heading+'"]');
  await form.waitFor({timeout:60000});
  check(true,heading+': the form opens from the chat');
  const transcript=await page.locator('body').innerText();
  check(!/\b(?:what(?:'s| is)|your)\b.{0,20}\b(?:name|email|phone)\b\?/i.test(transcript.split(heading)[0]),heading+': typed chat does not ask for name, email or phone');
  await form.locator('input[autocomplete="name"]').fill(name);
  await form.locator('input[type="email"]').fill(email);
  await form.locator('input[type="tel"]').fill(phone);
  const select=form.locator('select').first();
  if(await select.count())await select.selectOption({label:type}).catch(()=>select.selectOption({index:1}));
  await form.locator('input[type="checkbox"]').first().check();
  await form.getByRole('button',{name:/^Check (?:appointment|callback) times$/}).click();
  const first=form.locator('input[type="radio"]').first();
  await first.waitFor({timeout:30000});
  const labels=await form.locator('fieldset label').allInnerTexts();
  check(labels.length>1,heading+': free times are offered ('+(labels.length-1)+')');
  check(!labels.some(l=>/^Sun/i.test(l.trim())),heading+': no Sunday time is offered (closed)');
  await first.check();
  await form.getByRole('button',{name:/^Review (?:appointment|callback)$/}).click();
  await form.getByText(/Check your (?:appointment|callback) details/).waitFor({timeout:10000});
  const review=await form.innerText();
  check(review.includes(name)&&review.includes(email),heading+': the review shows the details');
  check(!/—/.test(review),heading+': no em dash in the form');
  await shot(page,heading.replace(/\s+/g,'-').toLowerCase()+'-review');
  if(!confirm){check(true,heading+': stopped at review (set E2E_CONFIRM=1 to book)');return {confirmed:false};}
  await form.getByRole('button',{name:/^Confirm (?:appointment|callback)$/}).click();
  await form.waitFor({state:'detached',timeout:30000});
  const after=await page.locator('body').innerText();
  await shot(page,heading.replace(/\s+/g,'-').toLowerCase()+'-done');
  return {confirmed:true,text:after};
 }finally{await context.close();}
}

let browser;
try{
 let seeded={key:process.env.E2E_KEY||'',workspaceId:process.env.E2E_WORKSPACE_ID||'',owner:process.env.E2E_OWNER_EMAIL||'',password:process.env.E2E_OWNER_PASSWORD||''};
 if(remote&&!seeded.key)throw new Error('Set E2E_KEY to the test workspace embed key.');
 if(!remote){
  seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"key"')));
  const api=run(['--import','tsx','server/index.ts']);
  await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,60000,'the API ('+api.output().slice(-500)+')');
  const {createServer}=await import('vite');
  const react=(await import('@vitejs/plugin-react')).default;
  const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
   server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
  await vite.listen();
  started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 }
 const {chromium}=await import('playwright-core');
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox',...UK_BROWSER.args],env:UK_BROWSER.env});
 const stamp=Date.now().toString(36);
 const appointment=await journey(browser,seeded.key,{ask:'Hello, can I book a bridal appointment please?',heading:'Book an appointment',name:'E2E Amelia Rose',email:'e2e-amelia-'+stamp+'@example.invalid',phone:'07700 900123',type:'Bridal appointment'});
 if(appointment.confirmed)check(/You're booked in for/.test(appointment.text),'appointment: the chat says it is booked only after it is saved');
 const callback=await journey(browser,seeded.key,{ask:'Could you call me back about my dress please?',heading:'Arrange a callback',name:'E2E Beth Green',email:'e2e-beth-'+stamp+'@example.invalid',phone:'07700 900456',type:'Fitting'});
 if(callback.confirmed)check(/callback is (?:booked|scheduled)|we will call/i.test(callback.text),'callback: the chat confirms the saved callback');
 if(!remote){
  await until(()=>outbox().some(m=>m.to===seeded.owner),10000,'the team email');
  check(outbox().some(m=>/e2e-amelia/.test(m.to)),'appointment: the visitor is emailed');
  check(outbox().some(m=>/e2e-beth/.test(m.to)),'callback: the visitor is emailed');
  check(outbox().some(m=>m.to===seeded.owner),'the team is emailed');
 }
 // The console: the Calendar page lists both bookings, then (remote) the script cancels what it booked.
 if(confirm&&seeded.owner&&seeded.password&&seeded.workspaceId){
  const token=await signIn(seeded.owner,seeded.password);check(!!token,'the owner signs in');
  const listed=await staffCall(token,'manageInternalCalendar',{workspaceId:seeded.workspaceId,action:'list',from:new Date().toISOString(),to:new Date(Date.now()+28*86400000).toISOString()});
  const mine=(listed.data.items||[]).filter(i=>/^E2E /.test(i.name||'')&&i.status!=='Cancelled');
  check(mine.some(i=>i.kind==='appointment')&&mine.some(i=>i.kind==='callback'),'the Calendar lists the appointment and the callback');
  const page=await browser.newPage({viewport:{width:1400,height:1000}});
  await page.goto(origin+'/login');
  await page.getByLabel(/email/i).first().fill(seeded.owner);
  await page.getByLabel(/password/i).first().fill(seeded.password);
  await page.getByRole('button',{name:/sign in|log in/i}).first().click();
  await page.waitForURL(url=>!/\/login/.test(String(url)),{timeout:20000}).catch(()=>{});
  await page.goto(origin+'/portal?workspace='+encodeURIComponent(seeded.workspaceId)+'&section=calendar');
  await page.getByText('E2E Amelia Rose',{exact:false}).first().waitFor({timeout:30000}).then(()=>check(true,'the Calendar page shows the booking')).catch(()=>check(false,'the Calendar page shows the booking'));
  await shot(page,'calendar');await page.close();
  if(remote)for(const item of mine){const done=await staffCall(token,'manageCallbacks',{workspaceId:seeded.workspaceId,action:'status',requestId:item.id,status:'Cancelled'});check(done.status===200,'cancelled test booking '+item.id);}
 }
}catch(error){
 failures++;console.log('FAIL '+(error?.message||error));
}finally{
 await browser?.close().catch(()=>{});
 await stopAll();
 if(dir&&!process.env.E2E_KEEP&&!process.env.E2E_DIR)rmSync(dir,{recursive:true,force:true});
}
console.log('\n'+passes+' passed, '+failures+' failed');
process.exit(failures?1:0);
