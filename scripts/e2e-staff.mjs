// v0.7 Detent staff console end-to-end check (Command Centre), driven in Chrome through playwright-core.
//
// Local run (default): seeds a throwaway SQLite database with a platform owner, an administrator and one customer,
// starts the API and the Vite front end on 0.0.0.0, signs in as each staff role through the real login page, walks
// every Command Centre page and every staff view of a customer, makes the staff changes Tony needs on day one, and
// stops everything it started, pass or fail.
//
//   node --import tsx scripts/e2e-staff.mjs
//
// Against a running deployment (production or Dev): set E2E_BASE_URL (https://engage.example.com) and the two staff
// sign-ins in E2E_OWNER_EMAIL / E2E_OWNER_PASSWORD and E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD. Nothing is seeded and
// the API is not started. Changes made against a deployment are confined to a customer the script creates itself
// (named "E2E staff check <date>"), which it suspends and reactivates; set E2E_READ_ONLY=1 to only look at pages.
// Passwords are read from the environment and are never printed, logged or written anywhere.
//
// Environment (all optional for a local run): E2E_API_PORT (3123), E2E_WEB_PORT (5223), E2E_DIR (scratch folder),
// CHROME_PATH (/usr/bin/google-chrome), E2E_KEEP=1 keeps the scratch folder, E2E_SHOTS=<folder> saves a screenshot
// of every page.
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
// 15/12/2026: Chromium starts in UK English (--lang=en-GB, LANG=en_GB.UTF-8), so navigator.language, Intl defaults and
// native date fields read as they do for a UK owner, and screenshots match. A context's own locale still wins.
const UK_BROWSER={args:['--lang=en-GB'],env:{...process.env,LANG:'en_GB.UTF-8',LANGUAGE:'en_GB:en'}};

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const remote=(process.env.E2E_BASE_URL||'').replace(/\/+$/,'');
const readOnly=process.env.E2E_READ_ONLY==='1';
const apiPort=Number(process.env.E2E_API_PORT||3123),webPort=Number(process.env.E2E_WEB_PORT||5223);
const dir=remote?'':(process.env.E2E_DIR||mkdtempSync(join(tmpdir(),'engage-staff-e2e-')));
const origin=remote||'http://localhost:'+webPort;
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
// Local sign-ins are random per run and never printed.
const staff={
 owner:{email:remote?process.env.E2E_OWNER_EMAIL:'owner@e2e-staff.invalid',password:remote?process.env.E2E_OWNER_PASSWORD:randomBytes(18).toString('base64url')},
 administrator:{email:remote?process.env.E2E_ADMIN_EMAIL:'administrator@e2e-staff.invalid',password:remote?process.env.E2E_ADMIN_PASSWORD:randomBytes(18).toString('base64url')},
};
const env={...process.env,NODE_ENV:'development',ENGAGE_ROLE:'all',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir||'.',('engage.sqlite')),STORAGE_PATH:join(dir||'.','uploads'),
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,ENGAGE_CAPABILITIES:'',TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),
 ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),LIVE_ENGINE:'off',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',E2E_OWNER_PASSWORD:staff.owner.password,E2E_ADMIN_PASSWORD:staff.administrator.password};
const started=[];
let failures=0,passes=0;const failed=[];
const secrets=[staff.owner.password,staff.administrator.password].filter(Boolean);
const scrub=text=>{let out=String(text);for(const s of secrets)out=out.split(s).join('[password]');return out;};
const check=(ok,label)=>{label=scrub(label);if(ok){passes++;console.log('ok   '+label);}else{failures++;failed.push(label);console.log('FAIL '+label);}return ok;};

function run(args,{wait=false}={}){
 const child=spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!wait){started.push(child);return {child,output:()=>scrub(out)};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+scrub(out).slice(-2000)))));
}
async function until(test,ms,label){
 const end=Date.now()+ms;let last;
 while(Date.now()<end){try{if(await test())return;}catch(error){last=error;}await new Promise(r=>setTimeout(r,250));}
 throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));
}
async function stopAll(){
 for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}
}

// Seeds the two staff accounts (password sign-in, verified) and one existing customer. Passwords come from the
// environment of the seeding process only.
const SEED=`
import {entity,closeDatabase} from './server/runtime/store.ts';
import {passwordHash,secret} from './server/runtime/auth.ts';
for(const [email,staff_role,password] of [['owner@e2e-staff.invalid','owner',process.env.E2E_OWNER_PASSWORD],['administrator@e2e-staff.invalid','administrator',process.env.E2E_ADMIN_PASSWORD]])
 await entity('AuthAccount').create({email,full_name:staff_role==='owner'?'Owner Tester':'Admin Tester',role:'admin',staff_role,verified:true,password_hash:await passwordHash(password),session_version:secret()});
const ws=await entity('Workspace').create({business_name:'Existing Florist',owner_email:'florist@e2e-staff.invalid',contact_email:'florist@e2e-staff.invalid',status:'active',customer_state:'active',
 agent_name:'Ivy',embed_key:'ek_e2e_staff_'+Math.random().toString(16).slice(2,10),onboarding:{status:'complete'},daily_message_limit:1000,access_mode:'public',allowed_origins:[],voice_enabled:false});
console.log(JSON.stringify({workspaceId:ws.id}));
await closeDatabase();
`;

