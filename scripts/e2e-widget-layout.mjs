// Visitor chat layout on first open, in a real browser: the panel must be laid out correctly the moment it opens, not
// only after the first message (reported 9 December 2026 on every device: first message cut off at the top, the
// question box in the middle and an empty white band at the bottom, until a text chat started).
//
//   node --import tsx scripts/e2e-widget-layout.mjs
//
// What f4ed707 got wrong, as measured here: the chat kept its newest message in view with scrollIntoView, which scrolls
// every scrollable ancestor, across the frame into the shop's page too (seen in Chromium; the specification allows it
// in every engine). The launcher's panel was such an ancestor: overflow:hidden is still scrollable, and the frame was an
// inline box on a text line, so the panel had room to scroll, more with a shop theme's inherited typography (16px
// sideways with text-indent). A restored conversation was laid out while the panel was closed and never brought to
// its newest message. The exact 99px shift of the 9 December report was not reproduced here (see the forced
// hidden-frame checks below).
//
// Seeds a throwaway SQLite database with the bridal workspace (scripts/e2e-booking-seed.ts), starts the API with the
// provider stub (never a real model) and the Vite front end, and serves a long host page on another origin carrying the
// real embed code from buildSnippet.js, plus a themed copy whose inherited typography reaches the launcher. Uses the
// pre-installed Playwright: Chromium always, WebKit as well when it is installed (reported when it is not).
// Sizes: desktop 1440x900 and 1280x720, iPad landscape and portrait, iPhone 13, iPhone SE and iPhone 13 landscape.
// Widget size (9 December 2026): the 420x680 default and 640px expanded panel at desktop sizes, no expand button on a
// 390px phone, the expanded panel on a 125% zoomed page, a size message from the shop page ignored, and a reply with
// three cards drawn as one sideways row with its link and photo attributes unchanged.
// Folded footer (9 December 2026): the conversation gains the height of the old voice row and footer lines, "AI
// assistant" stays visible, the microphone sits beside Send and Privacy opens one panel with both privacy sections.
// Build six: with voice ready, the labelled Start voice conversation button and its cost in conversation height.
// For each it checks first open (before any message), again a second later, after a reply and after close and reopen;
// then rotating, the on-screen keyboard (emulated as a shorter visible area) and a returning visitor whose conversation
// is restored:
//  - the panel never scrolls while the chat opens, and nothing can scroll the chat within its panel, or the chat page
//    inside the frame;
//  - the chat fills the panel: header at the top left, chat form at the bottom (no empty band under it), the question
//    box within the footer's height of the panel's bottom;
//  - the first message's top is inside the message area (while the conversation fits) and the latest message is
//    visible at the bottom of it.
// Environment (all optional): E2E_API_PORT (3124), E2E_WEB_PORT (5224), E2E_HOST_PORT (5324), E2E_SHOTS (screenshot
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

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const apiPort=Number(process.env.E2E_API_PORT||3124),webPort=Number(process.env.E2E_WEB_PORT||5224),hostPort=Number(process.env.E2E_HOST_PORT||5324);
const dir=mkdtempSync(join(tmpdir(),'engage-layout-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort,hostOrigin='http://127.0.0.1:'+hostPort;
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:hostOrigin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),PROVIDER_STUB_FIRST_MS:'50',PROVIDER_STUB_ANSWER_MS:'50',ANSWER_CACHE:'off',ANSWER_WARM:'off'};
const started=[];let failures=0,passes=0,engine='';
const check=(ok,label,detail='')=>{label=engine+': '+label;if(ok){passes++;console.log('ok   '+label);}else{failures++;console.log('FAIL '+label+(detail?' ('+detail+')':''));}return ok;};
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

