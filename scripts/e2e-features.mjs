// Conversation search, delete and paging, and Move booking (from the lead and from Calendar), end to end in a real
// browser (Chromium through Playwright), as a customer owner would use them. Not part of CI.
//
//   node --import tsx scripts/e2e-features.mjs
//
// Seeds a throwaway SQLite database with the bridal test workspace (scripts/e2e-booking-seed.ts, the seed the booking and
// accessibility checks use), then adds what these pages need: more than 50 visitor conversations (some sharing one
// last-activity time across the page boundary, some outside the history window or already anonymised), leads linked to
// them, confirmed, cancelled and past bookings, an empty second workspace, a customer admin and a team member. Starts the
// API with the provider stub (never a real model; mail goes to the local outbox) and the Vite front end the way the
// other browser checks do, and serves a plain host page on another origin carrying the real embed code, where a visitor
// books an appointment through the chat. Every check reads both the screen and what the server stored.
//
// Environment (all optional): E2E_API_PORT (3127), E2E_WEB_PORT (5227), E2E_HOST_PORT (5327), E2E_SHOTS (screenshot
// folder; screenshots are taken at deviceScaleFactor 1), E2E_KEEP=1 keeps the scratch folder, E2E_PHASES (a regular
// expression; only phases whose name matches run). Sign-ins are generated per
// run, held in memory and never printed. The exit code is the number of failed checks (capped at 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {createServer as httpServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {buildSnippet} from '../src/components/embed/buildSnippet.js';
import {dateWords} from '../src/lib/dateWords.js';
// 15/12/2026: Chromium starts in UK English (--lang=en-GB, LANG=en_GB.UTF-8), so navigator.language, Intl defaults and
// native date fields read as they do for a UK owner, and screenshots match. A context's own locale still wins.
const UK_BROWSER={args:['--lang=en-GB'],env:{...process.env,LANG:'en_GB.UTF-8',LANGUAGE:'en_GB:en'}};

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const apiPort=Number(process.env.E2E_API_PORT||3127),webPort=Number(process.env.E2E_WEB_PORT||5227),hostPort=Number(process.env.E2E_HOST_PORT||5327);
const dir=mkdtempSync(join(tmpdir(),'engage-features-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort,hostOrigin='http://127.0.0.1:'+hostPort;
// Local sign-ins, random per run. The owner's comes from the shared bridal seed (a fixed test-only value in that file).
const admin={email:'admin@bridal-e2e.invalid',password:randomBytes(18).toString('base64url')};
const member={email:'member@bridal-e2e.invalid',password:randomBytes(18).toString('base64url')};
// A Detent staff owner (the Command Centre), to show the Ask Detent header button is for customers only.
const staffOwner={email:'staff-owner@features-e2e.invalid',password:randomBytes(18).toString('base64url')};
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:hostOrigin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),PROVIDER_STUB_FIRST_MS:'50',PROVIDER_STUB_ANSWER_MS:'50',ANSWER_CACHE:'off',ANSWER_WARM:'off'};
const secrets=[admin.password,member.password,staffOwner.password];
const scrub=text=>{let out=String(text);for(const s of secrets)out=out.split(s).join('[password]');return out;};
const started=[];const findings=[];let failures=0,passes=0;
const check=(ok,label,detail='')=>{label=scrub(label);detail=scrub(detail);if(ok){passes++;console.log('ok   '+label);}else{failures++;findings.push(label+(detail?': '+detail:''));console.log('FAIL '+label+(detail?' ('+detail+')':''));}return ok;};
const note=text=>{findings.push('NOTE '+text);console.log('note '+text);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test,ms,label){const end=Date.now()+ms;let last;while(Date.now()<end){try{const v=await test();if(v)return v;}catch(error){last=error;}await wait(200);}throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));}
function run(args,{wait:waitFor=false,extra={}}={}){
 const child=spawn(process.execPath,args,{cwd:root,env:{...env,...extra},stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!waitFor){started.push(child);return {child,output:()=>scrub(out)};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+scrub(out).slice(-2000)))));
}
async function stopAll(){for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}}

// The next three are the portal check's own (scripts/e2e-portal.mjs). They are copied, not imported, because that file
// exports only main() and importing it makes its own scratch folder. Changes: watchConsole also records failed requests
// (refused connections, 4xx), which this task requires; a 4xx this script causes on purpose is passed in `expected`.
function watchConsole(page,label){
 const errors=[];
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,300));});
 page.on('pageerror',e=>errors.push('page error: '+e.message.slice(0,300)));
 page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.request().method()+' '+r.url().replace(/[?#].*/,''));});
 page.on('requestfailed',r=>{const why=r.failure()?.errorText||'';if(!/ERR_ABORTED/.test(why))errors.push('request failed '+why+' '+r.url().replace(/[?#].*/,''));});
 return {take:()=>errors.splice(0),label};
}
// Console errors that come from code these features did not change are reported once, by their own check at the end,
// so they do not hide a new error on every page. Each is listed with where it comes from.
const KNOWN=[[/validateDOMNesting[\s\S]*<div> p/,'React warning on every lead: HandoverPanel puts a Badge (a <div>) inside a <p> (src/components/handover/HandoverPanel.jsx)']];
const knownSeen=new Set();
function consoleClean(watch,label,expected=[]){
 // A deliberate refusal shows twice: the 4xx response and Chrome's "Failed to load resource" line for it.
 const errors=watch.take().filter(e=>!expected.some(status=>e.startsWith(status+' ')||e.includes('status of '+status))).filter(e=>{const known=KNOWN.find(([pattern])=>pattern.test(e));if(known)knownSeen.add(known[1]);return !known;});
 return check(!errors.length,label+': no console errors or failed requests',errors.slice(0,4).join(' | '));
}
// Changed from the portal's copy: on a phone (isMobile) Chrome widens the layout viewport to fit content that overflows,
// so window.innerWidth grows with the overflow and the portal's comparison passes. This compares with the device width.
async function noHorizontalScroll(page,label){
 const device=page.viewportSize().width;
 const sizes=await page.evaluate(device=>({scroll:Math.max(document.documentElement.scrollWidth,window.innerWidth),width:device,wide:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.right>device+1&&getComputedStyle(e).position!=='fixed'&&!(e.parentElement&&e.parentElement.getBoundingClientRect().right>device+1);})/* the outermost overflowing elements */.slice(0,4).map(e=>e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(e.getAttribute('aria-label')?'['+e.getAttribute('aria-label')+']':'')+'.'+String(e.className||'').split(' ').slice(0,2).join('.')+' '+Math.round(e.getBoundingClientRect().width)+'px')}),device);
 return check(sizes.scroll<=sizes.width+1,label+': no horizontal scroll at '+sizes.width+'px',sizes.scroll+'px wide; '+sizes.wide.join(', '));
}
const EM_DASH=/\u2014/;
const US_OR_ISO_DATE=/\b(?:\d{4}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}|\d{1,2}\/(?:1[3-9]|2\d|3[01])\/\d{4})\b/;
function textChecks(label,text){
 const dash=text.match(new RegExp('.{0,40}'+EM_DASH.source+'.{0,40}'));check(!dash,label+': no em dash',dash?.[0]);
 const date=text.match(US_OR_ISO_DATE);check(!date,label+': dates are not US or ISO',date?.[0]);
}
const safeName=s=>s.replace(/[^a-z0-9]+/gi,'-').toLowerCase();
const shot=async(page,name)=>{if(shots)await page.screenshot({path:join(shots,safeName(name)+'.png'),fullPage:true}).catch(()=>{});};
const outbox=()=>{try{return readdirSync(join(dir,'outbox')).map(name=>JSON.parse(readFileSync(join(dir,'outbox',name),'utf8')));}catch{return [];}};

// The seed: the shared bridal workspace, then the conversations, leads and bookings these pages need. Times are London
// wall-clock times on open weekdays, computed from today, so the run does not depend on the date.
const SEED=`
import {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD} from './scripts/e2e-booking-seed.ts';
import {entity,query,closeDatabase} from './server/runtime/store.ts';
import {passwordHash,secret} from './server/runtime/auth.ts';
import {zoneParts,zonedToUtc} from './server/shared/calendar.ts';
const ZONE='Europe/London',MIN=60000,DAY=86400000,now=Date.now();
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN});
const ws=workspace.id;
await entity('Workspace').update(ws,{admin_emails:['${admin.email}'],member_emails:['${member.email}']});
for(const [email,password,full_name] of [['${admin.email}',process.env.E2E_ADMIN_PASSWORD,'Customer admin'],['${member.email}',process.env.E2E_MEMBER_PASSWORD,'Team member']])
 await entity('AuthAccount').create({email,password_hash:await passwordHash(password),role:'user',verified:true,session_version:secret(),full_name});
// Detent staff (the same shape scripts/e2e-staff.mjs seeds).
await entity('AuthAccount').create({email:'${staffOwner.email}',full_name:'Staff Owner',role:'admin',staff_role:'owner',verified:true,password_hash:await passwordHash(process.env.E2E_STAFF_PASSWORD),session_version:secret()});
// A second workspace for the same owner, with no conversations (the empty state).
const empty=await entity('Workspace').create({business_name:'Ivory Lane Outlet',owner_email:BRIDAL_OWNER,contact_email:BRIDAL_OWNER,status:'active',customer_state:'active',agent_name:'Ivy',
 embed_key:'ek_bridal_empty_'+secret().slice(0,12),onboarding:{status:'complete'},daily_message_limit:1000,access_mode:'public',allowed_origins:[process.env.HOST_ORIGIN],display_timezone:ZONE,time_format:'24'});
const setUpdated=(id,iso)=>query('UPDATE "Conversation" SET updated_date=@p0 WHERE id=@p1',[iso,id]);
// 62 conversations inside the 30-day window. Numbers 46 to 55 share one last-activity time, so the 50 a page boundary
// falls inside a tie. Three special ones are found by message text, email and phone; one is deleted in the browser.
const SPECIAL={3:{text:'Do you have an ivory satin bolero to go with a strapless gown?'},5:{lead:{name:'Delia Delete',email:'delia.delete@example.invalid',phone:'07700 900321'},text:'Can I bring my own veil to the fitting?'},
 57:{lead:{name:'Harriet Hughes',email:'harriet.search@example.invalid',phone:'07700 900111'}},58:{lead:{name:'Phoebe Phone',email:'phoebe@example.invalid',phone:'+44 7700 900555'}}};
const conversations=[];
for(let k=0;k<62;k++){
 const n=String(k+1).padStart(2,'0'),preview='Enquiry '+n+': '+(SPECIAL[k]?.text||'Question '+n+' about bridal gowns');
 const c=await entity('Conversation').create({workspace_id:ws,owner_email:BRIDAL_OWNER,visitor_id:'visitor-'+n+'-'+secret().slice(0,6),preview,message_count:2,page_url:'https://ivorylane.example/gowns',expires_at:new Date(now+DAY).toISOString(),session_digest:secret()});
 await entity('Message').create({workspace_id:ws,conversation_id:c.id,role:'visitor',content:preview.replace(/^Enquiry \\d+: /,'')});
 await entity('Message').create({workspace_id:ws,conversation_id:c.id,role:'agent',content:'Thank you for asking. Our team will help with enquiry '+n+'.',sources:[],grounded:false});
 let lead=null;
 if(SPECIAL[k]?.lead){lead=await entity('LeadRequest').create({workspace_id:ws,owner_email:BRIDAL_OWNER,conversation_id:c.id,details:'Asked about an appointment',source:'bd',request_type:'enquiry',stage:'new',...SPECIAL[k].lead});await entity('Conversation').update(c.id,{lead_id:lead.id});}
 await setUpdated(c.id,new Date(now-(k>=46&&k<=55?46:k)*3*MIN-5*MIN).toISOString());
 conversations.push({id:c.id,preview,lead:lead?.id||''});
}
// Never listed: two outside the history window and one already anonymised.
for(const [label,age,extra] of [['Old enquiry A',40*DAY,{}],['Old enquiry B',31*DAY,{}],['Anonymised enquiry',2*DAY,{anonymised:true}]]){
 const c=await entity('Conversation').create({workspace_id:ws,owner_email:BRIDAL_OWNER,preview:label,message_count:0,expires_at:new Date(now+DAY).toISOString(),...extra});
 await setUpdated(c.id,new Date(now-age).toISOString());
}
// Open weekdays (Monday to Friday 09:00 to 17:30) from tomorrow, as London dates, and one in the past.
const day=offset=>zoneParts(new Date(now+offset*DAY),ZONE).date;
const weekday=date=>new Date(date+'T12:00:00Z').getUTCDay();
const open=[];for(let i=1;open.length<8;i++){const d=day(i);if(weekday(d)>=1&&weekday(d)<=5)open.push(d);}
let past='';for(let i=1;!past;i++){const d=day(-i);if(weekday(d)>=1&&weekday(d)<=5)past=d;}
const at=(date,clock)=>{const [y,m,d]=date.split('-').map(Number),[h,n]=clock.split(':').map(Number);return zonedToUtc({year:y,month:m,day:d,minutes:h*60+n},ZONE).toISOString();};
const plus=(iso,minutes)=>new Date(Date.parse(iso)+minutes*MIN).toISOString();
// Bookings, each with its lead (linked both ways, as when the team confirms a time) and a seeded conversation.
const bookings={};
const book=async(key,{name,date,clock,status='Scheduled',conversation})=>{
 const start=at(date,clock);
 const row=await entity('CallbackRequest').create({workspace_id:ws,website_id:ws,provider:'internal',host_account_id:'internal:'+ws,status,reservation_state:status==='Cancelled'?'cancelled':'reserved',internal_reserved:status!=='Cancelled',
  appointment_kind:'appointment',start,end:plus(start,90),reserved_end:plus(start,90),timezone:ZONE,name,email:key+'@example.invalid',phone:'07700 900'+String(100+Object.keys(bookings).length),conversation_id:conversation.id,source:'internal',answers:{appointment_type:'Bridal appointment'}});
 const lead=await entity('LeadRequest').create({workspace_id:ws,owner_email:BRIDAL_OWNER,conversation_id:conversation.id,name,email:key+'@example.invalid',details:'Bridal appointment',source:'bd',request_type:'appointment',appointment_request:true,appointment_id:row.id,callback_state:status==='Cancelled'?'cancelled':'confirmed',stage:'qualified'});
 await entity('CallbackRequest').update(row.id,{lead_id:lead.id});
 bookings[key]={id:row.id,lead:lead.id,name,start,date};
};
await book('lily',{name:'Lily Lead',date:open[0],clock:'10:00',conversation:conversations[10]});
await book('cara',{name:'Cara Calendar',date:open[0],clock:'13:00',conversation:conversations[11]});
await book('cass',{name:'Cass Cancelled',date:open[0],clock:'15:30',status:'Cancelled',conversation:conversations[12]});
await book('pat',{name:'Pat Past',date:past,clock:'10:00',conversation:conversations[13]});
await book('rhea',{name:'Rhea Race',date:open[1],clock:'10:00',conversation:conversations[14]});
await book('oscar',{name:'Oscar Other',date:open[1],clock:'15:00',conversation:conversations[15]});
await book('dora',{name:'Dora Double',date:open[2],clock:'10:00',conversation:conversations[16]});
await book('drew',{name:'Drew Double',date:open[2],clock:'13:00',conversation:conversations[17]});
await book('mia',{name:'Mia Mobile',date:open[3],clock:'10:00',conversation:conversations[18]});
await book('sam',{name:'Sam Slow',date:open[3],clock:'13:00',conversation:conversations[19]});
// Build six: the Move booking switch phase switches moving bookings off and on around this booking.
await book('tess',{name:'Tess Toggle',date:open[4],clock:'10:00',conversation:conversations[20]});
console.log(JSON.stringify({seed:true,key:workspace.embed_key,workspaceId:ws,emptyId:empty.id,owner:BRIDAL_OWNER,password:BRIDAL_PASSWORD,conversations,bookings,open,past}));
await closeDatabase();
`;

// ---------------------------------------------------------------------------------------------------------------
const signIn=async(page,who)=>{
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 await page.locator('#email').waitFor({timeout:120000});
 await page.fill('#email',who.email);await page.fill('#password',who.password);await page.click('button[type=submit]');
 await page.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:30000,waitUntil:'commit'}).catch(async()=>{await shot(page,'sign-in-failed');throw new Error('Sign in failed for '+who.email);});
};
const states=new Map();
async function personPage(browser,who,{width=1360,height=900,mobile=false}={}){
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,locale:'en-GB',timezoneId:'Europe/London',isMobile:mobile,hasTouch:mobile,...(states.has(who.email)?{storageState:states.get(who.email)}:{})});
 const page=await context.newPage();
 // The machine running the gate is shared and Vite compiles on first request: give navigation room.
 page.setDefaultNavigationTimeout(120000);page.setDefaultTimeout(30000);
 if(!states.has(who.email)){await signIn(page,who);states.set(who.email,await context.storageState());}
 // api() fetches relative to the page, so start on the portal's origin.
 else await page.goto(origin+'/login',{waitUntil:'commit'}).catch(()=>{});
 return {context,page};
}
// Calls a console function as the signed-in person (the session cookie, never a token in the script).
const api=(page,name,body)=>page.evaluate(async([name,body])=>{const r=await fetch('/api/functions/'+name,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({}))};},[name,body]);
async function settle(page){
 await page.waitForLoadState('networkidle',{timeout:15000}).catch(()=>{});
}
const section=(page,id,workspaceId)=>page.goto(origin+'/portal?workspace='+encodeURIComponent(workspaceId)+'&section='+id,{waitUntil:'domcontentloaded'});
const focusText=async page=>{await wait(400);return page.evaluate(()=>{const a=document.activeElement;if(!a||a===document.body)return 'BODY';return a.tagName+':'+(a.getAttribute('aria-label')||a.textContent||a.getAttribute('type')||'').trim().replace(/\s+/g,' ').slice(0,60);});};
const londonClock=iso=>new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'}).format(new Date(iso));
const ukDate=iso=>new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(iso));

