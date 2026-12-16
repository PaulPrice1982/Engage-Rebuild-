// v0.7 customer portal and website widget end-to-end check, driven in Chrome through playwright-core.
//
//   Local (default): node --import tsx scripts/e2e-portal.mjs
//     Seeds a throwaway SQLite database with one Detent staff account, starts the API (the provider stub answers, never
//     a real model) and the Vite front end, and a plain test page on another origin. Staff run the onboarding wizard
//     and invite the owner; the owner sets a password from the invitation and does the rest.
//   Against a running system (for example production):
//     E2E_BASE_URL=https://engage.example E2E_OWNER_EMAIL=... E2E_OWNER_PASSWORD=... node --import tsx scripts/e2e-portal.mjs
//     Nothing is started or seeded. The owner signs in and checks every page. Steps that change the customer's live
//     set-up (uploads, logo, the assistant switch) run only with E2E_CHANGES=1. The widget is checked on a local test
//     page only when E2E_HOST_ORIGIN names an origin that the workspace allows (served by this script on E2E_HOST_PORT).
//
// Credentials only ever come from the environment (or, locally, are generated in memory) and are never printed.
// Environment (all optional locally): E2E_API_PORT (3122), E2E_WEB_PORT (5222), E2E_HOST_PORT (5322), E2E_DIR (scratch
// folder), E2E_SHOTS (screenshot folder, default <E2E_DIR>/shots), CHROME_PATH, E2E_KEEP=1 keeps the scratch folder.
// The exit code is the number of failed checks (capped at 100); a summary and every finding are printed at the end.
import {spawn} from 'node:child_process';
import {ALL_HOLDING_LINES} from '../server/shared/holding-lines.mjs';
// 15/12/2026: Chromium starts in UK English (--lang=en-GB, LANG=en_GB.UTF-8), so navigator.language, Intl defaults and
// native date fields read as they do for a UK owner, and screenshots match. A context's own locale still wins.
const UK_BROWSER={args:['--lang=en-GB'],env:{...process.env,LANG:'en_GB.UTF-8',LANGUAGE:'en_GB:en'}};
// RC2.1: any of the rotating holding lines (with a full stop or the on-screen ellipsis) means the reply is not in yet.
const HOLDING_ENDING=new RegExp('(?:'+ALL_HOLDING_LINES.map(line=>line.replace(/[.!]$/,'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')[.…]?\\s*$');
import {mkdtempSync,mkdirSync,rmSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createServer as httpServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const remote=process.env.E2E_BASE_URL?String(process.env.E2E_BASE_URL).replace(/\/+$/,''):'';
const changes=!remote||process.env.E2E_CHANGES==='1';
const apiPort=Number(process.env.E2E_API_PORT||3122),webPort=Number(process.env.E2E_WEB_PORT||5222),hostPort=Number(process.env.E2E_HOST_PORT||5322);
const dir=process.env.E2E_DIR||mkdtempSync(join(tmpdir(),'engage-portal-e2e-'));
const shots=process.env.E2E_SHOTS||join(dir,'shots');mkdirSync(shots,{recursive:true});
const base=remote||'http://localhost:'+webPort;
// The visitor's page is on a different origin from the portal (127.0.0.1 is not localhost to the browser).
const hostOrigin=process.env.E2E_HOST_ORIGIN||(remote?'':'http://127.0.0.1:'+hostPort);
const staff={email:process.env.E2E_STAFF_EMAIL||(remote?'':'staff@e2e.invalid'),password:process.env.E2E_STAFF_PASSWORD||(remote?'':randomBytes(18).toString('base64url'))};
const owner={email:process.env.E2E_OWNER_EMAIL||(remote?'':'owner@ivorylane.invalid'),password:process.env.E2E_OWNER_PASSWORD||(remote?'':randomBytes(18).toString('base64url'))};
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:base,TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',
 ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:''};
for(const key of ['E2E_STAFF_PASSWORD','E2E_OWNER_PASSWORD'])delete env[key];

const started=[];const findings=[];let failures=0,passes=0;
const check=(ok,label,detail='')=>{if(ok){passes++;console.log('ok   '+label);}else{failures++;findings.push(label+(detail?': '+detail:''));console.log('FAIL '+label+(detail?' ('+detail+')':''));}return ok;};
const note=text=>{findings.push('NOTE '+text);console.log('note '+text);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test,ms,label){const end=Date.now()+ms;let last;while(Date.now()<end){try{const v=await test();if(v)return v;}catch(error){last=error;}await wait(250);}throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));}
function run(args,{wait:waitFor=false,extra={}}={}){
 const child=spawn(process.execPath,args,{cwd:root,env:{...env,...extra},stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!waitFor){started.push(child);return {child,output:()=>out};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+out.slice(-1500)))));
}
async function stopAll(){for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}}