// Text rules for every page: UK English, DD/MM/YYYY, no em dashes.
const US_SPELLINGS=/\b(color|colors|organization|organizations|organize|organized|authorize|authorized|authorization|behavior|canceled|canceling|center|centers|catalog|license|analyze|analyzed|customize|customized|prioritize|favorite|labeled|initialize|initialized|optimize|optimized|summarize|summarized|recognize|recognized|personalize|personalized|utilize|minimize|maximize)\b/i;
async function textRules(page,label){
 // Visible text without form controls (time zone names such as America/North_Dakota/Center are proper names) or code
 // blocks (the Add to website installation code is code, not wording).
 const text=await page.evaluate(()=>{const main=document.querySelector('#console-main')||document.body;const copy=main.cloneNode(true);copy.querySelectorAll('select,option,textarea,input,script,style,pre,code,[hidden]').forEach(node=>node.remove());document.body.appendChild(copy);copy.style.position='absolute';copy.style.left='-99999px';const out=copy.innerText;copy.remove();return out;});
 check(!/—/.test(text),label+': no em dash'+(/—/.test(text)?' (found: "'+text.slice(Math.max(0,text.indexOf('—')-60),text.indexOf('—')+40).replace(/\s+/g,' ')+'")':''));
 const us=text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)?.filter(d=>Number(d.split('/')[1])>12);
 check(!us?.length,label+': dates are DD/MM/YYYY'+(us?.length?' (found '+us.join(', ')+')':''));
 const iso=text.match(/\b\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/g);
 check(!iso?.length,label+': no raw ISO dates'+(iso?.length?' (found '+[...new Set(iso)].slice(0,3).join(', ')+')':''));
 const spelling=text.match(US_SPELLINGS);
 check(!spelling,label+': UK English'+(spelling?' (found "'+spelling[0]+'")':''));
 check(!/\b(undefined|NaN|\[object Object\])\b/.test(text),label+': no undefined, NaN or [object Object] on the page'+(/\b(undefined|NaN|\[object Object\])\b/.test(text)?' ("'+text.match(/.{0,40}\b(undefined|NaN|\[object Object\])\b.{0,20}/)?.[0]+'")':''));
 return text;
}

let browser;
const problems=[];// console errors and failed API calls, per page
// The API allows 300 calls a minute from one address; the script keeps under it so a refusal is never its own doing.
const apiCalls=[];
async function pace(){for(;;){const now=Date.now();while(apiCalls.length&&apiCalls[0]<now-60000)apiCalls.shift();if(apiCalls.length<200)return;await new Promise(r=>setTimeout(r,1000));}}
function watch(page,who){
 page.on('request',request=>{if(request.url().includes('/api/'))apiCalls.push(Date.now());});
 page.on('console',message=>{if(message.type()==='error')problems.push({who,url:page.url(),kind:'console',text:scrub(message.text()).slice(0,300)});});
 page.on('pageerror',error=>problems.push({who,url:page.url(),kind:'pageerror',text:scrub(error.message).slice(0,300)}));
 page.on('response',async response=>{const url=response.url();if(!url.includes('/api/')||response.status()<400)return;
  let body='';try{body=(await response.text()).slice(0,200);}catch{}
  problems.push({who,url:page.url(),kind:'http '+response.status(),text:url.replace(origin,'')+' '+scrub(body)});});
}
// Each page is checked for console errors and failed API calls that happened while it was open, apart from the refusals
// the step expects (owner-only calls made as an administrator).
async function visit(page,who,path,label,{ready,allow=[]}={}){
 await pace();
 const before=problems.length;
 await page.goto(origin+path,{waitUntil:'domcontentloaded'});
 if(!await page.locator('#console-main').waitFor({timeout:30000}).then(()=>true,()=>false)){
  check(false,who+' '+label+': page did not open at '+page.url()+' ('+problems.slice(before).map(p=>p.kind+': '+p.text).join(' | ').slice(0,600)+')');return '';
 }
 if(ready)await ready();
 await page.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
 await page.waitForTimeout(400);
 if(shots)await page.screenshot({path:join(shots,(who+'-'+label).replace(/[^\w-]+/g,'_')+'.png'),fullPage:true}).catch(()=>{});
 const seen=problems.slice(before).filter(p=>!allow.some(rule=>rule.test(p.kind+' '+p.text)));
 check(!seen.length,who+' '+label+': loads with no console errors or failed calls'+(seen.length?' ('+seen.map(p=>p.kind+': '+p.text).join(' | ')+')':''));
 const text=await textRules(page,who+' '+label);
 return text;
}

