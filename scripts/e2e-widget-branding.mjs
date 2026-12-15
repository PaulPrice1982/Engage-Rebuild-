// Build five (widget branding), in a real browser: the business's logo beside each of the assistant's messages, its
// colour across the chat, and a newly saved colour or logo reaching a chat that is already open, without a reload.
//
//   node --import tsx scripts/e2e-widget-branding.mjs
//
// Seeds a throwaway SQLite database with the bridal workspace (scripts/e2e-booking-seed.ts), starts the API with the
// provider stub (never a real model) and the Vite front end, and opens the chat page (/widget) in Chromium on a
// 390x844 phone. The logos are served by the test (an https address intercepted in the browser), so nothing leaves
// the machine. Checks:
//  - every assistant message (greeting, disclosure, reply, holding line) has the logo beside it, and the visitor's
//    messages do not; nothing overflows sideways at 390px; a logo that fails to load shows the default avatar;
//  - the visitor's bubble and Send use the colour with text of at least 4.5:1 and the focus outline follows it; a mid
//    colour that cannot reach 4.5:1 (#7F7F7F, #E0457B) is shown slightly darker with white text, and a pale one
//    (#FFD400) keeps its colour with navy text while the focus outline uses a darker shade of it;
//  - after staff save a new colour and logo, the open chat shows them at its next check (the browser clock is moved
//    on, not waited for), with no request to the configuration during a reply and no check more often than once a
//    minute;
//  - a very pale colour (#FFD400, #FFFFFF) gives the visitor's bubble and Send a 1px line of at least 3:1 against the
//    chat background (WCAG 1.4.11);
//  - the chat button on a shop's page carrying the real installation code (buildSnippet.js): for #7F7F7F, #E0457B,
//    #FFD400 and #FFFFFF its label is at least 4.5:1 on its fill (the same colours as the chat), a fill under 3:1
//    against the white page has a 1px line of at least 3:1, and a colour saved while the page is open repaints the
//    button with the same rule at its next 20-second check.
// Build six: the chat button with the customer's logo (left of Chat, alt="", white backing on a dark fill, the Detent
// mark when it fails to load, added and removed while the page is open); the banner, background and text colours in an
// open chat, a new set reaching it at the next check and a failing old combination drawn with a passing shade; the
// labelled Start voice conversation button at 375px, 320px and on a short screen; and the console's Chat colours (the
// contrast check, Save blocked, Use suggested colour, the preview, Reset to default and the saved values served).
// Environment (all optional): E2E_API_PORT (3134), E2E_WEB_PORT (5234), E2E_HOST_PORT (5334), E2E_SHOTS (screenshot folder). The exit code
// is the number of failed checks (capped at 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createServer as httpServer} from 'node:http';
import {contrast,widgetTheme} from '../src/components/widget/branding.js';
import {buildSnippet} from '../src/components/embed/buildSnippet.js';
import {readFileSync} from 'node:fs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
// The seeded owner's sign-in (scripts/e2e-booking-seed.ts), read from the seed rather than importing it (it opens the store).
const seedSource=readFileSync(join(root,'scripts/e2e-booking-seed.ts'),'utf8');
const BRIDAL_OWNER=/BRIDAL_OWNER='([^']+)'/.exec(seedSource)[1],BRIDAL_PASSWORD=/BRIDAL_PASSWORD='([^']+)'/.exec(seedSource)[1];
const apiPort=Number(process.env.E2E_API_PORT||3134),webPort=Number(process.env.E2E_WEB_PORT||5234),hostPort=Number(process.env.E2E_HOST_PORT||5334);
const dir=mkdtempSync(join(tmpdir(),'engage-branding-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort;
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:origin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),PROVIDER_STUB_FIRST_MS:'50',PROVIDER_STUB_ANSWER_MS:'50',ANSWER_CACHE:'off',ANSWER_WARM:'off'};
const LOGO_A='https://logo.example.invalid/first.svg',LOGO_B='https://logo.example.invalid/second.svg',LOGO_BROKEN='https://logo.example.invalid/missing.svg';
const svg=fill=>`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="${fill}"/></svg>`;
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
import {closeDatabase,entity} from './server/runtime/store.ts';
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN});
await entity('Workspace').update(workspace.id,{accent_colour:'#7A1F3D',logo_url:${JSON.stringify(LOGO_A)},logo_asset:null});
console.log(JSON.stringify({key:workspace.embed_key,id:workspace.id}));
await closeDatabase();
`;
// Staff save new branding (the same Workspace fields updateAgentSettings and manageWorkspaceLogo write, through the store).
// installConfigInvalidation is what the API process runs at start: the write then moves the shared configuration epoch,
// so the API's configuration cache drops the old values within a second, as it does for a save in the console.
const save=(id,fields)=>run(['--import','tsx','--input-type=module','-e',`import {closeDatabase,entity} from './server/runtime/store.ts';import {installConfigInvalidation,bumpConfigEpoch} from './server/runtime/config-cache.ts';installConfigInvalidation();await entity('Workspace').update(${JSON.stringify(id)},${JSON.stringify(fields)});await bumpConfigEpoch();await closeDatabase();`],{wait:true});
const rgb=hex=>'rgb('+[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(', ')+')';
const hexOf=value=>{const m=/rgba?\((\d+), (\d+), (\d+)/.exec(value||'');return m?'#'+m.slice(1,4).map(n=>Number(n).toString(16).padStart(2,'0')).join('').toUpperCase():'';};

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
 const pw=createRequire(import.meta.url)('playwright');
 browser=await pw.chromium.launch();
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:shots?2:1});
 await context.route('https://logo.example.invalid/**',route=>{const url=route.request().url();if(url===LOGO_BROKEN)return route.fulfill({status:404,body:''});return route.fulfill({status:200,contentType:'image/svg+xml',body:svg(url===LOGO_A?'#7A1F3D':'#1F7A4D')});});
 const page=await context.newPage();
 await page.clock.install();
 const configChecks=[];page.on('request',request=>{if(request.url().includes('/api/widget-config'))configChecks.push({at:Date.now(),url:request.url()});});
 await page.goto(origin+'/widget?key='+encodeURIComponent(seeded.key));
 const box=page.locator('textarea[aria-label="Your question"]');
 await box.waitFor({timeout:120000});
 await until(async()=>(await page.locator('[data-message-logo]').count())>=1,30000,'the first logo');
 const shot=async name=>{if(shots)await page.screenshot({path:join(shots,'branding-'+name+'.png')});};

 // 1. The logo beside each assistant message at 390x844, none beside the visitor's, nothing sideways.
 await box.fill('Do you do made to order dresses?');
 const sendAt=configChecks.length;
 await box.press('Enter');
 await until(async()=>(await page.locator('.rounded-bl-sm').count())>=3&&!(await box.getAttribute('aria-disabled')),60000,'the reply');
 await page.clock.runFor(1000);await wait(500);
 check(configChecks.length===sendAt,'no configuration request on the reply path',configChecks.slice(sendAt).map(c=>c.url).join(' '));
 const layout=await page.evaluate(()=>{const log=document.querySelector('[role="log"]');const rows=[...log.children].filter(e=>e.getBoundingClientRect().height>0);
  return {rows:rows.map(row=>{const bubble=row.querySelector('.rounded-bl-sm,.rounded-br-sm'),logo=row.querySelector(':scope > img[data-message-logo]');const b=bubble?.getBoundingClientRect(),l=logo?.getBoundingClientRect();
   return {visitor:!!row.querySelector('.rounded-br-sm'),logo:!!logo,loaded:logo?logo.complete&&logo.naturalWidth>0:false,src:logo?.getAttribute('src')||'',logoRight:l?.right||0,bubbleLeft:b?.left||0,bubbleRight:b?.right||0,logoTop:l?.top||0,bubbleTop:b?.top||0};}),
   width:window.innerWidth,scroll:document.scrollingElement.scrollWidth,history:log.scrollWidth-log.clientWidth};});
 const agentRows=layout.rows.filter(r=>!r.visitor),visitorRows=layout.rows.filter(r=>r.visitor);
 check(agentRows.length>=3&&agentRows.every(r=>r.logo&&r.loaded&&r.src==='https://logo.example.invalid/first.svg'),'390x844: every assistant message has the business logo beside it, loaded',JSON.stringify(agentRows));
 check(visitorRows.length>=1&&visitorRows.every(r=>!r.logo),'390x844: the visitor\'s messages have no logo');
 check(agentRows.every(r=>r.logoRight<=r.bubbleLeft&&Math.abs(r.logoTop-r.bubbleTop)<=4),'390x844: the logo sits to the left of its message, level with its top');
 check(layout.rows.every(r=>r.bubbleRight<=layout.width+0.5)&&layout.scroll<=layout.width&&layout.history<=0,'390x844: nothing overflows sideways',JSON.stringify({width:layout.width,scroll:layout.scroll,history:layout.history}));
 await shot('390x844');
 // Build six: knowledge sources are never shown to the visitor. No source chip or file name sits under any assistant
 // message, whatever the reply carried (the chips were rounded-full bordered labels inside the message row).
 const sourcesShown=await page.evaluate(()=>{const log=document.querySelector('[role="log"]');return {chips:log.querySelectorAll('span.rounded-full.border').length,names:[...log.querySelectorAll('span,a')].map(e=>e.textContent.trim()).filter(t=>/\.(?:pdf|docx?|xlsx?|csv|txt|md|html?)$/i.test(t)||/^(?:Source|Sources):/i.test(t))};});
 check(sourcesShown.chips===0&&sourcesShown.names.length===0,'no knowledge source label appears under the assistant\'s answers',JSON.stringify(sourcesShown));

 // 2. The colour: the visitor's bubble, Send and the focus outline; readable text.
 const colours=async()=>page.evaluate(()=>{const visitor=document.querySelector('.rounded-br-sm'),send=document.querySelector('button[aria-label="Send"]'),root=document.querySelector('.kb-branded');
  return {bubble:getComputedStyle(visitor).backgroundColor,bubbleText:getComputedStyle(visitor).color,send:getComputedStyle(send).backgroundColor,accent:root.getAttribute('data-accent'),fallback:root.getAttribute('data-accent-fallback'),adjusted:root.getAttribute('data-accent-adjusted'),header:document.querySelector('header').style.borderTopColor};});
 let seen=await colours();
 check(seen.bubble===rgb('#7A1F3D')&&seen.send===rgb('#7A1F3D'),'the visitor\'s bubble and Send use the business colour',JSON.stringify(seen));
 check(contrast(hexOf(seen.bubble),hexOf(seen.bubbleText))>=4.5,'text on the colour is at least 4.5:1',seen.bubbleText);
 await page.locator('button[aria-label="Talk to a person"]').focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
 const outline=await page.evaluate(()=>getComputedStyle(document.activeElement).outlineColor);
 check(outline===rgb('#7A1F3D'),'the keyboard focus outline follows the colour',outline);

 // 3. Staff save a mid grey that cannot reach 4.5:1 and a new logo: the open chat follows at its next check.
 await save(seeded.id,{accent_colour:'#7F7F7F',logo_url:LOGO_B});
 await wait(1500);// the configuration cache's epoch is read at most once a second
 const before=configChecks.length;
 await page.clock.runFor(30_000);await wait(300);
 check(configChecks.length===before,'no check sooner than a minute after the chat opened');
 await page.clock.runFor(46_000);
 await until(async()=>(await colours()).accent===widgetTheme('#7F7F7F').accent,15000,'the new colour').catch(()=>{});
 seen=await colours();
 check(configChecks.length-before===1&&!configChecks[configChecks.length-1].url.includes('fresh=1'),'one cached configuration check after a minute',configChecks.slice(before).map(c=>c.url).join(' '));
 const midCheck=(hex,label)=>{const want=widgetTheme(hex).accent;check(seen.adjusted==='true'&&!seen.fallback&&want!=='#0E1B2A'&&seen.bubble===rgb(want)&&seen.send===rgb(want)&&contrast(hexOf(seen.bubble),hexOf(seen.bubbleText))>=4.5&&seen.header===rgb(hex),label+' '+hex+' is shown slightly darker ('+want+') with white text of at least 4.5:1, not navy; the header line keeps the saved colour',JSON.stringify(seen));};
 midCheck('#7F7F7F','a mid grey');
 await until(async()=>page.evaluate(()=>[...document.querySelectorAll('[data-message-logo]')].every(i=>i.getAttribute('src')==='https://logo.example.invalid/second.svg'&&i.complete&&i.naturalWidth>0)),15000,'the new logo').then(()=>check(true,'the new logo replaces the old one beside every message, with no reload'),error=>check(false,'the new logo replaces the old one beside every message, with no reload',error.message));
 await shot('refreshed');

 // 4. A mid pink and a logo that fails to load: the default avatar everywhere, without a loop.
 const nextCheck=async fields=>{await save(seeded.id,fields);await wait(21_500);/* past the 20-second browser cache of the configuration answer */await page.clock.runFor(76_000);};
 await nextCheck({accent_colour:'#E0457B',logo_url:LOGO_BROKEN});
 await until(async()=>(await colours()).accent===widgetTheme('#E0457B').accent,15000,'the pink').catch(()=>{});
 seen=await colours();midCheck('#E0457B','a mid pink');
 await until(async()=>page.evaluate(()=>[...document.querySelectorAll('[data-message-logo],[data-header-logo]')].every(i=>i.getAttribute('src')==='/brand/assistant-avatar-default.svg')),15000,'the default avatar').then(()=>check(true,'a logo that fails to load shows the default avatar in the header and beside every message'),error=>check(false,'a logo that fails to load shows the default avatar in the header and beside every message',error.message));
 await shot('fallback-logo');
 // 5. A pale yellow: the buttons keep it with navy text; the focus outline is a darker yellow that reaches 3:1.
 await nextCheck({accent_colour:'#FFD400'});
 await until(async()=>(await colours()).accent==='#FFD400',15000,'the yellow').catch(()=>{});
 seen=await colours();
 const yellow=widgetTheme('#FFD400');
 check(seen.bubble===rgb('#FFD400')&&seen.send===rgb('#FFD400')&&seen.bubbleText===rgb('#0E1B2A')&&!seen.adjusted&&contrast('#FFD400',hexOf(seen.bubbleText))>=4.5,'a pale yellow keeps its colour on the buttons with navy text',JSON.stringify(seen));
 await page.locator('button[aria-label="Talk to a person"]').focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
 const paleOutline=await page.evaluate(()=>getComputedStyle(document.activeElement).outlineColor);
 check(paleOutline===rgb(yellow.focus)&&yellow.focus!=='#0E1B2A'&&contrast(yellow.focus,'#F9FAFB')>=3,'the focus outline is a darker yellow ('+yellow.focus+') that reaches 3:1, not navy',paleOutline);
 const edgeOf=async()=>page.evaluate(()=>['.rounded-br-sm','button[aria-label="Send"]'].map(q=>getComputedStyle(document.querySelector(q)).boxShadow));
 const paleEdge=async(hex)=>{const theme=widgetTheme(hex),shadows=await edgeOf();
  check(theme.edge&&shadows.every(v=>v.includes(rgb(theme.edge))&&v.includes('inset'))&&contrast(theme.edge,'#F9FAFB')>=3,hex+': the visitor\'s bubble and Send have a 1px line ('+theme.edge+') of at least 3:1 against the chat background',shadows.join(' | '));};
 await page.locator('textarea[aria-label="Your question"]').focus();
 await paleEdge('#FFD400');
 await shot('yellow');
 // 6. White: navy text and the same 1px line.
 await nextCheck({accent_colour:'#FFFFFF'});
 await until(async()=>(await colours()).accent==='#FFFFFF',15000,'white').catch(()=>{});
 seen=await colours();
 check(seen.bubble===rgb('#FFFFFF')&&seen.bubbleText===rgb('#0E1B2A'),'#FFFFFF: the bubble keeps white with navy text',JSON.stringify(seen));
 await paleEdge('#FFFFFF');
 const strongEdge=await (async()=>{await nextCheck({accent_colour:'#7A1F3D'});await until(async()=>(await colours()).accent==='#7A1F3D',15000,'wine').catch(()=>{});return edgeOf();})();
 check(strongEdge.every(v=>!v.includes('inset')),'a strong colour has no extra line',strongEdge.join(' | '));
 await shot('white');
 await context.close();

 // 7. The chat button on a shop's page, from the real installation code (the colour in the code is the navy default;
 // the saved colour arrives with the code's first check, as on a real website).
 const shop=`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic shop</title></head><body style="margin:0;background:#FFFFFF"><main style="padding:24px"><h1>Synthetic shop</h1></main>${buildSnippet(origin,seeded.key)}</body></html>`;
 const host=httpServer((req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(shop);});
 await new Promise(r=>host.listen(hostPort,'127.0.0.1',r));
 started.push({exitCode:null,kill:()=>host.close(),on:(_e,done)=>host.close(()=>done())});
 const launcher=async p=>{const handle=await until(async()=>p.evaluate(()=>{const b=document.getElementById('detent-engage-widget')?.shadowRoot?.querySelector('button[aria-controls]');if(!b)return null;const style=getComputedStyle(b),label=[...b.querySelectorAll('span')].pop();return {background:style.backgroundColor,color:getComputedStyle(label).color,shadow:style.boxShadow,text:label.textContent};}),30000,'the chat button');return handle;};
 const expectButton=(seenButton,hex,label)=>{const t=widgetTheme(hex);
  check(seenButton.background===rgb(t.accent)&&seenButton.color===rgb(t.text)&&contrast(hexOf(seenButton.background),hexOf(seenButton.color))>=4.5,label+' '+hex+': the "'+seenButton.text+'" label is '+contrast(t.accent,t.text).toFixed(2)+':1 on '+t.accent+(t.adjusted?' (slightly darker)':''),JSON.stringify(seenButton));
  if(t.pageEdge)check(seenButton.shadow.includes('inset')&&seenButton.shadow.includes(rgb(t.pageEdge))&&contrast(t.pageEdge,'#FFFFFF')>=3,label+' '+hex+': a 1px line ('+t.pageEdge+') of at least 3:1 against the white page',seenButton.shadow);
  else check(!seenButton.shadow.includes('inset'),label+' '+hex+': no extra line',seenButton.shadow);};
 for(const hex of ['#7F7F7F','#E0457B','#FFD400','#FFFFFF']){
  await save(seeded.id,{accent_colour:hex});await wait(1500);
  const shopContext=await browser.newContext({viewport:{width:1280,height:800}});await shopContext.route('https://logo.example.invalid/**',route=>route.fulfill({status:404,body:''}));const shopPage=await shopContext.newPage();
  await shopPage.goto('http://127.0.0.1:'+hostPort+'/');
  await until(async()=>(await launcher(shopPage)).background===rgb(widgetTheme(hex).accent),20000,'the saved colour on the chat button').catch(()=>{});
  expectButton(await launcher(shopPage),hex,'chat button');
  if(shots)await shopPage.screenshot({path:join(shots,'launcher-'+hex.slice(1)+'.png'),clip:{x:1080,y:640,width:200,height:160}});
  await shopContext.close();
 }
 // A colour saved while the shop's page is open: the button repaints at its next check with the same rule.
 await save(seeded.id,{accent_colour:'#7A1F3D'});await wait(1500);
 const liveContext=await browser.newContext({viewport:{width:1280,height:800}});await liveContext.route('https://logo.example.invalid/**',route=>route.fulfill({status:404,body:''}));const livePage=await liveContext.newPage();
 await livePage.clock.install();await livePage.goto('http://127.0.0.1:'+hostPort+'/');
 await until(async()=>(await launcher(livePage)).background===rgb('#7A1F3D'),20000,'the first colour');
 await save(seeded.id,{accent_colour:'#FFD400'});await wait(21_500);// past the 20-second cache of the code's check
 await livePage.clock.runFor(21_000);
 await until(async()=>(await launcher(livePage)).background===rgb('#FFD400'),20000,'the repaint').catch(()=>{});
 expectButton(await launcher(livePage),'#FFD400','open page, after a colour change:');
 await livePage.locator('#detent-engage-widget button[aria-controls]').focus();await livePage.keyboard.press('Tab');await livePage.keyboard.press('Shift+Tab');
 await livePage.evaluate(()=>document.activeElement?.blur?.());await livePage.mouse.click(10,10);
 expectButton(await launcher(livePage),'#FFD400','open page, after keyboard focus leaves:');
 await liveContext.close();

 // Build six, 8. The chat button with the customer's logo (from /api/widget-config, so no code is copied again): left of
 // the label, alt="", the button's name unchanged, a white backing on a dark fill and none on a pale one, the Detent
 // mark for a logo that fails to load, and a logo added or removed while the page is open shown at the next check.
 const logoRoute=async context=>context.route('https://logo.example.invalid/**',route=>{const url=route.request().url();if(url===LOGO_BROKEN)return route.fulfill({status:404,body:''});return route.fulfill({status:200,contentType:'image/svg+xml',body:url===LOGO_A?'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="48"><rect width="120" height="48" rx="6" fill="#0E1B2A"/><text x="60" y="32" font-size="22" text-anchor="middle" fill="#F4A23B" font-family="sans-serif">IVORY</text></svg>':svg('#1F7A4D')});});
 const launcherLogo=p=>p.evaluate(()=>{const b=document.getElementById('detent-engage-widget')?.shadowRoot?.querySelector('button[aria-controls]');if(!b)return null;const img=b.querySelector('img'),label=[...b.querySelectorAll('span')].pop(),mark=img?.parentElement,box=b.getBoundingClientRect(),i=img?.getBoundingClientRect(),l=label.getBoundingClientRect();
  return {img:!!img,alt:img?.getAttribute('alt'),loaded:!!img&&img.complete&&img.naturalWidth>0,src:img?.getAttribute('src')||'',svg:!!b.querySelector('svg'),name:b.getAttribute('aria-label'),label:label.textContent,height:Math.round(box.height),left:Math.round(box.left),right:Math.round(box.right),imgRight:i?i.right:0,imgHeight:i?Math.round(i.height):0,labelLeft:l.left,backing:mark?getComputedStyle(mark).backgroundColor:'',width:window.innerWidth,scroll:document.scrollingElement.scrollWidth};});
 await save(seeded.id,{accent_colour:'#0E1B2A',logo_url:LOGO_A,logo_asset:null});await wait(1500);
 for(const [width,height] of [[1280,800],[320,640]]){
  const c=await browser.newContext({viewport:{width,height},deviceScaleFactor:shots?2:1});await logoRoute(c);const p=await c.newPage();
  await p.goto('http://127.0.0.1:'+hostPort+'/');
  const seenLogo=await until(async()=>{const v=await launcherLogo(p);return v?.loaded?v:null;},20000,'the logo on the chat button');
  const label='chat button logo at '+width+'px';
  check(seenLogo.alt===''&&seenLogo.imgRight<=seenLogo.labelLeft&&seenLogo.label==='Chat'&&seenLogo.name==='Chat with the AI assistant',label+': the logo sits left of "Chat" with alt="", and the button keeps its name',JSON.stringify(seenLogo));
  check(seenLogo.height===56&&seenLogo.imgHeight>=20&&seenLogo.imgHeight<=24,label+': the button stays 56px tall and the logo is 20 to 24px tall',JSON.stringify(seenLogo));
  check(seenLogo.backing==='rgb(255, 255, 255)',label+': on the dark navy button the logo sits on a white backing',seenLogo.backing);
  check(seenLogo.left>=0&&seenLogo.right<=seenLogo.width&&seenLogo.scroll<=seenLogo.width,label+': the button fits the screen with no sideways scroll',JSON.stringify(seenLogo));
  if(width===320){
   const b=p.locator('#detent-engage-widget button[aria-controls]');await b.focus();
   const ring=await b.evaluate(e=>e.style.boxShadow);
   check(ring.includes('0px 0px 0px 3px')||ring.includes('0 0 0 3px'),label+': keyboard focus still shows the launcher ring',ring);
   await p.keyboard.press('Enter');
   await until(async()=>(await b.getAttribute('aria-expanded'))==='true',20000,'the chat to open from the keyboard').then(()=>check(true,label+': Enter opens the chat'),e=>check(false,label+': Enter opens the chat',e.message));
   await p.keyboard.press('Escape');
  }
  if(shots&&width===1280){await p.locator('#detent-engage-widget button[aria-controls]').blur();await p.mouse.click(10,10);await p.screenshot({path:join(shots,'launcher-logo.png'),clip:{x:1040,y:680,width:240,height:120}});}
  await c.close();
 }
 // A pale fill: no backing. A logo that cannot load: the Detent mark, never a broken image.
 await save(seeded.id,{accent_colour:'#FFD400'});await wait(1500);
 {const c=await browser.newContext({viewport:{width:1280,height:800}});await logoRoute(c);const p=await c.newPage();await p.goto('http://127.0.0.1:'+hostPort+'/');
  const v=await until(async()=>{const x=await launcherLogo(p);return x?.loaded&&x.backing!==''&&x.backing!=='rgb(255, 255, 255)'?x:x?.loaded&&x.backing==='rgba(0, 0, 0, 0)'?x:null;},20000,'the pale button with its logo').catch(async()=>launcherLogo(p));
  check(v?.loaded&&v.backing!=='rgb(255, 255, 255)','chat button logo on a pale yellow fill: no white backing (navy label)',JSON.stringify(v));await c.close();}
 await save(seeded.id,{accent_colour:'#0E1B2A',logo_url:LOGO_BROKEN});await wait(1500);
 {const c=await browser.newContext({viewport:{width:1280,height:800}});await logoRoute(c);const p=await c.newPage();await p.goto('http://127.0.0.1:'+hostPort+'/');
  await until(async()=>(await launcherLogo(p))?.svg,20000,'the Detent mark').catch(()=>{});
  const v=await launcherLogo(p);check(v&&v.svg&&!v.img&&v.label==='Chat'&&v.backing!=='rgb(255, 255, 255)','chat button: a logo that fails to load is replaced by the Detent mark, label kept, no broken image',JSON.stringify(v));await c.close();}
 // Added and removed while the page is open.
 await save(seeded.id,{logo_url:''});await wait(1500);
 {const c=await browser.newContext({viewport:{width:1280,height:800}});await logoRoute(c);const p=await c.newPage();await p.clock.install();await p.goto('http://127.0.0.1:'+hostPort+'/');
  await until(async()=>(await launcherLogo(p))?.svg,20000,'no logo: the Detent mark');
  check((await launcherLogo(p)).img===false,'chat button with no logo saved: today\'s button with the Detent mark');
  await save(seeded.id,{logo_url:LOGO_B});await wait(21_500);await p.clock.runFor(21_000);
  const added=await until(async()=>{const v=await launcherLogo(p);return v?.loaded?v:null;},20000,'the added logo').catch(()=>null);
  check(added?.src===LOGO_B,'chat button: a logo saved while the page is open appears at the next check, no code copied again',JSON.stringify(added));
  await save(seeded.id,{logo_url:''});await wait(21_500);await p.clock.runFor(21_000);
  const removed=await until(async()=>{const v=await launcherLogo(p);return v&&!v.img&&v.svg?v:null;},20000,'the removed logo').catch(()=>null);
  check(!!removed,'chat button: a logo removed while the page is open goes back to the Detent mark at the next check',JSON.stringify(removed));
  await c.close();}

 // Build six, 9. Banner, background and text colours in the visitor chat, a newly saved set reaching an open chat, and a
 // failing combination saved outside the console (old data) drawn with a passing text colour.
 await save(seeded.id,{accent_colour:'#7A1F3D',logo_url:LOGO_A,banner_colour:'#1F3A5F',background_colour:'#FFF8EC',text_colour:'#3A2A1A',banner_text_colour:''});await wait(1500);
 const themed=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:shots?2:1});await logoRoute(themed);
 const tp=await themed.newPage();await tp.clock.install();
 await tp.goto(origin+'/widget?key='+encodeURIComponent(seeded.key));
 await tp.locator('textarea[aria-label="Your question"]').waitFor({timeout:120000});
 await tp.locator('textarea[aria-label="Your question"]').fill('Do you do made to order dresses?');await tp.locator('textarea[aria-label="Your question"]').press('Enter');
 await until(async()=>(await tp.locator('.rounded-bl-sm').count())>=3,60000,'the reply');
 const painted=async()=>tp.evaluate(()=>{const head=document.querySelector('header'),name=head.querySelector('p'),sub=head.querySelector('[data-ai-disclosure]'),close=head.querySelector('button'),bubble=document.querySelector('.rounded-bl-sm'),log=document.querySelector('[role="log"]'),root=document.querySelector('.kb-branded'),foot=document.querySelector('[data-footer-line]');
  const bg=e=>getComputedStyle(e).backgroundColor,fg=e=>getComputedStyle(e).color;
  return {header:bg(head),name:fg(name),sub:fg(sub),close:close?fg(close):'',root:bg(root),bubble:bg(bubble),bubbleText:fg(bubble),foot:fg(foot),banner:root.getAttribute('data-banner'),scroll:document.scrollingElement.scrollWidth,width:window.innerWidth};});
 const want=widgetTheme('#7A1F3D',{bannerColour:'#1F3A5F',backgroundColour:'#FFF8EC',textColour:'#3A2A1A'});
 let p9=await painted();
 check(p9.header===rgb('#1F3A5F')&&p9.name===rgb(want.banner.text)&&p9.sub===rgb(want.banner.text)&&contrast('#1F3A5F',hexOf(p9.name))>=4.5,'the banner fills the header; its name and AI assistant line are '+want.banner.text+' at '+contrast('#1F3A5F',want.banner.text).toFixed(2)+':1',JSON.stringify(p9));
 check(p9.root===rgb('#FFF8EC')&&p9.bubbleText===rgb('#3A2A1A')&&contrast(hexOf(p9.bubbleText),hexOf(p9.bubble))>=4.5&&contrast('#3A2A1A','#FFF8EC')>=4.5,'the background and text colours: assistant text '+contrast('#3A2A1A',want.chat.surface).toFixed(2)+':1 on its bubble',JSON.stringify(p9));
 check(contrast(hexOf(p9.foot),'#FFF8EC')>=4.5,'the footer line\'s secondary text is at least 4.5:1 on the background',p9.foot);
 check(p9.scroll<=p9.width,'390px: nothing overflows sideways with the colours');
 await tp.locator('button[aria-label="Talk to a person"]').focus();await tp.keyboard.press('Shift+Tab');await tp.keyboard.press('Tab');
 const ring9=await tp.evaluate(()=>getComputedStyle(document.activeElement).outlineColor);
 check(contrast(hexOf(ring9),'#FFF8EC')>=3,'the focus outline is at least 3:1 on the customer background',ring9);
 if(shots)await tp.screenshot({path:join(shots,'chat-colours-390.png')});
 // A new set saved while the chat is open: the next minute's check repaints it, with no reload.
 await save(seeded.id,{banner_colour:'#F4E3B5',background_colour:'#101820',text_colour:'#F5F5F5'});await wait(1500);
 await tp.clock.runFor(76_000);
 const want2=widgetTheme('#7A1F3D',{bannerColour:'#F4E3B5',backgroundColour:'#101820',textColour:'#F5F5F5'});
 await until(async()=>(await painted()).root===rgb('#101820'),15000,'the new colours').catch(()=>{});
 p9=await painted();
 check(p9.header===rgb('#F4E3B5')&&p9.name===rgb(want2.banner.text)&&p9.root===rgb('#101820')&&p9.bubbleText===rgb('#F5F5F5'),'a new banner, background and text colour reach the open chat at its next check, with automatic navy banner text on a pale banner',JSON.stringify(p9));
 const link9=want2.link;check(contrast(link9,'#101820')>=4.5&&link9!=='#7A1F3D','links on the dark background use a lighter shade of the colour ('+link9+')');
 // Old data: text too close to the background. The chat draws the nearest passing shade instead.
 await save(seeded.id,{banner_colour:'',background_colour:'#FFFFFF',text_colour:'#C8C8C8'});await wait(1500);
 await tp.clock.runFor(76_000);
 await until(async()=>(await painted()).root===rgb('#FFFFFF'),15000,'the failing set').catch(()=>{});
 p9=await painted();
 check(p9.header===rgb('#FFFFFF')&&!p9.banner,'a banner reset to default: the header is back to the chat background',JSON.stringify(p9));
 check(contrast(hexOf(p9.bubbleText),'#FFFFFF')>=4.5&&p9.bubbleText!==rgb('#C8C8C8'),'a saved text colour under 4.5:1 is drawn with the nearest passing shade',p9.bubbleText);
 await themed.close();

 // Build six, 10. The labelled voice button, with voice on and ready (the configuration answer is adjusted in the
 // browser; no voice provider is used). Shown without scrolling, 44px or taller, in the brand colours, fitting 375px
 // and 320px phones; the first press opens the voice privacy notice and Not now returns focus to it; on a short screen
 // the microphone beside Send takes its place.
 await save(seeded.id,{accent_colour:'#7A1F3D',logo_url:LOGO_A,banner_colour:'',background_colour:'',text_colour:''});await wait(1500);
 for(const [w,h,short] of [[375,812,false],[320,568,false],[568,270,true]]){
  const c=await browser.newContext({viewport:{width:w,height:h},isMobile:!short,hasTouch:true,deviceScaleFactor:shots?2:1});await logoRoute(c);
  await c.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const body=await response.json();if(body?.config){body.config.voiceEnabled=true;body.config.voiceReady=true;}await route.fulfill({response,json:body});});
  const p=await c.newPage();await p.goto(origin+'/widget?key='+encodeURIComponent(seeded.key));
  await p.locator('textarea[aria-label="Your question"]').waitFor({timeout:120000});await wait(500);
  const label=w+'x'+h+' voice button';
  const v=await p.evaluate(()=>{const b=document.querySelector('.kb-voice-start button[data-voice-button]'),m=document.querySelector('button.kb-voice-compact');const r=b?.getBoundingClientRect();const s=b?getComputedStyle(b):null;
   return {shown:!!b&&b.offsetParent!==null,compact:!!m&&m.offsetParent!==null,text:b?.textContent.trim(),height:r?Math.round(r.height):0,top:r?r.top:0,bottom:r?r.bottom:0,left:r?r.left:0,right:r?r.right:0,bg:s?.backgroundColor,fg:s?.color,width:window.innerWidth,height2:window.innerHeight,scroll:document.scrollingElement.scrollWidth,widget:document.querySelector('.kb-widget').scrollWidth,mic:!!b?.querySelector('svg')};});
  if(short){check(!v.shown&&v.compact,label+': on a short screen the labelled button gives way to the microphone beside Send',JSON.stringify(v));await c.close();continue;}
  check(v.shown&&v.text==='Start voice conversation'&&v.mic,label+': a labelled "Start voice conversation" button with a microphone',JSON.stringify(v));
  check(v.height>=44,label+': at least 44px tall ('+v.height+'px)');
  check(v.top>=0&&v.bottom<=v.height2,label+': visible without scrolling',JSON.stringify(v));
  check(v.left>=0&&v.right<=v.width&&v.scroll<=v.width&&v.widget<=v.width,label+': fits with no sideways scroll',JSON.stringify(v));
  check(v.bg===rgb('#7A1F3D')&&contrast(hexOf(v.bg),hexOf(v.fg))>=4.5,label+': in the brand colour with text of at least 4.5:1',v.bg+' / '+v.fg);
  check(!v.compact,label+': no second voice button beside Send');
  const button=p.getByRole('button',{name:'Start voice conversation'});
  check(await button.count()===1,label+': one button named Start voice conversation for screen readers');
  await button.focus();await p.keyboard.press('Enter');
  const notice=p.getByRole('heading',{name:'Before you start voice'});
  await notice.waitFor({timeout:10000}).then(()=>check(true,label+': the first press opens the voice privacy notice, no microphone requested'),e=>check(false,label+': the first press opens the voice privacy notice',e.message));
  await p.getByRole('button',{name:'Not now'}).click();
  check(await p.evaluate(()=>document.activeElement?.matches?.('.kb-voice-start button')),label+': Not now returns focus to the voice button');
  if(shots&&w===375)await p.screenshot({path:join(shots,'voice-button-375.png')});
  await c.close();
 }
 // 1280x720 layout cost: the conversation height in a 420x680 chat with the voice button (the folded footer's checks
 // in e2e-widget-layout.mjs run with voice not set up).
 {const c=await browser.newContext({viewport:{width:420,height:680}});await logoRoute(c);
  await c.route('**/api/functions/getWidgetConfig',async route=>{const response=await route.fetch();const body=await response.json();if(body?.config){body.config.voiceEnabled=true;body.config.voiceReady=true;}await route.fulfill({response,json:body});});
  const p=await c.newPage();await p.goto(origin+'/widget?key='+encodeURIComponent(seeded.key));await p.locator('textarea[aria-label="Your question"]').waitFor({timeout:120000});await wait(500);
  const conv=await p.evaluate(()=>Math.round(document.querySelector('[role="log"]').getBoundingClientRect().height));
  check(conv>=342,'420x680 chat with the voice button: the conversation is '+conv+'px, still at least 100px more than before the folded footer (242px)');
  console.log('note 420x680 with the voice button: conversation '+conv+'px');
  await c.close();}

 // Build six, 11. The console: Assistant, Chat colours. A failing text colour shows the check, Save is blocked, Use
 // suggested colour passes, and the saved colours reach the public widget configuration.
 {const c=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:shots?2:1});await logoRoute(c);const p=await c.newPage();
  await p.goto(origin+'/login',{waitUntil:'domcontentloaded'});await p.fill('#email',BRIDAL_OWNER);await p.fill('#password',BRIDAL_PASSWORD);await p.click('button[type=submit]');
  await p.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:30000,waitUntil:'commit'});
  await p.goto(origin+'/portal?workspace='+encodeURIComponent(seeded.id)+'&section=agent',{waitUntil:'domcontentloaded'});
  const panel=p.locator('[data-chat-colours]');await panel.waitFor({timeout:60000});
  await p.fill('#chat_banner_colour_hex','#1F3A5F');
  await p.fill('#chat_background_colour_hex','#FFF8EC');
  await p.fill('#chat_text_colour_hex','#E8D8C0');
  const problem=p.locator('[data-contrast-problem="text_colour"]');
  check(await problem.isVisible()&&/4\.5:1/.test(await problem.innerText()),'console: a text colour under 4.5:1 shows the contrast message');
  check(await p.getByRole('button',{name:'Save assistant'}).isDisabled(),'console: Save assistant cannot be selected while the check fails');
  await problem.getByRole('button',{name:'Use suggested colour'}).click();
  // The field updates on the next render; wait for it rather than read it at once (a loaded machine was too slow).
  await until(async()=>(await p.inputValue('#chat_text_colour_hex'))!=='#E8D8C0',10000,'the suggested colour').catch(()=>{});
  const suggested=await p.inputValue('#chat_text_colour_hex');
  check(contrast(suggested,'#FFF8EC')>=4.5&&await p.locator('[data-contrast-problem]').count()===0&&await p.getByRole('button',{name:'Save assistant'}).isEnabled(),'console: Use suggested colour picks a passing shade ('+suggested+') and Save is available again');
  const preview=await p.evaluate(()=>{const b=document.querySelector('[data-preview-banner]'),a=document.querySelector('[data-preview-assistant]'),root=document.querySelector('[data-preview-chat]');return {banner:getComputedStyle(b).backgroundColor,text:getComputedStyle(a).color,bg:getComputedStyle(root).backgroundColor};});
  check(preview.banner===rgb('#1F3A5F')&&preview.bg===rgb('#FFF8EC')&&preview.text===rgb(suggested),'console: the preview shows the banner, background and text colours',JSON.stringify(preview));
  check(await p.locator('[data-testid="logo-preview"]').isVisible()&&await p.getByRole('button',{name:'Upload logo'}).isVisible(),'console: the logo upload is still on the screen');
  await p.fill('#chat_text_colour_hex','#3A2A1A');
  await p.locator('[data-chat-colours]').scrollIntoViewIfNeeded();
  if(shots)await panel.screenshot({path:join(shots,'console-chat-colours.png')});
  await p.getByRole('button',{name:'Save assistant'}).click();
  await until(async()=>{const r=await (await fetch(origin+'/api/widget-config?fresh=1&key='+encodeURIComponent(seeded.key))).json();return r.bannerColour==='#1F3A5F'&&r.backgroundColour==='#FFF8EC'&&r.textColour==='#3A2A1A';},20000,'the saved colours in the widget configuration').then(()=>check(true,'console: saved colours reach the public widget configuration'),e=>check(false,'console: saved colours reach the public widget configuration',e.message));
  await p.locator('#chat_banner_colour_hex').waitFor();
  await panel.getByRole('button',{name:'Reset to default'}).first().click();
  check(await p.inputValue('#chat_banner_colour_hex')==='','console: Reset to default clears the banner colour');
  await c.close();}
}catch(error){failures++;console.log('FAIL '+String(error?.message||error).slice(0,600));}
finally{await browser?.close().catch(()=>{});await stopAll();rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures,100));