const TOLERANCE=3,BAND=24;
const chatFrame=async page=>{const handle=await until(async()=>page.$('#detent-engage-widget >> iframe'),20000,'the chat frame');return handle.contentFrame();};
const launcherButton=page=>page.getByRole('button',{name:/^(Chat with the AI assistant|Close chat)$/}).and(page.locator('[aria-controls="detent-engage-chat-panel"]'));
async function openChat(page){
 const launcher=launcherButton(page);
 await launcher.waitFor({timeout:30000});
 if(await launcher.getAttribute('aria-expanded')!=='true')await launcher.click();
 const frame=await chatFrame(page);
 try{await frame.locator('textarea[aria-label="Your question"]').waitFor({timeout:120000});}
 catch(error){if(shots)await page.screenshot({path:join(shots,'open-failed.png')}).catch(()=>{});throw new Error(error.message.split('\n')[0]+' (chat frame: '+(await frame.evaluate(()=>document.body.innerText.slice(0,200)).catch(e=>e.message))+')');}
 return frame;
}
async function closeChat(page){const launcher=launcherButton(page);if(await launcher.isVisible()&&await launcher.getAttribute('aria-expanded')==='true')await launcher.click();else await page.keyboard.press('Escape');await until(async()=>(await page.evaluate(()=>getComputedStyle(document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel')).display))==='none',5000,'the chat to close');}

// Where everything is, in host page coordinates: the panel, and the chat's header, conversation, messages and form.
async function measure(page,frame){
 const host=await page.evaluate(()=>{const panel=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel');const p=panel.getBoundingClientRect(),f=panel.querySelector('iframe').getBoundingClientRect();
  return {panel:{top:p.top,bottom:p.bottom,left:p.left,right:p.right},frame:{top:f.top,left:f.left},scroll:{top:panel.scrollTop,left:panel.scrollLeft}};});
 const inner=await frame.evaluate(()=>{const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};};
  const log=document.querySelector('[role="log"]'),items=log?[...log.children].filter(e=>e.getBoundingClientRect().height>0&&!e.matches('[data-holding]')&&e.textContent.trim()):[];
  const form=document.querySelector('form.kb-chat-form'),input=document.querySelector('textarea[aria-label="Your question"]')?.parentElement;
  return {header:box(document.querySelector('header')),log:box(log),first:box(items[0]),last:box(items[items.length-1]),count:items.length,form:box(form),input:box(input),
   overflowing:log?log.scrollHeight>log.clientHeight+1:false,doc:{top:document.scrollingElement.scrollTop,left:document.scrollingElement.scrollLeft}};});
 const shift=r=>r&&{top:r.top+host.frame.top,bottom:r.bottom+host.frame.top,left:r.left+host.frame.left,right:r.right+host.frame.left};
 return {...host,header:shift(inner.header),log:shift(inner.log),first:shift(inner.first),last:shift(inner.last),form:shift(inner.form),input:shift(inner.input),count:inner.count,overflowing:inner.overflowing,doc:inner.doc};
}
function assertLayout(m,label,{firstMessage=true}={}){
 const r=n=>Math.round(n);
 check(m.scroll.top===0&&m.scroll.left===0&&m.doc.top===0&&m.doc.left===0,label+': neither the panel nor the chat page is scrolled','panel '+m.scroll.top+','+m.scroll.left+' chat '+m.doc.top+','+m.doc.left);
 check(Math.abs(m.header.top-m.panel.top)<=TOLERANCE&&Math.abs(m.header.left-m.panel.left)<=TOLERANCE,label+': the header is at the top left of the panel','header '+r(m.header.top)+','+r(m.header.left)+' panel '+r(m.panel.top)+','+r(m.panel.left));
 const band=m.panel.bottom-m.form.bottom;
 check(Math.abs(band)<=TOLERANCE,label+': the chat form reaches the bottom of the panel, no empty band','gap '+r(band)+'px');
 const footer=m.form.bottom-m.input.bottom;
 check(m.input.bottom<=m.panel.bottom+TOLERANCE&&m.panel.bottom-footer-m.input.bottom<=TOLERANCE&&band<BAND,label+': the question box is at the bottom of the panel, above the footer','box bottom '+r(m.input.bottom)+', panel bottom '+r(m.panel.bottom)+', footer '+r(footer));
 check(m.log.top>=m.header.bottom-TOLERANCE&&m.log.bottom<=m.form.top+TOLERANCE,label+': the conversation sits between the header and the form');
 if(firstMessage&&!m.overflowing)check(m.first&&m.first.top>=m.log.top-1&&m.first.top<m.log.bottom,label+': the first message\'s top is inside the conversation',m.first?'message '+r(m.first.top)+', conversation '+r(m.log.top)+' to '+r(m.log.bottom):'no message');
 check(m.last&&m.last.bottom<=m.log.bottom+1&&m.last.bottom>m.log.top,label+': the latest message is visible at the bottom of the conversation',m.last?'message bottom '+r(m.last.bottom)+', conversation '+r(m.log.top)+' to '+r(m.log.bottom):'no message');
}
// scrollIntoView and focus scrolling inside the chat frame reach the shop's page and scroll any ancestor that can
// scroll, an overflow:hidden panel included (measured in Chromium). On the test pages nothing triggers that scroll while
// the chat opens, so this check asks the question directly: can anything scroll the panel, and is there anything to
// scroll in the chat when its content fits (max scroll 0; a very short sheet may scroll, see the short sheet checks)?
async function assertUnscrollable(page,frame,label){
 const panel=await page.evaluate(()=>{const e=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel');e.scrollTop=1000;e.scrollLeft=1000;const moved=[e.scrollTop,e.scrollLeft];e.scrollTop=0;e.scrollLeft=0;return moved;});
 const chat=await frame.evaluate(()=>[document.scrollingElement,document.querySelector('.kb-widget')].filter(Boolean).map(e=>Math.max(0,e.scrollHeight-e.clientHeight)+','+Math.max(0,e.scrollWidth-e.clientWidth)));
 check(panel[0]===0&&panel[1]===0,label+': nothing can scroll the chat within its panel','panel scrolled to '+panel.join(','));
 check(chat.every(v=>v==='0,0'),label+': the chat fits its frame, so its max scroll is 0','max scroll (page; chat) '+chat.join('; '));
}
// Records every scroll of the launcher's panel from now on (the panel exists once the launcher is drawn).
async function watchPanel(page){await launcherButton(page).waitFor({timeout:30000});await page.evaluate(()=>{const e=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel');window.__panelScrolls=[];e.addEventListener('scroll',()=>window.__panelScrolls.push(e.scrollTop+','+e.scrollLeft));});}
const panelMoved=page=>page.evaluate(()=>(window.__panelScrolls||[]).filter(v=>v!=='0,0').join(' '));
const shot=async(page,name)=>{if(shots)await page.screenshot({path:join(shots,engine+'-'+name+'.png')});};
// Build 6.1 (16 Dec 2026): growing text must never cover or push away a button. In the chat frame, every visible
// control is wholly on screen and is what a tap at its centre reaches, no question box, message or voice line overlaps
// a control, and no message runs sideways out of its bubble. Also reports the question box's height and whether it
// scrolls, and the live caption's height, whether it scrolls and whether its newest words are in view.
const controlsClear=frame=>frame.evaluate(()=>{
 const shown=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&e.checkVisibility({visibilityProperty:true,contentVisibilityAuto:true});};
 const name=e=>String(e.getAttribute('aria-label')||e.textContent||e.value||e.tagName).trim().replace(/\s+/g,' ').slice(0,32);
 const visible=e=>{const r=e.getBoundingClientRect();let a={top:r.top,bottom:r.bottom,left:r.left,right:r.right};for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p);if(s.overflowX!=='visible'||s.overflowY!=='visible'){const q=p.getBoundingClientRect();a={top:Math.max(a.top,q.top),bottom:Math.min(a.bottom,q.bottom),left:Math.max(a.left,q.left),right:Math.min(a.right,q.right)};}}return a.bottom>a.top+1&&a.right>a.left+1?a:null;};
 const texts=[...document.querySelectorAll('textarea[aria-label="Your question"],[role="log"] > div .rounded-lg,.kb-voice p,form.kb-chat-form > p')].filter(shown);
 const controls=[...document.querySelectorAll('form.kb-chat-form button,[data-chat-actions] button,.kb-voice-start button')].filter(shown);
 const problems=[];
 for(const t of texts){const a=visible(t);if(!a)continue;for(const b of controls){if(b.contains(t)||t.contains(b))continue;const q=b.getBoundingClientRect();if(Math.min(a.right,q.right)-Math.max(a.left,q.left)>1&&Math.min(a.bottom,q.bottom)-Math.max(a.top,q.top)>1)problems.push('"'+name(t)+'" overlaps '+name(b));}}
 for(const b of controls){const q=b.getBoundingClientRect();if(q.top<-0.5||q.left<-0.5||q.bottom>innerHeight+0.5||q.right>innerWidth+0.5){problems.push(name(b)+' is not wholly on screen ('+Math.round(q.top)+' to '+Math.round(q.bottom)+' of '+innerHeight+'px)');continue;}
  const hit=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);if(!hit||!(hit===b||b.contains(hit)))problems.push(name(b)+' is covered by '+(hit?hit.tagName+' "'+name(hit)+'"':'nothing'));}
 for(const bubble of document.querySelectorAll('[role="log"] > div .rounded-lg'))if(bubble.scrollWidth>bubble.clientWidth+1)problems.push('"'+name(bubble)+'" runs out of its bubble sideways');
 const box=document.querySelector('textarea[aria-label="Your question"]'),r=box.getBoundingClientRect();
 const caption=document.querySelector('[data-voice-caption]');let newest=null;
 if(caption){const range=document.createRange(),node=[...caption.childNodes].reverse().find(n=>n.nodeType===3&&n.textContent.trim());if(node){const end=node.textContent.trimEnd().length;range.setStart(node,end-1);range.setEnd(node,end);const c=caption.getBoundingClientRect(),w=range.getBoundingClientRect();newest=w.top>=c.top-1&&w.bottom<=c.bottom+1;}}
 return {problems,controls:controls.map(name),innerHeight,box:{height:Math.round(r.height),scrolls:box.scrollHeight>box.clientHeight+1,top:Math.round(r.top),bottom:Math.round(r.bottom)},
  caption:caption?{height:Math.round(caption.getBoundingClientRect().height),scrolls:caption.scrollHeight>caption.clientHeight+1,newest}:null};
});
const toBottom=frame=>frame.evaluate(()=>{const page=document.querySelector('.kb-widget');page.scrollTop=page.scrollHeight;});
async function ask(frame,text){
 const log=frame.locator('[role="log"]'),box=frame.locator('textarea[aria-label="Your question"]');
 const before=await log.locator(':scope > div:not([data-holding])').count();
 await until(async()=>await box.isEditable()&&!(await box.getAttribute('aria-disabled')),60000,'the question box');
 await box.fill(text,{timeout:60000});await box.press('Enter');
 await until(async()=>(await log.locator(':scope > div:not([data-holding])').count())>=before+2&&!(await box.getAttribute('aria-disabled')),60000,'the reply');
 await wait(900);
}

let browser;
try{
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"key"')));
 const api=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,180000,'the API ('+api.output().slice(-500)+')');
 const {createServer}=await import('vite');
 const react=(await import('@vitejs/plugin-react')).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
  server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();
 started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 // A long page, like a real shop's home page, so the host page itself can scroll.
 const filler=Array.from({length:30},(_,i)=>`<p>Paragraph ${i+1} of the shop's home page.</p>`).join('');
 const page=`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic bridal shop</title><style>body{margin:0;font:18px/1.6 system-ui}main{padding:24px}p{margin:0 0 40px}</style></head><body><main><h1>Synthetic bridal shop</h1>${filler}</main>${buildSnippet(origin,seeded.key)}</body></html>`;
 // A shop theme with generous inherited typography (it reaches into the launcher's shadow root): on f4ed707 it made the
 // panel scrollable further, down and to the right, so the chat could be pushed further up and to the left.
 const themed=page.replace('<style>','<style>body{font:20px/1.9 Georgia,serif;text-indent:16px;letter-spacing:.04em}');
 // A page zoomed with CSS zoom (125%, 150% with ?1.5 or 200% with ?2): the panel must still fit on screen, header included.
 const zoomed=level=>page.replace('<style>','<style>body{zoom:'+(level==='2'?'2':level==='1.5'?'1.5':'1.25')+'}');
 const host=httpServer((req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(req.url.startsWith('/theme')?themed:req.url.startsWith('/zoom')?zoomed(req.url.split('?')[1]):page);});
 await new Promise(r=>host.listen(hostPort,'127.0.0.1',r));
 started.push({exitCode:null,kill:()=>host.close(),on:(_e,done)=>host.close(()=>done())});

 const pw=createRequire(import.meta.url)('playwright');
 const {devices}=pw;
 // Chromium always; WebKit (Safari's engine) too when it is installed. It is not on every machine, so a missing WebKit
 // is reported, not failed.
 for(const kind of ['chromium','webkit']){
 engine=kind;
 try{browser=await pw[kind].launch();}catch(error){if(kind==='chromium')throw error;console.log('note '+kind+' is not installed here, so it was not checked ('+String(error.message).split('\n')[0].slice(0,120)+')');continue;}
 const only=process.env.E2E_ONLY||'';
 const sizes=[
  ['desktop 1440x900',{viewport:{width:1440,height:900}}],
  ['desktop 1280x720',{viewport:{width:1280,height:720}}],
  ['iPad landscape',devices['iPad Pro 11 landscape']],
  ['iPad portrait',devices['iPad Pro 11']],
  ['iPhone 13',devices['iPhone 13']],
  ['iPhone SE',devices['iPhone SE']],
  ['iPhone 13 landscape',devices['iPhone 13 landscape']],
 ];
 for(const [name,device] of sizes.filter(([n])=>!only||n===only)){
  const slug=name.replace(/\s+/g,'-').toLowerCase();
  const context=await browser.newContext({...device});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
  // First open, before any message: measured as soon as the question box exists, and again a second later.
  await watchPanel(p);
  const frame=await openChat(p);
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await assertUnscrollable(p,frame,name+', first open');
  assertLayout(await measure(p,frame),name+', first open');await shot(p,slug+'-1-open');
  await wait(1000);
  assertLayout(await measure(p,frame),name+', one second after opening');
  check(!(await panelMoved(p)),name+': the panel did not scroll at any moment while the chat opened',await panelMoved(p));await shot(p,slug+'-2-open-1s');
  // After a reply.
  await ask(frame,'What are your opening hours?');
  assertLayout(await measure(p,frame),name+', after a reply',{firstMessage:false});await shot(p,slug+'-3-after-reply');
  // Close and reopen.
  await closeChat(p);await openChat(p);
  assertLayout(await measure(p,frame),name+', after closing and reopening',{firstMessage:false});
  await context.close();
 }

 // A shop theme whose inherited typography reaches the launcher: first open at a desktop and an iPad size.
 for(const [name,device] of [['desktop 1280x720',{viewport:{width:1280,height:720}}],['iPad landscape',devices['iPad Pro 11 landscape']]]){
  const context=await browser.newContext({...device});const p=await context.newPage();
  await p.goto(hostOrigin+'/theme',{waitUntil:'domcontentloaded'});await watchPanel(p);
  const frame=await openChat(p);
  await assertUnscrollable(p,frame,name+' on a themed shop page, first open');
  await wait(1000);
  assertLayout(await measure(p,frame),name+' on a themed shop page, first open');await shot(p,'themed-'+name.replace(/\s+/g,'-').toLowerCase());
  check(!(await panelMoved(p)),name+' on a themed shop page: the panel did not scroll while the chat opened',await panelMoved(p));
  await context.close();
 }

 // Open, close and reopen three times at desktop sizes, on the plain and the themed page. Before each close, try to
 // scroll the panel (as a stray scrollIntoView or the shop's own script could): each reopen must still show the chat
 // laid out from the top, not where the last session left it.
 for(const [name,viewport,path] of [['desktop 1440x900',{width:1440,height:900},'/'],['desktop 1280x720',{width:1280,height:720},'/'],['desktop 1280x720 themed page',{width:1280,height:720},'/theme']]){
  const context=await browser.newContext({viewport});const p=await context.newPage();
  await p.goto(hostOrigin+path,{waitUntil:'domcontentloaded'});await watchPanel(p);
  let frame=await openChat(p);
  for(let round=1;round<=3;round++){
   await p.evaluate(()=>{const e=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel');e.scrollTop=1000;e.scrollLeft=1000;});
   await closeChat(p);await wait(300);
   await p.evaluate(()=>{window.__panelScrolls=[];});
   frame=await openChat(p);
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const label=name+', reopen '+round;
   assertLayout(await measure(p,frame),label);
   await assertUnscrollable(p,frame,label);
   await wait(1000);
   assertLayout(await measure(p,frame),label+', one second later');
   check(!(await panelMoved(p)),label+': the panel did not scroll while the chat reopened',await panelMoved(p));
  }
  await shot(p,'reopen-'+name.replace(/\W+/g,'-').toLowerCase());
  await context.close();
 }

 // Very short sheets (a small phone sideways, the keyboard open on it, 300-400% zoom reflow): the chat may not fit, so
 // it must scroll to the question box. Focusing the box brings it into view inside the chat, and the panel stays put.
 for(const viewport of [{width:568,height:270},{width:568,height:200},{width:667,height:176},{width:320,height:256}]){
  const label='short sheet '+viewport.width+'x'+viewport.height;
  const context=await browser.newContext({viewport,hasTouch:true});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);
  const panel=await p.evaluate(()=>{const r=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel').getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom)};});
  check(panel.top>=0&&panel.bottom<=viewport.height,label+': the panel fits the visible screen ('+panel.top+' to '+panel.bottom+'px)');
  const box=frame.locator('textarea[aria-label="Your question"]');
  const inView=()=>frame.evaluate(()=>{const r=document.querySelector('textarea[aria-label="Your question"]').getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),height:window.innerHeight,focused:document.activeElement?.getAttribute('aria-label')||''};});
  // The frame learns its new size a moment after it is shown (its resize arrives after the click), so wait for it.
  await until(async()=>{const v=await inView();return v.focused==='Your question'&&v.top>=0&&v.bottom<=v.height;},3000,'the question box in view').catch(()=>{});
  let seen=await inView();
  check(seen.focused==='Your question'&&seen.top>=0&&seen.bottom<=seen.height,label+': opening puts focus in the question box and shows it','box '+seen.top+' to '+seen.bottom+' of '+seen.height+'px');
  // The visitor scrolls back up the chat, then taps the box again.
  await frame.evaluate(()=>{document.activeElement?.blur?.();const page=document.querySelector('.kb-widget');if(page)page.scrollTop=0;});
  await box.focus();await wait(300);
  seen=await inView();
  check(seen.focused==='Your question'&&seen.top>=0&&seen.bottom<=seen.height,label+': the question box can be reached and focused into view','box '+seen.top+' to '+seen.bottom+' of '+seen.height+'px');
  const panelScroll=await p.evaluate(()=>{const e=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel');return e.scrollTop+','+e.scrollLeft;});
  check(panelScroll==='0,0',label+': focusing the box does not scroll the panel','panel '+panelScroll);
  await box.fill('What are your opening hours?');
  check((await box.inputValue())==='What are your opening hours?',label+': the visitor can type in the question box');
  await shot(p,'short-'+viewport.width+'x'+viewport.height);
  await context.close();
 }

 // CSS zoom on the shop's page (125% and 200%): the whole panel stays on screen.
 for(const zoom of ['1.25','2']){
  const viewport={width:1280,height:720};const context=await browser.newContext({viewport});const p=await context.newPage();
  await p.goto(hostOrigin+'/zoom?'+zoom,{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(500);
  const panel=await p.locator('#detent-engage-chat-panel').boundingBox();
  check(panel&&panel.y>=0&&panel.y+panel.height<=viewport.height+1,'page zoomed '+Math.round(Number(zoom)*100)+'%: the whole panel is on screen',panel?'panel '+Math.round(panel.y)+' to '+Math.round(panel.y+panel.height)+' of '+viewport.height:'not found');
  if(zoom==='1.25'){const header=await frame.locator('header').boundingBox(),form=await frame.locator('form.kb-chat-form').boundingBox();
   check(header&&header.y>=0&&form&&form.y+form.height<=viewport.height+1,'page zoomed 125%: header and question box both on screen',header&&form?'header top '+Math.round(header.y)+', form bottom '+Math.round(form.y+form.height)+' of '+viewport.height:'not found');}
  // At 200% the panel is about 240 CSS px tall inside the frame, a short sheet: the chat scrolls and keeps the question box in view (as on the short sheets above), so only the box is required.
  else{const box=await frame.getByRole('textbox').first().boundingBox();check(box&&panel&&box.y>=panel.y-1&&box.y+box.height<=panel.y+panel.height+1,'page zoomed 200%: the question box is inside the panel, on screen',box?'box '+Math.round(box.y)+' to '+Math.round(box.y+box.height):'not found');}
  await shot(p,'zoom-'+Math.round(Number(zoom)*100));
  await context.close();
 }

 // The 9 December report, for a NEW visitor: force the chat frame to load while the panel is hidden in other ways than
 // display:none (laid out off screen, invisible at a small size, invisible with no width), with the fonts arriving
 // late, then open it. The first message's top must be inside the conversation, the form must reach the panel's bottom
 // and there must be no empty band.
 for(const [variant,style] of [['off screen','display:block;position:fixed;left:-10000px;top:0;width:380px;height:600px;'],['invisible at 380x150','display:block;visibility:hidden;position:absolute;right:0;bottom:72px;width:380px;height:150px;'],['invisible with no width','display:block;visibility:hidden;position:absolute;right:0;bottom:72px;width:0;height:600px;']]){
  for(const [name,device] of [['desktop 1280x720',{viewport:{width:1280,height:720}}],['iPad landscape',devices['iPad Pro 11 landscape']]]){
   const label='new visitor, '+name+', frame loaded '+variant;
   const context=await browser.newContext({...device});const p=await context.newPage();
   await p.route(url=>/\.woff2?$/.test(url.pathname),async route=>{await wait(2500);await route.continue();});
   await p.route(url=>url.pathname==='/widget',async route=>{await wait(1500);await route.continue();});
   await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
   await launcherButton(p).waitFor({timeout:30000});
   await p.evaluate(css=>{document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel').style.cssText=css;},style);
   const pending=await chatFrame(p);
   await pending.locator('textarea[aria-label="Your question"]').waitFor({state:'attached',timeout:120000});await wait(3000);
   const hiddenState=await pending.evaluate(()=>({page:document.scrollingElement.scrollTop,log:document.querySelector('[role="log"]')?.scrollTop||0,height:window.innerHeight}));
   await watchPanel(p);
   const frame=await openChat(p);
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const m=await measure(p,frame);
   const r=n=>Math.round(n);
   check(m.first&&m.first.top>=m.log.top-1&&m.first.top<m.log.bottom,label+': the first message\'s top is fully inside the conversation',m.first?'message '+r(m.first.top)+', conversation '+r(m.log.top)+' to '+r(m.log.bottom)+' (while hidden: page scrolled '+hiddenState.page+', conversation scrolled '+hiddenState.log+', frame height '+hiddenState.height+')':'no message');
   check(Math.abs(m.panel.bottom-m.form.bottom)<=TOLERANCE,label+': the form reaches the panel\'s bottom, no empty band','gap '+r(m.panel.bottom-m.form.bottom)+'px');
   assertLayout(m,label);
   check(!(await panelMoved(p)),label+': the panel did not scroll while the chat opened',await panelMoved(p));
   await shot(p,'new-visitor-'+variant.replace(/\W+/g,'-')+'-'+name.replace(/\W+/g,'-').toLowerCase());
   await context.close();
  }
 }

 // Rotating an iPad with the chat open, both ways.
 {const context=await browser.newContext({...devices['iPad Pro 11']});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);
  const landscape=devices['iPad Pro 11 landscape'].viewport,portrait=devices['iPad Pro 11'].viewport;
  await p.setViewportSize(landscape);await wait(400);
  assertLayout(await measure(p,frame),'iPad rotated to landscape with the chat open');await shot(p,'rotate-to-landscape');
  await p.setViewportSize(portrait);await wait(400);
  assertLayout(await measure(p,frame),'iPad rotated back to portrait with the chat open');
  await context.close();}

 // Returning visitor: a conversation long enough to scroll, then a fresh page in the same tab restores it.
 {const context=await browser.newContext({...devices['iPad Pro 11 landscape']});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);
  for(const question of ['What are your opening hours?','Where are you based?','Do you have parking?','Can I bring my mother and sister?'])await ask(frame,question);
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});
  await launcherButton(p).waitFor({timeout:30000});await wait(2500);
  const again=await openChat(p);
  await until(async()=>(await again.locator('[data-holding]').count())===0&&(await again.locator('[role="log"] > div').count())>4,30000,'the restored conversation');
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const restored=await measure(p,again);
  check(restored.count>4,'returning visitor: the earlier conversation is restored',restored.count+' messages');
  assertLayout(restored,'returning visitor, first open',{firstMessage:false});
  await assertUnscrollable(p,again,'returning visitor');await shot(p,'returning-visitor');
  await context.close();}

 // On-screen keyboard (emulated): the visible area shrinks while the question box has focus, then grows back.
 {const context=await browser.newContext({...devices['iPhone 13']});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);
  const full=devices['iPhone 13'].viewport;
  await frame.locator('textarea[aria-label="Your question"]').focus();
  await p.setViewportSize({width:full.width,height:330});await wait(400);
  await assertUnscrollable(p,frame,'iPhone with the on-screen keyboard open');
  assertLayout(await measure(p,frame),'iPhone with the on-screen keyboard open');await shot(p,'iphone-keyboard');
  await p.setViewportSize(full);await wait(400);
  assertLayout(await measure(p,frame),'iPhone after the on-screen keyboard closes');
  await context.close();}
 // Widget size (9 December 2026): from 700px wide the panel is 420x680 (within 100vw - 40px and 100dvh - 120px), and
 // the chat's Expand chat button asks the embed code for 640px wide and the full available height. Phones keep 380x600
 // with no expand button. A size message from any window but the chat frame is ignored.
 const panelBox=p=>p.evaluate(()=>{const r=document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel').getBoundingClientRect();return {width:Math.round(r.width),height:Math.round(r.height),top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right)};});
 const expandButton=frame=>frame.locator('button[data-expand-chat]');
 for(const viewport of [{width:1440,height:900},{width:1280,height:720}]){
  const name='widget size '+viewport.width+'x'+viewport.height;
  const context=await browser.newContext({viewport});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(300);
  const height=Math.min(680,viewport.height-120);
  let box=await panelBox(p);
  check(box.width===420&&box.height===height,name+': the default panel is 420x'+height,box.width+'x'+box.height);
  const expand=expandButton(frame);
  await until(async()=>await expand.isVisible(),10000,'the expand button').catch(()=>{});
  // Changed 09/12/2026 (audit): the button no longer has aria-pressed; its changing label alone gives the state.
  check(await expand.isVisible()&&(await expand.getAttribute('aria-label'))==='Expand chat'&&(await expand.getAttribute('aria-pressed'))===null,name+': the header has an Expand chat button (label only, no aria-pressed)');
  await shot(p,'size-'+viewport.width+'-default');
  // The shop's own page (another window and another origin than the chat) cannot resize the chat.
  await p.evaluate(()=>window.postMessage({type:'detent:size',expanded:true},'*'));await wait(300);
  box=await panelBox(p);check(box.width===420,name+': a size message from the shop page is ignored',box.width+'px wide');
  await expand.click();
  await until(async()=>(await panelBox(p)).width===640,5000,'the expanded panel').catch(()=>{});
  box=await panelBox(p);
  check(box.width===640&&box.height===viewport.height-120&&box.top>=0&&box.left>=0,name+': expanded is 640px wide and the full available height ('+(viewport.height-120)+'px)',box.width+'x'+box.height+' at '+box.left+','+box.top);
  check((await expand.getAttribute('aria-label'))==='Return to normal size'&&(await expand.getAttribute('aria-pressed'))===null,name+': the button reads Return to normal size');
  assertLayout(await measure(p,frame),name+', expanded',{firstMessage:false});
  await shot(p,'size-'+viewport.width+'-expanded');
  // Kept while the chat is open (a reload of the page in the same tab), reset when the chat is closed.
  await p.reload({waitUntil:'domcontentloaded'});const again=await openChat(p);await wait(500);
  check((await panelBox(p)).width===640,name+': the expanded size is kept for the visit while the chat stays open');
  await closeChat(p);await openChat(p);await wait(500);
  box=await panelBox(p);check(box.width===420&&(await expandButton(again).getAttribute('aria-label'))==='Expand chat',name+': closing the chat resets it to the normal size',box.width+'px wide');
  await context.close();
 }
 // Phone: no expand button. Changed 15/12/2026 (build six): this checked the 380x600 floating panel (capped at 100vw -
 // 40px). The product owner now wants the open chat to fill a phone screen, so that size is wrong; it is now the whole
 // screen (the phone full screen checks below cover the rest).
 {const context=await browser.newContext({...devices['iPhone 13']});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(500);
  const box=await panelBox(p),{width:vw,height:vh}=devices['iPhone 13'].viewport,w=vw,h=vh;
  check(box.width===w&&box.height===h,'iPhone 13 (390px): the open chat fills the screen, '+w+'x'+h,box.width+'x'+box.height);
  check(await expandButton(frame).count()===0,'iPhone 13 (390px): there is no expand button');
  await p.evaluate(()=>window.postMessage({type:'detent:size',expanded:true},'*'));await wait(300);
  check((await panelBox(p)).width===box.width,'iPhone 13 (390px): a size message changes nothing');
  await shot(p,'size-390');
  await context.close();}
 // CSS zoom 125% at 1280x720: default and expanded panels both stay on screen.
 {const viewport={width:1280,height:720};const context=await browser.newContext({viewport});const p=await context.newPage();
  await p.goto(hostOrigin+'/zoom?1.25',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(500);
  let panel=await p.locator('#detent-engage-chat-panel').boundingBox();
  check(panel&&panel.y>=0&&panel.x>=0&&panel.y+panel.height<=viewport.height+1,'page zoomed 125%: the larger default panel is on screen',panel?Math.round(panel.x)+','+Math.round(panel.y)+' '+Math.round(panel.width)+'x'+Math.round(panel.height):'not found');
  // Clicked from inside the chat: Playwright's pointer cannot hit an element inside a frame on a CSS-zoomed page (it
  // waits for the element to be stable and in view, which its zoomed coordinates never satisfy).
  check(await expandButton(frame).isVisible(),'page zoomed 125%: the Expand chat button is shown');
  await expandButton(frame).evaluate(button=>button.click());await wait(500);
  panel=await p.locator('#detent-engage-chat-panel').boundingBox();
  check(panel&&panel.y>=0&&panel.x>=0&&panel.y+panel.height<=viewport.height+1&&panel.x+panel.width<=viewport.width+1,'page zoomed 125%: the expanded panel is on screen',panel?Math.round(panel.x)+','+Math.round(panel.y)+' '+Math.round(panel.width)+'x'+Math.round(panel.height):'not found');
  await shot(p,'size-zoom-125-expanded');
  await context.close();}
 // A reply with three cards: one sideways row of 240px cards, links unchanged (new tab, no referrer), photos without
 // a referrer, and keyboard focus reaching the links with a visible ring. The reply is supplied by the test.
 {const viewport={width:1280,height:720};const context=await browser.newContext({viewport});const p=await context.newPage();
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><rect width="480" height="300" fill="#c9d6e3"/></svg>';
  await context.route(url=>url.hostname==='cards.test',route=>route.fulfill({status:200,contentType:'image/svg+xml',body:svg}));
  const cards=['Ivory lace gown','Silk slip dress','Tulle ball gown'].map((title,i)=>({type:'listing',id:'c'+i,title,description:'A sample description for the card row check, long enough to wrap onto more than two lines in the card.',image_url:'https://cards.test/'+i+'.svg',price:'£'+(1200+i*100),facts:[{label:'Size',value:String(8+i*2)}],url:'https://shop.example/dress-'+i,action:'details'}));
  await context.route(url=>/\/api\/functions\/(chatWithAgent|converseWithAgent)$/.test(url.pathname),route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({answer:'Here are three dresses you might like.',sources:[],cards,conversationId:'e2e-cards',sessionToken:'e2e'})}));
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);
  await ask(frame,'Show me some dresses');
  const row=frame.locator('ul[data-chat-cards]').last();
  const info=await row.evaluate(ul=>{const items=[...ul.children].map(li=>li.getBoundingClientRect());return {layout:ul.dataset.layout,count:items.length,tops:items.map(r=>Math.round(r.top)),widths:items.map(r=>Math.round(r.width)),scrolls:ul.scrollWidth>ul.clientWidth,snap:getComputedStyle(ul).scrollSnapType,
   links:[...ul.querySelectorAll('a')].map(a=>[a.getAttribute('href'),a.getAttribute('target'),a.getAttribute('rel')]),imgs:[...ul.querySelectorAll('img')].map(i=>i.getAttribute('referrerpolicy'))};});
  check(info.layout==='row'&&info.count===3&&new Set(info.tops).size===1&&info.scrolls,'three cards: one horizontal row that scrolls sideways',JSON.stringify(info.tops)+' scrolls '+info.scrolls);
  check(info.widths.every(w=>w===240)&&/x/.test(info.snap)&&/mandatory/.test(info.snap),'three cards: each 240px wide, with scroll snapping',info.widths.join(',')+' '+info.snap);
  check(info.links.length===3&&info.links.every(([href,target,rel],i)=>href==='https://shop.example/dress-'+i&&target==='_blank'&&rel==='noopener noreferrer'),'three cards: links keep their address, target=_blank and rel="noopener noreferrer"',JSON.stringify(info.links));
  check(info.imgs.length===3&&info.imgs.every(v=>v==='no-referrer'),'three cards: photos load with referrerpolicy="no-referrer"',JSON.stringify(info.imgs));
  await row.focus();await p.keyboard.press('Tab');
  const focused=await frame.evaluate(()=>{const e=document.activeElement;return {tag:e?.tagName,inRow:!!e?.closest('ul[data-chat-cards]'),ring:getComputedStyle(e).boxShadow};});
  check(focused.tag==='A'&&focused.inRow&&focused.ring&&focused.ring!=='none','three cards: Tab moves from the row to a card link, shown with a focus ring',JSON.stringify(focused));
  assertLayout(await measure(p,frame),'three cards',{firstMessage:false});
  await shot(p,'size-1280-three-cards');
  await context.close();}
 // Folded footer (9 December 2026): the voice row, Voice privacy, Privacy and memory and the two footer lines became a
 // microphone beside Send and one line (AI assistant · Approved knowledge · Privacy · Powered by Detent). The heights
 // the conversation had before, measured with this script's layout at afe6e89 in Chromium: 1280x720 242px, 1280x720
 // expanded 242px, 1440x900 322px, iPhone 13 (390x664) 166px. On the short sheet (568x270) the conversation is at its
 // 96px minimum before and after and the chat scrolls, so there the whole chat's height is compared: 286px before.
 const BEFORE={'1280x720':242,'1280x720 expanded':242,'1440x900':322,'iPhone 13':166,'short 568x270':286};
 const conversationHeight=async(p,frame)=>{const m=await measure(p,frame);return Math.round(m.log.bottom-m.log.top);};
 for(const [name,device,extra] of [['1280x720',{viewport:{width:1280,height:720}},100],['1440x900',{viewport:{width:1440,height:900}},1],['iPhone 13',devices['iPhone 13'],1],['short 568x270',{viewport:{width:568,height:270},hasTouch:true},0]]){
  const label='folded footer, '+name;
  const context=await browser.newContext({...device});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(800);
  const height=await conversationHeight(p,frame);
  if(name==='short 568x270'){const content=await frame.evaluate(()=>document.querySelector('.kb-widget').scrollHeight);
   check(height>=96&&content<BEFORE[name],label+': the conversation keeps its 96px and the chat is shorter than before, so less scrolling ('+BEFORE[name]+'px before, now '+content+'px)',height+'px, content '+content+'px');
   console.log('note '+label+': whole chat '+BEFORE[name]+'px before, '+content+'px now; conversation '+height+'px');}
  else{check(height>=BEFORE[name]+extra,label+': the conversation is '+(extra>1?'at least '+extra+'px ':'')+'taller than before ('+BEFORE[name]+'px, now '+height+'px)',height+'px');
   console.log('note '+label+': conversation '+BEFORE[name]+'px before, '+height+'px now');}
  const line=frame.locator('[data-footer-line]');
  check(await line.getByText('AI assistant',{exact:true}).isVisible(),label+': "AI assistant" is visible under the question box');
  check(await frame.locator('header').getByText(/AI assistant/).isVisible(),label+': the header still says AI assistant');
  const mic=frame.locator('button[data-voice-button]');
  check(await mic.count()===1&&(await mic.textContent()).trim()==='Voice awaiting setup'&&await mic.isDisabled(),label+': the microphone beside Send is named Voice awaiting setup and disabled (voice is not set up here)');
  check(await frame.locator('section[aria-label="Voice conversation"]').count()===0,label+': there is no separate voice row');
  const talk=frame.getByRole('button',{name:'Talk to a person'});
  check(await talk.isVisible()&&await talk.isEnabled(),label+': Talk to a person is shown and enabled');
  if(name!=='short 568x270')check(await frame.getByRole('button',{name:'Start a new conversation'}).isVisible(),label+': Start a new conversation is shown');
  else{await frame.locator('summary',{hasText:'More'}).click();check(await frame.getByRole('button',{name:'Start a new conversation'}).isVisible(),label+': Start a new conversation is one click away under More');await frame.locator('summary',{hasText:'More'}).click();}
  if(name!=='short 568x270')assertLayout(await measure(p,frame),label);
  await shot(p,'fold-'+name.replace(/\W+/g,'-').toLowerCase());
  // Privacy: one click opens one panel with both sections; Escape closes it and focus returns to Privacy.
  const privacy=line.getByRole('button',{name:'Privacy'});
  await privacy.click();
  const panel=frame.locator('#kb-privacy-panel');
  check(await panel.isVisible()&&await panel.getByRole('heading',{name:'Privacy and memory'}).isVisible()&&await panel.getByRole('heading',{name:'Voice privacy'}).isVisible()&&await panel.getByRole('checkbox',{name:'Remember this conversation on this device'}).count()===1,label+': Privacy opens one panel with Privacy and memory and Voice privacy');
  const box=await panel.boundingBox(),frameBox=await (await p.$('#detent-engage-widget >> iframe')).boundingBox();
  check(box&&frameBox&&box.y>=frameBox.y-1&&box.y+box.height<=frameBox.y+frameBox.height+1,label+': the Privacy panel fits inside the chat');
  // Build six: Detent's ICO registration closes the privacy notice, in small muted text.
  const ico=panel.locator('[data-ico-registration]');
  check(await ico.isVisible()&&(await ico.textContent())==="Detent GTM OS Ltd is registered with the Information Commissioner's Office, registration number ZC321666."&&await ico.evaluate(e=>getComputedStyle(e).fontSize==='12px'),label+': the privacy notice ends with Detent\'s ICO registration, ZC321666');
  if(name==='1280x720')await shot(p,'fold-1280x720-privacy');
  await p.keyboard.press('Escape');
  check(!(await panel.isVisible())&&await frame.evaluate(()=>document.activeElement?.textContent==='Privacy'),label+': Escape closes the panel and returns focus to Privacy');
  check(await p.locator('#detent-engage-chat-panel').isVisible(),label+': Escape in the Privacy panel does not close the chat');
  if(name==='1280x720'){
   await frame.locator('button[data-expand-chat]').click();await wait(600);
   const expanded=await conversationHeight(p,frame);
   check(expanded>=BEFORE['1280x720 expanded']+100,label+', expanded: the conversation is at least 100px taller than before ('+BEFORE['1280x720 expanded']+'px, now '+expanded+'px)');
   console.log('note '+label+', expanded: conversation '+BEFORE['1280x720 expanded']+'px before, '+expanded+'px now');
   await shot(p,'fold-1280x720-expanded');
  }
  await context.close();
 }
 // Build six (voice prominence): with voice on and ready (the configuration answer is adjusted in the browser; no voice
 // provider is used) the labelled Start voice conversation button sits above the actions, 44px or taller, in the
 // launcher's panel at every size; the conversation keeps most of what the folded footer reclaimed (at least 100px
 // more than before it at 1280x720, more than before it on iPhone 13), and the short sheet keeps the microphone beside
 // Send so it is no taller than with the folded footer alone.
 for(const [name,device,extra] of [['1280x720',{viewport:{width:1280,height:720}},100],['iPhone 13',devices['iPhone 13'],1],['iPhone SE',devices['iPhone SE'],0],['320x568',{viewport:{width:320,height:568},hasTouch:true,isMobile:true},0],['short 568x270',{viewport:{width:568,height:270},hasTouch:true},0]]){
  const label='voice button, '+name;
  const context=await browser.newContext({...device});
  await context.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const json=await response.json();if(json?.config){json.config.voiceEnabled=true;json.config.voiceReady=true;}await route.fulfill({response,json});});
  const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(800);
  const v=await frame.evaluate(()=>{const b=document.querySelector('.kb-voice-start button'),m=document.querySelector('button.kb-voice-compact'),r=b?.getBoundingClientRect();return {shown:!!b&&b.offsetParent!==null,compact:!!m&&m.offsetParent!==null,height:r?Math.round(r.height):0,bottom:r?r.bottom:0,right:r?r.right:0,width:window.innerWidth,innerHeight:window.innerHeight,scroll:document.querySelector('.kb-widget').scrollWidth,content:document.querySelector('.kb-widget').scrollHeight};});
  const height=await conversationHeight(p,frame);
  if(name==='short 568x270'){
   check(!v.shown&&v.compact,label+': the microphone beside Send replaces the labelled button',JSON.stringify(v));
   check(v.content<BEFORE[name],label+': the whole chat is still shorter than before the folded footer ('+BEFORE[name]+'px before, now '+v.content+'px)');
  }else{
   check(v.shown&&!v.compact&&v.height>=44,label+': the labelled voice button is shown, '+v.height+'px tall',JSON.stringify(v));
   check(v.bottom<=v.innerHeight&&v.right<=v.width&&v.scroll<=v.width,label+': it is in view without scrolling and nothing scrolls sideways',JSON.stringify(v));
   if(BEFORE[name])check(height>=BEFORE[name]+extra,label+': the conversation is '+height+'px, at least '+extra+'px more than before the folded footer ('+BEFORE[name]+'px)');
   assertLayout(await measure(p,frame),label);
   console.log('note '+label+': conversation '+height+'px');
  }
  await shot(p,'voice-'+name.replace(/\W+/g,'-').toLowerCase());
  await context.close();
 }
 // F10 (build six, 15 Dec 2026): during a call the controls are real touch targets on phones. End voice is a full-width
 // button at least 44px tall in the chat's brand colours, and Send now is 44px tall too. The call is the standard
 // (recorded) voice, which needs only the microphone (a fake one here), so no voice provider is used; the Live call
 // shows the same End voice button. Chromium only: it is the engine with a fake microphone.
 if(kind==='chromium'){
  const callBrowser=await pw.chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
  try{
   for(const [name,device] of [['iPhone 13',devices['iPhone 13']],['iPhone SE',devices['iPhone SE']],['320x568',{viewport:{width:320,height:568},hasTouch:true,isMobile:true}]]){
    const label='voice call controls, '+name;
    const context=await callBrowser.newContext({...device,permissions:['microphone']});
    await context.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const json=await response.json();if(json?.config){json.config.voiceEnabled=true;json.config.voiceReady=true;json.config.liveVoiceEnabled=false;}await route.fulfill({response,json});});
    const p=await context.newPage();
    await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(800);
    await frame.locator('.kb-voice-start button').click();
    await frame.getByRole('button',{name:'Continue and start voice'}).click({timeout:5000}).catch(()=>{});
    const open=await frame.locator('button[data-voice-end]').waitFor({timeout:15000}).then(()=>true).catch(()=>false);
    check(open,label+': a call is open');
    await frame.getByRole('button',{name:'Send now'}).waitFor({timeout:10000}).catch(()=>{});
    const v=await frame.evaluate(()=>{const box=el=>{const r=el?.getBoundingClientRect();return r?{h:Math.round(r.height),w:Math.round(r.width),bottom:r.bottom,right:r.right}:null;};
     const end=document.querySelector('button[data-voice-end]'),send=[...document.querySelectorAll('.kb-voice-controls button')].find(b=>b.textContent.trim()==='Send now');
     const form=end?.closest('.kb-voice')?.getBoundingClientRect();const style=end?getComputedStyle(end):null;
     return {end:box(end),send:box(send),section:form?Math.round(form.width):0,bg:style?.backgroundColor||'',fg:style?.color||'',width:window.innerWidth,innerHeight:window.innerHeight,scroll:document.querySelector('.kb-widget').scrollWidth};});
    const lum=c=>{const m=String(c).match(/\d+(\.\d+)?/g)||[];const [r,g,b]=m.slice(0,3).map(Number).map(x=>{x/=255;return x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;};
    const ratio=v.bg&&v.fg?((Math.max(lum(v.bg),lum(v.fg))+0.05)/(Math.min(lum(v.bg),lum(v.fg))+0.05)):0;
    check(v.end&&v.end.h>=44,label+': End voice is '+(v.end?.h||0)+'px tall (44px or more)',JSON.stringify(v));
    check(v.end&&v.section&&v.end.w>=v.section-40,label+': End voice spans the voice panel ('+(v.end?.w||0)+' of '+v.section+'px)',JSON.stringify(v));
    check(ratio>=4.5,label+': End voice text contrast is '+ratio.toFixed(2)+':1 (4.5:1 or more)',JSON.stringify(v));
    check(v.send&&v.send.h>=44,label+': Send now is '+(v.send?.h||0)+'px tall (44px or more)',JSON.stringify(v));
    check(v.end&&v.end.bottom<=v.innerHeight&&v.end.right<=v.width&&v.scroll<=v.width,label+': in view, and nothing scrolls sideways',JSON.stringify(v));
    await shot(p,'voice-call-'+name.replace(/\W+/g,'-').toLowerCase());
    // Ending the call from the button closes it cleanly.
    await frame.locator('button[data-voice-end]').click();
    check(await frame.locator('button[data-voice-end]').waitFor({state:'detached',timeout:5000}).then(()=>true).catch(()=>false),label+': End voice ends the call');
    await context.close();
   }
  }finally{await callBrowser.close();}
 }
 // Build six (phone full screen): under 700px wide the open chat fills the screen, the launcher is hidden, the page
 // behind it does not scroll, and the close X is top right, 44px and readable on the banner colour. The X returns the
 // visitor to the page where they were, with its scroll and focus restored, and the conversation is kept. With the
 // on-screen keyboard open (the visible area shrinks) the question box stays in view. 1280x800 is unchanged.
 for(const [name,viewport] of [['390x844',{width:390,height:844}],['360x740',{width:360,height:740}]]){
  const label='phone full screen, '+name;
  const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:shots?2:1});
  // The banner colour is set in the configuration answer (in the browser), so the X is checked on a customer colour.
  await context.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const json=await response.json();if(json?.config)json.config.bannerColour='#1F3A5F';await route.fulfill({response,json});});
  const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});await launcherButton(p).waitFor({timeout:30000});
  await p.evaluate(()=>{document.body.style.overflow='auto';window.scrollTo(0,400);});
  if(name==='390x844')await shot(p,'phone-full-390x844-closed');
  const before=await p.evaluate(()=>({html:document.documentElement.style.overflow,body:document.body.style.overflow,y:Math.round(window.scrollY)}));
  const frame=await openChat(p);await wait(800);
  const state=()=>p.evaluate(()=>{const root=document.getElementById('detent-engage-widget').shadowRoot,panel=root.getElementById('detent-engage-chat-panel'),r=panel.getBoundingClientRect(),b=root.querySelector('[aria-controls="detent-engage-chat-panel"]');
   return {panel:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},shown:getComputedStyle(panel).display!=='none',w:innerWidth,h:innerHeight,launcher:getComputedStyle(b).display!=='none',html:document.documentElement.style.overflow,body:document.body.style.overflow,y:Math.round(window.scrollY),
    focused:document.activeElement===root.host&&root.activeElement===b};});
  const open=await state();
  check(Math.abs(open.panel.left)<=1&&Math.abs(open.panel.top)<=1&&Math.abs(open.panel.right-open.w)<=1&&Math.abs(open.panel.bottom-open.h)<=1,label+': the open chat fills the screen',JSON.stringify(open));
  check(!open.launcher,label+': the launcher is hidden while the chat is open');
  check(open.html==='hidden'&&open.body==='hidden',label+': the page behind the chat does not scroll',JSON.stringify(open));
  check(await frame.locator('[data-expand-chat]').count()===0,label+': no Expand chat control on a phone');
  const x=await frame.locator('[data-close-chat]').boundingBox();
  const look=await frame.evaluate(()=>{const b=document.querySelector('[data-close-chat]'),h=document.querySelector('header');const rgb=s=>s.match(/\d+(\.\d+)?/g).slice(0,3).map(Number);const lum=c=>{const [r,g,bl]=c.map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*bl;};
   const a=lum(rgb(getComputedStyle(b).color)),c=lum(rgb(getComputedStyle(h).backgroundColor));return {ratio:(Math.max(a,c)+0.05)/(Math.min(a,c)+0.05),header:getComputedStyle(h).backgroundColor,name:b.getAttribute('aria-label')};});
  check(x&&x.width>=44&&x.height>=44&&x.x+x.width>=open.w-16&&x.y<=16,label+': the close X is top right and at least 44x44',JSON.stringify(x));
  check(look.name==='Close chat'&&look.header==='rgb(31, 58, 95)'&&look.ratio>=4.5,label+': the X is in the banner text colour, '+look.ratio.toFixed(2)+':1 on the banner',JSON.stringify(look));
  if(name==='390x844'){
   await ask(frame,'Do you do alterations?');
   await shot(p,'phone-full-390x844-open');
  }
  const messages=await frame.locator('[role="log"] > div:not([data-holding])').count();
  // The on-screen keyboard: the visible area shrinks to 400px tall; the chat follows it and the question box stays in view.
  await frame.locator('textarea[aria-label="Your question"]').focus();
  await p.setViewportSize({width:viewport.width,height:400});await wait(600);
  const typing=await state(),input=await frame.locator('textarea[aria-label="Your question"]').boundingBox();
  check(Math.abs(typing.panel.bottom-400)<=1&&input&&input.y>=0&&input.y+input.height<=400,label+', keyboard open: the chat fits the 400px left and the question box is in view',JSON.stringify({panel:typing.panel,input}));
  await p.setViewportSize(viewport);await wait(600);
  await frame.locator('[data-close-chat]').click();await wait(500);
  const closed=await state();
  check(!closed.shown&&closed.launcher,label+': the X closes the chat and the launcher is back',JSON.stringify(closed));
  check(closed.html===before.html&&closed.body===before.body&&closed.y===before.y,label+': the page scrolls again with its own settings, where the visitor left it',JSON.stringify({before,closed}));
  check(closed.focused,label+': focus is back on the launcher');
  await launcherButton(p).click();await wait(800);
  check(await frame.locator('[role="log"] > div:not([data-holding])').count()===messages,label+': reopening shows the same conversation');
  await context.close();
 }
 {const context=await browser.newContext({viewport:{width:1280,height:800}});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(600);
  const d=await p.evaluate(()=>{const root=document.getElementById('detent-engage-widget').shadowRoot,panel=root.getElementById('detent-engage-chat-panel'),r=panel.getBoundingClientRect(),b=root.querySelector('[aria-controls="detent-engage-chat-panel"]');
   return {width:Math.round(r.width),height:Math.round(r.height),right:Math.round(r.right),bottom:Math.round(r.bottom),radius:getComputedStyle(panel).borderTopLeftRadius,launcher:getComputedStyle(b).display,html:document.documentElement.style.overflow,body:document.body.style.overflow};});
  check(d.width===420&&d.height===680&&d.right===1260&&d.bottom===708&&d.radius==='16px'&&d.launcher==='flex'&&d.html===''&&d.body==='',
   '1280x800: the floating 420x680 panel above the launcher, rounded, the launcher shown and the page free to scroll, as before',JSON.stringify(d));
  check(await frame.locator('[data-mobile-full]').count()===0&&await frame.locator('[data-expand-chat]').count()===1,'1280x800: the chat is not told it is full screen and keeps Expand chat');
  await context.close();
 }
 // Audit, 09/12/2026: on a page zoomed with CSS zoom the panel must stay between the left and right edges. Before the
 // fix only the height cap was divided by the zoom, so an expanded panel at 125% and 700px wide spanned -125 to 675,
 // and the default panel at 390px overflowed at 125% and 150%. Default and expanded (where offered), 800px tall.
 for(const zoom of ['1.25','1.5'])for(const width of [390,700,760,900]){
  const viewport={width,height:800};const context=await browser.newContext({viewport});const p=await context.newPage();
  await p.goto(hostOrigin+'/zoom?'+zoom,{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(500);
  const label='page zoomed '+Math.round(Number(zoom)*100)+'% at '+width+'px';
  const edges=async state=>{const b=await p.locator('#detent-engage-chat-panel').boundingBox();
   check(b&&b.x>=0&&b.x+b.width<=width+0.5&&b.y>=0&&b.y+b.height<=viewport.height+0.5,label+', '+state+': the panel is within the left and right edges and on screen',b?'left '+Math.round(b.x)+', right '+Math.round(b.x+b.width)+', top '+Math.round(b.y)+', bottom '+Math.round(b.y+b.height)+' of '+width+'x'+viewport.height:'not found');};
  await edges('default');
  const expand=expandButton(frame);
  if(width>=700){
   check(await expand.isVisible(),label+': the Expand chat button is offered');
   // Clicked from inside the chat (Playwright's pointer cannot hit an element inside a frame on a CSS-zoomed page).
   await expand.evaluate(button=>button.click());await wait(500);
   check((await expand.getAttribute('aria-label'))==='Return to normal size',label+': the panel is expanded');
   await edges('expanded');
   if(zoom==='1.25'&&width===700)await shot(p,'zoom-125-700-expanded');
  }else check(await expand.count()===0,label+': no Expand chat button');
  await context.close();
 }
 // The Expand chat button is a 44px touch target on a touch screen, like Close and Send.
 {const context=await browser.newContext({...devices['iPad Pro 11 landscape']});const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(500);
  const b=await expandButton(frame).boundingBox();
  check(b&&Math.round(b.width)===44&&Math.round(b.height)===44,'iPad landscape: the Expand chat button is 44x44 on a touch screen',b?Math.round(b.width)+'x'+Math.round(b.height):'not found');
  await context.close();}
 // Audit, 09/12/2026: the AI disclosure. A business name of 80 characters is cut short but "AI assistant" in the header
 // is never truncated (1280x720 and 390px), and on the 568x200 sheet (a phone sideways with the keyboard open), where
 // the chat scrolls, the sticky header keeps "AI assistant" on screen even when the chat is scrolled to the bottom.
 const LONG_NAME='Ivory Lane Bridal Couture, Alterations, Accessories and Evening Wear of Harrogate';
 for(const [name,device] of [['1280x720',{viewport:{width:1280,height:720}}],['390px',devices['iPhone 13']],['568x200',{viewport:{width:568,height:200},hasTouch:true}]]){
  const label='AI disclosure, '+name+(name==='568x200'?'':', 80-character business name');
  const context=await browser.newContext({...device});
  await context.route(url=>url.pathname==='/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const body=await response.json();if(body?.config)body.config.businessName=LONG_NAME.slice(0,80);await route.fulfill({response,json:body});});
  const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(600);
  const read=()=>frame.evaluate(()=>{const line=document.querySelector('[data-ai-disclosure]'),spans=line?[...line.children]:[];const ai=spans.find(s=>s.textContent.includes('AI assistant'));const r=ai?.getBoundingClientRect();
   return {name:spans[0]?.textContent.length||0,aiText:ai?.textContent.trim()||'',full:ai?ai.scrollWidth<=ai.clientWidth+1:false,top:r?r.top:-1,bottom:r?r.bottom:-1,left:r?r.left:-1,right:r?r.right:-1,height:window.innerHeight,width:window.innerWidth,page:document.querySelector('.kb-widget')?.scrollTop||0,
    nameCut:spans[0]?spans[0].scrollWidth>spans[0].clientWidth:false};});
  let seen=await read();
  check(seen.name===80&&seen.aiText==='· AI assistant'&&seen.full&&seen.left>=0&&seen.right<=seen.width+0.5,label+': "AI assistant" is shown in full in the header',JSON.stringify(seen));
  if(name!=='568x200')check(seen.nameCut,label+': only the business name is cut short');
  if(name==='568x200'){
   await frame.evaluate(()=>{const page=document.querySelector('.kb-widget');page.scrollTop=page.scrollHeight;});await wait(200);
   seen=await read();
   check(seen.page>0&&seen.top>=0&&seen.bottom<=seen.height+0.5,label+': with the chat scrolled to the bottom, "AI assistant" is still on screen','page scrolled '+seen.page+'px, AI assistant '+Math.round(seen.top)+' to '+Math.round(seen.bottom)+' of '+seen.height);
  }
  await shot(p,'ai-'+name.replace(/\W+/g,'-'));
  await context.close();
 }
 // Build 6.1 (16 Dec 2026, reported on a phone): while text grows (a long question being typed, a live call's running
 // caption) it covered or pushed away the chat's buttons: End voice, the microphone, Send. The question box grew to
 // 144px on any screen and a live caption had no limit, so on a phone (or with the on-screen keyboard open) the box and
 // Send went below the screen; a long web address ran out of its bubble. Now the box grows to at most 22% of the chat's
 // height (40 to 144px) and scrolls inside, the caption scrolls inside at most 80px with its newest words in view, and
 // long words wrap. Checked in text mode, during a recorded voice call and during a live call, desktop and phone sizes.
 // On the 568x270 sheet the chat scrolls by design (the conversation keeps its 96px), so there the controls are checked
 // with the chat scrolled to the bottom, except End voice, which must be on screen as the call opens.
 const LONG_QUESTION='Could you tell me '+'about the dresses, fittings and alterations you offer for a summer wedding, '.repeat(8)+'and this page https://shop.example/'+'ivorylacegowns'.repeat(16)+'?colour=ivory';
 const voiceOn=(json,live)=>{if(json?.config){json.config.voiceEnabled=true;json.config.voiceReady=true;json.config.liveVoiceEnabled=!!live;if(live)json.config.voiceProvider='elevenlabs';}};
 for(const [name,device,keyboard] of [['1280x720',{viewport:{width:1280,height:720}}],['iPhone 13',devices['iPhone 13']],['320x568',{viewport:{width:320,height:568},hasTouch:true,isMobile:true}],['iPhone 13 keyboard open',devices['iPhone 13'],400],['short 568x270',{viewport:{width:568,height:270},hasTouch:true}]]){
  const label='growing text, '+name,short=name.startsWith('short');
  const context=await browser.newContext({...device});
  await context.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const json=await response.json();voiceOn(json,false);await route.fulfill({response,json});});
  const p=await context.newPage();
  await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(800);
  const box=frame.locator('textarea[aria-label="Your question"]'),log=frame.locator('[role="log"]');
  await box.focus();
  if(keyboard){await p.setViewportSize({width:device.viewport.width,height:keyboard});await wait(600);}
  await box.fill(LONG_QUESTION);await wait(300);if(short)await toBottom(frame);
  let seen=await controlsClear(frame);const cap=Math.max(40,Math.min(144,seen.innerHeight*0.22));
  check(seen.box.height<=cap+1&&seen.box.scrolls,label+', typing a long question: the box grows to '+seen.box.height+'px (at most '+Math.round(cap)+'px) and then scrolls inside',JSON.stringify(seen.box));
  check(seen.box.top>=0&&seen.box.bottom<=seen.innerHeight,label+', typing a long question: the question box is wholly on screen',JSON.stringify(seen.box)+' of '+seen.innerHeight+'px');
  check(!seen.problems.length,label+', typing a long question: every control is on screen, clickable and clear of the text ('+seen.controls.join(', ')+')',seen.problems.join('; '));
  await shot(p,'growing-'+name.replace(/\W+/g,'-').toLowerCase()+'-typing');
  const before=await log.locator(':scope > div:not([data-holding])').count();
  await box.press('Enter');
  await until(async()=>(await log.locator(':scope > div:not([data-holding])').count())>=before+2&&!(await box.getAttribute('aria-disabled')),60000,'the reply');await wait(900);
  if(short)await toBottom(frame);
  seen=await controlsClear(frame);
  check(!seen.problems.length,label+', after sending it: the long question wraps inside its bubble and every control is on screen and clear',seen.problems.join('; '));
  if(!short)assertLayout(await measure(p,frame),label+', after sending it',{firstMessage:false});
  await context.close();
 }
 // During a call (Chromium, with a fake microphone; no voice provider is used). The recorded call: End voice, Send now
 // and the question box. The live call: the status answers are supplied by the test, with one spoken reply of about 600
 // characters, so the running caption is longer than the space it may take.
 if(kind==='chromium'){
  const n=8000,wav=Buffer.alloc(44+n*2);wav.write('RIFF',0);wav.writeUInt32LE(36+n*2,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(n*2,40);
  const SPOKEN='Our bridal appointments last about ninety minutes and you can bring up to three guests with you. '.repeat(6)+'Shall I find you a time?';
  const callBrowser=await pw.chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
  try{
   for(const live of [false,true])for(const [name,device] of [['1280x720',{viewport:{width:1280,height:720}}],['iPhone 13',devices['iPhone 13']],['320x568',{viewport:{width:320,height:568},hasTouch:true,isMobile:true}],[live?'390x400':'short 568x270',live?{viewport:{width:390,height:400},hasTouch:true,isMobile:true}:{viewport:{width:568,height:270},hasTouch:true}]]){
    const label=(live?'live call':'recorded call')+' with growing text, '+name,short=name.startsWith('short');
    const context=await callBrowser.newContext({...device,permissions:['microphone']});
    await context.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const json=await response.json();voiceOn(json,live);await route.fulfill({response,json});});
    if(live){let spoken=false;
     await context.route('**/api/functions/manageLiveVoice',async route=>{const body=JSON.parse(route.request().postData()||'{}');let json={};
      if(body.action==='start')json={id:'lease-test',secret:'test',conversationId:'',sessionToken:'',maxDurationMs:600000};
      else if(body.action==='status'){if(!spoken){spoken=true;json={turns:[],audioGeneration:0,audioClips:[{seq:1,generation:0,audio:wav.toString('base64'),text:SPOKEN}]};}else{await wait(500);json={turns:[],audioGeneration:0,audioClips:[]};}}
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(json)});});
     await context.route('**/api/functions/transcribeVoice',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({text:''})}));}
    const p=await context.newPage();
    await p.goto(hostOrigin+'/',{waitUntil:'domcontentloaded'});const frame=await openChat(p);await wait(800);
    await frame.locator('[data-voice-button]:visible').first().click();
    await frame.getByRole('button',{name:'Continue and start voice'}).click({timeout:5000}).catch(()=>{});
    const open=await frame.locator('button[data-voice-end]').waitFor({timeout:15000}).then(()=>true).catch(()=>false);
    if(live)await until(async()=>(await frame.locator('[data-voice-caption]').count())>0,15000,'the live caption').catch(()=>{});
    else await frame.getByRole('button',{name:'Send now'}).waitFor({timeout:10000}).catch(()=>{});
    await wait(600);
    let seen=await controlsClear(frame);
    check(open&&seen.controls.includes('End voice')&&!seen.problems.some(v=>v.startsWith('End voice')),label+': a call is open and End voice is on screen, clickable and clear of the text',seen.problems.join('; ')||seen.controls.join(', '));
    if(live)check(seen.caption&&seen.caption.height<=81&&seen.caption.scrolls&&seen.caption.newest,label+': the caption scrolls inside '+(seen.caption?.height||0)+'px (80px or less) with its newest words in view',JSON.stringify(seen.caption));
    await shot(p,(live?'live':'recorded')+'-call-growing-'+name.replace(/\W+/g,'-').toLowerCase());
    if(short)await toBottom(frame);
    seen=await controlsClear(frame);
    check(!seen.problems.length&&seen.box.top>=0&&seen.box.bottom<=seen.innerHeight,label+': every control ('+seen.controls.join(', ')+') and the question box are on screen, clickable and clear of the text',seen.problems.join('; ')+' box '+JSON.stringify(seen.box));
    await context.close();
   }
  }finally{await callBrowser.close();}
 }
 await browser.close();browser=null;
 }
}catch(error){failures++;console.log('FAIL '+String(error?.message||error).slice(0,600));}
finally{await browser?.close().catch(()=>{});await stopAll();rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures,100));