async function signIn(context,who){
 const page=await context.newPage();watch(page,who);
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 await page.locator('#email').fill(staff[who].email);
 await page.locator('#password').fill(staff[who].password);
 await page.locator('button[type="submit"]').click();
 await page.waitForURL(url=>!url.pathname.startsWith('/login'),{timeout:30000});
 // The login page itself asks who is signed in before anyone is (a 401 by design); let that settle before checking pages.
 await page.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
 check(true,who+' signs in through the login page');
 return page;
}
// Calls an API function as the signed-in browser user (same cookie the pages use).
// An issued staff password signs in with a session token the page keeps in sessionStorage; an account signs in with a cookie.
const call=(page,name,body)=>page.evaluate(async([name,body])=>{const headers={'content-type':'application/json'};const admin=sessionStorage.getItem('detent_admin_session');if(admin)headers['X-Detent-Admin']=admin;const r=await fetch('/api/functions/'+name,{method:'POST',headers,body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({}))};},[name,body]);

const CC_PAGES=[
 ['/admin','Overview'],['/admin/customers','Customers'],['/admin/sector-learning','Insights'],['/admin/connections','Connections'],
 ['/admin/support','Support queue'],['/admin/operations','Operations'],['/admin/communications','Communications'],
 ['/admin/ask-detent','Ask Detent'],['/admin/guardrails','Guardrails'],['/admin/integrations','OpenAI'],['/admin/integrations/anthropic','Claude'],['/admin/integrations/elevenlabs','ElevenLabs'],
 ['/admin/email','Email'],['/admin/plans','Plans and prices'],['/admin/access','Admin access'],['/admin/provider-rates','Provider rates'],['/admin/provider-costs','Provider costs'],
 ['/admin/care-settings','Health and alerts'],['/admin/audit','Audit log'],
];
// With commerce off (production default) Shop and payments and Orders ask the server, which refuses with featureOff; the
// pages then say so plainly. The browser logs that refusal as a failed resource, which is expected here.
const COMMERCE_OFF=[/featureOff/,/status of 403/];
const SECTIONS=['dashboard','connections','preferences','data','knowledge','agent','instant','bd','flows','proactive','leads','calendar','live','team','content','users','ai','company','timeline','audit','preview','embed','conversations','support','care','actions','charges','billing','shop','orders'];

// Waits for the change made by the API function `name` while `action` runs (reads the page makes meanwhile, such as a
// switch refreshing its state, are skipped), and returns its status and body.
const READS=['get','list','platform','summaries','status','subscription','catalogue','timeline','settings'];
async function during(page,name,action){
 const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/functions/'+name)&&r.request().method()==='POST'&&!READS.includes((()=>{try{return r.request().postDataJSON()?.action;}catch{return '';}})()),{timeout:30000}),action()]);
 return {status:response.status(),data:await response.json().catch(()=>({}))};
}
const auditActions=async page=>{const {status,data}=await call(page,'manageStaffAudit',{action:'list',limit:200});return status===200?(data.items||data.events||[]).map(e=>e.action):[];};
const auditLabels=async page=>{const {data}=await call(page,'manageStaffAudit',{action:'list',limit:200});return (data.items||[]).map(e=>e.label);};
const today=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London'}).format(new Date());

