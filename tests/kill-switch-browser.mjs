// Spec v3.2 C1 acceptance: an end-to-end browser test on a page using the embed snippet. For each of the three switches
// (customer, Detent per customer, Detent whole platform) it shows that the launcher disappears within 60 seconds,
// chat and voice endpoints refuse, an open voice call ends with one line, and switching back on restores the launcher.
// Needs Playwright with Chromium (not a project dependency): run with `pnpm test:kill-browser`.
// Real API on SQLite and the real widget served by Vite; the voice call uses Chromium's fake microphone with a silent
// recording, so it stays open (listening) until the switch ends it. No provider is called.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer as createHttpServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const API_PORT=Number(process.env.KILL_TEST_API_PORT||3101),VITE_PORT=Number(process.env.KILL_TEST_VITE_PORT||5201);
const APP=`http://127.0.0.1:${VITE_PORT}`;
const dir=mkdtempSync(join(tmpdir(),'engage-kill-browser-'));
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_INTERNAL_SECRET:'b'.repeat(48),
 PUBLIC_ORIGIN:APP,PORT:String(API_PORT),LIVE_ENGINE:'off',ENGAGE_CAPABILITIES:'',OPENAI_API_KEY:'sk-dummy-browser-test-not-a-key',ANSWER_CACHE:'off',ANSWER_WARM:'off'});