// Checks on an open dialog that axe would make (axe-core is not installed and the accessibility check has no helper for
// it): a dialog role, a modal flag, a name and a description that resolve, every button and field named, and Tab kept
// inside while it is open.
async function dialogChecks(page,dialog,label){
 const facts=await dialog.evaluate(el=>{
  const text=id=>id?id.split(/\s+/).map(i=>document.getElementById(i)?.textContent||'').join(' ').trim():'';
  const named=n=>(n.getAttribute('aria-label')||text(n.getAttribute('aria-labelledby'))||(n.id&&document.querySelector('label[for="'+n.id+'"]')?.textContent)||n.closest('label')?.textContent||n.textContent||n.getAttribute('title')||'').trim();
  const controls=[...el.querySelectorAll('button,input,select,textarea,a[href]')].filter(n=>n.getClientRects().length);
  return {role:el.getAttribute('role'),modal:el.getAttribute('aria-modal'),name:text(el.getAttribute('aria-labelledby'))||el.getAttribute('aria-label')||'',description:text(el.getAttribute('aria-describedby')),
   unnamed:controls.filter(n=>!named(n)).map(n=>n.outerHTML.slice(0,80))};
 });
 check(facts.role==='dialog'&&!!facts.name,label+': a dialog with a name ("'+facts.name+'")',JSON.stringify(facts).slice(0,200));
 check(facts.modal==='true'||await page.locator('[data-radix-focus-guard]').count()>0,label+': modal (focus kept inside)');
 check(!!facts.description,label+': the description is linked to the dialog');
 check(!facts.unnamed.length,label+': every button and field has a name',facts.unnamed.join(' | '));
 // Tab round the dialog and back: focus never leaves it.
 let escaped='';
 for(let i=0;i<14;i++){await page.keyboard.press('Tab');if(!await dialog.evaluate(el=>el.contains(document.activeElement))){escaped=await focusText(page);break;}}
 check(!escaped,label+': Tab stays inside the dialog',escaped);
}

// Reachable at phone width: inside the viewport once scrolled to, and the top element at its centre (nothing covers it).
async function reachable(page,locator,label){
 await locator.scrollIntoViewIfNeeded().catch(()=>{});
 const box=await locator.boundingBox();const device=page.viewportSize().width;
 const tappable=await locator.tap({trial:true,timeout:5000}).then(()=>'',e=>String(e.message).split('\n')[0].slice(0,120));
 // Inside the first `device` CSS pixels of the page, so it is reachable without scrolling sideways (fixed elements, such
 // as a dialog, are measured where they are drawn).
 const inside=await locator.evaluate((el,device)=>{const r=el.getBoundingClientRect();let fixed=false;for(let n=el;n;n=n.parentElement)if(getComputedStyle(n).position==='fixed'){fixed=true;break;}const x=fixed?0:window.scrollX;return r.left+x>=-1&&r.right+x<=device+1;},device).catch(()=>false);
 return check(!!box&&!tappable&&inside,label+' is inside the '+device+'px screen and can be tapped',box?Math.round(box.x)+','+Math.round(box.y)+' '+Math.round(box.width)+'x'+Math.round(box.height)+(tappable?' '+tappable:'')+(inside?'':' runs off the right edge'):'not shown');
}

// ---------------------------------------------------------------------------------------------------------------
async function main(){
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true,extra:{E2E_ADMIN_PASSWORD:admin.password,E2E_MEMBER_PASSWORD:member.password,E2E_STAFF_PASSWORD:staffOwner.password}})).split('\n').find(line=>line.startsWith('{"seed"')));
 const owner={email:seeded.owner,password:seeded.password};secrets.push(seeded.password);
 const apiRun=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,180000/* a shared machine under load starts slowly */,'the API ('+apiRun.output().slice(-500)+')');
 const {createServer}=await import('vite');const react=(await import('@vitejs/plugin-react')).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 const hostPage=`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ivory Lane Bridal</title></head><body><main><h1>Ivory Lane Bridal</h1><p>A plain test page on another website.</p></main>${buildSnippet(origin,seeded.key)}</body></html>`;
 const host=httpServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(hostPage);});
 await new Promise((r,f)=>{host.once('error',f);host.listen(hostPort,'0.0.0.0',r);});
 started.push({exitCode:null,kill:()=>host.close(),on:(_e,done)=>host.close(()=>done())});
 const {chromium}=createRequire(import.meta.url)('playwright');
 const browser=await chromium.launch(UK_BROWSER);
 const c={browser,seeded,owner,ws:seeded.workspaceId};
 try{
  // E2E_PHASES (optional): a regular expression; only phases whose name matches run. The Ask Detent phases stand alone;
  // the callback-lead move needs the visitor's chat booking phase before it.
  const only=process.env.E2E_PHASES?new RegExp(process.env.E2E_PHASES,'i'):null;
  for(const phase of PHASES.filter(p=>!only||only.test(p.name))){
   console.log('\n== '+phase.name);
   try{await phase.run(c);}catch(error){check(false,phase.name+' completed',String(error?.message||error).split('\n')[0].slice(0,600));}
  }
  for(const text of knownSeen)check(false,'console error from code outside these features',text);
 }finally{await browser.close().catch(()=>{});}
}

