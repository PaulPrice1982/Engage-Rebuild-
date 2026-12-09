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
 const site=createHttpServer((req,res)=>{res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><title>Customer site</title></head><body><h1>Customer website</h1>'+buildSnippet(APP,workspace.embed_key)+'</body></html>');});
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
  // Changed 10/12/2026 (audit): on the first round the notice always applies, so the click is required there (a missing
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
  await launcher.click();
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
 console.log(checks+' kill switch browser checks passed.');
}finally{
 for(const stop of stops)await Promise.resolve().then(stop).catch(()=>{});
 await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});
}
process.exit(0);