// One second of silence for the fake microphone.
const silence=join(dir,'silence.wav');{const rate=16000,samples=rate,buffer=Buffer.alloc(44+samples*2);buffer.write('RIFF',0);buffer.writeUInt32LE(36+samples*2,4);buffer.write('WAVE',8);buffer.write('fmt ',12);buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(rate,24);buffer.writeUInt32LE(rate*2,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(samples*2,40);writeFileSync(silence,buffer);}

const {createApp}=await import('../server/app.ts');
const store=await import('../server/runtime/store.ts');
const kill=await import('../server/shared/kill-switch.ts');const killAdmin=await import('../server/shared/kill-switch-admin.ts');
const {buildSnippet}=await import('../src/components/embed/buildSnippet.js');
const {createServer:createVite}=await import('vite');
const stops=[];let checks=0;const check=(value,label)=>{assert.ok(value,label);checks++;console.log('  ok '+label);};
try{
 const app=await createApp();const api=app.listen(API_PORT,'127.0.0.1');await new Promise(r=>api.once('listening',r));stops.push(()=>new Promise(r=>api.close(r)));
 const vite=await createVite({configFile:new URL('../vite.config.js',import.meta.url).pathname,logLevel:'error',server:{host:'127.0.0.1',port:VITE_PORT,strictPort:true,proxy:{'/api':`http://127.0.0.1:${API_PORT}`}}});
 await vite.listen();stops.push(()=>vite.close());
 // The customer's website: a plain page on its own origin with the embed snippet.
 // Build six (15/12/2026): /old serves the embed code as copied before the switch-off timing change (re-check every
 // 20 s; an open chat keeps its launcher until it is closed), rebuilt from today's code by putting back the three
 // changed parts. Each replacement must match exactly once, so this fails loudly if the snippet changes again.
 // Changed 16/12/2026 (build 6.1, hide within a few seconds): today's code now says CHECK_MS = 5000 (was 15000) and its
 // check pauses while the tab is hidden, so the strings put back for the old code are updated to match; the old code
 // itself (20 s, no pause) is unchanged. The test was not wrong before; the code it rebuilds from changed.
 const oldSnippet=()=>{let code=buildSnippet(APP,workspace.embed_key);
  for(const [now,then] of [['var CHECK_MS = 5000;','var CHECK_MS = 20000;'],
   ["var waiting = 0;\nfunction check() { if (document.visibilityState === 'hidden' || Date.now() - waiting < 30000) return; waiting = Date.now(); status(false, function (state) { waiting = 0; apply(state); }); }\nfunction start() { check(); setInterval(check, CHECK_MS); document.addEventListener('visibilitychange', check); }","function check() { status(false, apply); }\nfunction start() { check(); setInterval(check, CHECK_MS); }"],
   ["function apply(state, fromChat) {\nif (state === 'on') { removeOnClose = false; if (offSeen) { offSeen = false; layout(); } draw(); }\nelse if (state === 'off' && host) { if (open) { removeOnClose = true; offSeen = true; layout(); if (!fromChat) post('detent:off'); } else remove(); }","function apply(state) {\nif (state === 'on') { removeOnClose = false; draw(); }\nelse if (state === 'off' && host) { if (open) { removeOnClose = true; post('detent:off'); } else remove(); }"],
   ["if (e.data === 'detent:off') apply('off', true);","if (e.data === 'detent:off') apply('off');"],
   ["button.style.display=offSeen||s||m?'none':'flex';","button.style.display=s||m?'none':'flex';"]]){
   const parts=code.replace(/\r\n/g,'\n').split(now);assert.equal(parts.length,2,'old embed code: '+now.slice(0,40));code=parts.join(then);}
  return code;};
 const site=createHttpServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><title>Customer site</title></head><body><h1>Customer website</h1>'+(req.url==='/old'?oldSnippet():buildSnippet(APP,workspace.embed_key))+'</body></html>');});
 site.listen(0,'127.0.0.1');await new Promise(r=>site.once('listening',r));stops.push(()=>new Promise(r=>site.close(r)));
 const SITE='http://127.0.0.1:'+site.address().port;
 const workspace=await store.entity('Workspace').create({business_name:'Browser kill switch customer',owner_email:'owner@example.invalid',contact_email:'owner@example.invalid',embed_key:'kb_browserkillswitch0001',status:'active',customer_state:'active',access_mode:'public',allowed_origins:[SITE],voice_enabled:true,voice_provider:'openai',agent_name:'Assistant',greeting:'Hello, how can I help?',placeholder:'Ask a question…'});
 const service={entities:store.entities()};const current=()=>store.entity('Workspace').get(workspace.id);

 const browser=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+silence,'--autoplay-policy=no-user-gesture-required']});stops.unshift(()=>browser.close());
 const context=await browser.newContext({permissions:['microphone']});
 const page=await context.newPage();
 await page.goto(SITE);
 const launcher=page.locator('#detent-engage-widget button');
 const frame=page.frameLocator('#detent-engage-chat-panel iframe');
 const waitFor=async(fn,label,limitMs=62_000)=>{const started=Date.now();while(Date.now()-started<limitMs){if(await fn().catch(()=>false))return Date.now()-started;await page.waitForTimeout(250);}throw Error(label+' did not happen within '+limitMs+' ms');};
 const launcherShown=()=>launcher.isVisible();
 const launcherGone=async()=>(await page.locator('#detent-engage-widget').count())===0;
 // Calls are made from inside the chat frame (the Engage origin), exactly as the widget makes them.
 const widgetFrame=async()=>{let found=null;await waitFor(async()=>(found=page.frames().find(f=>f.url().startsWith(APP+'/widget')))!=null,'chat frame',15_000);return found;};
 const apiCall=async(name,body)=>(await widgetFrame()).evaluate(async([url,name,body])=>{const r=await fetch(url+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({}))};},[APP,name,{key:workspace.embed_key,hostOrigin:SITE,...body}]);

 await waitFor(launcherShown,'launcher appears');check(true,'the launcher is drawn while every switch is on');

 const switches=[
  ['customer switch',async on=>killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on,confirm:true})],
  ['Detent per-customer switch',async on=>killAdmin.setDetentSwitch(service,await current(),{actor:'staff@detent.invalid',on,confirm:true})],
  ['Detent platform switch',async on=>killAdmin.setPlatformSwitch(service,{actor:'super@detent.invalid',on,confirm:true})],
 ];
 for(const [label,set] of switches){
  // Open the chat and start a voice call.
  await launcher.click();
  await frame.getByRole('button',{name:'Start voice conversation'}).click({timeout:30_000});
  // Changed 09/12/2026 (folded footer): the first press in a session shows the voice privacy notice; voice starts from
  // its Continue and start voice button. Later presses in the same session start voice straight away.
  // Changed 09/12/2026 (audit): on the first round the notice always applies, so the click is required there (a missing
  // notice now fails the test); on later rounds it is pressed only if it is shown.
  if(label===switches[0][0])await frame.getByRole('button',{name:'Continue and start voice'}).click({timeout:5_000});
  else await frame.getByRole('button',{name:'Continue and start voice'}).click({timeout:2_000}).catch(()=>{});
  await frame.getByText('Listening').first().waitFor({timeout:15_000});
  check(true,label+': a voice call is open');
  // Switch off. The open call ends within 5 seconds with one line, written in the chat.
  const offAt=Date.now();await set(false);
  await frame.getByText(kill.SWITCHED_OFF_LINE).first().waitFor({timeout:5_000});
  const ended=Date.now()-offAt;
  check(ended<=5_000,label+': the open voice call ended in '+ended+' ms with "'+kill.SWITCHED_OFF_LINE+'"');
  check(await frame.getByText('Listening').count()===0&&await frame.getByRole('button',{name:'End voice'}).count()===0,label+': the call controls are gone');
  check(await frame.getByLabel('Your question').isDisabled(),label+': the chat accepts nothing more');
  // Endpoints refuse new chat, voice and form turns.
  for(const [name,body] of [['chatWithAgent',{message:'Are you open today?'}],['manageLiveVoice',{action:'start',sdp:'v=0'}],['speakAgentReply',{messageId:'m'}],['manageLeadRequest',{action:'submit'}]]){
   const r=await apiCall(name,body);check(r.status===403&&r.data.switchedOff===true,label+': '+name+' refuses');
  }
  // Closing the switched-off chat removes the launcher at once; it never comes back while off.
  // Changed 15/12/2026 (build six switch-off timing): the launcher is now hidden as soon as the switch is seen, as the
  // coordinator asked, so it can no longer be pressed to close the chat; the chat's own Close chat button is used.
  check(!(await launcher.isVisible()),label+': the launcher is hidden as soon as the chat is switched off');
  await frame.getByRole('button',{name:'Close chat'}).click();
  const gone=Date.now()-offAt;await waitFor(launcherGone,label+': launcher removed');
  check(gone<=60_000,label+': the launcher disappeared '+Math.round((Date.now()-offAt)/1000)+' s after switching off');
  await page.waitForTimeout(1500);check(await launcherGone(),label+': nothing is drawn while off (no button, no box, no error)');
  // A fresh visit while off draws nothing at all.
  const visit=await context.newPage();await visit.goto(SITE);await visit.waitForTimeout(3000);
  check(await visit.locator('#detent-engage-widget').count()===0,label+': a new visitor sees nothing');await visit.close();
  // Switching back on restores the launcher within 60 seconds.
  const onAt=Date.now();await set(true);
  await waitFor(launcherShown,label+': launcher restored');
  check(Date.now()-onAt<=60_000,label+': switching back on restored the launcher in '+Math.round((Date.now()-onAt)/1000)+' s');
  const r=await apiCall('chatWithAgent',{message:'Are you open today?'});check(r.data.switchedOff!==true,label+': chat is no longer refused');
 }

 // An open chat whose launcher is idle disappears by itself within 60 seconds (no visitor action).
 const offAt=Date.now();await switches[0][1](false);
 await waitFor(launcherGone,'idle launcher removed');check(Date.now()-offAt<=60_000,'an idle launcher disappears '+Math.round((Date.now()-offAt)/1000)+' s after switching off, with no visitor action');
 await switches[0][1](true);await waitFor(launcherShown,'idle launcher restored');check(true,'and returns when switched back on');
 // Build six (15/12/2026): switch-off timing with a typed chat open and with no chat, for today's embed code and for
 // code copied earlier. Each case switches off just after the page's own re-check (the worst moment), so the times are
 // close to the longest a visitor can see. Go-live promises about 20 seconds.
 const timings=[];
 const afterRecheck=async(p)=>{await p.waitForRequest(r=>r.url().includes('/api/widget-config?')&&!r.url().includes('fresh=1'),{timeout:30_000});};
 const timed=async(p,fn,label,limitMs)=>{const started=Date.now();while(Date.now()-started<limitMs){if(await fn().catch(()=>false))return Date.now()-started;await p.waitForTimeout(100);}throw Error(label+' did not happen within '+limitMs+' ms');};
 for(const [code,path,recheck] of [['today\'s embed code','/',kill.EMBED_RECHECK_MS],['embed code copied before 15/12/2026','/old',20_000]]){
  const p=await context.newPage();await p.goto(SITE+path);
  const button=p.locator('#detent-engage-widget button'),chat=p.frameLocator('#detent-engage-chat-panel iframe');
  const gone=async()=>(await p.locator('#detent-engage-widget').count())===0;
  await timed(p,()=>button.isVisible(),code+': launcher',30_000);
  // A typed chat open (no voice).
  await button.click();await chat.getByLabel('Your question').waitFor({timeout:30_000});
  await afterRecheck(p);let offAt=Date.now();await switches[0][1](false);
  const [line,hidden]=await Promise.all([timed(p,async()=>(await chat.getByText(kill.SWITCHED_OFF_LINE).count())>0,code+': switched-off line',recheck+10_000),
   path==='/'?timed(p,async()=>!(await button.isVisible()),code+': launcher hidden',recheck+10_000):Promise.resolve(null)]);
  check(line<=recheck+2_000,code+', typed chat open: "'+kill.SWITCHED_OFF_LINE+'" shown '+(line/1000).toFixed(1)+' s after switching off');
  if(path==='/'){
   check(hidden<=recheck+2_000,code+', typed chat open: launcher hidden '+(hidden/1000).toFixed(1)+' s after switching off');
   timings.push([code,'typed chat open',line,hidden]);
  }else{
   check(await button.isVisible(),code+', typed chat open: the launcher stays until the chat is closed, as before');
   timings.push([code,'typed chat open',line,null]);
  }
  await chat.getByRole('button',{name:'Close chat'}).click();
  const removed=await timed(p,gone,code+': removed on close',5_000);check(removed<=2_000,code+': closing the switched-off chat removes everything in '+removed+' ms');
  await switches[0][1](true);await timed(p,()=>button.isVisible(),code+': launcher restored',recheck+10_000);
  // The chat learns first: the visitor sends a message just after the page's re-check. The refusal shows the line and
  // the chat tells the snippet (detent:off from its own frame), so today's code hides the launcher at once.
  await button.click();await chat.getByLabel('Your question').waitFor({timeout:30_000});
  await afterRecheck(p);offAt=Date.now();await switches[0][1](false);
  await chat.getByLabel('Your question').fill('Are you open today?');await chat.getByLabel('Your question').press('Enter');
  const pressedAt=Date.now()-offAt;await timed(p,async()=>(await chat.getByText(kill.SWITCHED_OFF_LINE).count())>0,code+': line after a message',10_000);const learned=Date.now()-offAt;
  if(path==='/'){await timed(p,async()=>!(await button.isVisible()),code+': launcher hidden after a message',10_000);const hid=Date.now()-offAt;
   check(hid-pressedAt<=3_000,code+', the chat learned first (a message sent '+(pressedAt/1000).toFixed(1)+' s after switching off, refused): line '+(learned/1000).toFixed(1)+' s, launcher hidden '+(hid/1000).toFixed(1)+' s after switching off');timings.push([code,'typed chat open, chat learns first',learned,hid]);}
  else{check(learned-pressedAt<=3_000&&await button.isVisible(),code+', the chat learned first: line '+(learned/1000).toFixed(1)+' s; the launcher stays until the chat is closed, as before');timings.push([code,'typed chat open, chat learns first',learned,null]);}
  await chat.getByRole('button',{name:'Close chat'}).click();await timed(p,gone,code+': removed on close (2)',5_000);
  await switches[0][1](true);await timed(p,()=>button.isVisible(),code+': launcher restored (2)',recheck+10_000);
  // No chat open.
  await afterRecheck(p);offAt=Date.now();await switches[0][1](false);
  const idle=await timed(p,gone,code+': idle launcher removed',recheck+10_000);
  check(idle<=recheck+2_000,code+', no chat open: launcher removed '+(idle/1000).toFixed(1)+' s after switching off');
  timings.push([code,'no chat open',null,idle]);
  await switches[0][1](true);await timed(p,()=>button.isVisible(),code+': launcher restored again',recheck+10_000);
  await p.close();
 }
 // Build 6.1 (16/12/2026): the cost of the faster check. A visible page with today's code checks about every 5 s (12 a
 // minute) and never while its tab is hidden; showing the tab checks at once, so a switch-off made while it was hidden
 // removes the launcher as soon as the visitor comes back.
 {const p=await context.newPage();const seen=[];p.on('request',r=>{if(r.url().includes('/api/widget-config?')&&!r.url().includes('fresh=1'))seen.push(Date.now());});
  await p.goto(SITE);const button=p.locator('#detent-engage-widget button');await timed(p,()=>button.isVisible(),'load cost: launcher',30_000);
  await afterRecheck(p);const from=seen.length;await p.waitForTimeout(30_000);const perMinute=(seen.length-from)*2;
  check(perMinute>=10&&perMinute<=14,'a visible page checks '+perMinute+' times a minute (expected 12)');
  const visibility=state=>p.evaluate(s=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>s});document.dispatchEvent(new Event('visibilitychange'));},state);
  await visibility('hidden');const hiddenFrom=seen.length;await switches[0][1](false);await p.waitForTimeout(12_000);
  check(seen.length===hiddenFrom&&await button.isVisible(),'a hidden tab makes no checks in 12 s ('+(seen.length-hiddenFrom)+' requests)');
  await visibility('visible');const back=await timed(p,async()=>(await p.locator('#detent-engage-widget').count())===0,'load cost: removed on show',5_000);
  check(back<=2_000,'switched off while hidden: the launcher goes '+(back/1000).toFixed(1)+' s after the tab is shown again');
  await switches[0][1](true);const restored=await timed(p,()=>button.isVisible(),'load cost: restored',15_000);
  check(restored<=kill.EMBED_RECHECK_MS+2_000,'switching back on draws the launcher again in '+(restored/1000).toFixed(1)+' s');
  timings.push(['today\'s embed code','switched back on (no chat)',null,restored]);
  await p.close();}
 for(const [code,c,line,launcherMs] of timings)console.log('  timing | '+code+' | '+c+' | switched-off line '+(line===null?'n/a':(line/1000).toFixed(1)+' s')+' | launcher '+(launcherMs===null?'until the chat is closed':(launcherMs/1000).toFixed(1)+' s'));
 console.log(checks+' kill switch browser checks passed.');
}finally{
 for(const stop of stops)await Promise.resolve().then(stop).catch(()=>{});
 await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});
}
process.exit(0);