// What the customer sees: no em dashes, UK dates (DD/MM/YYYY), no US or ISO dates.
const EM_DASH=/—/;
const US_OR_ISO_DATE=/\b(?:\d{4}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}|\d{1,2}\/(?:1[3-9]|2\d|3[01])\/\d{4})\b/;
const AMERICAN=/\b(?:color|organization|organize|canceled|favorite|behavior|center|analyze|customize|authorize|license plate|catalog)\b/i;
function textChecks(label,text){
 const dash=text.match(new RegExp('.{0,40}'+EM_DASH.source+'.{0,40}'));check(!dash,label+': no em dash',dash?.[0]);
 const date=text.match(US_OR_ISO_DATE);check(!date,label+': dates are DD/MM/YYYY',date?.[0]);
 const us=text.match(AMERICAN);if(us)note(label+': possible US spelling "'+us[0]+'"');
}
async function noHorizontalScroll(page,label){
 const sizes=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:window.innerWidth,wide:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.right>window.innerWidth+1&&getComputedStyle(e).position!=='fixed';}).slice(0,3).map(e=>e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(e.getAttribute('aria-label')?'['+e.getAttribute('aria-label')+']':'')+'.'+String(e.className||'').split(' ').slice(0,2).join('.'))}));
 return check(sizes.scroll<=sizes.width+1,label+': no horizontal scroll at '+sizes.width+'px',sizes.scroll+'px wide; '+sizes.wide.join(', '));
}
function watchConsole(page,label){
 const errors=[];
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,300));});
 page.on('pageerror',e=>errors.push('page error: '+e.message.slice(0,300)));
 page.on('response',r=>{if(r.status()>=500)errors.push(r.status()+' '+r.url().replace(/[?#].*/,''));});
 return {take:()=>errors.splice(0),label};
}
const safeName=s=>s.replace(/[^a-z0-9]+/gi,'-').toLowerCase();
// Text the customer can read: drop <select> lists (time zone names such as America/North_Dakota/Center are data) and
// code blocks (the installation code's CSS says center).
const readable=locator=>locator.evaluate(el=>{const copy=el.cloneNode(true);copy.querySelectorAll('select,script,style,datalist,pre,code').forEach(n=>n.remove());document.body.appendChild(copy);copy.style.cssText='position:absolute;left:-99999px;top:0;width:1200px';const text=copy.innerText;copy.remove();return text;});
const shot=(page,name)=>page.screenshot({path:join(shots,safeName(name)+'.png'),fullPage:true}).catch(()=>{});

// The customer menu, in portal order, and what each page must show once loaded.
const PAGES=[
 ['dashboard','Dashboard',/Assistant on website/],
 ['instant','Instant replies',/instant repl/i],
 ['flows','Conversation Web',/Conversation Web|journey/i],
 ['knowledge','Knowledge',/knowledge/i],
 ['live','Live conversations',/conversation/i],
 ['bd','Enquiry setup',/Upload and go|enquir/i],
 ['proactive','Proactive messages',/message/i],
 ['leads','Leads',/lead/i],
 ['calendar','Calendar',/hours|appointment|calendar/i],
 ['team','Team calendars',/team|calendar/i],
 ['content','Content',/brochure|guide|content/i],
 ['preferences','Voice & region',/voice|region|time zone|timezone/i],
 ['agent','Assistant',/Logo|Assistant name/i],
 ['people','Users',/Change history/],// build5 users: the customer admins' own Users page
 ['connections','Connections',/connect/i],
 ['actions','Detent Actions',/action/i],
 ['shop','Shop and payments',/store|shop|payment/i],
 ['charges','Charges',/plan|allowance|charge/i],
 ['conversations','Conversations',/conversation/i],
 ['preview','Try assistant',/assistant/i],
 ['embed','Add to website',/Assistant on website/],
 ['support','Support',/support|request/i],
];
// v0.7 day-one gating (RC2 F2): these four pages are plan features, off for every customer until Detent staff switch one
// on. Off: no menu item, and the address shows the not-in-plan page. c.entitled holds what staff have switched on.
const PLAN_PAGES={live:'live_handover_v1',proactive:'proactive_v1',actions:'detent_actions_v1',shop:'commerce_v1'};
const pageFor=(c,item)=>PLAN_PAGES[item[0]]&&!(c.entitled||[]).includes(PLAN_PAGES[item[0]])?[item[0],item[1],/not part of your plan/]:item;
async function settle(page){
 await page.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
 await until(async()=>!(await page.locator('[data-section] [role=status]:has-text("Loading"), [data-section] :text-matches("^Loading[^.]*…$")').count()),15000,'loading to finish').catch(()=>{});
}
async function checkPage(page,watch,[id,title,expect],width,{allowAlert=null}={}){
 const label=title+(width?' @'+width+'px':'');
 await page.goto(base+'/portal?section='+id,{waitUntil:'domcontentloaded'});
 const panel=page.locator('[data-section="'+id+'"]');
 const shown=await panel.waitFor({timeout:20000}).then(()=>true,()=>false);
 if(!check(shown,label+': page opens')){await shot(page,'page-'+id+(width?'-'+width:''));return;}
 await settle(page);
 const text=await panel.innerText();
 check(text.trim().length>=40&&expect.test(text),label+': panel is not blank',text.trim().slice(0,120).replace(/\s+/g,' '));
 const stuck=await panel.locator(':text-matches("^(Loading|Opening)[^.]{0,60}…$")').allInnerTexts();
 check(!stuck.length,label+': nothing left loading',stuck.join(' | '));
 const alerts=(await panel.locator('[role=alert]').allInnerTexts()).filter(t=>t.trim()&&!(allowAlert&&allowAlert.test(t)));
 check(!alerts.length,label+': no error message',alerts.join(' | ').slice(0,300));
 textChecks(label,await readable(page.locator('body')));
 if(width)await noHorizontalScroll(page,label);
 const errors=watch.take();check(!errors.length,label+': no console errors',errors.slice(0,3).join(' | '));
 await shot(page,'page-'+id+(width?'-'+width:''));
}

async function signIn(page,who){
 await page.goto(base+'/login',{waitUntil:'domcontentloaded'});
 await page.fill('#email',who.email);await page.fill('#password',who.password);await page.click('button[type=submit]');
 await page.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:30000,waitUntil:'commit'}).catch(async()=>{await shot(page,'sign-in-failed');throw new Error('Sign in failed for the '+(who===staff?'staff':'owner')+' account: '+(await page.locator('[role=alert], .text-destructive').allInnerTexts()).join(' '));});
}

export async function main(){
 const {chromium}=await import('playwright-core');
 let hostServer=null,hostHtml='<!doctype html><title>Ivory Lane Bridal test page</title><h1>Test page</h1>';
 if(!remote){
  await run(['--import','tsx','scripts/bootstrap.ts'],{wait:true,extra:{BOOTSTRAP_ADMIN_EMAIL:staff.email,BOOTSTRAP_ADMIN_PASSWORD:staff.password}});
  const api=run(['--import','tsx','server/index.ts']);
  await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,90000,'the API ('+api.output().slice(-500)+')');
  const {createServer}=await import('vite');const react=(await import('@vitejs/plugin-react')).default;
  const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
  await vite.listen();started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 }
 if(hostOrigin){
  hostServer=httpServer((_req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(hostHtml);});
  await new Promise((r,f)=>{hostServer.once('error',f);hostServer.listen(hostPort,'0.0.0.0',r);});
  started.push({exitCode:null,kill:()=>hostServer.close(),on:(_e,done)=>hostServer.close(()=>done())});
 }
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox',...UK_BROWSER.args],env:UK_BROWSER.env});
 try{
  const ctx={browser,owner,staff,base,remote,changes,hostOrigin,dir,shots,setHostHtml:html=>{hostHtml=html;}};
  // The browser itself (a context with no locale of its own) reads as UK English, as a UK owner's would.
  {const probe=await browser.newContext();const page=await probe.newPage();const lang=await page.evaluate(()=>[navigator.language,new Intl.DateTimeFormat().format(new Date(Date.UTC(2026,11,17)))]).catch(()=>[]);await probe.close();
   check(lang[0]==='en-GB'&&lang[1]==='17/12/2026','Chromium starts in UK English (navigator.language en-GB, dates 17/12/2026)',JSON.stringify(lang));}
  for(const phase of PHASES){
   if(phase.when&&!phase.when(ctx)){console.log('skip '+phase.name);continue;}
   console.log('\n== '+phase.name);
   try{await phase.run(ctx);}catch(error){check(false,phase.name+' completed',String(error?.message||error).slice(0,600));}
  }
 }finally{await browser.close();}
}

async function ownerPage(c,width,{isMobile=false,hasTouch=false,height=900}={}){
 const context=await c.browser.newContext({viewport:{width,height},isMobile,hasTouch,...(c.ownerState?{storageState:c.ownerState}:{})});const page=await context.newPage();
 if(!c.ownerState){await signIn(page,c.owner);c.ownerState=await context.storageState();}
 return {context,page};
}
// Calls a console function as the signed-in owner (the session cookie, never a token in the script).
const api=(page,name,body)=>page.evaluate(async([name,body])=>{const r=await fetch('/api/functions/'+name,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return r.json();},[name,body]);
async function workspaceOf(page){const data=await api(page,'getWorkspaceData',{action:'workspaces'});const ws=data?.workspaces?.[0]?.workspace;if(!ws)throw new Error('The owner has no workspace.');return ws;}
const BRIDAL_FAQ=['Ivory Lane Bridal: frequently asked questions','','Bridal appointments last 90 minutes and cost £25.00, which is taken off the price of your dress when you order.','We are open Tuesday to Saturday, 10:00 to 17:30, and closed on Sundays and Mondays.','Please order your dress at least 6 months before your wedding. Most gowns take 16 to 20 weeks to arrive.','Our gowns start at £950.00 and most brides spend between £1,200.00 and £2,000.00.','Alterations are done in house and usually start at £150.00.','Free parking is available behind the shop on Mill Lane.',''].join('\n');
async function bridalWorkbook(){
 const {xlsx}=await import('../tests/server/helpers/zip-fixture.ts');
 const turns=(id,pairs)=>pairs.flatMap(([bride,consultant],i)=>[[id,String(i*2+1),'Bride',bride],[id,String(i*2+2),'Bridal Consultant',consultant]]);
 const booking=day=>[['Hi, I am getting married next June and would love to book a bridal appointment.','Congratulations! Our bridal appointments last 90 minutes. Which day suits you?'],['Could I come on a '+day+' morning?','Yes, '+day+' mornings are popular. Would 10:00 or 11:30 work?'],['10:00 please. Can I bring my mum and sister?','Of course, up to three guests are welcome. May I take your name and email to confirm?']];
 const budget=[['How much are your wedding dresses?','Our gowns start at £950.00 and most brides spend between £1,200.00 and £2,000.00. Do you have a budget in mind?'],['Around £1,500.00.','That gives you a lovely choice. Would you like to book an appointment to try some on?']];
 return xlsx([{name:'Scenario index',rows:[['ID','Scenario group','Scenario'],['BR001','Booking an appointment','Saturday'],['BR002','Booking an appointment','Thursday'],['BR003','Prices and budget','Budget']]},
  {name:'Conversation scripts',rows:[['ID','Turn','Character','Dialogue'],...turns('BR001',booking('Saturday')),...turns('BR002',booking('Thursday')),...turns('BR003',budget)]}]);
}
async function testPng(){
 const {deflateSync,crc32}=await import('node:zlib');
 const chunk=(type,data)=>{const t=Buffer.from(type);const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([t,data]))>>>0);return Buffer.concat([len,t,data,crc]);};
 const head=Buffer.alloc(13);head.writeUInt32BE(64,0);head.writeUInt32BE(64,4);head[8]=8;head[9]=2;
 const raw=Buffer.concat(Array.from({length:64},()=>Buffer.concat([Buffer.from([0]),Buffer.alloc(64*3,Buffer.from([200,160,120]))])));
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',head),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------------------------------------------
const PHASES=[
 {name:'Staff onboarding wizard and owner invitation',when:c=>!c.remote||(c.staff.email&&c.staff.password&&process.env.E2E_ONBOARD==='1'),run:async c=>{
  const context=await c.browser.newContext({viewport:{width:1360,height:900}});const page=await context.newPage();
  await signIn(page,c.staff);
  await page.goto(base+'/admin/customers');await page.getByRole('button',{name:'New customer'}).click();
  const d=page.locator('[role=dialog]');
  await d.getByLabel('Business name').fill('Ivory Lane Bridal');
  await d.getByLabel('Customer admin email').fill(c.owner.email);
  await d.getByLabel('Main website').fill(c.hostOrigin||'https://ivorylane.example');
  await d.locator('select').first().selectOption({label:'Retail and e-commerce'});
  for(let step=2;step<=8;step++){
   await d.getByRole('button',{name:'Save and continue'}).click();
   await until(async()=>(await d.locator('nav[aria-label="Onboarding steps"] button').nth(step-2).innerText()).includes('✓'),20000,'step '+(step-1)+' saved');
   const alerts=await d.locator('[role=alert]').allInnerTexts();if(alerts.length)throw new Error('Onboarding step '+(step-1)+': '+alerts.join(' '));
  }
  check(true,'staff saved every onboarding step');
  textChecks('Onboarding review',await d.innerText());
  await d.getByRole('button',{name:'Finish and keep paused'}).click();
  await d.getByText('Onboarding complete. The assistant is paused.').waitFor({timeout:20000}).then(()=>check(true,'onboarding finishes with the assistant paused'),async()=>check(false,'onboarding finishes with the assistant paused',(await d.locator('[role=alert]').allInnerTexts()).join(' ')));
  await shot(page,'staff-onboarding-finished');
  await d.getByRole('button',{name:'Send owner invitation'}).click();
  await d.getByText(/Invitation sent/).waitFor({timeout:15000});check(true,'owner invitation sent');
  await context.close();
  // The invitation (local outbox) holds the set-password link. It is used here and never printed.
  const outbox=join(dir,'local','outbox');
  const mail=readdirSync(outbox).map(n=>JSON.parse(readFileSync(join(outbox,n),'utf8'))).find(m=>m.to===c.owner.email&&/invitation/i.test(m.subject));
  const link=String(mail?.body||'').match(/https?:\/\/\S+/)?.[0];
  if(!check(!!link,'the invitation holds a set-password link'))return;
  const ownerContext=await c.browser.newContext({viewport:{width:1360,height:900}});const ownerPage=await ownerContext.newPage();
  await ownerPage.goto(link);await ownerPage.fill('#password',c.owner.password);await ownerPage.fill('#confirm',c.owner.password);await ownerPage.click('button[type=submit]');
  await ownerPage.waitForURL(u=>u.pathname.startsWith('/login'),{timeout:20000}).then(()=>check(true,'owner set a password from the invitation'),()=>check(false,'owner set a password from the invitation'));
  await ownerContext.close();
 }},
 {name:'Owner signs in and every customer page loads (desktop)',run:async c=>{
  const {context,page}=await ownerPage(c,1360);
  const watch=watchConsole(page,'portal');
  await page.goto(base+'/portal');await page.locator('[data-section]').waitFor({timeout:30000});
  check(true,'owner reaches the portal');
  c.workspace=await workspaceOf(page);
  const settings=page.locator('button.ep-settings-toggle');if(await settings.getAttribute('aria-expanded')!=='true')await settings.click();
  const menu=page.locator('nav[aria-label="Workspace sections"]');
  // Changed by design (RC2 F2; the old check was wrong once day-one gating landed): every page that is not a plan feature
  // is in the menu, and the four plan features are absent until Detent staff switch them on.
  const missing=[],extra=[];for(const [id,title] of PAGES){const there=await menu.locator('a[aria-label="'+title+'"]').count();if(PLAN_PAGES[id]){if(there)extra.push(title);}else if(!there)missing.push(title);}
  check(!missing.length,'every customer page that is not a plan feature is in the menu',missing.join(', '));
  check(!extra.length,'Live conversations, Proactive messages, Detent Actions and Shop and payments are not in the menu by default',extra.join(', '));
  watch.take();
  for(const item of PAGES)await checkPage(page,watch,pageFor(c,item),0,{allowAlert:item[0]==='preview'?/switched off/:null});
  await context.close();
 }},
 {name:'Detent staff switch plan features on; they appear for the customer only then',when:c=>!c.remote,run:async c=>{
  const context=await c.browser.newContext({viewport:{width:1360,height:900}});const page=await context.newPage();
  await signIn(page,c.staff);
  const want=['conversation_web_v1','live_handover_v1','proactive_v1','detent_actions_v1'];
  const saved=await api(page,'manageStaffControls',{action:'save',workspaceId:c.workspace.id,values:{capabilities:want}});
  check(Array.isArray(saved?.features)&&want.slice(1).every(key=>saved.features.some(f=>f.key===key&&f.enabled)),'staff switched on Live conversations, Proactive messages and Detent Actions',JSON.stringify(saved).slice(0,200));
  await context.close();
  c.entitled=want.slice(1);
  const owner=await ownerPage(c,1360);const watch=watchConsole(owner.page,'plan');
  await owner.page.goto(base+'/portal');await owner.page.locator('[data-section]').waitFor({timeout:30000});
  const settings=owner.page.locator('button.ep-settings-toggle');if(await settings.getAttribute('aria-expanded')!=='true')await settings.click();
  const menu=owner.page.locator('nav[aria-label="Workspace sections"]');
  for(const title of ['Live conversations','Proactive messages','Detent Actions'])check(await menu.locator('a[aria-label="'+title+'"]').count()===1,title+' is in the menu once switched on');
  check(await menu.locator('a[aria-label="Shop and payments"]').count()===0,'Shop and payments stays hidden (not allowed in this environment)');
  watch.take();
  for(const id of ['live','proactive','actions'])await checkPage(owner.page,watch,pageFor(c,PAGES.find(p=>p[0]===id)),0);
  await owner.context.close();
 }},
 {name:'Knowledge upload: what the screen says against what the server has finished',when:c=>c.changes,run:async c=>{
  const {context,page}=await ownerPage(c,1360);
  const faq=join(dir,'ivory-lane-faq.txt'),gowns=join(dir,'ivory-lane-gowns.csv');
  writeFileSync(faq,BRIDAL_FAQ);writeFileSync(gowns,['Gown,Designer,Price,Sizes',...Array.from({length:400},(_,i)=>'Gown '+(i+1)+',Designer '+(i%7+1)+',£'+(900+i*10)+'.00,UK 6 to 22')].join('\n')+'\n');
  for(const file of [faq,gowns]){
   const name=file.split('/').pop();
   await page.goto(base+'/portal?section=knowledge');await settle(page);
   await page.getByRole('button',{name:'Add knowledge'}).first().click();
   const dialog=page.locator('[role=dialog]');await dialog.getByRole('tab',{name:'Upload file'}).click();
   await dialog.locator('#source-file').setInputFiles(file);
   const t0=Date.now();await dialog.getByRole('button',{name:'Import for review'}).click();
   const timeline=[];let last='',early='';
   for(let i=0;i<120;i++){
    const ui=(await page.locator('[data-section]').innerText().catch(()=>'')).replace(/\s+/g,' ');
    const jobs=await api(page,'manageJobs',{action:'list',workspaceId:c.workspace.id,type:'knowledge_upload',limit:5}).then(r=>r.jobs||[]).catch(()=>[]);
    const job=jobs.find(j=>JSON.stringify(j).includes(name));
    // What the screen says about this file only: from its name up to the next file name.
    const row=ui.split(name).slice(1).map(part=>part.split(/\S+\.(?:txt|csv|pdf|docx|xlsx|md)\b/)[0].slice(0,120)).map(part=>name+part).join(' / ').slice(0,240);
    const toast=(await page.locator('li[role=status], [data-state=open][role=status]').allInnerTexts().catch(()=>[])).join(' ').replace(/\s+/g,' ').slice(0,160);
    const state='ui: '+row+(toast?' | toast: '+toast:'')+' | server: '+(job?job.status+' '+(job.progress?.percent??'')+'%':'no job (read straight away)');
    if(state!==last){timeline.push((Date.now()-t0)+'ms '+state);last=state;}
    const claimsDone=/\bAdded\b|100%|Awaiting approval|passages?/.test(row);
    if(job&&claimsDone&&!['completed','succeeded','done'].includes(String(job.status))&&!early)early=(Date.now()-t0)+'ms: screen "'+row.slice(0,100)+'" while the server job is '+job.status;
    if(/Awaiting approval|\bApproved\b|Could not be added/.test(row)&&(!job||['completed','succeeded','done','failed'].includes(String(job.status))))break;
    await wait(250);
   }
   note('Knowledge upload '+name+' timeline: '+timeline.join(' -> '));
   check(!early,'Knowledge upload '+name+': the screen does not say it is ready before the server has finished',early);
   await shot(page,'knowledge-after-'+name);
  }
  textChecks('Knowledge after upload',await readable(page.locator('body')));
  await context.close();
 }},
 // First-look review (08/12/2026): Conversation Web is one page. Suggested flows comes first, knowledge is approved on
 // the Knowledge page (the setup no longer repeats it), and the upload steps, the add form and the editor open inside the
 // page. Changed because the screens under test changed at the customer's request; the checks of the upload, the
 // journeys and Go live are the same as before.
 {name:'Conversation Web: Suggested flows first, upload a bridal journeys spreadsheet, go live',when:c=>c.changes,run:async c=>{
  const {context,page}=await ownerPage(c,1360);const watch=watchConsole(page,'flows');
  const book=join(dir,'ivory-lane-journeys.xlsx');writeFileSync(book,await bridalWorkbook());
  // Knowledge uploaded in the Knowledge phase is approved through the Knowledge page's own action (the API needs a page
  // on the portal's origin, so the portal is opened first).
  await page.goto(base+'/portal?section=knowledge');await settle(page);
  const sources=(await api(page,'getWorkspaceData',{workspaceId:c.workspace.id,action:'sources'}))?.items||[];
  const ready=sources.filter(s=>!s.archived&&s.status==='ready'&&!s.approved).map(s=>s.id);
  if(ready.length)await api(page,'manageKnowledgeSource',{action:'approveMany',workspaceId:c.workspace.id,sourceIds:ready});
  await page.goto(base+'/portal?section=flows');await settle(page);
  const section=page.locator('[data-section="flows"]'),toolbar=section.locator('section[aria-label="Conversation Web list"] .ep-toolbar').first();
  await toolbar.waitFor({timeout:30000});
  check(/^Suggested flows$/.test((await toolbar.locator('button').first().innerText()).trim()),'Conversation Web: Suggested flows is the first button of the header actions row');
  const drawer=page.getByRole('dialog',{name:'Suggested flows'});
  check(await drawer.isVisible().catch(()=>false),'Conversation Web: with no conversations yet, Suggested flows is the first thing offered (the panel is open)');
  const quick=await section.locator('section[aria-label="Quick actions"] button strong').allInnerTexts();
  // Changed 16/12/2026 (build 6.1, Paul: remove duplicated features): Quick actions no longer repeat the header buttons.
  check(!quick.includes('Suggested flows')&&!quick.includes('Add a conversation')&&quick.includes('Upload example conversations')&&!quick.some(t=>/knowledge and conversations/i.test(t)),'Conversation Web: Quick actions do not repeat the header buttons and hold no knowledge setup',quick.join(' | '));
  await shot(page,'conversation-web-list');
  if(await drawer.isVisible().catch(()=>false))await drawer.getByRole('button',{name:'Close Suggested flows'}).click();
  await section.getByRole('button',{name:/Upload example conversations/}).click();
  const setup=page.locator('section[aria-label="Upload and go"]').first();
  await setup.waitFor({timeout:20000});await until(async()=>/approved source/.test(await setup.innerText()),20000,'the upload steps to load');
  const steps=await setup.innerText();
  check(!/Your knowledge|Add knowledge|Approve \d+ ready source/.test(steps)&&/Knowledge page/.test(steps),'Upload example conversations: no knowledge steps, a link to the Knowledge page instead',steps.slice(0,200));
  check(/[1-9]\d* approved source/.test(steps),'Upload and go: knowledge is approved');
  await setup.locator('input[type=file]').setInputFiles(book);
  await until(async()=>/journeys? with \d+ steps? added|could not|failed/i.test(await setup.innerText()),120000,'journeys to be built');
  const built=(await setup.innerText()).replace(/\s+/g,' ');
  check(/\d+ journeys? with \d+ steps? added/.test(built),'Upload and go: the spreadsheet becomes journeys',built.match(/\d+ conversations? read[^.]*\./)?.[0]||built.slice(-200));
  textChecks('Upload and go',built);
  await setup.getByRole('button',{name:'Go live'}).click();
  await until(async()=>/Published|is live/.test(await setup.innerText()),30000,'publish');
  const after=(await setup.innerText()).replace(/\s+/g,' ');
  const on=c.workspace.status==='active'&&c.workspace.assistant_on_website!==false;
  check(on?/is live/.test(after):/switched off on your website/.test(after)&&!/Your assistant is live/.test(after),'Go live describes the website state honestly ('+(on?'on':'off')+')',after.slice(-220));
  const errors=watch.take();check(!errors.length,'Conversation Web: no console errors',errors.slice(0,3).join(' | '));
  await shot(page,'conversation-web-live');
  await context.close();
 }},
 // The customer asked for proof that creating in Conversation Web works (review 08/12/2026), by hand and from a
 // conversation-derived suggestion. Each is checked on screen and against the draft the server holds.
 {name:'Conversation Web: create a conversation by hand and start a draft from a suggested flow',when:c=>c.changes,run:async c=>{
  const {context,page}=await ownerPage(c,1360);const watch=watchConsole(page,'flows-create');
  const web=body=>api(page,'manageConversationWeb',{workspaceId:c.workspace.id,...body});
  await page.goto(base+'/portal?section=flows');await settle(page);
  const section=page.locator('[data-section="flows"]'),toolbar=section.locator('section[aria-label="Conversation Web list"] .ep-toolbar').first();
  await toolbar.waitFor({timeout:30000});
  // 1. By hand: the inline form (a browser prompt() is blocked in embedded and preview browsers).
  await toolbar.getByRole('button',{name:'Add a conversation'}).click();
  const form=section.getByRole('form',{name:'Add a conversation'});
  check(await form.waitFor({timeout:10000}).then(()=>true,()=>false),'Add a conversation opens a form inside the page');
  await form.getByRole('button',{name:'Create conversation'}).click();
  check(/Type a name/.test(await form.innerText()),'Add a conversation: an empty name is explained, nothing is saved');
  await form.getByLabel('What kind of enquiry is this?').fill('Veils and accessories');
  await form.getByLabel(/What might a visitor say/).fill('Do you sell veils and hair pieces?');
  await shot(page,'conversation-web-add-form');
  // Someone else saves the draft while the form is open: the new conversation must still be saved, on top of theirs.
  const before=await web({action:'get'});
  const other=await web({action:'save',graph:before.graph||{routes:[],nodes:[],edges:[]},expectedRevision:before.revision});
  check(other?.saved===true,'a second editor saved the draft meanwhile (revision '+before.revision+' to '+(before.revision+1)+')');
  await form.getByRole('button',{name:'Create conversation'}).click();
  const editor=section.getByRole('region',{name:'Conversation Web editor'});
  const opened=await until(async()=>/Editing: Veils and accessories/.test(await editor.innerText().catch(()=>'')),20000,'the new conversation in the editor').then(()=>true,()=>false);
  const created=await web({action:'get'});
  const route=(created.graph?.routes||[]).find(r=>r.label==='Veils and accessories');
  const step=(created.graph?.nodes||[]).find(n=>n.id===route?.entry);
  check(opened,'Add a conversation: the saved conversation opens in the editor inside the page',(await section.locator('[role=alert]').allInnerTexts()).join(' | '));
  check(!!route&&created.revision===before.revision+2&&step?.phrases?.[0]==='Do you sell veils and hair pieces?','Add a conversation: the server draft holds the new route and its first phrase, saved after the other editor\'s change','revision '+created.revision+', route '+JSON.stringify(route||null));
  check(await section.locator('li.ep-row').filter({hasText:'Veils and accessories'}).filter({hasText:'Not published'}).count()===1,'Add a conversation: the list shows it as Not published');
  // The editor saves too: rename the first step and press Save draft.
  // Changed 16/12/2026 (build 6.1): the editor opens on the simple view (trigger, preferred response, follow-on steps).
  await editor.getByRole('textbox',{name:'Preferred response'}).fill('We have veils, headpieces and accessories to try with your dress.');
  await editor.getByRole('button',{name:'Save draft'}).click();
  const renamed=await until(async()=>{const now=await web({action:'get'});return now.revision===created.revision+1&&now.graph.nodes.find(n=>n.id===route?.entry)?.variants?.[0]?.text==='We have veils, headpieces and accessories to try with your dress.'?now:null;},20000,'the edited step to be saved').then(()=>true,()=>false);
  check(renamed,'the editor saves a change to the new conversation (Save draft)');
  await shot(page,'conversation-web-created-draft');
  await editor.getByRole('button',{name:'Close editor'}).click();
  await toolbar.getByRole('button',{name:'Add a conversation'}).click();
  await form.getByLabel('What kind of enquiry is this?').fill('veils and accessories');await form.getByRole('button',{name:'Create conversation'}).click();
  check(/already have a conversation called/.test(await form.innerText()),'Add a conversation: a duplicate name is refused with a reason');
  await form.getByRole('button',{name:'Cancel'}).click();

  // 2. From a suggestion. Suggested flows come from the analysis of visitors' and uploaded conversations.
  const drawer=page.getByRole('dialog',{name:'Suggested flows'});
  const analyse=async()=>{
   const started=Date.now();
   await drawer.getByRole('button',{name:'Analyse conversations'}).click();
   await until(async()=>{const list=await web({action:'flow_proposals',status:'all'});return list?.lastRun?.finished_at&&Date.parse(list.lastRun.finished_at)>=started-1000&&!list.job?list:null;},90000,'the analysis to finish');
   await drawer.getByRole('button',{name:/Analys/}).waitFor({timeout:5000}).catch(()=>{});
   await wait(3500);
   return web({action:'flow_proposals',status:'all'});
  };
  await toolbar.getByRole('button',{name:'Suggested flows'}).click();await drawer.waitFor({timeout:10000}).catch(async error=>{await shot(page,'conversation-web-no-drawer');throw error;});
  const fromBridal=await analyse();
  note('Suggested flows from the bridal spreadsheet alone: '+(fromBridal.items||[]).length+' (its questions are already steps in the journeys it became, and a question the Conversation Web covers is not suggested again)');
  // More example conversations, uploaded but not yet turned into journeys: two customers asking about alterations.
  const chats=['Customer: Do you do alterations on wedding dresses?','Consultant: Yes, our seamstress does alterations in house.','Customer: How long do alterations take?','Consultant: Usually three fittings over six weeks.','Customer: Can I book a fitting for my alterations?','Consultant: Of course. Which day suits you?'];
  const imported=await api(page,'importConversationTranscript',{workspaceId:c.workspace.id,action:'import',fileName:'alterations-chats.txt',contentBase64:Buffer.from([...chats,'---',...chats,'Customer: Lovely, thank you.'].join('\n')).toString('base64')});
  check(!!imported?.import?.id,'two alteration conversations are uploaded for review',JSON.stringify(imported).slice(0,200));
  const fromChats=await analyse();
  const proposal=(fromChats.items||[]).find(item=>/alterations/i.test(item.title)&&item.status==='ready');
  check(!!proposal,'Suggested flows: the uploaded conversations give a suggested flow',(fromChats.items||[]).map(i=>i.title+' '+i.status).join(' | ')||'none');
  const card=drawer.locator('li.ep-suggestion').filter({hasText:/alterations/i}).first();
  await card.waitFor({timeout:15000}).catch(()=>{});
  await shot(page,'conversation-web-suggestion-drawer');
  if(proposal){
   // Since gaps v0.15 a flow proposal carries recommended_fix 'flow', so its button reads Create conversation flow (same openFlow).
   await card.getByRole('button',{name:'Create conversation flow'}).click();
   const fromSuggestion=await until(async()=>/Showing 1 suggested flow/.test(await editor.innerText().catch(()=>'')),20000,'the suggestion in the editor').then(()=>true,()=>false);
   check(fromSuggestion&&/Editing: /.test(await editor.innerText()),'Create conversation flow starts a draft from the suggestion, in the editor inside the page');
   await shot(page,'conversation-web-draft-from-suggestion');
   const was=await web({action:'get'});
   await editor.getByRole('button',{name:'Save draft'}).click();
   const saved=await until(async()=>{const now=await web({action:'get'});return now.revision===was.revision+1?now:null;},20000,'the suggested flow to be saved').catch(()=>null);
   const entry=proposal.graph_patch?.entry;
   check(!!saved&&(saved.graph.routes||[]).some(r=>r.entry===entry)&&(saved.graph.routes||[]).some(r=>r.label==='Veils and accessories'),'Save draft keeps the suggested flow in the server draft, next to the conversation added by hand');
   const after=await web({action:'flow_proposals',status:'all'});
   check((after.items||[]).find(i=>i.id===proposal.id)?.status==='drafted','the suggestion is marked In your draft');
   await until(async()=>!/Showing 1 suggested flow/.test(await editor.innerText().catch(()=>'')),10000,'the editor to show the saved draft').catch(()=>{});
   await shot(page,'conversation-web-suggestion-saved');
  }
  textChecks('Conversation Web create',await readable(page.locator('body')));
  // The one 409 is the conflict this phase causes on purpose (a second editor saved first); the page recovers from it.
  const all=watch.take(),conflicts=all.filter(e=>/status of 409/.test(e)),errors=all.filter(e=>!/status of 409/.test(e));
  check(conflicts.length<=1,'Conversation Web create: only the deliberate revision conflict is refused',conflicts.join(' | '));
  check(!errors.length,'Conversation Web create: no console errors',errors.slice(0,3).join(' | '));
  await context.close();
 }},
 {name:'Assistant settings: upload a logo',when:c=>c.changes,run:async c=>{
  const {context,page}=await ownerPage(c,1360);
  const logo=join(dir,'ivory-lane-logo.png');writeFileSync(logo,await testPng());
  await page.goto(base+'/portal?section=agent');await settle(page);
  const panel=page.locator('[data-section="agent"]');
  await panel.locator('input[type=file][accept*="image/png"]').setInputFiles(logo);
  await panel.getByText('Preview only. Select Save assistant').waitFor({timeout:10000});
  await panel.getByRole('button',{name:'Save assistant'}).click();
  const img=panel.locator('[aria-label="Logo"] img');
  await until(async()=>/\/api\/logo\//.test(String(await img.getAttribute('src').catch(()=>''))),20000,'the saved logo');
  const response=await page.request.get(new URL(String(await img.getAttribute('src')),base).href);
  check(response.status()===200&&/^image\//.test(response.headers()['content-type']||''),'the uploaded logo is saved and served',response.status()+' '+response.headers()['content-type']);
  await shot(page,'assistant-logo');
  await context.close();
 }},
 {name:'Detent switches the assistant on (staff)',when:c=>!c.remote||(c.staff.email&&c.staff.password&&process.env.E2E_ONBOARD==='1'),run:async c=>{
  const context=await c.browser.newContext({viewport:{width:1360,height:900}});const page=await context.newPage();
  await signIn(page,c.staff);await page.goto(base+'/admin/customers');
  const row=page.locator('li').filter({hasText:c.owner.email}).filter({has:page.getByRole('button',{name:/Detent switch/})}).last();
  await row.getByRole('button',{name:/Detent switch/}).waitFor({timeout:30000});
  const off=row.getByRole('button',{name:/Detent switch: Off/});
  if(await off.count()){await off.click();}
  await row.getByRole('button',{name:/Detent switch: On/}).waitFor({timeout:15000});check(true,'staff switched the Detent switch on');
  await context.close();
 }},
 {name:'Owner: Assistant on website switch is on, Try assistant works',run:async c=>{
  const {context,page}=await ownerPage(c,1360);const watch=watchConsole(page,'embed');
  await page.goto(base+'/portal?section=embed');
  const sw=page.locator('section[aria-label="Assistant on website"]');await sw.waitFor({timeout:20000});await settle(page);
  if(c.changes&&/Off/.test(await sw.locator('h3').innerText())&&await sw.getByRole('button',{name:'Turn on'}).isEnabled().catch(()=>false))await sw.getByRole('button',{name:'Turn on'}).click();
  await until(async()=>/: On/.test(await sw.locator('h3').innerText()),15000,'the switch to read On').catch(()=>{});
  check(/: On/.test(await sw.locator('h3').innerText()),'Assistant on website: On',(await sw.innerText()).replace(/\s+/g,' ').slice(0,160));
  c.workspace=await workspaceOf(page);
  watch.take();
  await checkPage(page,watch,PAGES.find(p=>p[0]==='preview'),0);
  await context.close();
 }},
 {name:'Visitor on another website: embed code, disclosure, answers, person, stop, kill switch',when:c=>!!c.hostOrigin,run:async c=>{
  const {context,page}=await ownerPage(c,1360);
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
  await page.goto(base+'/portal?section=embed');await settle(page);
  await page.getByRole('button',{name:'Copy code'}).click();
  const code=await page.evaluate(()=>navigator.clipboard.readText());
  check(/<script>[\s\S]*Chat with the AI assistant[\s\S]*<\/script>/.test(code),'Add to website copies installation code',code.slice(0,80));
  c.setHostHtml('<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ivory Lane Bridal</title></head><body style="margin:0;font-family:sans-serif"><h1 style="padding:16px">Ivory Lane Bridal</h1><p style="padding:0 16px">A plain test page on another website.</p>'+code+'</body></html>');
  for(const width of [1360,390]){
   const visitor=await c.browser.newContext({viewport:{width,height:width<500?844:900},isMobile:width<500,hasTouch:width<500});const v=await visitor.newPage();
   const errors=[],refused=[];v.on('pageerror',e=>errors.push(e.message));v.on('response',r=>{if([401,403].includes(r.status()))refused.push(r.status()+' '+r.url().replace(/[?#].*/,''));});
   await v.goto(c.hostOrigin+'/');
   const launcher=v.getByRole('button',{name:'Chat with the AI assistant'});
   if(!check(await launcher.waitFor({timeout:40000}).then(()=>true,()=>false),'@'+width+'px: the launcher appears on the other website')){await shot(v,'visitor-no-launcher-'+width);await visitor.close();continue;}
   await launcher.click();
   const frame=v.frameLocator('iframe[title="AI assistant"]');const box=frame.locator('textarea[aria-label="Your question"]');await box.waitFor({timeout:30000});
   const body=frame.locator('body');
   check(/AI assistant/i.test(await body.innerText()),'@'+width+'px: the AI disclosure is shown before the visitor types');
   if(width<500){await noHorizontalScroll(v,'Visitor page with chat open @'+width);const inner=await v.frames().find(f=>f.url().includes('/widget'))?.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:window.innerWidth}));check(inner&&inner.scroll<=inner.width+1,'Chat window @'+width+'px: no horizontal scroll',JSON.stringify(inner));}
   const say=async text=>{const count=await frame.locator('[data-role=assistant],.justify-start').count();await box.fill(text);await box.press('Enter');
    await until(async()=>{const t=await body.innerText();return !HOLDING_ENDING.test(t)&&(await frame.locator('[data-role=assistant],.justify-start').count())>count&&!(await frame.locator('[aria-busy=true]').count());},30000,'a reply to "'+text+'"').catch(()=>{});
    await wait(1500);const all=await frame.locator('.justify-start').allInnerTexts();return String(all.at(-1)||'').trim();};
   if(width===1360){
    const answer=await say('How long is a bridal appointment?');
    check(/90 minutes/.test(answer),'a knowledge question is answered from approved knowledge',answer.slice(0,160));
    const answerFirst=/^[^?]{0,20}\b(?:Bridal appointments|appointments?|90 minutes)/i.test(answer)&&!/^(?:great question|thanks|thank you|let me|i can help)/i.test(answer);
    // The local provider stub returns the top passage as it stands (here the FAQ heading first), so only a real model is judged.
    if(c.remote)check(answerFirst,'the reply is answer-first',answer.slice(0,120));else note('answer-first not judged on the provider stub: "'+answer.slice(0,120)+'"');
    const step=await say('I would like to book a bridal appointment on a Saturday morning');
    note('journey step reply (provider stub, which does not follow the Conversation Web): "'+step.slice(0,160)+'"');
    textChecks('Visitor chat',await body.innerText());
    await frame.getByRole('button',{name:'Talk to a person'}).click();
    const callback=await frame.getByRole('region',{name:'Arrange a callback'}).first().waitFor({timeout:20000}).then(()=>true,()=>false);
    await shot(v,'visitor-talk-to-a-person');
    check(callback,'Talk to a person falls back to the callback form when nobody is available');
    const notNow=frame.getByRole('button',{name:'Not now, keep chatting'});if(await notNow.count())await notNow.click();
    await box.fill('stop');await box.press('Enter');
    check(await frame.getByText(/I’ll stop here|I'll stop here/).waitFor({timeout:20000}).then(()=>true,()=>false),'"stop" is honoured');
    await shot(v,'visitor-chat-desktop');
    if(c.changes){
     const sw=page.locator('section[aria-label="Assistant on website"]');await page.goto(base+'/portal?section=embed');await sw.waitFor();
     await sw.getByRole('button',{name:'Turn off'}).click();await sw.getByRole('button',{name:'Switch off'}).click();
     await until(async()=>/: Off/.test(await sw.locator('h3').innerText()),15000,'the switch to read Off');
     const t0=Date.now();
     // The open chat is removed when the visitor closes it; the launcher goes within the snippet's check interval.
     await v.getByRole('button',{name:/Close chat/}).click().catch(()=>{});
     const gone=await until(async()=>!(await v.locator('#detent-engage-widget').count()),90000,'the launcher to go').then(()=>true,()=>false);
     check(gone,'the kill switch removes the launcher from an open page','after '+Math.round((Date.now()-t0)/1000)+'s');
     await v.reload();await wait(5000);
     check(!(await v.locator('#detent-engage-widget').count()),'with the assistant off a new page view shows no launcher');
     await shot(v,'visitor-switched-off');
     await sw.getByRole('button',{name:'Turn on'}).click();await until(async()=>/: On/.test(await sw.locator('h3').innerText()),15000,'the switch to read On again');
     await v.reload();check(await v.getByRole('button',{name:'Chat with the AI assistant'}).waitFor({timeout:40000}).then(()=>true,()=>false),'switching back on brings the launcher back');
    }
   }else{
    const answer=await say('Is there parking?');
    // The stub answers with the top passage, which need not mention parking; a real model is held to the question.
    check(c.remote?/parking/i.test(answer):answer.length>10,'@'+width+'px: the visitor can type and read a reply',answer.slice(0,120));
    await shot(v,'visitor-chat-390');
   }
   check(!errors.length,'@'+width+'px: no script errors on the other website',errors.join(' | ').slice(0,300));
   check(!refused.length,'@'+width+'px: the visitor\'s browser is refused nothing (no 401/403)',refused.slice(0,3).join(' | '));
   await visitor.close();
  }
  await context.close();
 }},
 // Leads, Add lead (first look 08/12, product owner: "A lead is a form fill or the visitor asking for a call back. These
 // could be scheduled or simply a call back."). Add lead opens its own window on the Leads page (it used to open the
 // Calendar's Add booking window). A simple callback is listed as New; a scheduled enquiry shows its requested time in
 // the Time column and is not booked in the calendar. The Calendar's own Add booking (?add=booking) still opens there.
 {name:'Leads: Add lead adds a simple callback and a scheduled enquiry',when:c=>c.changes,run:async c=>{
  const {context,page}=await ownerPage(c,1360);const watch=watchConsole(page,'leads add');
  await page.goto(base+'/portal?section=leads');await settle(page);
  const panel=page.locator('[data-section="leads"]'),rows=panel.locator('ul[aria-label="Leads"] > li');
  const add=async({type,name,phone='',email='',request,when,date='',time=''})=>{
   await panel.locator('.ep-toolbar').getByRole('button',{name:'Add lead'}).click();
   const d=page.getByRole('dialog');await d.waitFor({timeout:10000});
   check(!/section=calendar/.test(page.url()),'Add lead ('+name+'): the window opens on the Leads page, not the Calendar');
   await d.getByRole('radio',{name:new RegExp('^'+type)}).check();
   await d.getByLabel('Name',{exact:true}).fill(name);if(email)await d.getByLabel('Email',{exact:true}).fill(email);if(phone)await d.getByLabel('Phone',{exact:true}).fill(phone);
   await d.getByLabel('What they want').fill(request);
   await d.getByRole('radio',{name:new RegExp('^'+when)}).check();
   if(date){await d.getByLabel('Date (DD/MM/YYYY)').fill(date);await d.getByLabel('Time (24-hour)').fill(time);}
   textChecks('Add lead window',await readable(d));
   await shot(page,'leads-add-lead-'+safeName(when));
   await d.getByRole('button',{name:'Add lead'}).click();
   const closed=await d.waitFor({state:'detached',timeout:15000}).then(()=>true,async()=>{check(false,'Add lead ('+name+'): the lead is saved',(await d.locator('[role=alert]').allInnerTexts()).join(' '));return false;});
   if(!closed){await page.keyboard.press('Escape');return null;}
   const row=rows.filter({hasText:name});await row.first().waitFor({timeout:15000}).catch(()=>{});
   return (await row.count())?(await row.first().innerText()).replace(/\s+/g,' '):null;
  };
  const day=new Intl.DateTimeFormat('en-GB',{timeZone:c.workspace?.display_timezone||'Europe/London',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(Date.now()+9*86400000));
  const simple=await add({type:'Callback request',name:'Grace Callback',phone:'07700 900456',request:'Please call about alterations',when:'As soon as possible'});
  check(!!simple&&/Callback/.test(simple)&&/New/.test(simple)&&/As soon as possible/.test(simple)&&/Added by/.test(simple),'Add lead: a simple callback is listed as a New callback, as soon as possible',simple||'not listed');
  const scheduled=await add({type:'Enquiry form',name:'Henry Scheduled',email:'henry@e2e.invalid',request:'Price list for bridesmaid dresses',when:'At a time',date:day,time:'14:30'});
  check(!!scheduled&&/Enquiry/.test(scheduled)&&new RegExp('Requested: '+day.replace(/\//g,'\\/')+' (?:14:30|2:30 pm)').test(scheduled)/* 24-hour, or 12-hour when the workspace chose it */,'Add lead: a scheduled enquiry shows its requested time in the Time column',scheduled||'not listed');
  await page.evaluate(()=>window.scrollTo(0,0));await shot(page,'leads-after-add-lead');
  const ws=c.workspace||await workspaceOf(page);
  const listed=await api(page,'manageLeads',{workspaceId:ws.id});const names=(listed.items||[]).map(i=>i.name);
  check(names.includes('Grace Callback')&&names.includes('Henry Scheduled'),'Add lead: both leads are in the Leads list on the server',names.join(', '));
  const [d,m,y]=day.split('/'),from=new Date(Date.UTC(+y,+m-1,+d)-86400000).toISOString(),to=new Date(Date.UTC(+y,+m-1,+d)+2*86400000).toISOString();
  const calendar=await api(page,'manageInternalCalendar',{workspaceId:ws.id,action:'list',from,to});
  check(!calendar.error&&!JSON.stringify(calendar).includes('Henry Scheduled'),'Add lead: the requested time is not booked in the calendar',calendar.error||'');
  // The Calendar keeps its own Add booking window, opened with ?add=booking.
  await page.goto(base+'/portal?section=calendar&add=booking');await settle(page);
  const booking=page.getByRole('dialog').filter({hasText:'Add booking'});
  check(await booking.waitFor({timeout:10000}).then(()=>true,()=>false),'Calendar: ?add=booking still opens the Add booking window');
  await page.keyboard.press('Escape');
  const errors=watch.take();check(!errors.length,'Add lead: no console errors',errors.slice(0,3).join(' | '));
  await context.close();
 }},
 // In-console help (09/12/2026, product owner: customers need Ask Detent in the Command Centre for how-to questions, and a
 // way to reach a person when it cannot help). The header button opens help over the current page; Escape closes it
 // and returns focus; Talk to a person raises one support request (a double click included) with the conversation and
 // the page, shows its reference and first reply time, and Follow replies in Support shows the request there.
 {name:'In-console help: Ask Detent on every page and Talk to a person',when:c=>c.changes,run:async c=>{
  const {context,page}=await ownerPage(c,1280);
  const watch=watchConsole(page,'help');
  await page.goto(base+'/portal?section=calendar');await page.locator('[data-section="calendar"]').waitFor({timeout:30000});await settle(page);watch.take();
  const launcher=page.locator('header').getByRole('button',{name:'Ask Detent'});
  check(await launcher.isVisible(),'Help: the Ask Detent button is in the page header');
  check(await page.getByRole('navigation',{name:'Workspace sections'}).getByRole('link',{name:'Ask Detent'}).isVisible(),'Help: Ask Detent is visible in the menu without opening Settings');
  await launcher.click();
  const dialog=page.getByRole('dialog',{name:'Ask Detent help'});
  check(await dialog.waitFor({timeout:10000}).then(()=>true,()=>false),'Help: the button opens the help panel');
  check(/You are on Calendar/.test(await dialog.innerText()),'Help: the panel knows the page the customer is on');
  check(await page.evaluate(()=>!!document.activeElement?.closest('[role=dialog]')),'Help: keyboard focus moves into the panel');
  check(await page.locator('[data-section="calendar"]').count()===1,'Help: the page underneath stays open');
  await page.keyboard.press('Escape');
  check(await dialog.waitFor({state:'hidden',timeout:5000}).then(()=>true,()=>false),'Help: Escape closes the panel');
  check(await page.evaluate(()=>document.activeElement?.textContent?.trim()==='Ask Detent'),'Help: focus returns to the Ask Detent button');
  await launcher.click();await dialog.waitFor({timeout:10000});
  await dialog.getByLabel('Your question').fill('How do I block a day off in the calendar?');
  await dialog.getByRole('button',{name:'Ask Detent',exact:true}).click();
  await until(async()=>!(await dialog.getByRole('status').filter({hasText:'Checking the Engage help guides'}).count())&&(await dialog.locator('[role=log] > div').count())>=2,45000,'the help answer');
  const noButton=dialog.getByRole('group',{name:'Did this help?'}).getByRole('button',{name:'No'});
  if(await noButton.count())await noButton.click();
  check(/A person at Detent support can look at it with you/.test(await dialog.innerText()),'Help: after an unverified answer or No, a person is offered');
  await dialog.getByRole('button',{name:'Talk to a person'}).first().click();
  const send=dialog.getByRole('button',{name:'Send to Detent support'});
  check(await send.waitFor({timeout:5000}).then(()=>true,()=>false),'Help: Talk to a person opens the confirm form');
  check(await dialog.getByLabel('Subject').inputValue()==='How do I block a day off in the calendar?','Help: the subject is filled in from the question');
  await send.dblclick();
  const reference=await dialog.locator('[data-reference]').first().waitFor({timeout:20000}).then(()=>dialog.locator('[data-reference]').first().innerText(),()=>'');
  check(/^SR-\d{6}-[0-9A-F]{6}$/.test(reference),'Help: the request reference is shown',reference);
  check(/aims to send a first reply within/.test(await dialog.innerText()),'Help: the expected first reply time is shown');
  const ws=await workspaceOf(page);const listed=await api(page,'manageSupportRequests',{action:'list',workspaceId:ws.id});
  const mine=(listed.requests||[]).filter(r=>r.source==='ask_detent');
  check(mine.length===1&&mine[0].reference===reference&&mine[0].help_screen==='calendar'&&/Ask Detent conversation \(as shown in the customer's browser\):/.test(mine[0].description),'Help: one support request with the conversation and the page (a double click raised one)',String(mine.length));
  await dialog.getByRole('link',{name:'Follow replies in Support'}).click();
  check(await page.locator('[data-request="'+reference+'"]').waitFor({timeout:20000}).then(()=>true,()=>false),'Help: Follow replies in Support shows the request on the Support page');
  check(/From Ask Detent/.test(await page.locator('[data-request="'+reference+'"]').innerText()),'Help: the request is marked From Ask Detent');
  const errors=watch.take();check(!errors.length,'Help: no console errors',errors.slice(0,3).join(' | '));
  await shot(page,'in-console-help');
  await context.close();
 }},
 {name:'Phone width 390px: every customer page',run:async c=>{
  const {context,page}=await ownerPage(c,390,{isMobile:true,hasTouch:true,height:844});
  const watch=watchConsole(page,'mobile');
  await page.goto(base+'/portal');await page.locator('[data-section]').waitFor({timeout:30000});watch.take();
  for(const item of PAGES)await checkPage(page,watch,pageFor(c,item),390);
  await context.close();
 }},
];

const isMain=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(isMain){
 let code=0;
 try{if(remote&&(!owner.email||!owner.password))throw new Error('Set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run against '+remote+'.');await main();}
 catch(error){failures++;findings.push('run stopped: '+String(error?.message||error).slice(0,800));console.log('FAIL run stopped: '+String(error?.message||error).slice(0,800));}
 finally{
  await stopAll();
  console.log('\n'+passes+' passed, '+failures+' failed. Screenshots: '+shots);
  if(findings.length)console.log('Findings:\n - '+findings.join('\n - '));
  if(!process.env.E2E_KEEP&&!process.env.E2E_DIR&&!process.env.E2E_SHOTS)rmSync(dir,{recursive:true,force:true});
  code=Math.min(failures,100);
 }
 process.exit(code);
}
