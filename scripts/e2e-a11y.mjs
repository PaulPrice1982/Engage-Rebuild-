// v0.7 accessibility check of the visitor chat in a real browser (docs/reviews/REVIEW-A11Y.md, H1 to H4, M1, M2), and
// the launcher's own keyboard focus ring (RC2.1). Build six: the labelled Start voice conversation button and the chat
// button with the customer's logo, by keyboard and accessible name.
//
//   node --import tsx scripts/e2e-a11y.mjs
//
// Seeds a throwaway SQLite database with the bridal workspace (scripts/e2e-booking-seed.ts), starts the API with the
// provider stub (never a real model) and the Vite front end, and serves a plain host page on another origin carrying the
// real embed code from buildSnippet.js. Uses the pre-installed Playwright and Chromium. Nothing is sent anywhere else.
// Environment (all optional): E2E_API_PORT (3123), E2E_WEB_PORT (5223), E2E_HOST_PORT (5323), E2E_SHOTS (screenshot
// folder). The exit code is the number of failed checks (capped at 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {createServer as httpServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {buildSnippet} from '../src/components/embed/buildSnippet.js';
// 15/12/2026: Chromium starts in UK English (--lang=en-GB, LANG=en_GB.UTF-8), so navigator.language, Intl defaults and
// native date fields read as they do for a UK owner, and screenshots match. A context's own locale still wins.
const UK_BROWSER={args:['--lang=en-GB'],env:{...process.env,LANG:'en_GB.UTF-8',LANGUAGE:'en_GB:en'}};

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const apiPort=Number(process.env.E2E_API_PORT||3123),webPort=Number(process.env.E2E_WEB_PORT||5223),hostPort=Number(process.env.E2E_HOST_PORT||5323);
const dir=mkdtempSync(join(tmpdir(),'engage-a11y-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort,hostOrigin='http://127.0.0.1:'+hostPort;
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:hostOrigin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),PROVIDER_STUB_FIRST_MS:'50',PROVIDER_STUB_ANSWER_MS:'50',ANSWER_CACHE:'off',ANSWER_WARM:'off'};
const started=[];let failures=0,passes=0;
const check=(ok,label,detail='')=>{if(ok){passes++;console.log('ok   '+label);}else{failures++;console.log('FAIL '+label+(detail?' ('+detail+')':''));}return ok;};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test,ms,label){const end=Date.now()+ms;let last;while(Date.now()<end){try{const v=await test();if(v)return v;}catch(error){last=error;}await wait(200);}throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));}
function run(args,{wait:waitFor=false}={}){
 const child=spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!waitFor){started.push(child);return {child,output:()=>out};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+out.slice(-2000)))));
}
async function stopAll(){for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}}
const SEED=`
import {seedBridalWorkspace} from './scripts/e2e-booking-seed.ts';
import {closeDatabase} from './server/runtime/store.ts';
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN});
console.log(JSON.stringify({key:workspace.embed_key}));
await closeDatabase();
`;

// What has focus: on the host page (through the launcher's shadow root) and inside the chat frame.
const hostFocus=page=>page.evaluate(()=>{const a=document.activeElement;if(a?.id==='detent-engage-widget'){const inner=a.shadowRoot?.activeElement;return inner?inner.tagName+':'+(inner.getAttribute('aria-label')||''):'host';}return a?a.tagName:'none';});
const frameFocus=frame=>frame.evaluate(()=>{const a=document.activeElement;return a?a.tagName+':'+(a.getAttribute('aria-label')||a.textContent.trim().slice(0,40)):'none';});
const chatFrame=async page=>{const handle=await until(async()=>page.$('#detent-engage-widget >> iframe'),20000,'the chat frame');return handle.contentFrame();};
async function openChat(page){
 await page.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
 const launcher=page.getByRole('button',{name:'Chat with the AI assistant'});
 await launcher.waitFor({timeout:30000});
 await launcher.focus();await page.keyboard.press('Enter');
 const frame=await chatFrame(page);
 await frame.locator('textarea[aria-label="Your question"]').waitFor({timeout:60000});
 return frame;
}