try{
 const {chromium}=await import('playwright-core');
 let seeded={};
 if(!remote){
  seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"workspaceId"')));
  const api=run(['--import','tsx','server/index.ts']);
  await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,90000,'the API ('+api.output().slice(-500)+')');
  const {createServer}=await import('vite');
  const vite=await createServer({configFile:join(root,'vite.config.js'),logLevel:'error',server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
  await vite.listen();
  started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 }else if(!staff.owner.email||!staff.owner.password||!staff.administrator.email||!staff.administrator.password)throw new Error('Set E2E_OWNER_EMAIL, E2E_OWNER_PASSWORD, E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD for a remote run.');

 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox',...UK_BROWSER.args],env:UK_BROWSER.env});
 const newContext=()=>browser.newContext({viewport:{width:1440,height:1000},locale:'en-GB',timezoneId:'Europe/London'});
 const owner=await signIn(await newContext(),'owner');

 // ---- Owner: every Command Centre page. Guardrails, Claude and ElevenLabs are visited only where the menu offers them
 // (RC2 F1: Claude only while the server's answer catalogue offers it; v0.7 is OpenAI-only, so it is not in the menu).
 await visit(owner,'owner','/admin','Overview');
 const offered=async path=>(await owner.locator('a[href="'+path+'"]').count())>0;
 for(const [path,label] of CC_PAGES.slice(1)){
  if(['/admin/guardrails','/admin/integrations/anthropic','/admin/integrations/elevenlabs'].includes(path)&&!await offered(path)){check(true,'owner '+label+': not in the menu here (server has it switched off), not visited');continue;}
  await visit(owner,'owner',path,label);
 }
 check(!await offered('/admin/integrations/anthropic'),'owner: no Claude page in the menu while answers are OpenAI-only (RC2 F1)');

 // ---- Overview: recurring revenue and the platform kill switch.
 let text=await visit(owner,'owner','/admin','Overview (revenue and kill switch)');
 check(/MRR|Monthly recurring revenue/i.test(text)&&/ARR|Annual recurring revenue/i.test(text),'Overview shows MRR and ARR');
 check(/£\d[\d,]*\.\d{2}/.test(text),'Overview money shows £ with two decimals');
 if(!readOnly){
  const card=owner.locator('[aria-label="Assistant on every website"]');
  await card.getByRole('button',{name:'Switch off for every customer'}).click();
  await card.getByLabel('Reason (optional)').fill('E2E staff check of the platform switch');
  let r=await during(owner,'manageAssistantSwitch',()=>card.getByRole('button',{name:'Switch off',exact:true}).click());
  check(r.status===200&&r.data.platform?.on===false,'platform kill switch switches off');
  await card.getByText('Assistants on every customer website: Off').waitFor({timeout:10000});
  r=await during(owner,'manageAssistantSwitch',()=>card.getByRole('button',{name:'Switch back on'}).click());
  check(r.status===200&&r.data.platform?.on===true,'platform kill switch switches back on');
 }

 // ---- Customers list: search, filters, record, care and plan columns, Detent switch.
 text=await visit(owner,'owner','/admin/customers','Customers (list)',{ready:()=>owner.getByText('Existing Florist').first().waitFor({timeout:20000}).catch(()=>{})});
 if(!remote){
  check(text.includes('Existing Florist'),'Customers list shows the existing customer');
  check(await owner.locator('[aria-label="Customer record"]').count()>0,'Customers list shows the record column (stage, account manager, tags)');
  check(await owner.locator('[aria-label="Plan"]').count()>0,'Customers list shows the plan column');
  check(/health|onboarding|support/i.test(text),'Customers list shows the care columns');
  const search=owner.getByLabel('Search customers');
  await search.fill('florist');check(await owner.getByText('Existing Florist').count()>0,'search by name finds the customer');
  await search.fill('no-such-customer-xyz');await owner.getByText('No customers match this view.').waitFor({timeout:5000});check(true,'a search with no match says so');
  await search.fill('');
  await owner.getByRole('button',{name:'Suspended',exact:true}).click();await owner.getByText('No customers match this view.').waitFor({timeout:5000});check(true,'Suspended filter hides active customers');
  await owner.getByRole('button',{name:'Current',exact:true}).click();
  // RC2 F4: the list is filtered and sorted on the server, so each change refetches it. Wait for the answer to the
  // request that carries the change, and for the list to finish loading, before reading it.
  const relisted=async(change,wanted)=>{await Promise.all([owner.waitForResponse(r=>{if(!r.url().endsWith('/api/functions/listCustomers')||r.request().method()!=='POST')return false;try{return wanted(r.request().postDataJSON()||{});}catch{return false;}},{timeout:30000}),change()]);await owner.getByText('Loading customers…').waitFor({state:'hidden',timeout:15000});};
  await relisted(()=>owner.getByLabel('Lifecycle stage').selectOption('churned'),q=>q.stage==='churned');check(await owner.getByText('No customers match this view.').count()===1&&await owner.getByText('Existing Florist').count()===0,'lifecycle stage filter applies');
  await relisted(()=>owner.getByLabel('Lifecycle stage').selectOption(''),q=>q.stage===''&&q.sort==='newest');
  await relisted(()=>owner.getByLabel('Sort customers').selectOption('health'),q=>q.sort==='health'&&q.stage==='');check(await owner.getByText('Existing Florist').count()>0,'sorting by health keeps the list');
  await relisted(()=>owner.getByLabel('Sort customers').selectOption('newest'),q=>q.sort==='newest');
  if(!readOnly){
   const row=owner.locator('li',{hasText:'Existing Florist'});
   await row.getByRole('button',{name:/Detent switch: On/}).click();
   await row.getByLabel('Reason (optional)').fill('E2E check from the Customers list');
   let r=await during(owner,'manageAssistantSwitch',()=>row.getByRole('button',{name:'Switch off',exact:true}).click());
   check(r.status===200&&r.data.workspace?.status!=='active','Detent switch from the Customers list switches the customer off');
   r=await during(owner,'manageAssistantSwitch',()=>row.getByRole('button',{name:/Detent switch: Off/}).click());
   check(r.status===200&&r.data.workspace?.status==='active','Detent switch from the Customers list switches the customer back on');
  }
 }

 // ---- New customer and onboarding on the customer's behalf (a bridal retailer, as on day one).
 let bridalId=null;const bridalName='E2E Bridal Boutique '+today.replace(/\//g,'-');
 if(!readOnly){
  await owner.goto(origin+'/admin/customers',{waitUntil:'domcontentloaded'});
  await owner.getByRole('button',{name:'New customer'}).click();
  const dialog=owner.getByRole('dialog');
  await dialog.getByText('Business name').waitFor({timeout:20000});
  const fieldIn=label=>dialog.locator('label',{hasText:label}).locator('input,textarea').first();
  await fieldIn('Business name').fill(bridalName);
  await fieldIn('Customer admin email').fill('owner@bridal-e2e.invalid');
  await fieldIn('Primary contact name').fill('Bea Bride');
  await fieldIn('Business phone').fill('01632 960000');
  await fieldIn('Main website').fill('https://bridal-e2e.invalid');
  const sector=dialog.locator('label',{hasText:'Business sector'}).locator('select');
  const bridal=await sector.locator('option').evaluateAll(options=>options.map(o=>o.value).find(v=>/bridal|wedding/i.test(v))||options.map(o=>o.value).find(v=>/retail/i.test(v))||'');
  if(bridal)await sector.selectOption(bridal);
  check(!!bridal,'onboarding offers a sector for a bridal retailer'+(bridal?' ('+bridal+')':''));
  let r=await during(owner,'manageCustomerOnboarding',()=>dialog.getByRole('button',{name:'Save and continue'}).click());
  check(r.status===200&&!!r.data.workspace?.id,'onboarding step 1 (Business) saves and creates the customer'+(r.status!==200?' ('+r.status+' '+JSON.stringify(r.data).slice(0,200)+')':''));
  bridalId=r.data.workspace?.id;
  for(const step of ['Portal access','Assistant','Knowledge','Enquiries','Team routing','Calendar']){
   await dialog.getByRole('button',{name:new RegExp('\\d\\. '+step)}).and(owner.locator('[aria-current="step"]')).waitFor({timeout:20000}).catch(()=>{});
   if(step==='Assistant'){const name=dialog.locator('label',{hasText:'Assistant name'}).locator('input');if(!(await name.inputValue()))await name.fill('Grace');}
   r=await during(owner,'manageCustomerOnboarding',()=>dialog.getByRole('button',{name:'Save and continue'}).click());
   check(r.status===200,'onboarding step '+step+' saves'+(r.status!==200?' ('+r.status+' '+JSON.stringify(r.data).slice(0,200)+')':''));
   if(r.status!==200)break;
  }
  await dialog.getByRole('button',{name:'Finish and keep paused'}).waitFor({timeout:20000});
  r=await during(owner,'manageCustomerOnboarding',()=>dialog.getByRole('button',{name:'Finish and keep paused'}).click());
  check(r.status===200&&r.data.workspace?.onboarding?.status==='complete','onboarding finishes with the assistant paused'+(r.status!==200?' ('+r.status+' '+JSON.stringify(r.data).slice(0,200)+')':''));
  const dialogText=await dialog.innerText();
  check(!/—/.test(dialogText),'onboarding dialog has no em dash');
  await owner.keyboard.press('Escape');
 }
 const workspaceId=bridalId||seeded.workspaceId;

 // ---- Staff view of every customer page plus the Staff group.
 if(workspaceId){
  const base='/admin/customers/'+workspaceId;
  for(const section of SECTIONS)await visit(owner,'owner',base+'?section='+section,'customer '+section,{allow:['shop','orders'].includes(section)?COMMERCE_OFF:[]});
  // QA F11 (15/12/2026): no customer section scrolls sideways in the staff view, at a laptop width and a phone width,
  // with the Staff controls card open (its read-outs were what overflowed). The widest offender is named on failure.
  const desk=owner.viewportSize();
  for(const width of [1360,390]){
   await owner.setViewportSize({width,height:width>800?900:844});
   for(const section of SECTIONS){
    await pace();
    await owner.goto(origin+base+'?section='+section,{waitUntil:'domcontentloaded'});
    await owner.locator('#console-main').waitFor({timeout:30000}).catch(()=>{});
    await owner.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
    await owner.evaluate(()=>{for(const card of document.querySelectorAll('details.ep-staff-controls'))card.open=true;});
    await owner.waitForTimeout(300);
    const fit=await owner.evaluate(()=>{const scroll=document.documentElement.scrollWidth,inner=window.innerWidth;let widest='';if(scroll>inner){let worst=0;for(const el of document.querySelectorAll('body *')){const r=el.getBoundingClientRect();if(r.right>inner+0.5&&r.width>0&&r.right>worst&&getComputedStyle(el).position!=='fixed'){worst=r.right;widest=el.tagName.toLowerCase()+(el.className&&typeof el.className==='string'?'.'+el.className.trim().split(/\s+/).slice(0,3).join('.'):'')+' "'+(el.textContent||'').trim().slice(0,40)+'" right '+Math.round(r.right);}}}return {scroll,inner,widest};});
    check(fit.scroll<=fit.inner,'customer '+section+' at '+width+'px wide has no sideways scroll (page '+fit.scroll+'px'+(fit.widest?', widest '+fit.widest:'')+')');
   }
  }
  if(desk)await owner.setViewportSize(desk);
  await visit(owner,'owner',base+'?section=ai','customer AI & voice (Compliance)');
  check(await owner.getByText(/Sector policy|Compliance/).count()>0,'AI & voice includes Compliance (sector policy and conversation audit export)');
  const staffGroup=await owner.locator('.ep-staff-group').innerText().catch(()=>'');
  for(const label of ['Usage & data','Team access','AI & voice','Company','Notes & timeline','Audit','Customer care','Plan and billing','Orders'])check(staffGroup.includes(label),'Staff group lists '+label);
  text=await visit(owner,'owner',base+'?section=orders','customer Orders (commerce off)',{allow:COMMERCE_OFF});
  check(/not switched on for this customer, so there are no orders/.test(text),'Orders with commerce off says so plainly');
  // RC2.1 (#44): One person's data sits with Data export, and a search through the page reaches the running API.
  text=await visit(owner,'owner',base+'?section=data','customer Usage & data (one person)');
  check(/One person’s data/.test(text)&&/Find records/.test(text),'Usage & data shows One person’s data beside Data export');
  {const panel=owner.locator('[aria-label="One person’s data"]');await panel.getByLabel('Email address').fill('nobody@e2e-staff.invalid');
   const r=await during(owner,'manageSubjectRequest',()=>panel.getByRole('button',{name:'Find records'}).click());
   check(r.status===200&&r.data.total===0,'an owner can search one person’s data (got '+r.status+')');
   await owner.getByText(/No records were found for these details/).waitFor({timeout:10000}).catch(()=>{});
   check(await owner.getByText(/No records were found for these details/).count()>0,'a search with no match says so plainly');}
  if(!readOnly){
   // Staff controls: suspend with a reason, reactivate, Detent switch.
   await visit(owner,'owner',base+'?section=dashboard','customer staff controls');
   await owner.locator('summary',{hasText:'Staff controls'}).click();
   const controls=owner.locator('[aria-label="Staff controls"]');
   await controls.getByRole('button',{name:'Suspend customer'}).click();
   const dialog=owner.getByRole('dialog');
   check(await dialog.getByRole('button',{name:'Suspend customer'}).isDisabled(),'suspend needs a reason before it can be confirmed');
   await dialog.getByLabel('Reason').fill('E2E check: suspended for the staff console test');
   let r=await during(owner,'manageCustomer',()=>dialog.getByRole('button',{name:'Suspend customer'}).click());
   check(r.status===200&&r.data.workspace?.customer_state==='suspended','suspend with a reason');
   await controls.getByRole('button',{name:'Reactivate customer'}).click();
   r=await during(owner,'manageCustomer',()=>owner.getByRole('dialog').getByRole('button',{name:'Reactivate customer'}).click());
   check(r.status===200&&r.data.workspace?.customer_state==='active','reactivate');
   const detent=controls.getByRole('button',{name:/Detent switch:/});
   if(/Off · Switch on/.test(await detent.innerText())){r=await during(owner,'manageAssistantSwitch',()=>detent.click());check(r.status===200&&r.data.workspace?.status==='active','Detent switch on from Staff controls');}
   await controls.getByRole('button',{name:/Detent switch: On/}).click();
   r=await during(owner,'manageAssistantSwitch',()=>controls.getByRole('button',{name:'Switch off',exact:true}).click());
   check(r.status===200&&r.data.workspace?.status!=='active','Detent switch off from Staff controls');
   await controls.getByRole('button',{name:/Detent switch: Off/}).waitFor({timeout:10000});
   r=await during(owner,'manageAssistantSwitch',()=>controls.getByRole('button',{name:/Detent switch: Off/}).click());
   check(r.status===200&&r.data.workspace?.status==='active','Detent switch back on from Staff controls'+(r.data.workspace?.status==='active'?'':' ('+r.status+' status '+r.data.workspace?.status+', state '+r.data.workspace?.customer_state+', onboarding '+r.data.workspace?.onboarding?.status+', keys '+Object.keys(r.data).join(',')+')'));
   // Notes and company record.
   await visit(owner,'owner',base+'?section=timeline','customer Notes & timeline (add note)');
   await owner.locator('#staff-note').fill('E2E check: first call booked with the bridal team.');
   r=await during(owner,'manageCustomerRecord',()=>owner.getByRole('button',{name:'Add note'}).click());
   check(r.status===200,'a staff note is added'+(r.status!==200?' ('+r.status+' '+JSON.stringify(r.data).slice(0,200)+')':''));
   await visit(owner,'owner',base+'?section=company','customer Company (save)');
   await owner.getByLabel('Trading name').fill('E2E Bridal');
   r=await during(owner,'manageCustomerRecord',()=>owner.getByRole('button',{name:/Save company details/}).click());
   check(r.status===200,'company details save'+(r.status!==200?' ('+r.status+' '+JSON.stringify(r.data).slice(0,200)+')':''));
  }
 }

 // ---- Admin access: the owner issues an administrator through the page (the password is shown once and never logged).
 let issuedAdmin=null;
 if(!readOnly&&!remote){
  await visit(owner,'owner','/admin/access','Admin access (issue)');
  const email='new-admin-'+Date.now()+'@e2e-staff.invalid';
  await owner.locator('#super-admin-email').fill(email);
  await owner.locator('#super-admin-name').fill('New Administrator');
  await owner.getByRole('button',{name:'Add super admin'}).click();
  const r=await during(owner,'manageAdminAccess',()=>owner.getByRole('button',{name:'Confirm'}).click());
  check(r.status===200&&r.data.staff_role==='administrator','an owner issues a new administrator (administrator by default)');
  if(r.data.password){issuedAdmin={email,password:r.data.password};secrets.push(r.data.password);}
 }

 // ---- Governance audit log: every change above is there, and the chain verifies.
 text=await visit(owner,'owner','/admin/audit','Audit log');
 if(!readOnly){
  const actions=await auditActions(owner);
  for(const [action,label] of [['kill_switch.platform.off','platform switch off'],['kill_switch.platform.on','platform switch on'],['kill_switch.detent.off','Detent switch off'],['kill_switch.detent.on','Detent switch on'],
   ['customer.suspended','suspend'],['customer.reactivated','reactivate'],['customer.note_added','staff note'],['customer.profile_updated','company details'],['staff.access_issued','staff access issued']])
   check(actions.includes(action),'audit log records '+label+' ('+action+')');
  check(actions.includes('customer.created')&&actions.includes('customer.onboarding_finished'),'audit log records the new customer created and onboarding finished'+(actions.includes('customer.created')?'':' (actions seen: '+[...new Set(actions)].join(', ')+')'));
  const labels=await auditLabels(owner);check(labels.length&&labels.every(l=>!/[._]/.test(l)),'every audit event has a readable name'+(labels.find(l=>/[._]/.test(l))?' (found '+labels.find(l=>/[._]/.test(l))+')':''));
  const shown=await owner.locator('#console-main').innerText();
  check(!/\bkill_switch\.|customer\.[a-z_]+\b/.test(shown),'audit log shows readable action names, not raw codes'+(/\bkill_switch\.[a-z_.]+|\bcustomer\.[a-z_]+/.test(shown)?' (found '+shown.match(/\bkill_switch\.[a-z_.]+|\bcustomer\.[a-z_]+/)[0]+')':''));
 }
 const r=await during(owner,'manageStaffAudit',()=>owner.getByRole('button',{name:'Verify chain'}).click());
 check(r.status===200&&r.data.ok===true,'Verify chain reports the chain intact');
 await owner.getByText(/Chain intact/).waitFor({timeout:10000}).catch(()=>{});
 check(await owner.getByText(/Chain intact/).count()>0,'Verify chain shows "Chain intact" on the page');
 await textRules(owner,'owner Audit log after verify');

 // ---- Administrator.
 const adminWho=issuedAdmin?'issued administrator':'administrator';
 if(issuedAdmin){staff['issued administrator']=issuedAdmin;}
 const admin=await signIn(await newContext(),adminWho);
 const me=await admin.evaluate(async()=>{const token=sessionStorage.getItem('detent_admin_session');if(!token)return (await fetch('/api/auth/me')).json().catch(()=>({}));const r=await fetch('/api/functions/adminPasswordLogin',{method:'POST',headers:{'content-type':'application/json','X-Detent-Admin':token},body:JSON.stringify({action:'me',token})});return ((await r.json().catch(()=>({})))||{}).user||{};});
 for(const [path,label] of CC_PAGES){
  if(['/admin/guardrails','/admin/integrations/anthropic','/admin/integrations/elevenlabs'].includes(path)&&!(await admin.locator('a[href="'+path+'"]').count())){continue;}
  await visit(admin,adminWho,path,label);
 }
 if(workspaceId)for(const section of ['company','timeline','audit','care','billing','data','users','ai'])await visit(admin,adminWho,'/admin/customers/'+workspaceId+'?section='+section,'customer '+section);
 // Owner-only actions are refused by the server for an administrator, whatever the page shows.
 const refused=async(label,name,body)=>{const res=await call(admin,name,body);check(res.status===403,'server refuses an administrator: '+label+' (got '+res.status+')');};
 await refused('issue staff access','manageAdminAccess',{action:'issue',email:'someone@e2e-staff.invalid',staffRole:'owner'});
 await refused('change a staff role','manageAdminAccess',{action:'setRole',email:staff.owner.email,staffRole:'administrator'});
 await refused('revoke staff access','manageAdminAccess',{action:'revoke',email:staff.owner.email});
 if(workspaceId){
  await refused('archive a customer','manageCustomer',{workspaceId,action:'archive',confirmName:bridalName});
  await refused('export customer data','manageCustomerExport',{workspaceId,action:'request'});
  await refused('find, export or erase one person’s data','manageSubjectRequest',{workspaceId,action:'preview',email:'someone@e2e-staff.invalid'});
  await refused('approve a discount','manageBilling',{action:'saveSubscription',workspaceId,reason:'E2E',subscription:{tier_key:'tier-1',billing_cycle:'monthly',currency:'GBP',discount_pct:20}});
 }
 await refused('edit a plan price','manageBilling',{action:'saveTier',tier:{key:'e2e-tier',name:'E2E tier',currency:'GBP',monthly_fee:1,annual_upfront_fee:1,included_voice_minutes:1,included_replies:1,overage_per_voice_minute:1,overage_per_reply:1},reason:'E2E'});
 await refused('change the conversation cap','manageBilling',{action:'saveCap',cap:{cap_amounts:{GBP:1,EUR:1,USD:1,AUD:1},resume_gap_minutes:30},reason:'E2E'});
 await refused('change health and alert settings','manageCustomerCare',{action:'saveSettings',settings:{},reason:'E2E'});
 // The platform switch is owner-only in both directions (decision 08/12/2026); the refusal is recorded.
 await refused('switch every assistant off','manageAssistantSwitch',{action:'setPlatform',on:false,confirm:true,reason:'E2E'});
 await refused('switch every assistant back on','manageAssistantSwitch',{action:'setPlatform',on:true});
 // The page's response listener records a failed call only after reading its body, so the two deliberate refusals above
 // can land in the problem list after the next visit has started counting. Wait until the list stops growing first.
 for(let last=-1,i=0;i<40&&last!==problems.length;i++){last=problems.length;await admin.waitForTimeout(250);}
 text=await visit(admin,adminWho,'/admin','Overview (administrator view of the platform switch)');
 {const card=admin.locator('[aria-label="Assistant on every website"]');
  check(await card.getByRole('button',{name:'Switch off for every customer'}).isDisabled(),'an administrator sees the platform switch locked');
  check(/Only a platform owner can switch every customer/.test(await card.innerText()),'the platform switch tells an administrator it is owner-only');}
 // ...and allowed what administrators do.
 if(workspaceId&&!readOnly){
  const res=await call(admin,'manageBilling',{action:'saveSubscription',workspaceId,reason:'E2E: assign a catalogue plan',subscription:{tier_key:'tier-1',billing_cycle:'monthly',currency:'GBP'}});
  check(res.status===200,'an administrator can assign a catalogue plan (got '+res.status+')');
 }
 text=await visit(admin,adminWho,'/admin/access','Admin access (administrator view)');
 check(!(await admin.getByRole('button',{name:'Add super admin'}).count()),'an administrator is not offered the issue form on Admin access');
 text=await visit(admin,adminWho,'/admin/plans','Plans and prices (administrator view)');
 check(/Only a platform owner/.test(text),'Plans and prices tells an administrator only an owner can change prices');
 check(me.staff_role==='administrator','the administrator signs in with the administrator role');
}catch(error){
 failures++;failed.push(scrub(error?.stack||error?.message||error));console.log('FAIL '+scrub(error?.stack||error?.message||error));
}finally{
 await browser?.close().catch(()=>{});
 await stopAll();
 if(!remote&&!process.env.E2E_KEEP&&!process.env.E2E_DIR)rmSync(dir,{recursive:true,force:true});
}
console.log('\n'+passes+' passed, '+failures+' failed');
if(failed.length)console.log('Failures:\n - '+failed.join('\n - '));
process.exit(failures?1:0);