const listRows=page=>page.locator('ul[aria-label="Visitor conversations"] > li');
const previews=async page=>(await listRows(page).locator('p.truncate').allInnerTexts()).map(t=>t.trim());
async function openConversations(page,ws){
 await section(page,'conversations',ws);
 await page.locator('[data-section="conversations"]').waitFor({timeout:30000});
 await until(async()=>(await listRows(page).count())>0||/No conversations yet/.test(await page.locator('[data-section="conversations"]').innerText()),30000,'the conversation list');
}
async function search(page,text){
 const box=page.locator('input[aria-label="Search conversations"]');
 await box.fill(text);await box.press('Enter');
 // Wait for this search's own summary (the previous search's summary is still on screen until the answer arrives).
 const quoted='“'+text.replace(/\s+/g,' ').trim()+'”';
 await until(async()=>{const t=await page.locator('[data-section="conversations"]').innerText();return t.includes('match '+quoted)||t.includes('matches '+quoted)||/Type at least/.test(t);},20000,'the search "'+text+'"');
 await settle(page);
 return (await page.locator('[data-section="conversations"]').innerText()).replace(/\s+/g,' ');
}
// The lead's Booking section, and the booking detail as the server holds it.
const leadDetail=(page,ws,leadId)=>api(page,'manageLeadRequest',{workspaceId:ws,action:'detail',leadId});
// The Calendar list takes at most 31 days (manageInternalCalendar), so: from 5 days ago to 26 days ahead.
const calendarItems=async(page,ws)=>{const r=await api(page,'manageInternalCalendar',{workspaceId:ws,action:'list',from:new Date(Date.now()-5*86400000).toISOString(),to:new Date(Date.now()+26*86400000).toISOString()});if(r.status!==200)throw new Error('Calendar list refused: '+r.status+' '+JSON.stringify(r.data).slice(0,120));return r.data.items||[];};
async function openLead(page,ws,name){
 await section(page,'leads',ws);
 const row=page.locator('ul[aria-label="Leads"] > li').filter({hasText:name}).first();
 await row.waitFor({timeout:30000});
 await row.getByRole('button',{name:'Open '+name}).click();
}
// Opens Move booking from the lead and returns the dialog.
const moveDialog=page=>page.getByRole('dialog',{name:'Move booking'});
async function chooseDay(dialog,date){
 const page=dialog.page();
 await until(async()=>!(await dialog.getByText('Checking free times…').count()),30000,'the first free times');
 const answer=page.waitForResponse(r=>/manageInternalCalendar/.test(r.url())&&(r.request().postData()||'').includes('"date":"'+date+'"'),{timeout:30000});
 await dialog.locator('input[type=date]').fill(date);
 await answer;
 await until(async()=>!(await dialog.getByText('Checking free times…').count()),30000,'the free times for '+date);
}
// The free times are one radio group (role radio, aria-checked, one Tab stop, arrow keys), as the move fixes made them.
const timeButtons=dialog=>dialog.locator('[role=radiogroup] [role=radio]');
// On opening, the first answer gives the booking's day and setting it loads the times again, so "Checking free times"
// can go and come back. Wait for the times themselves (or the window's own message that there are none) and a quiet spell.
async function firstTimes(dialog){
 await until(async()=>!(await dialog.getByText('Checking free times…').count())&&((await timeButtons(dialog).count())>0||/no free times/i.test(await dialog.innerText())),20000,'the free times');
 await settle(dialog.page());
}
// The confirm button reads "Move booking" until a time is chosen, then "Move to Tue 8 Jan, 14:00".
const moveConfirm=dialog=>dialog.getByRole('button',{name:/^(Move to |Move booking$)/});
// Ask Detent: the header button (customer screens), its panel, and asking a question and waiting for the answer.
const helpButton=page=>page.locator('header').getByRole('button',{name:'Ask Detent'});
const helpDialog=page=>page.getByRole('dialog',{name:'Ask Detent help'});
async function askHelp(dialog,question){
 const before=await dialog.locator('[role=log] > div').count();
 const box=dialog.getByLabel('Your question');await box.fill(question);await box.press('Enter');
 await until(async()=>(await dialog.locator('[role=log] > div').count())>=before+2&&!(await dialog.getByText('Checking the Engage help guides').count()),45000,'the help answer to "'+question+'"');
}
// Finds a booking on the Calendar page, moving week by week, and returns its button.
async function calendarBooking(page,name){
 for(let i=0;i<5;i++){
  const button=page.locator('button[data-kind=booking]').filter({hasText:name}).first();
  if(await button.count())return button;
  await page.getByRole('button',{name:'Next week'}).click();await settle(page);
 }
 throw new Error(name+' is not on the Calendar');
}
async function openCalendar(page,ws){
 await section(page,'calendar',ws);
 await page.locator('[data-section="calendar"] .ep-cal').waitFor({timeout:30000});
 await settle(page);
}