let browser;
try{
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"key"')));
 const api=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,60000,'the API ('+api.output().slice(-500)+')');
 const {createServer}=await import('vite');
 const react=(await import('@vitejs/plugin-react')).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
  server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();
 started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 const page=`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic bridal shop</title></head><body><main><h1>Synthetic bridal shop</h1><p>Test page for the accessibility check.</p><a href="#top">A link on the shop's page</a></main>${buildSnippet(origin,seeded.key)}</body></html>`;
 const host=httpServer((req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(page);});
 await new Promise(r=>host.listen(hostPort,'127.0.0.1',r));
 started.push({exitCode:null,kill:()=>host.close(),on:(_e,done)=>host.close(()=>done())});

 const {chromium}=createRequire(import.meta.url)('playwright');
 browser=await chromium.launch(UK_BROWSER);

 // Laptop: H1 (focus into the chat, Tab order), H2 (focus kept after a message and on form steps), H3 (focus ring), M1.
 {const context=await browser.newContext({viewport:{width:1280,height:800}});const p=await context.newPage();
  const frame=await openChat(p);
  await until(async()=>/TEXTAREA:Your question/.test(await frameFocus(frame)),10000,'focus in the question box').catch(()=>{});
  check(/IFRAME/.test(await p.evaluate(()=>document.activeElement?.id==='detent-engage-widget'?document.activeElement.shadowRoot.activeElement?.tagName:document.activeElement?.tagName))&&/TEXTAREA:Your question/.test(await frameFocus(frame)),'H1: opening the chat puts focus in the question box',await frameFocus(frame));
  check(await p.getByRole('button',{name:'Close chat'}).count()===1,'M1: the open launcher is named "Close chat"');
  const box=frame.locator('textarea[aria-label="Your question"]');
  const log=frame.locator('[role="log"]');const before=await log.locator(':scope > div').count();
  await box.fill('What are your opening hours?');await box.press('Enter');
  check(/TEXTAREA:Your question/.test(await frameFocus(frame)),'H2: focus stays in the question box while the reply is on its way',await frameFocus(frame));
  await until(async()=>(await log.locator(':scope > div').count())>=before+2&&!(await box.getAttribute('aria-disabled')),60000,'the reply');
  check(/TEXTAREA:Your question/.test(await frameFocus(frame)),'H2: focus is still in the question box after the reply',await frameFocus(frame));
  check(await log.evaluate(e=>e.querySelectorAll('[role="status"],[role="alert"],[aria-live]').length===0&&e.getAttribute('aria-live')==='polite'),'L8: the conversation log is the only live region for the replies in it');
  // H3: the outline of a focused button.
  const talk=frame.getByRole('button',{name:'Talk to a person'});
  await box.focus();for(let i=0;i<12&&!/Talk to a person/.test(await frameFocus(frame));i++)await p.keyboard.press('Shift+Tab');
  const ring=await talk.evaluate(e=>{const s=getComputedStyle(e);return {style:s.outlineStyle,width:s.outlineWidth,colour:s.outlineColor};});
  check(/Talk to a person/.test(await frameFocus(frame))&&ring.style==='solid'&&ring.width==='2px'&&ring.colour==='rgb(14, 27, 42)','H3: the focused button has a 2px navy outline',JSON.stringify(ring));
  if(shots)await p.screenshot({path:join(shots,'focus-ring-laptop.png')});
  // H2 on the form: the booking form's heading takes focus, then each step's heading.
  await box.focus();await box.fill('Can I book a bridal appointment please?');await box.press('Enter');
  const form=frame.locator('section[aria-label="Book an appointment"]');
  await form.waitFor({timeout:60000});
  await until(async()=>/H2:Book an appointment/.test(await frameFocus(frame)),10000,'the form heading').catch(()=>{});
  check(/H2:Book an appointment/.test(await frameFocus(frame)),'H2: the booking form\'s heading takes focus when it opens',await frameFocus(frame));
  await form.locator('input[autocomplete="name"]').fill('Synthetic Amelia');
  await form.locator('input[type="email"]').fill('synthetic-amelia@example.invalid');
  await form.locator('input[type="tel"]').fill('07700 900123');
  const select=form.locator('select').first();if(await select.count())await select.selectOption({index:1}).catch(()=>{});
  await form.locator('input[type="checkbox"]').first().check();
  await form.getByRole('button',{name:/^Check appointment times$/}).click();
  await until(async()=>/H3:Next available appointment times/.test(await frameFocus(frame)),30000,'the times heading').catch(()=>{});
  check(/H3:Next available appointment times/.test(await frameFocus(frame)),'H2: after Check appointment times, focus is on the times step\'s heading',await frameFocus(frame));
  // Escape closes the chat and returns focus to the launcher.
  await p.keyboard.press('Escape');
  await until(async()=>/BUTTON/.test(await hostFocus(p)),5000,'the launcher').catch(()=>{});
  check(/BUTTON:Chat with the AI assistant/.test(await hostFocus(p)),'Escape closes the chat and focus returns to the launcher',await hostFocus(p));
  // H1: with the chat open, Tab from the launcher goes into the chat, not back to the page.
  await p.keyboard.press('Enter');await chatFrame(p);await p.getByRole('button',{name:'Close chat'}).focus();await p.keyboard.press('Tab');
  check(await p.evaluate(()=>document.activeElement?.id==='detent-engage-widget'&&document.activeElement.shadowRoot.activeElement?.tagName==='IFRAME'),'H1: Tab from the launcher goes into the open chat');
  await context.close();}

 // H4: short screens. The question box stays in view and the conversation keeps room.
 for(const [label,viewport] of [['iPhone landscape 844x390',{width:844,height:390}],['keyboard open 390x330',{width:390,height:330}],['200% zoom 640x400',{width:640,height:400}]]){
  const context=await browser.newContext({viewport,hasTouch:label.startsWith('keyboard')});const p=await context.newPage();
  const frame=await openChat(p);
  const sizes=await frame.evaluate(()=>{const box=document.querySelector('textarea[aria-label="Your question"]').getBoundingClientRect();const log=document.querySelector('[role="log"]').getBoundingClientRect();return {bottom:Math.round(box.bottom),height:window.innerHeight,log:Math.round(log.height),more:!!document.querySelector('details.kb-short-only')&&getComputedStyle(document.querySelector('details.kb-short-only')).display!=='none'};});
  check(sizes.bottom<=sizes.height,label+': the question box is inside the chat ('+sizes.bottom+' of '+sizes.height+'px)');
  check(sizes.log>=90,label+': the conversation keeps at least 90px ('+sizes.log+'px)');
  check(sizes.more,label+': Start a new conversation and Privacy and memory are under More');
  const panel=await p.evaluate(()=>{const r=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel').getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom)};});
  check(panel.top>=0&&panel.bottom<=viewport.height,label+': the chat panel fits the visible screen ('+panel.top+' to '+panel.bottom+'px)');
  if(shots)await p.screenshot({path:join(shots,'short-'+viewport.width+'x'+viewport.height+'.png')});
  await context.close();
 }
 // RC2.1: the launcher's own keyboard focus ring (white inside navy), on light, mid and dark host pages; none on a click.
 {const context=await browser.newContext({viewport:{width:1280,height:800}});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
  const launcher=p.getByRole('button',{name:'Chat with the AI assistant'});await launcher.waitFor({timeout:30000});
  const ringOf=()=>p.evaluate(()=>{const b=document.getElementById('detent-engage-widget').shadowRoot.querySelector('button');const s=getComputedStyle(b);return {shadow:s.boxShadow,outline:s.outlineStyle+' '+s.outlineWidth};});
  const lum=rgb=>{const [r,g,b]=rgb.match(/\d+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;};
  const contrast=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((m,n)=>n-m);return (x+0.05)/(y+0.05);};
  for(const background of ['#FFFFFF','#777777','#0E1B2A']){
   await p.evaluate(colour=>{document.body.style.background=colour;document.activeElement?.blur?.();},background);
   await p.getByRole('link',{name:"A link on the shop's page"}).focus();await p.keyboard.press('Tab');
   const ring=await ringOf(),page=await p.evaluate(()=>getComputedStyle(document.body).backgroundColor);
   const best=Math.max(contrast('rgb(255, 255, 255)',page),contrast('rgb(14, 27, 42)',page));
   check(/BUTTON:Chat with the AI assistant/.test(await hostFocus(p))&&ring.shadow.includes('rgb(255, 255, 255) 0px 0px 0px 3px')&&ring.shadow.includes('rgb(14, 27, 42) 0px 0px 0px 6px')&&best>=3,
    'RC2.1: Tab to the launcher shows a white and navy ring on a '+background+' page (best contrast '+best.toFixed(1)+':1)',JSON.stringify(ring));
   if(shots)await p.screenshot({path:join(shots,'launcher-focus-'+background.slice(1)+'.png'),clip:{x:1080,y:640,width:200,height:160}});
  }
  await p.evaluate(()=>{document.body.style.background='';document.activeElement?.blur?.();});
  await launcher.click();await chatFrame(p);await p.getByRole('button',{name:'Close chat'}).click();
  await until(async()=>/BUTTON:Chat with the AI assistant/.test(await hostFocus(p)),5000,'the launcher').catch(()=>{});
  const clicked=await ringOf();
  check(/BUTTON:Chat with the AI assistant/.test(await hostFocus(p))&&!clicked.shadow.includes('rgb(255, 255, 255)'),'RC2.1: a mouse click on the launcher shows no focus ring',JSON.stringify(clicked));
  await context.close();}
 // M2: Send is 44 by 44 on a touch screen.
 {const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});const p=await context.newPage();
  const frame=await openChat(p);
  const send=await frame.getByRole('button',{name:'Send'}).boundingBox();
  check(send&&Math.round(send.width)>=44&&Math.round(send.height)>=44,'M2: Send is at least 44 by 44 on a phone',send?Math.round(send.width)+'x'+Math.round(send.height):'');
  await context.close();}
 // Build six: the labelled Start voice conversation button (voice on and ready; the configuration answer is adjusted in
 // the browser, no voice provider is used) and the chat button with a logo, for keyboard and screen-reader users.
 {const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await context.route('https://logo.example.invalid/**',route=>route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#0E1B2A"/></svg>'}));
  await context.route('**/api/widget-config?*',async route=>{const response=await route.fetch();const json=await response.json();if(json?.status==='on')json.logoUrl='https://logo.example.invalid/logo.svg';await route.fulfill({response,json});});
  await context.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const json=await response.json();if(json?.config){json.config.voiceEnabled=true;json.config.voiceReady=true;}await route.fulfill({response,json});});
  const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
  const launcher=p.getByRole('button',{name:'Chat with the AI assistant',exact:true});await launcher.waitFor({timeout:30000});
  const logo=await until(async()=>p.evaluate(()=>{const i=document.getElementById('detent-engage-widget').shadowRoot.querySelector('button img');return i&&i.complete&&i.naturalWidth>0?{alt:i.getAttribute('alt')}:null;}),20000,'the logo on the chat button');
  check(logo.alt===''&&await launcher.count()===1,'build six: the chat button with a logo keeps the name "Chat with the AI assistant"; the logo is decorative (alt="")');
  await launcher.focus();await p.keyboard.press('Enter');
  const frame=await chatFrame(p);await frame.locator('textarea[aria-label="Your question"]').waitFor({timeout:60000});
  const voice=frame.getByRole('button',{name:'Start voice conversation',exact:true});
  check(await voice.count()===1&&await voice.isVisible(),'build six: one visible button named Start voice conversation');
  const box=frame.locator('textarea[aria-label="Your question"]');await box.focus();
  for(let i=0;i<12&&!/Start voice conversation/.test(await frameFocus(frame));i++)await p.keyboard.press('Shift+Tab');
  const ring=await voice.evaluate(e=>{const s=getComputedStyle(e);return {style:s.outlineStyle,width:s.outlineWidth};});
  check(/Start voice conversation/.test(await frameFocus(frame))&&ring.style==='solid'&&ring.width==='2px','build six: the voice button is reached with the keyboard and shows a 2px focus outline',JSON.stringify(ring));
  await p.keyboard.press('Enter');
  await until(async()=>/H2:Before you start voice/.test(await frameFocus(frame)),10000,'the voice notice heading').catch(()=>{});
  check(/H2:Before you start voice/.test(await frameFocus(frame)),'build six: Enter opens the voice privacy notice and focus moves to its heading',await frameFocus(frame));
  await p.keyboard.press('Escape');
  await until(async()=>/Start voice conversation/.test(await frameFocus(frame)),5000,'focus back on the voice button').catch(()=>{});
  // At 390px the open chat is full screen and the launcher is hidden, so the chat's own Close chat X shows it is still open.
  check(/Start voice conversation/.test(await frameFocus(frame))&&await frame.getByRole('button',{name:'Close chat'}).count()===1,'build six: Escape closes the notice, focus returns to the voice button and the chat stays open',await frameFocus(frame));
  if(shots)await p.screenshot({path:join(shots,'voice-button-focus.png')});
  await context.close();}
}catch(error){failures++;console.log('FAIL '+String(error?.message||error).slice(0,600));}
finally{await browser?.close().catch(()=>{});await stopAll();rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures,100));