const PHASES=[
 {name:'Conversations: 50 a page, Load more, no duplicates and no gaps',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'conversations');
  await openConversations(page,c.ws);
  const expected=c.seeded.conversations.map(x=>x.preview);
  const first=await previews(page);
  check(first.length===50,'the first page shows 50 conversations',String(first.length));
  const summary=(await page.locator('[data-section="conversations"]').innerText()).replace(/\s+/g,' ');
  // Wording set by the delivery audit (09/12/2026): "latest" only while more can be loaded.
  check(/Showing the latest 50 conversations from the last 30 days\./.test(summary),'with more to load, the list says it shows the latest 50 and from how long',summary.match(/Showing[^.]*\./)?.[0]||'');
  // Numbers 47 to 56 (seed rows 46 to 55) share one last-activity time, so among them the order is the server's (by id).
  const rank=p=>{const k=expected.indexOf(p);return k>=46&&k<=55?46:k;};
  const ordered=list=>list.every((p,i)=>i===0||rank(list[i-1])<=rank(p));
  check(first.length===50&&JSON.stringify(first.slice(0,46))===JSON.stringify(expected.slice(0,46))&&first.slice(46).every(p=>rank(p)===46),'page 1 is the 50 newest, newest first',first.slice(44,50).join(' | '));
  await shot(page,'conversations-page-1');
  // A conversation on page 1 is deleted elsewhere (another browser) before Load more: the next page must still be whole.
  const gone=c.seeded.conversations[1];
  const removed=await api(page,'manageConversations',{workspaceId:c.ws,action:'delete',conversationId:gone.id,confirm:true});
  check(removed.status===200&&removed.data.deleted===true,'a page-1 conversation is deleted from another window before Load more',JSON.stringify(removed).slice(0,160));
  const more=page.getByRole('button',{name:'Load more'});
  check(await more.isVisible(),'Load more is offered');
  await more.click();
  await until(async()=>(await listRows(page).count())>50,20000,'the second page');
  await settle(page);
  const all=await previews(page);
  const dupes=all.filter((p,i)=>all.indexOf(p)!==i);
  check(!dupes.length,'Load more adds no duplicates',dupes.join(' | '));
  const missing=expected.filter(p=>!all.includes(p));
  check(!missing.length,'every conversation in the history window is reachable (no gaps, including the tie across the page boundary)',missing.join(' | '));
  check(!all.some(p=>/Old enquiry|Anonymised enquiry/.test(p)),'conversations outside the history window and anonymised ones are not listed');
  check(all.length===expected.length&&ordered(all),'the whole list keeps newest-first order across pages',all.length+' rows');
  check(!(await more.count()),'Load more goes once everything is shown');
  const whole=(await page.locator('[data-section="conversations"]').innerText()).replace(/\s+/g,' ');
  check(new RegExp('Showing '+all.length+' conversations from the last 30 days\\.').test(whole)&&!/Showing the latest/.test(whole),'with nothing more to load, the count drops "latest"',whole.match(/Showing[^.]*\./)?.[0]||'');
  // The server's own paging, cursor by cursor, gives the same 61 (one was deleted) once each.
  let cursor=null,ids=[];for(let i=0;i<5;i++){const r=await api(page,'getWorkspaceData',{workspaceId:c.ws,action:'conversations',...(cursor?{cursor}:{})});ids.push(...(r.data.items||[]).map(x=>x.id));cursor=r.data.nextCursor;if(!cursor)break;}
  const want=c.seeded.conversations.filter(x=>x.id!==gone.id).map(x=>x.id);
  check(ids.length===want.length&&new Set(ids).size===ids.length&&want.every(id=>ids.includes(id)),'server paging returns every conversation once ('+ids.length+' of '+want.length+')');
  const bad=await api(page,'getWorkspaceData',{workspaceId:c.ws,action:'conversations',cursor:'not-a-cursor'});
  check(bad.status===400&&/out of date/.test(bad.data.error||''),'a damaged cursor is refused with a plain reason',JSON.stringify(bad.data));
  await shot(page,'conversations-all-loaded');
  textChecks('Conversations list',await page.locator('[data-section="conversations"]').innerText());
  consoleClean(watch,'Conversations paging',['400']);
  await context.close();
 }},
 {name:'Conversations: search by message text, email and phone; no match; empty workspace',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'search');
  await openConversations(page,c.ws);
  const rowsFor=async()=>(await previews(page));
  let text=await search(page,'Ivory SATIN bolero');
  let rows=await rowsFor();
  check(/1 conversation matches “Ivory SATIN bolero”/.test(text)&&rows.length===1&&/ivory satin bolero/.test(rows[0]),'search by message text, any letter case',text.slice(0,200));
  check(/Found in: [^.]*Message text/.test(text),'the row says where the words were found');
  check(!/Only your most recent conversations were searched/.test(text),'a normal search shows no limited-search notice');
  await shot(page,'search-message-text');
  text=await search(page,'harriet.search@example.invalid');rows=await rowsFor();
  check(rows.length===1&&rows[0].startsWith('Enquiry 58')&&/Found in: Visitor details/.test(text),'search by the visitor\'s email finds a conversation on page 2',rows.join(' | '));
  text=await search(page,'07700 900555');rows=await rowsFor();
  check(rows.length===1&&rows[0].startsWith('Enquiry 59'),'search by phone, typed nationally, finds a number stored as +44',rows.join(' | ')||text.slice(0,160));
  text=await search(page,'7700900555');rows=await rowsFor();
  check(rows.length===1&&rows[0].startsWith('Enquiry 59'),'search by phone digits without spaces',rows.join(' | ')||text.slice(0,160));
  text=await search(page,'Harriet');rows=await rowsFor();
  check(rows.length===1,'search by the visitor\'s name',rows.join(' | '));
  const server=await api(page,'getWorkspaceData',{workspaceId:c.ws,action:'conversations',query:'harriet.search@example.invalid'});
  check(server.data.total===1&&server.data.items?.[0]?.id===c.seeded.conversations[57].id,'the server returns the same single match',JSON.stringify({total:server.data.total}));
  text=await search(page,'zebra tulle unicorn');
  check(/0 conversations match/.test(text)&&/No conversations match “zebra tulle unicorn”/.test(text)&&!(await listRows(page).count()),'a search with no match says so and lists nothing',text.slice(0,200));
  await shot(page,'search-no-match');
  // The limited-search notice: reaching the server's scan caps (2,000 records) is not practical to seed, so this one
  // answer is passed through with limited set, as the server sends it when a cap is reached (conversation-manage.ts).
  await page.route('**/api/functions/getWorkspaceData',async route=>{
   if(!(route.request().postData()||'').includes('"query":"veil"'))return route.continue();
   const real=await route.fetch();const body=await real.json();await route.fulfill({response:real,json:{...body,limited:true}});
  });
  text=await search(page,'veil');
  check(/Only your most recent conversations were searched\./.test(text),'a search that reached the limit says only the most recent conversations were searched',text.slice(0,240));
  await page.unroute('**/api/functions/getWorkspaceData');
  text=await search(page,'a');
  check(/Type at least 2 characters to search\./.test(text),'a one-letter search is explained, not run');
  await page.getByRole('button',{name:'Clear search'}).click().catch(()=>{});
  const box=page.locator('input[aria-label="Search conversations"]');await box.fill('');await box.press('Enter');
  await until(async()=>(await listRows(page).count())===50,15000,'the full list again');
  check(true,'clearing the search brings back the full list');
  textChecks('Conversations search',await page.locator('[data-section="conversations"]').innerText());
  // Empty state: a workspace with no conversations at all.
  await openConversations(page,c.seeded.emptyId);
  const empty=(await page.locator('[data-section="conversations"]').innerText()).replace(/\s+/g,' ');
  check(/No conversations yet/.test(empty)&&!/Load more/.test(empty),'a workspace with no conversations shows the empty state',empty.slice(0,160));
  await shot(page,'conversations-empty');
  consoleClean(watch,'Conversations search');
  await context.close();
 }},
 {name:'Conversations: delete with confirmation; the lead stays; a reload does not bring it back',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'delete');
  const target=c.seeded.conversations[5];
  await openConversations(page,c.ws);
  const row=listRows(page).filter({hasText:'Enquiry 06'});
  await row.getByRole('button').click();
  await until(async()=>/Can I bring my own veil/.test(await page.locator('[data-section="conversations"]').innerText()),15000,'the transcript');
  const opener=page.getByRole('button',{name:'Delete conversation'});
  // Keyboard only: focus the button, Enter opens, Escape closes, focus comes back.
  await opener.focus();await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Delete this conversation?'});
  check(await dialog.waitFor({timeout:10000}).then(()=>true,()=>false),'Delete conversation asks for confirmation first');
  const words=await dialog.innerText();
  check(/cannot be undone/.test(words)&&/lead and any booking stay in Leads/.test(words),'the confirmation says it cannot be undone and that the lead stays',words.replace(/\s+/g,' ').slice(0,200));
  await dialogChecks(page,dialog,'Delete conversation dialog');
  await shot(page,'delete-confirm');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached',timeout:5000}).catch(()=>{});
  check(!(await dialog.count()),'Escape closes the confirmation');
  check(/Delete conversation/.test(await focusText(page)),'focus returns to Delete conversation after Escape',await focusText(page));
  check(await listRows(page).filter({hasText:'Enquiry 06'}).count()===1,'nothing is deleted on Escape');
  // Cancel by keyboard too. (Focus is put back on the opener by hand, so a focus defect does not hide later checks.)
  await opener.focus();await page.keyboard.press('Enter');await dialog.waitFor({timeout:5000});
  await dialog.getByRole('button',{name:'Cancel'}).focus();await page.keyboard.press('Enter');
  await dialog.waitFor({state:'detached',timeout:5000}).catch(()=>{});
  check(/Delete conversation/.test(await focusText(page)),'focus returns to Delete conversation after Cancel',await focusText(page));
  // Confirm with the keyboard.
  await opener.focus();await page.keyboard.press('Enter');await dialog.waitFor({timeout:5000});
  await dialog.getByRole('button',{name:'Delete conversation'}).focus();await page.keyboard.press('Enter');
  await dialog.waitFor({state:'detached',timeout:15000}).catch(()=>{});
  const after=(await page.locator('[data-section="conversations"]').innerText()).replace(/\s+/g,' ');
  check(!(await listRows(page).filter({hasText:'Enquiry 06'}).count()),'the deleted conversation leaves the list at once');
  check(/Conversation deleted\. The lead or booking made from it is still in Leads, without the transcript\./.test(after),'the page confirms the deletion and that the lead is kept',after.match(/Conversation deleted[^.]*\.[^.]*\./)?.[0]||after.slice(0,160));
  const focusAfter=await focusText(page);
  check(focusAfter!=='BODY','after deleting, focus is on something on the page (not lost)',focusAfter);
  await shot(page,'delete-done');
  // The server: the transcript is gone, the lead is kept.
  const messages=await api(page,'getWorkspaceData',{workspaceId:c.ws,action:'messages',conversationId:target.id});
  check(!(messages.data.items||[]).length,'the server holds no messages for the deleted conversation',JSON.stringify(messages).slice(0,160));
  const lead=await leadDetail(page,c.ws,target.lead);
  check(lead.status===200&&lead.data.lead?.name==='Delia Delete','the lead made from it is still on the server');
  // A reload and a search do not bring it back.
  await page.reload({waitUntil:'domcontentloaded'});await openConversations(page,c.ws);
  check(!(await previews(page)).some(p=>p.startsWith('Enquiry 06')),'after a reload the deleted conversation is not listed');
  const found=await search(page,'own veil');
  check(/0 conversations match/.test(found),'searching its words finds nothing',found.slice(0,120));
  const again=await api(page,'manageConversations',{workspaceId:c.ws,action:'delete',conversationId:target.id,confirm:true});
  check(again.status===404,'deleting it again is refused as not found',String(again.status));
  const unconfirmed=await api(page,'manageConversations',{workspaceId:c.ws,action:'delete',conversationId:c.seeded.conversations[20].id});
  check(unconfirmed.status===400,'a delete without confirmation is refused',String(unconfirmed.status));
  // The lead in Leads: it opens, and says the transcript was removed.
  await openLead(page,c.ws,'Delia Delete');
  const leadPage=page.locator('[data-section="leads"]');
  await leadPage.getByText('Delia Delete').first().waitFor({timeout:20000});
  await until(async()=>!/Loading lead/.test(await leadPage.innerText()),15000,'the lead');
  const leadText=(await leadPage.innerText()).replace(/\s+/g,' ');
  check(/Delia Delete/.test(leadText),'the lead still opens in Leads');
  check(/transcript (?:was|has been) (?:deleted|removed)|conversation (?:was|has been) deleted/i.test(leadText),'the lead shows that the transcript was removed',leadText.match(/Conversation · [^.]*\.?[^.]*\./)?.[0]||leadText.slice(0,200));
  await shot(page,'delete-lead-after');
  consoleClean(watch,'Conversation delete',['404','400']);
  await context.close();
 }},
 {name:'Conversations: a team member is not offered Delete and is refused',run:async c=>{
  const {context,page}=await personPage(c.browser,member);const watch=watchConsole(page,'member');
  await section(page,'conversations',c.ws);
  await settle(page);await wait(1500);
  const body=(await page.locator('body').innerText()).replace(/\s+/g,' ');
  check(!(await page.getByRole('button',{name:'Delete conversation'}).count()),'a team member sees no Delete conversation button',body.slice(0,160));
  note('Team member on Conversations sees: '+body.slice(0,160));
  const refused=await api(page,'manageConversations',{workspaceId:c.ws,action:'delete',conversationId:c.seeded.conversations[21].id,confirm:true});
  check(refused.status===403,'the server refuses a team member\'s delete (403)',String(refused.status));
  const listed=await api(page,'getWorkspaceData',{workspaceId:c.ws,action:'conversations',query:'bridal'});
  check(listed.status===403,'a team member cannot search the conversations either',String(listed.status));
  await shot(page,'member-conversations');
  watch.take();
  await context.close();
  // A customer admin (not the owner) may delete.
  const second=await personPage(c.browser,admin);
  await openConversations(second.page,c.ws);
  check(await second.page.getByRole('button',{name:'Delete conversation'}).count()===1,'a customer admin is offered Delete conversation');
  await second.context.close();
 }},
 {name:'A visitor books through the chat on the business website',run:async c=>{
  const context=await c.browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1,locale:'en-GB'});const page=await context.newPage();
  await page.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Chat with the AI assistant'}).click();
  const frame=page.frameLocator('iframe[title="AI assistant"]');
  const box=frame.locator('textarea[aria-label="Your question"]');await box.waitFor({timeout:60000});
  await box.fill('Hello, can I book a bridal appointment please?');await box.press('Enter');
  const form=frame.locator('section[aria-label="Book an appointment"]');await form.waitFor({timeout:60000});
  await form.locator('input[autocomplete="name"]').fill('Wendy Widget');
  await form.locator('input[type="email"]').fill('wendy.widget@example.invalid');
  await form.locator('input[type="tel"]').fill('07700 900777');
  const select=form.locator('select').first();if(await select.count())await select.selectOption({label:'Bridal appointment'}).catch(()=>select.selectOption({index:1}));
  await form.locator('input[type="checkbox"]').first().check();
  await form.getByRole('button',{name:/^Check appointment times$/}).click();
  const first=form.locator('input[type="radio"]').first();await first.waitFor({timeout:30000});await first.check();
  await form.getByRole('button',{name:/^Review appointment$/}).click();
  await form.getByRole('button',{name:/^Confirm appointment$/}).click();
  await form.waitFor({state:'detached',timeout:30000});
  const said=await frame.locator('body').innerText();
  check(/You're booked in for/.test(said),'the visitor is booked in through the chat');
  await shot(page,'visitor-booked');
  c.visitor={context,page};
 }},
 {name:'Move booking from the lead (keyboard only): lead, Calendar and the visitor show the new time',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'move-lead');
  const lily=c.seeded.bookings.lily;
  await openLead(page,c.ws,'Lily Lead');
  const opener=page.getByRole('button',{name:'Move booking'});
  await opener.waitFor({timeout:45000}).catch(async error=>{await shot(page,'move-lead-no-button');throw error;});
  const booking=page.locator('[data-section="leads"]').getByText(/UK time/).first();
  check(/10:00/.test(await booking.innerText().catch(()=>'')),'the lead shows its booked time in "UK time"',await booking.innerText().catch(()=>'not found'));
  check(!/\(Europe\/London\)/.test(await page.locator('[data-section="leads"]').innerText()),'the lead does not show "(Europe/London)"');
  // Escape first: nothing changes, focus comes back.
  await opener.focus();await page.keyboard.press('Enter');
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await firstTimes(dialog);
  const intro=await dialog.innerText();
  check(/Now booked for/.test(intro)&&/Lily Lead/.test(intro),'Move booking names the booking and its current time',intro.replace(/\s+/g,' ').slice(0,160));
  check(await timeButtons(dialog).count()>0,'free times are offered for the booking\'s own day');
  await dialogChecks(page,dialog,'Move booking dialog (lead)');
  await shot(page,'move-lead-dialog');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached',timeout:5000}).catch(()=>{});
  check(!(await dialog.count()),'Escape closes Move booking');
  check(/Move booking/.test(await focusText(page)),'focus returns to Move booking after Escape',await focusText(page));
  // Now by keyboard: open, choose a later day, Tab into the free times (one stop), arrow keys, Tab to the confirm, Enter.
  await opener.focus();await page.keyboard.press('Enter');await dialog.waitFor({timeout:5000});
  const target=c.seeded.open[4];
  await chooseDay(dialog,target);
  const times=timeButtons(dialog);check(await times.count()>0,'free times are offered for the chosen day '+target);
  const count=await times.count();
  check(await dialog.getByRole('radiogroup').count()===1&&await dialog.locator('[role=radio][tabindex="0"]').count()===1,'the free times are one radio group with one Tab stop',count+' times');
  const inGroup=()=>page.evaluate(()=>document.activeElement?.getAttribute('role')==='radio');
  for(let i=0;i<10&&!(await inGroup());i++)await page.keyboard.press('Tab');
  check(await times.first().evaluate(el=>el===document.activeElement),'Tab reaches the first free time');
  await page.keyboard.press('ArrowRight');
  check(count>1&&await times.nth(1).evaluate(el=>el===document.activeElement)&&await times.nth(1).getAttribute('aria-checked')==='true'&&await times.first().getAttribute('aria-checked')==='false','ArrowRight moves to the next time and chooses it (aria-checked)');
  await page.keyboard.press('ArrowLeft');
  check(await times.first().evaluate(el=>el===document.activeElement)&&await times.first().getAttribute('aria-checked')==='true','ArrowLeft moves back and chooses the first time');
  const label=(await times.first().innerText()).trim();
  const confirm=moveConfirm(dialog);
  const named=(await confirm.innerText()).trim();
  const day=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short'}).format(new Date(target+'T12:00:00Z'));
  check(named==='Move to '+day+', '+label,'the confirm button reads "Move to" the chosen day and time',named);
  // One Tab stop for the group: leaving it takes one press, and the confirm is close behind.
  let presses=0;for(;presses<6&&!(await confirm.evaluate(el=>el===document.activeElement));presses++)await page.keyboard.press('Tab');
  check(await confirm.evaluate(el=>el===document.activeElement)&&presses<=3,'Tab leaves the times in one press and reaches the confirm button',presses+' presses');
  await page.keyboard.press('Enter');
  await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
  check(!(await dialog.count()),'the move is made and the window closes');
  const moved=await leadDetail(page,c.ws,lily.lead);
  const start=moved.data.booking?.start||'';
  check(londonClock(start)===label&&ukDate(start)===ukDate(target+'T12:00:00Z')&&!!moved.data.booking?.movedFrom&&Date.parse(moved.data.booking.movedFrom)===Date.parse(lily.start),'the server holds the new time and where it moved from',JSON.stringify(moved.data.booking||{}).slice(0,200));
  await until(async()=>/moved from/i.test(await page.locator('[data-section="leads"]').innerText()),15000,'the lead to show the move').catch(()=>{});
  const leadText=(await page.locator('[data-section="leads"]').innerText()).replace(/\s+/g,' ');
  check(leadText.includes(label),'the lead shows the new time',leadText.slice(0,200));
  const movedLine=page.locator('[data-section="leads"] p').filter({hasText:/^\s*Moved from /});
  check(await movedLine.count()===1&&/UK time/.test(await movedLine.innerText()),'the lead says "Moved from" the old time on its own line',await movedLine.first().innerText().catch(()=>'no line starting "Moved from"'));
  const focusAfter=await focusText(page);
  check(/Move booking/.test(focusAfter),'after the move, focus returns to Move booking on the lead',focusAfter);
  check(/Appointment moved/.test(JSON.stringify(moved.data.activity||[])),'the lead\'s activity records the move');
  await shot(page,'move-lead-done');
  // Calendar shows it at the new time with Moved from.
  await openCalendar(page,c.ws);
  const event=await calendarBooking(page,'Lily Lead');
  check((await event.getAttribute('aria-label')||'').includes(label),'Calendar shows the booking at the new time',await event.getAttribute('aria-label'));
  await event.click();
  const detail=page.getByRole('dialog',{name:'Lily Lead'});await detail.waitFor({timeout:10000});
  const detailText=await detail.innerText();
  check(new RegExp('Moved from '+ukDate(lily.start).replace(/\//g,'\\/')+' '+londonClock(lily.start)).test(detailText),'the Calendar booking says "Moved from" with the old date and time',detailText.replace(/\s+/g,' ').slice(0,200));
  textChecks('Calendar booking after a move',detailText);
  await shot(page,'move-lead-calendar');
  await page.keyboard.press('Escape');
  consoleClean(watch,'Move from the lead');
  await context.close();
 }},
 {name:'Move booking from a callback lead: the visitor\'s chat and emails show the new time',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'move-callback');
  const rows=await calendarItems(page,c.ws);
  const wendy=rows.find(r=>r.name==='Wendy Widget');
  if(!check(!!wendy,'the visitor\'s booking is on the server'))return;
  const mailsBefore=outbox().filter(m=>/wendy\.widget/.test(m.to)).length;
  await openLead(page,c.ws,'Wendy Widget');
  const opener=page.getByRole('button',{name:'Move booking'});
  if(!check(await opener.waitFor({timeout:20000}).then(()=>true,()=>false),'the callback lead offers Move booking')){await shot(page,'move-callback-no-button');return;}
  await opener.click();
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await chooseDay(dialog,c.seeded.open[5]);
  const time=timeButtons(dialog).nth(1);const label=(await time.innerText()).trim();
  await time.click();await moveConfirm(dialog).click();
  await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
  const notice=(await page.locator('[data-section="leads"] [role=status]').allInnerTexts()).join(' ');
  check(/Booking moved to .*\. The visitor has been emailed the new time\./.test(notice),'the lead confirms the move and the email to the visitor',notice.slice(0,200));
  const leadText=(await page.locator('[data-section="leads"]').innerText()).replace(/\s+/g,' ');
  check(/Moved from/.test(leadText),'the callback lead shows "Moved from"');
  await shot(page,'move-callback-done');
  const after=(await calendarItems(page,c.ws)).find(r=>r.id===wendy.id);
  check(londonClock(after.start)===label&&!!after.movedFrom,'the server holds the new time',JSON.stringify(after).slice(0,160));
  // The visitor's email and chat.
  await until(async()=>outbox().filter(m=>/wendy\.widget/.test(m.to)).length>mailsBefore,10000,'the visitor email').catch(()=>{});
  const mails=outbox().filter(m=>/wendy\.widget/.test(m.to)&&/has moved/.test(m.subject));
  check(mails.length===1&&mails[0].body.includes(label.replace(/^0/,'')),'the visitor is emailed the new time once',mails.map(m=>m.subject).join(' | '));
  const visitor=c.visitor?.page;
  if(check(!!visitor,'the visitor\'s page is still open')){
   await visitor.reload({waitUntil:'domcontentloaded'});
   await visitor.getByRole('button',{name:'Chat with the AI assistant'}).click();
   const frame=visitor.frameLocator('iframe[title="AI assistant"]');
   const moved=await until(async()=>/has been moved to/.test(await frame.locator('body').innerText()),30000,'the move in the visitor\'s chat').then(()=>true,()=>false);
   const said=(await frame.locator('body').innerText()).replace(/\s+/g,' ');
   check(moved&&said.includes(label),'the visitor\'s conversation shows the new time',said.match(/Your appointment has been moved[^.]*\./)?.[0]||said.slice(-200));
   await shot(visitor,'visitor-sees-move');
   await c.visitor.context.close();c.visitor=null;
  }
  // The Conversations page transcript has the line too.
  await openConversations(page,c.ws);
  await listRows(page).first().getByRole('button').click();
  const transcript=await until(async()=>{const t=await page.locator('[data-section="conversations"]').innerText();return /has been moved to/.test(t)?t:null;},15000,'the moved line in the transcript').catch(()=>'');
  check(!!transcript,'the conversation on the Conversations page shows the move (newest first)');
  consoleClean(watch,'Move from a callback lead');
  await context.close();
 }},
 {name:'Move booking: a time taken meanwhile is refused and the times reload',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'taken');
  const rhea=c.seeded.bookings.rhea,oscar=c.seeded.bookings.oscar;
  await openLead(page,c.ws,'Rhea Race');
  await page.getByRole('button',{name:'Move booking'}).click();
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await chooseDay(dialog,c.seeded.open[6]);
  const time=timeButtons(dialog).first(),label=(await time.innerText()).trim();await time.click();
  // Someone else moves another booking into that time first (their own window, their own request key).
  const other=await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'moveTimes',bookingId:oscar.id,date:c.seeded.open[6]});
  const slot=(other.data.times||[]).find(t=>londonClock(t.start)===label);
  const taken=slot&&await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'move',bookingId:oscar.id,start:slot.start,idempotencyKey:'other-window-'+Date.now().toString(36)+'-key'});
  check(taken?.status===200,'another window moves a different booking into '+label+' first',JSON.stringify(taken?.data||other.data).slice(0,160));
  await moveConfirm(dialog).click();
  const alert=dialog.locator('[role=alert]');
  await alert.waitFor({timeout:15000}).catch(()=>{});
  const message=await alert.innerText().catch(()=>'');
  const both=(await calendarItems(page,c.ws)).filter(r=>[rhea.id,oscar.id].includes(r.id)).map(r=>r.name+' '+r.start+' '+r.status);
  const clash=new Set(both.map(x=>x.split(' ').at(-2))).size<both.length;
  check(!clash,'the server never holds both bookings at the same time',both.join(' | '));
  if(!check(/That time has just been taken\. Choose another time\./.test(message),'the window says the time has just been taken',message||(await dialog.count()?'no message':'the window closed, as if moved'))){await shot(page,'move-taken-failed');return;}
  await until(async()=>!(await dialog.getByText('Checking free times…').count()),15000,'the times to reload').catch(()=>{});
  const now=(await timeButtons(dialog).allInnerTexts()).map(t=>t.trim());
  check(!now.includes(label),'the times reload without the taken time',now.join(', '));
  // Build six F7-R: the test used to read the alert only before the reload, so it passed or failed on timing while the
  // window cleared the reason as soon as the times came back. The reason must still be on screen after the reload.
  const after=await dialog.locator('[role=alert]').innerText().catch(()=>'');
  check(/That time has just been taken\. Choose another time\./.test(after),'the reason is still shown after the times reload',after||'no message');
  check(!(await dialog.locator('[role=radio][aria-checked=true]').count())&&await moveConfirm(dialog).isDisabled(),'no time is left chosen after the reload');
  await shot(page,'move-taken');
  const row=(await calendarItems(page,c.ws)).find(r=>r.id===rhea.id);
  check(Date.parse(row.start)===Date.parse(rhea.start)&&!row.movedFrom,'the refused booking keeps its time on the server');
  // A different time still works from the same window (a fresh request key).
  await timeButtons(dialog).first().click();await moveConfirm(dialog).click();
  await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
  check(!(await dialog.count()),'choosing another free time then moves it');
  consoleClean(watch,'Time taken',['409']);
  await context.close();
 }},
 {name:'Move booking: a double click moves once',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'double');
  for(const [key,how] of [['dora','double click'],['drew','two clicks in the same instant']]){
   const b=c.seeded.bookings[key];
   const mails=()=>outbox().filter(m=>m.to===key+'@example.invalid'&&/has moved/.test(m.subject)).length;
   await openLead(page,c.ws,b.name);
   await page.getByRole('button',{name:'Move booking'}).click();
   const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
   await chooseDay(dialog,c.seeded.open[7]);
   await timeButtons(dialog).nth(key==='dora'?0:2).click();
   const button=moveConfirm(dialog);
   if(key==='dora')await button.dblclick();else await button.evaluate(el=>{el.click();el.click();});
   await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
   await wait(1500);
   const detail=await leadDetail(page,c.ws,b.lead);
   const moves=(detail.data.activity||[]).filter(a=>/Appointment moved/.test(a.action||'')).length;
   check(moves===1,how+': the lead records one move',String(moves));
   check(mails()===1,how+': the visitor gets one email',String(mails()));
   const cal=await calendarItems(page,c.ws);
   const mine=cal.filter(r=>r.name===b.name);
   check(mine.length===1&&mine[0].status==='Scheduled'&&!!mine[0].movedFrom,how+': one booking, moved, not two',JSON.stringify(mine.map(r=>({start:r.start,status:r.status,movedFrom:r.movedFrom}))));
  }
  consoleClean(watch,'Double click');
  await context.close();
 }},
 {name:'Cancelled and past bookings offer no move',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'no-move');
  for(const [key,reason] of [['cass',/cancelled booking cannot be moved/],['pat',/booking time has passed/]]){
   const b=c.seeded.bookings[key];
   await openLead(page,c.ws,b.name);
   await page.locator('[data-section="leads"]').getByText(reason).first().waitFor({timeout:15000}).catch(()=>{});
   const text=await page.locator('[data-section="leads"]').innerText();
   check(!(await page.getByRole('button',{name:'Move booking'}).count())&&reason.test(text),b.name+': the lead offers no move and says why',text.match(reason)?.[0]||'');
   const api409=await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'moveTimes',bookingId:b.id});
   check(api409.status===409,b.name+': the server refuses to list times for it',String(api409.status));
   const moved=await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'move',bookingId:b.id,start:new Date(Date.now()+5*86400000).toISOString(),idempotencyKey:'refused-move-'+key+'-0001'});
   check(moved.status===409,b.name+': the server refuses to move it',String(moved.status));
   await shot(page,'no-move-'+key);
  }
  await openCalendar(page,c.ws);
  for(const name of ['Cass Cancelled','Pat Past']){
   const button=page.locator('button[data-kind=booking]').filter({hasText:name}).first();
   if(!await button.count()){await page.getByRole('button',{name:'Today'}).click();await settle(page);}
   let found=page.locator('button[data-kind=booking]').filter({hasText:name}).first();
   if(!await found.count())found=await calendarBooking(page,name).catch(()=>null);
   if(!found){note(name+' is not shown on the Calendar this week; its Calendar dialog was not checked.');continue;}
   await found.click();
   const d=page.getByRole('dialog',{name});await d.waitFor({timeout:10000});
   check(!(await d.getByRole('button',{name:'Move booking'}).count()),name+': the Calendar booking offers no move');
   await page.keyboard.press('Escape');await d.waitFor({state:'detached',timeout:5000}).catch(()=>{});
   await page.getByRole('button',{name:'Today'}).click();await settle(page);
  }
  consoleClean(watch,'No move for cancelled and past',['409','409','409','409']);
  await context.close();
 }},
 {name:'Move booking from the Calendar page',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'move-calendar');
  const cara=c.seeded.bookings.cara;
  await openCalendar(page,c.ws);
  const event=await calendarBooking(page,'Cara Calendar');
  await event.focus();await page.keyboard.press('Enter');
  const detail=page.getByRole('dialog',{name:'Cara Calendar'});await detail.waitFor({timeout:10000});
  const opener=detail.getByRole('button',{name:'Move booking'});
  check(await opener.count()===1,'the Calendar booking offers Move booking');
  await opener.focus();await page.keyboard.press('Enter');
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await firstTimes(dialog);
  await dialogChecks(page,dialog,'Move booking dialog (Calendar)');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached',timeout:5000}).catch(()=>{});
  const back=await focusText(page);
  check(back!=='BODY','after Escape from Move booking on Calendar, focus is not lost',back);
  check(/Cara Calendar|Move booking/.test(back),'after Escape, focus returns to the booking (its opener has gone)',back);
  await shot(page,'move-calendar-escape-focus');
  // Again, and move it this time, to the same day's second free time.
  await event.click();await detail.waitFor({timeout:10000});await detail.getByRole('button',{name:'Move booking'}).click();
  await dialog.waitFor({timeout:10000});await firstTimes(dialog);
  const time=timeButtons(dialog).nth(1),label=(await time.innerText()).trim();
  await time.click();await moveConfirm(dialog).click();
  await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
  const notice=(await page.locator('[data-section="calendar"] [role=status]').allInnerTexts()).join(' ');
  check(/Booking moved to/.test(notice),'Calendar confirms the move',notice.slice(0,160));
  const focusAfter=await focusText(page);
  check(focusAfter!=='BODY','after moving on Calendar, focus is not lost',focusAfter);
  const moved=page.locator('button[data-kind=booking]').filter({hasText:'Cara Calendar'}).first();
  const shown=await until(async()=>{const a=await moved.getAttribute('aria-label')||'';return a.includes(label)?a:null;},20000,'the grid to show the new time').catch(async()=>await moved.getAttribute('aria-label'));
  check(String(shown).includes(label),'Calendar shows the booking at its new time',shown);
  await moved.click();await detail.waitFor({timeout:10000});
  check(new RegExp('Moved from '+ukDate(cara.start).replace(/\//g,'\\/')+' '+londonClock(cara.start)).test(await detail.innerText()),'the booking says "Moved from" its old time');
  await shot(page,'move-calendar-done');
  await page.keyboard.press('Escape');
  const lead=await leadDetail(page,c.ws,cara.lead);
  check(londonClock(lead.data.booking?.start)===label&&!!lead.data.booking?.movedFrom,'the lead holds the new time too');
  await openLead(page,c.ws,'Cara Calendar');
  await page.locator('[data-section="leads"]').getByText(label).first().waitFor({timeout:15000}).catch(()=>{});
  check((await page.locator('[data-section="leads"]').innerText()).includes(label),'the lead shows the time moved on Calendar');
  consoleClean(watch,'Move from Calendar');
  await context.close();
 }},
 // Build six: the Move booking switch ("Let your team move bookings", Calendar, Moving bookings). Switched off on
 // Calendar while a Move booking window is open: the window shows the server's refusal, the buttons go from the lead and
 // from Calendar, and a direct API move is refused with nothing changed and nothing sent. A team member cannot change it.
 // Switched back on, Move booking is offered again and a move works.
 {name:'Move booking switch: off hides Move booking and the server refuses; on again moves',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'move-switch');
  const tess=c.seeded.bookings.tess;
  const OFF='Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under Moving bookings.';
  const mails=()=>outbox().filter(m=>m.to==='tess@example.invalid'&&/has moved/.test(m.subject)).length;
  const listed=async()=>(await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'list',from:new Date(Date.now()-86400000).toISOString(),to:new Date(Date.now()+20*86400000).toISOString()})).data;
  const tessNow=async()=>(await calendarItems(page,c.ws)).find(r=>r.id===tess.id);
  check((await listed()).moveEnabled===true,'an existing workspace with no setting saved has moving bookings on');
  // A team member (not an owner or admin) is refused.
  const team=await personPage(c.browser,member);
  const memberTry=await api(team.page,'manageInternalCalendar',{workspaceId:c.ws,action:'setMoveSwitch',on:false});
  check(memberTry.status===403&&(await listed()).moveEnabled===true,'a team member cannot switch it off',memberTry.status+' '+JSON.stringify(memberTry.data).slice(0,120));
  await team.context.close();
  // The owner opens Move booking on the lead, then switches moving bookings off on Calendar in another tab.
  await openLead(page,c.ws,tess.name);
  await page.getByRole('button',{name:'Move booking'}).click();
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await chooseDay(dialog,c.seeded.open[5]);
  // 15/12/2026 QA, item 4: the chosen day is written out in UK form under the field, whatever the browser's language.
  const dayWords=(await dialog.locator('[data-date-words]').innerText()).trim();
  check(dayWords===dateWords(c.seeded.open[5])&&/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+ \d{4}$/.test(dayWords)&&(await dialog.locator('input[type=date]').getAttribute('aria-describedby')||'').length>0,'Move booking writes the chosen day out in UK form beside the Day field',dayWords);
  await timeButtons(dialog).first().click();
  // Auditor N1: a third tab shows the lead (with Move booking) before the switch goes off, and is not reloaded.
  const stale=await context.newPage();stale.setDefaultTimeout(30000);stale.setDefaultNavigationTimeout(120000);const staleWatch=watchConsole(stale,'move-switch-stale');
  await openLead(stale,c.ws,tess.name);
  // The lead's booking loads after the row opens, so wait for Move booking rather than counting at once.
  await stale.getByRole('button',{name:'Move booking'}).waitFor({timeout:15000}).catch(()=>{});
  check(await stale.getByRole('button',{name:'Move booking'}).count()===1,'a second lead tab, opened while the switch is on, offers Move booking');
  const other=await context.newPage();other.setDefaultTimeout(30000);other.setDefaultNavigationTimeout(120000);const otherWatch=watchConsole(other,'move-switch-calendar');
  await openCalendar(other,c.ws);
  const toggle=other.getByRole('switch',{name:/Let your team move bookings/});
  await toggle.scrollIntoViewIfNeeded();
  check(await other.getByRole('heading',{name:'Moving bookings'}).isVisible()&&await toggle.isChecked()&&await toggle.isEnabled(),'Calendar shows "Let your team move bookings" under Moving bookings, on');
  const card=other.locator('[data-booking-move-switch]');
  check((await card.innerText()).includes('Owners and admins can move a confirmed booking to another free time, and the visitor is emailed the new time.'),'the switch is explained in one line');
  // 15/12/2026 QA, item 3: the console's switch (not a checkbox), its whole label clickable and at least 44px tall.
  const switchLabel=card.locator('[data-move-switch-label]'),labelBox=await switchLabel.boundingBox();
  check(await card.locator('input[type=checkbox]').count()===0&&(await toggle.getAttribute('aria-checked'))==='true'&&labelBox&&labelBox.height>=44,'the switch is a real on/off switch with a tap target at least 44px tall',JSON.stringify(labelBox));
  await toggle.click();
  await card.getByRole('status').filter({hasText:'Saved.'}).waitFor({timeout:15000}).catch(()=>{});
  // Changed (15/12/2026 QA, item 1): this asserted "Saved." followed by the Off sentence, which repeated the Off line
  // directly above it. The confirmation is now just "Saved." and the effect is said once, by the Off line.
  const offText=await card.innerText();
  check(!(await toggle.isChecked())&&(await card.getByRole('status').innerText()).trim()==='Saved.'&&/Off: Move booking is hidden on Calendar and Leads, and no booking can be moved\./.test(offText)&&offText.split('no booking can be moved.').length===2,'switching it off is saved, confirmed with just "Saved." and the effect is said once',offText.replace(/\s+/g,' ').slice(0,200));
  check((await listed()).moveEnabled===false,'the server holds the switch off');
  await shot(other,'move-switch-off');
  textChecks('Calendar with the switch off',await other.locator('[data-section="calendar"]').innerText());
  // Back in the open window: the move is refused, shown as an alert, and nothing changes.
  await moveConfirm(dialog).click();
  const alert=dialog.locator('[role=alert]');await alert.waitFor({timeout:15000}).catch(()=>{});
  check((await alert.innerText().catch(()=>''))===OFF,'the open Move booking window shows the refusal as an alert',await alert.innerText().catch(()=>'no alert'));
  check(await dialog.count()===1,'the window stays open with the reason');
  await shot(page,'move-switch-refused-in-window');
  let row=await tessNow();
  check(Date.parse(row.start)===Date.parse(tess.start)&&!row.movedFrom,'the booking keeps its time on the server');
  await dialog.getByRole('button',{name:'Keep current time'}).click();await dialog.waitFor({state:'detached',timeout:10000}).catch(()=>{});
  check(!(await page.getByRole('button',{name:'Move booking'}).count())&&(await page.locator('[data-section="leads"]').innerText()).includes(OFF),'after the refusal, the lead in that tab hides Move booking and says why without a reload');
  // Auditor N1: the tab that has not been reloaded still shows Move booking. Pressing it opens the window straight onto
  // the reason (the first request for times is refused), with no day or times to choose, and the button goes.
  await stale.bringToFront();await stale.getByRole('button',{name:'Move booking'}).click();
  const staleDialog=moveDialog(stale);await staleDialog.waitFor({timeout:10000});
  const staleAlert=staleDialog.locator('[role=alert]');await staleAlert.waitFor({timeout:15000}).catch(()=>{});
  check((await staleAlert.innerText().catch(()=>''))===OFF&&!(await staleDialog.locator('input').count())&&!(await moveConfirm(staleDialog).count())&&!/Checking/.test(await staleDialog.innerText()),'N1: Move booking pressed in a tab opened before the switch went off opens straight onto the reason, with nothing to choose',(await staleDialog.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,200));
  check(!(await stale.getByRole('button',{name:'Move booking'}).count())&&(await stale.locator('[data-section="leads"]').innerText()).includes(OFF),'N1: that tab hides Move booking at once and says why, so it cannot be pressed again');
  await shot(stale,'move-switch-stale-tab-refused');
  await staleDialog.getByRole('button',{name:'Keep current time'}).click();await staleDialog.waitFor({state:'detached',timeout:10000}).catch(()=>{});
  consoleClean(staleWatch,'Move booking switch (tab opened before it went off)',['403']);await stale.close();
  // The lead, reloaded, offers no Move booking and says why.
  await openLead(page,c.ws,tess.name);
  await page.locator('[data-section="leads"]').getByText(OFF).first().waitFor({timeout:15000}).catch(()=>{});
  check(!(await page.getByRole('button',{name:'Move booking'}).count())&&(await page.locator('[data-section="leads"]').innerText()).includes(OFF),'switched off: the lead offers no Move booking and says why');
  await shot(page,'move-switch-off-lead');
  // 15/12/2026 QA, item 2: "Moving bookings" in the reason is a link for an owner. On a phone the card is far down a
  // long Calendar page, so the link must open Calendar, scroll the card into view and put focus on the switch.
  const reasonLink=page.locator('[data-section="leads"] [data-move-switch-link]').first();
  check((await reasonLink.innerText()).trim()==='Moving bookings','the reason links "Moving bookings" for an owner');
  const desk=page.viewportSize();await page.setViewportSize({width:390,height:844});
  await reasonLink.click();
  const landed=()=>page.evaluate(()=>{const el=document.activeElement,r=el?.getBoundingClientRect();return {role:el?.getAttribute('role'),name:el?.getAttribute('aria-labelledby')?document.getElementById(el.getAttribute('aria-labelledby'))?.textContent:'',inView:!!r&&r.top>=0&&r.bottom<=innerHeight,section:new URLSearchParams(location.search).get('section'),y:scrollY};});
  const at=await until(async()=>{const s=await landed();return s.role==='switch'&&s.inView?s:null;},15000,'the switch to be focused in view').catch(async()=>landed());
  check(at.role==='switch'&&at.name==='Let your team move bookings'&&at.inView&&at.section==='calendar'&&at.y>0,'on a phone the link opens Calendar, scrolls the card into view and focuses the switch',JSON.stringify(at));
  await shot(page,'move-switch-link-phone');
  if(desk)await page.setViewportSize(desk);
  // Calendar: the booking window offers no Move booking either.
  await openCalendar(other,c.ws);
  const event=await calendarBooking(other,tess.name);await event.click();
  const detail=other.getByRole('dialog',{name:tess.name});await detail.waitFor({timeout:10000});
  check(!(await detail.getByRole('button',{name:/Move/}).count())&&(await detail.innerText()).includes(OFF),'switched off: the Calendar booking offers no Move booking and says why');
  await shot(other,'move-switch-off-calendar');
  // The same link in the Calendar booking window closes the window and focuses the switch on this page.
  await detail.locator('[data-move-switch-link]').click();await detail.waitFor({state:'detached',timeout:5000}).catch(()=>{});
  const onCal=await until(async()=>{const s=await other.evaluate(()=>{const el=document.activeElement,r=el?.getBoundingClientRect();return {role:el?.getAttribute('role'),inView:!!r&&r.top>=0&&r.bottom<=innerHeight};});return s.role==='switch'&&s.inView?s:null;},10000,'the switch to be focused').catch(()=>null);
  check(!!onCal&&!(await detail.count()),'on Calendar the link in the booking window closes it and focuses the switch in view');
  // A direct API move is refused, and so is asking for free times; nothing changes and nothing is sent.
  const times=await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'moveTimes',bookingId:tess.id,date:c.seeded.open[5]});
  check(times.status===403&&times.data.error===OFF,'switched off: the server refuses to list times',times.status+' '+JSON.stringify(times.data).slice(0,160));
  const direct=await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'move',bookingId:tess.id,start:new Date(Date.parse(tess.start)+86400000).toISOString(),idempotencyKey:'switched-off-move-0001'});
  check(direct.status===403&&direct.data.error===OFF,'switched off: a direct API move is refused',direct.status+' '+JSON.stringify(direct.data).slice(0,160));
  row=await tessNow();
  check(Date.parse(row.start)===Date.parse(tess.start)&&!row.movedFrom&&mails()===0,'nothing moved and no email was sent',JSON.stringify({start:row.start,movedFrom:row.movedFrom,mails:mails()}));
  // Switched back on from Calendar: Move booking is offered again and a move works.
  const toggleAgain=other.getByRole('switch',{name:/Let your team move bookings/});
  // Switched back on by its label text rather than the switch itself: the whole label is clickable.
  await toggleAgain.scrollIntoViewIfNeeded();await other.locator('[data-move-switch-label] strong').click();
  await other.locator('[data-booking-move-switch]').getByRole('status').filter({hasText:'Saved.'}).waitFor({timeout:15000}).catch(()=>{});
  check(await toggleAgain.isChecked()&&(await listed()).moveEnabled===true,'switching it back on is saved');
  const again=await calendarBooking(other,tess.name);await again.click();
  check(await other.getByRole('dialog',{name:tess.name}).getByRole('button',{name:'Move booking'}).count()===1,'switched on: the Calendar booking offers Move booking again');
  await other.keyboard.press('Escape');
  await openLead(page,c.ws,tess.name);
  await page.getByRole('button',{name:'Move booking'}).click();
  const reopened=moveDialog(page);await reopened.waitFor({timeout:10000});
  await chooseDay(reopened,c.seeded.open[5]);
  const time=timeButtons(reopened).first(),label=(await time.innerText()).trim();
  await time.click();await moveConfirm(reopened).click();
  await reopened.waitFor({state:'detached',timeout:20000}).catch(()=>{});
  check(!(await reopened.count()),'switched on: the move is made from the lead and the window closes');
  await until(async()=>/moved from/i.test(await page.locator('[data-section="leads"]').innerText()),15000,'the lead to show the move').catch(()=>{});
  check(/Moved from/.test(await page.locator('[data-section="leads"]').innerText()),'the lead shows "Moved from"');
  row=await tessNow();
  check(londonClock(row.start)===label&&!!row.movedFrom,'the server holds the new time',JSON.stringify(row).slice(0,160));
  await until(()=>mails()===1,10000,'the visitor email').catch(()=>{});
  check(mails()===1,'the visitor is emailed the new time once',String(mails()));
  consoleClean(watch,'Move booking switch',['403']);consoleClean(otherWatch,'Move booking switch (Calendar tab)');
  await context.close();
 }},
 // A slow answer for the booking's own day arriving after the answer for the day the owner chose. The window shows
 // times only (no day), so any times it shows must be the chosen day's. Made repeatable by holding the first answer back.
 {name:'Move booking: changing the day while the first times are loading',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'day-race');
  const sam=c.seeded.bookings.sam,target=c.seeded.open[6];
  // The server refuses a time that is not on the day the window says was chosen (409), and the booking keeps its time.
  const other=c.seeded.open[5];
  const offered=(await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'moveTimes',bookingId:sam.id,date:target})).data.times||[];
  const wrong=offered[0]&&await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'move',bookingId:sam.id,start:offered[0].start,date:other,idempotencyKey:'wrong-day-'+Date.now().toString(36)+'-key'});
  check(wrong?.status===409&&/not on the day you chose/.test(wrong.data?.error||''),'the server refuses a time not on the chosen day with 409',JSON.stringify(wrong||{}).slice(0,200));
  check(Date.parse((await leadDetail(page,c.ws,sam.lead)).data.booking?.start)===Date.parse(sam.start),'the refused booking keeps its time');
  let held=false;
  await page.route('**/api/functions/manageInternalCalendar',async route=>{const body=route.request().postData()||'';if(!held&&/"moveTimes"/.test(body)&&!body.includes(target)){held=true;await wait(3000);}await route.continue();});
  await openLead(page,c.ws,'Sam Slow');
  await page.getByRole('button',{name:'Move booking'}).click();
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await dialog.locator('input[type=date]').fill(target);
  await wait(5000);await until(async()=>!(await dialog.getByText('Checking free times…').count()),20000,'the times');
  const shown=(await timeButtons(dialog).allInnerTexts()).map(t=>t.trim());
  const own=(await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'moveTimes',bookingId:sam.id})).data.times.map(t=>londonClock(t.start));
  const chosen=(await api(page,'manageInternalCalendar',{workspaceId:c.ws,action:'moveTimes',bookingId:sam.id,date:target})).data.times.map(t=>londonClock(t.start));
  check(await dialog.locator('input[type=date]').inputValue()===target,'the Day field shows the chosen day');
  const stale=JSON.stringify(shown)===JSON.stringify(own)&&JSON.stringify(own)!==JSON.stringify(chosen);
  check(!stale&&JSON.stringify(shown)===JSON.stringify(chosen),'the times shown are the chosen day\'s, not the booking\'s own day that answered late','shown '+shown.join(',')+'; chosen day '+chosen.join(',')+'; own day '+own.join(','));
  await shot(page,'move-day-race');
  if(shown.length){
   await timeButtons(dialog).first().click();await moveConfirm(dialog).click();
   await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
   const after=(await leadDetail(page,c.ws,sam.lead)).data.booking;
   check(ukDate(after.start)===ukDate(target+'T12:00:00Z'),'the booking moves to the day the Day field showed ('+ukDate(target+'T12:00:00Z')+')','moved to '+ukDate(after.start)+' '+londonClock(after.start));
  }
  await page.unroute('**/api/functions/manageInternalCalendar');
  consoleClean(watch,'Day changed while loading',['409']);
  await context.close();
 }},
 {name:'Phone width 390px: Conversations, Delete and Move booking',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner,{width:390,height:844,mobile:true});const watch=watchConsole(page,'phone');
  await openConversations(page,c.ws);
  await noHorizontalScroll(page,'Conversations @390');
  await reachable(page,page.getByRole('button',{name:'Load more'}),'Load more @390');
  await search(page,'Enquiry 2');
  await noHorizontalScroll(page,'Conversations search results @390');
  await shot(page,'phone-conversations');
  const deleteButton=page.getByRole('button',{name:'Delete conversation'});
  if(!await reachable(page,deleteButton,'Delete conversation @390'))await deleteButton.dispatchEvent('click');else await deleteButton.tap();
  const del=page.getByRole('dialog',{name:'Delete this conversation?'});await del.waitFor({timeout:10000});
  await noHorizontalScroll(page,'Delete dialog @390');
  await reachable(page,del.getByRole('button',{name:'Delete conversation'}),'Delete dialog: Delete conversation @390');
  await reachable(page,del.getByRole('button',{name:'Cancel'}),'Delete dialog: Cancel @390');
  await shot(page,'phone-delete-dialog');
  await del.getByRole('button',{name:'Cancel'}).dispatchEvent('click');
  await openLead(page,c.ws,'Mia Mobile');
  const opener=page.getByRole('button',{name:'Move booking'});await opener.waitFor({timeout:15000});
  await noHorizontalScroll(page,'Lead with a booking @390');
  if(!await reachable(page,opener,'Move booking on the lead @390'))await opener.dispatchEvent('click');else await opener.tap();
  const dialog=moveDialog(page);await dialog.waitFor({timeout:10000});
  await chooseDay(dialog,c.seeded.open[4]);
  await noHorizontalScroll(page,'Move booking dialog @390');
  const time=timeButtons(dialog).last();await reachable(page,time,'a free time @390');
  await time.dispatchEvent('click');
  await reachable(page,moveConfirm(dialog),'Move booking @390');
  await reachable(page,dialog.getByRole('button',{name:'Keep current time'}),'Keep current time @390');
  await shot(page,'phone-move-dialog');
  await moveConfirm(dialog).dispatchEvent('click');
  await dialog.waitFor({state:'detached',timeout:20000}).catch(()=>{});
  check(!(await dialog.count()),'a move can be made at phone width');
  await openCalendar(page,c.ws);
  await noHorizontalScroll(page,'Calendar @390');
  await shot(page,'phone-calendar');
  consoleClean(watch,'Phone width');
  await context.close();
 }}, // In-console help, Ask Detent (feat/help). The header button opens a side panel over the current screen; Talk to a
 // person raises one support request (source ask_detent) with the conversation and the screen.
 {name:'Ask Detent: the header button is on customer screens only',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'help-placement');
  for(const id of ['conversations','calendar','leads','support']){
   await section(page,id,c.ws);await page.locator('[data-section="'+id+'"]').waitFor({timeout:30000}).catch(()=>{});
   check(await helpButton(page).waitFor({timeout:15000}).then(()=>true,()=>false),'Ask Detent is in the header on '+id);
  }
  await page.goto(origin+'/ask-detent',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'Ask Detent',level:1}).waitFor({timeout:30000});await settle(page);
  check(!(await helpButton(page).count()),'the Ask Detent page itself has no header button (it is the help)');
  consoleClean(watch,'Ask Detent placement');
  await context.close();
  // The visitor's chat on the business website never offers it.
  const visitorContext=await c.browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1,locale:'en-GB'});const visitor=await visitorContext.newPage();
  await visitor.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
  await visitor.getByRole('button',{name:'Chat with the AI assistant'}).click();
  const frame=visitor.frameLocator('iframe[title="AI assistant"]');await frame.locator('textarea[aria-label="Your question"]').waitFor({timeout:60000});
  const inWidget=await frame.locator('button,a').filter({hasText:/Ask Detent/}).count()+await visitor.locator('button,a').filter({hasText:/Ask Detent/}).count();
  check(inWidget===0,'the visitor widget has no Ask Detent button',String(inWidget));
  await visitorContext.close();
  // Detent staff in the Command Centre, including inside a customer's workspace, get no header button.
  const staff=await personPage(c.browser,staffOwner);const staffWatch=watchConsole(staff.page,'help-staff');
  for(const [path,label] of [['/admin','the Command Centre home'],['/admin/customers/'+encodeURIComponent(c.ws),'a customer workspace opened by staff']]){
   await staff.page.goto(origin+path,{waitUntil:'domcontentloaded'});await staff.page.locator('header').first().waitFor({timeout:30000});await settle(staff.page);
   check(new URL(staff.page.url()).pathname===path&&!(await helpButton(staff.page).count()),'staff: no Ask Detent header button on '+label,staff.page.url());
  }
  consoleClean(staffWatch,'Ask Detent placement (staff)');
  await staff.context.close();
 }},
 {name:'Ask Detent: keyboard only, Escape and focus return',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'help-keyboard');
  await openCalendar(page,c.ws);
  const opener=helpButton(page);
  await opener.focus();await page.keyboard.press('Enter');
  const dialog=helpDialog(page);
  check(await dialog.waitFor({timeout:10000}).then(()=>true,()=>false),'Enter on Ask Detent opens the help panel');
  check(await page.evaluate(()=>!!document.activeElement?.closest('[role=dialog]')),'focus moves into the panel');
  check(/You are on Calendar/.test(await dialog.innerText()),'the panel says which screen the customer is on');
  check(await page.locator('[data-section="calendar"]').count()===1,'the screen underneath stays open');
  await dialogChecks(page,dialog,'Ask Detent help');
  await page.keyboard.press('Escape');
  check(await dialog.waitFor({state:'hidden',timeout:5000}).then(()=>true,()=>false),'Escape closes the panel');
  const afterEscape=await focusText(page);
  check(/^BUTTON:Ask Detent/.test(afterEscape),'after Escape, focus is back on Ask Detent',afterEscape);
  await page.keyboard.press('Enter');await dialog.waitFor({timeout:10000});
  await dialog.getByRole('button',{name:'Close help'}).focus();await page.keyboard.press('Enter');
  await dialog.waitFor({state:'hidden',timeout:5000}).catch(()=>{});
  const afterClose=await focusText(page);
  check(/^BUTTON:Ask Detent/.test(afterClose),'after Close help, focus is back on Ask Detent',afterClose);
  consoleClean(watch,'Ask Detent keyboard');
  await context.close();
 }},
 {name:'Ask Detent: ask, No, Talk to a person, one request on a double click, Support shows it',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner);const watch=watchConsole(page,'help-handoff');
  const before=((await api(page,'manageSupportRequests',{action:'list',workspaceId:c.ws})).data.requests||[]).filter(r=>r.source==='ask_detent').length;
  await openCalendar(page,c.ws);
  await helpButton(page).click();const dialog=helpDialog(page);await dialog.waitFor({timeout:10000});
  // The real path: with the provider stub there is no model, so the answer cannot be checked and a person is offered.
  await askHelp(dialog,'How do I block a day off in the calendar?');
  check(/A person at Detent support can look at it with you/.test(await dialog.innerText()),'an answer that could not be checked offers Talk to a person');
  // "Did this help?" shows only under a checked (grounded) answer, which needs a real model. This one answer is replaced
  // in the browser with a grounded one so the Yes/No controls can be tested; everything after it is the real server.
  await page.route('**/api/functions/askDetent',async route=>{
   if(!/"action":"ask"/.test(route.request().postData()||''))return route.continue();
   await route.fulfill({json:{answer:'Open Calendar and choose Block time for the day you are closed.',sources:[],grounded:true,style:'written'}});
  });
  await dialog.getByRole('button',{name:'New conversation'}).click();
  await askHelp(dialog,'How do I close the diary for a bank holiday?');
  await page.unroute('**/api/functions/askDetent');
  const rating=dialog.getByRole('group',{name:'Did this help?'});
  check(await rating.count()===1,'a checked answer asks "Did this help?"');
  await rating.getByRole('button',{name:'No'}).focus();await page.keyboard.press('Enter');
  const offerFocus=await focusText(page);
  check(/Sorry that did not help/.test(await dialog.innerText())&&/^P:Sorry that did not help/.test(offerFocus),'No offers a person and moves focus to the offer',offerFocus);
  const talk=dialog.getByRole('log').getByRole('button',{name:'Talk to a person'});
  check(await talk.count()===1,'the offer has a Talk to a person button');
  await talk.focus();await page.keyboard.press('Enter');
  const send=dialog.getByRole('button',{name:'Send to Detent support'});
  check(await send.waitFor({timeout:5000}).then(()=>true,()=>false),'Talk to a person opens the hand-off form');
  const formFocus=await focusText(page);
  check(/^H3:Talk to a person/.test(formFocus),'focus moves into the hand-off form (its heading)',formFocus);
  check(await dialog.getByLabel('Subject').inputValue()==='How do I close the diary for a bank holiday?','the subject is filled in from the question');
  await shot(page,'help-handoff-form');
  await send.dblclick();
  const reference=await dialog.locator('[data-reference]').first().waitFor({timeout:20000}).then(()=>dialog.locator('[data-reference]').first().innerText(),()=>'');
  check(/^SR-\d{6}-[0-9A-F]{6}$/.test(reference),'the request reference is shown',reference);
  const doneText=await dialog.innerText();
  check(/Detent aims to send a first reply within \d+ (business )?hours?/.test(doneText),'the first reply time from the SLA is shown',doneText.match(/Detent aims[^.]*\./)?.[0]||'');
  const doneFocus=await focusText(page);
  check(/^H3:Request sent to Detent support/.test(doneFocus),'focus moves to the success heading',doneFocus);
  await wait(1500);// a second request from the double click would have landed by now
  const mine=((await api(page,'manageSupportRequests',{action:'list',workspaceId:c.ws})).data.requests||[]).filter(r=>r.source==='ask_detent');
  check(mine.length===before+1&&mine[0].reference===reference&&mine[0].help_screen==='calendar','a double click raises exactly one request, with the screen',mine.length+' (before '+before+')');
  await shot(page,'help-handoff-sent');
  textChecks('Ask Detent hand-off',doneText);
  await dialog.getByRole('link',{name:'Follow replies in Support'}).click();
  const card=page.locator('[data-request="'+reference+'"]');
  check(await card.waitFor({timeout:20000}).then(()=>true,()=>false),'Follow replies in Support shows the request on the Support page');
  check(/From Ask Detent · Calendar screen/.test(await card.innerText().catch(()=>'')),'the Support page marks it "From Ask Detent" with the screen',(await card.innerText().catch(()=>'')).slice(0,160));
  await shot(page,'help-support-page');
  consoleClean(watch,'Ask Detent hand-off');
  await context.close();
 }},
 {name:'Ask Detent: a team member is told who can raise a request',run:async c=>{
  const owner=await personPage(c.browser,c.owner);
  const count=async()=>((await api(owner.page,'manageSupportRequests',{action:'list',workspaceId:c.ws})).data.requests||[]).length;
  const before=await count();
  const {context,page}=await personPage(c.browser,member);const watch=watchConsole(page,'help-member');
  // A team member has assistant access only: the portal shows them no workspace screens, so there may be no header
  // button. Ask Detent is in their menu either way; the header panel is used when it is there, else the Ask Detent page.
  await page.goto(origin+'/portal',{waitUntil:'domcontentloaded'});await settle(page);
  check(await page.getByRole('navigation',{name:'Workspace sections'}).getByRole('link',{name:'Ask Detent'}).isVisible(),'a team member has Ask Detent in the menu');
  let dialog;
  if(await helpButton(page).count()){await helpButton(page).click();dialog=helpDialog(page);await dialog.waitFor({timeout:10000});}
  else{note('A team member sees no workspace screens, so no Ask Detent header button; the Ask Detent page is used.');await page.goto(origin+'/ask-detent',{waitUntil:'domcontentloaded'});dialog=page.locator('main');await dialog.getByLabel('Your question').waitFor({timeout:30000});}
  await askHelp(dialog,'How do I change the opening hours?');
  await dialog.getByRole('log').getByRole('button',{name:'Talk to a person'}).first().click();
  const send=dialog.getByRole('button',{name:'Send to Detent support'});
  if(await send.waitFor({timeout:5000}).then(()=>true,()=>false))await send.click();
  const who=/Only the account owner or a customer administrator can raise a support request with Detent/;
  check(await until(async()=>who.test(await dialog.innerText()),15000,'the who-can message').then(()=>true,()=>false),'the team member sees who can raise a request');
  await shot(page,'help-member');
  check(await count()===before,'no request is raised for a team member');
  consoleClean(watch,'Ask Detent (team member)',['403']);
  await context.close();await owner.context.close();
 }},
 {name:'Ask Detent: phone width 390px',run:async c=>{
  const {context,page}=await personPage(c.browser,c.owner,{width:390,height:844,mobile:true});const watch=watchConsole(page,'help-phone');
  await openCalendar(page,c.ws);
  const opener=helpButton(page);
  if(!await reachable(page,opener,'Ask Detent @390'))await opener.dispatchEvent('click');else await opener.tap();
  const dialog=helpDialog(page);await dialog.waitFor({timeout:10000});
  await noHorizontalScroll(page,'Ask Detent panel @390');
  await reachable(page,dialog.getByRole('button',{name:'Close help'}),'Close help @390');
  // The send button is enabled only with a question typed, so it is measured before the question is sent.
  await dialog.getByLabel('Your question').fill('How do I add a team member?');
  await reachable(page,dialog.getByRole('button',{name:'Ask Detent',exact:true}),'Ask Detent (send question) @390');
  await askHelp(dialog,'How do I add a team member?');
  const talk=dialog.getByRole('log').getByRole('button',{name:'Talk to a person'}).first();
  if(!await reachable(page,talk,'Talk to a person @390'))await talk.dispatchEvent('click');else await talk.tap();
  const send=dialog.getByRole('button',{name:'Send to Detent support'});await send.waitFor({timeout:5000});
  await noHorizontalScroll(page,'Ask Detent hand-off form @390');
  await reachable(page,send,'Send to Detent support @390');
  // exact: guide buttons in the library below have titles containing "cancel".
  await reachable(page,dialog.getByRole('button',{name:'Cancel',exact:true}),'Cancel @390');
  await shot(page,'help-phone');
  consoleClean(watch,'Ask Detent at 390px');
  await context.close();
 }},
];

let code=0;
try{await main();}
catch(error){failures++;findings.push('run stopped: '+scrub(String(error?.message||error)).slice(0,800));console.log('FAIL run stopped: '+scrub(String(error?.message||error)).slice(0,800));}
finally{
 await stopAll();
 console.log('\n'+passes+' passed, '+failures+' failed.'+(shots?' Screenshots: '+shots:''));
 if(findings.length)console.log('Findings:\n - '+findings.join('\n - '));
 if(!process.env.E2E_KEEP)rmSync(dir,{recursive:true,force:true});
 code=Math.min(failures,100);
}
process.exit(code);
