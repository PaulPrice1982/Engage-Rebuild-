// QA, build six: the visitor's voice journey on a phone and a desktop, as far as it runs without a model.
//
//   QA_ROOT=/path/to/checkout node --import tsx qa/build6-voice.mjs
//
// Same set-up as tests/kill-switch-browser.mjs: real API on SQLite, real widget through Vite, the real embed code on a
// page of another origin, and Chromium's fake microphone playing one second of silence, so a voice call opens and stays
// listening. LIVE_ENGINE is off and no provider is reached (QA checked this with an outbound-request probe). Measures,
// for each screen: the voice button, the voice privacy notice (text kept for review), the time from pressing
// "Continue and start voice" to "Listening" (local start-up only, no provider time), ending the call, and switching the
// assistant off during a call. Exit code: failed checks (cap 100).
import {createRequire} from 'node:module';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer as createHttpServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve(process.env.QA_ROOT||process.cwd());
const imp=p=>import(pathToFileURL(join(root,p)).href);
const req=createRequire(join(root,'package.json'));
const {chromium}=req('playwright');
const API=Number(process.env.QA_API_PORT||3171),VITE=Number(process.env.QA_VITE_PORT||5271),SITEPORT=Number(process.env.QA_SITE_PORT||5371);
const APP=`http://127.0.0.1:${VITE}`,SITE=`http://127.0.0.1:${SITEPORT}`;
const dir=mkdtempSync(join(tmpdir(),'qa-b6-voice-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_INTERNAL_SECRET:'c'.repeat(48),
 PUBLIC_ORIGIN:APP,PORT:String(API),LIVE_ENGINE:'off',ENGAGE_CAPABILITIES:'',OPENAI_API_KEY:'sk-dummy-qa-voice-not-a-key',ANSWER_CACHE:'off',ANSWER_WARM:'off'});
const silence=join(dir,'silence.wav');{const rate=16000,n=rate,b=Buffer.alloc(44+n*2);b.write('RIFF',0);b.writeUInt32LE(36+n*2,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);writeFileSync(silence,b);}
let pass=0,fail=0;const check=(ok,label,detail='')=>{if(ok){pass++;console.log('ok   '+label);}else{fail++;console.log('FAIL '+label+(detail?' ('+String(detail).slice(0,400)+')':''));}return ok;};
const note=t=>console.log('note '+t);
const stops=[];
try{
 const store=await imp('server/runtime/store.ts');const killAdmin=await imp('server/shared/kill-switch-admin.ts');const kill=await imp('server/shared/kill-switch.ts');
 const {buildSnippet}=await imp('src/components/embed/buildSnippet.js');
 const workspace=await store.entity('Workspace').create({business_name:'QA voice bridal',owner_email:'owner@qa-voice.invalid',contact_email:'owner@qa-voice.invalid',embed_key:'kb_qavoicebuildsix0001',status:'active',customer_state:'active',access_mode:'public',allowed_origins:[SITE],voice_enabled:true,voice_provider:'openai',agent_name:'Ivy',greeting:'Hello, how can I help?',placeholder:'Ask a question…',accent_colour:'#7A1F3D',banner_colour:'#1F3A5F'});
 const service={entities:new Proxy({},{get:(_,name)=>store.entity(name)})};
 const current=async()=>store.entity('Workspace').get(workspace.id);
 const {createApp}=await imp('server/app.ts');const app=await createApp();const api=app.listen(API,'127.0.0.1');await new Promise(r=>api.once('listening',r));stops.push(()=>new Promise(r=>api.close(r)));
 const {createServer:createVite}=await import(pathToFileURL(req.resolve('vite')).href);
 const vite=await createVite({configFile:join(root,'vite.config.js'),root,logLevel:'error',server:{host:'127.0.0.1',port:VITE,strictPort:true,proxy:{'/api':`http://127.0.0.1:${API}`}}});await vite.listen();stops.push(()=>vite.close());
 const site=createHttpServer((q,res)=>{res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shop</title></head><body><h1>Shop</h1>'+buildSnippet(APP,workspace.embed_key,'#7A1F3D')+'</body></html>');});
 site.listen(SITEPORT,'127.0.0.1');stops.push(()=>new Promise(r=>site.close(r)));
 const browser=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+silence]});stops.push(()=>browser.close());
 for(const [label,viewport,mobile] of [['phone 390x844',{width:390,height:844},true],['phone 375x667',{width:375,height:667},true],['desktop 1280x800',{width:1280,height:800},false]]){
  const ctx=await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile,permissions:['microphone']});await ctx.addInitScript(()=>{window.__qaVoice=[];for(const n of ['detent:voice-startup','detent:voice-clip'])window.addEventListener(n,e=>window.__qaVoice.push({type:n,...(e.detail||{})}));});
  const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message.slice(0,200)));
  await page.goto(SITE);const launcher=page.locator('#detent-engage-widget').locator('button').filter({hasText:/Chat/}).first();await launcher.waitFor({timeout:60000});await launcher.click();
  const frame=page.frameLocator('#detent-engage-widget iframe').first();
  const start=frame.getByRole('button',{name:'Start voice conversation'}).first();
  const shown=await start.waitFor({timeout:30000}).then(()=>true,()=>false);
  const box=shown?await start.boundingBox():null;
  check(shown&&box.height>=44,`${label}: "Start voice conversation" is shown, at least 44px tall`,JSON.stringify(box));
  if(!shown){await ctx.close();continue;}
  note(`${label}: voice button ${Math.round(box.width)}x${Math.round(box.height)}, top at ${Math.round(box.y)} of ${viewport.height}`);
  await start.click();
  const cont=frame.getByRole('button',{name:'Continue and start voice'});
  const notice=await cont.waitFor({timeout:5000}).then(()=>true,()=>false);
  check(notice,`${label}: the first press shows the voice privacy notice`);
  if(notice){const text=await frame.locator('body').innerText();const lines=text.split('\n').filter(l=>/voice|record|microphone|transcri|privacy|store|keep|delete|day/i.test(l));note(`${label}: voice notice text: `+lines.join(' / ').slice(0,1200));
   check(!/—/.test(text),`${label}: the voice notice has no em dash`);
   check(!/Provider account retention settings apply/i.test(text),`${label}: the voice notice no longer says "Provider account retention settings apply."`);if(shots)await page.screenshot({path:join(shots,'voice-notice-'+label.replace(/\W+/g,'-')+'.png')});}
  const pressed=Date.now();if(notice)await cont.click();
  const listening=await frame.getByText('Listening').first().waitFor({timeout:15000}).then(()=>Date.now()-pressed,()=>null);
  check(listening!==null,`${label}: the call opens and shows Listening`);
  if(listening!==null){note(`${label}: Continue to Listening ${(listening/1000).toFixed(2)} s (local start-up only, no provider)`);check(listening<4000,`${label}: local voice start-up under 4 s`,listening+' ms');}
  if(shots)await page.screenshot({path:join(shots,'voice-listening-'+label.replace(/\W+/g,'-')+'.png')});
  const widget=page.frames().find(f=>/\/widget/.test(f.url()));
  const evs=widget?await widget.evaluate(()=>({events:window.__qaVoice||[],state:document.documentElement.getAttribute('data-voice-state'),clip:document.documentElement.getAttribute('data-voice-clip')})).catch(()=>null):null;
  note(`${label}: voice hooks seen: `+JSON.stringify(evs));
  const end=frame.locator('[data-voice-end]').first();
  check(await end.count()===1,`${label}: End voice carries data-voice-end`);
  const endBox=await end.boundingBox().catch(()=>null);
  check(endBox&&endBox.height>=44&&endBox.width>=44,`${label}: End voice is at least 44 by 44`,JSON.stringify(endBox));
  const sendNow=frame.getByRole('button',{name:/Send now/}).first();const sendBox=await sendNow.boundingBox().catch(()=>null);
  check(!sendBox||sendBox.height>=44,`${label}: Send now is at least 44px tall`,JSON.stringify(sendBox));
  const endLook=await end.evaluate(b=>{const c=getComputedStyle(b);return {bg:c.backgroundColor,underline:c.textDecorationLine,text:b.textContent.trim()};}).catch(()=>null);
  note(`${label}: End voice ${endBox?Math.round(endBox.width)+'x'+Math.round(endBox.height):'absent'} ${JSON.stringify(endLook)}`);
  await end.click().catch(()=>{});
  const ended=await frame.getByText('Listening').count().then(n=>n===0);
  check(ended,`${label}: End voice closes the call`);
  // Second call in the same session: no notice again; then the customer switches the assistant off during the call.
  await start.click();await cont.click({timeout:2000}).catch(()=>{});
  const again=await frame.getByText('Listening').first().waitFor({timeout:15000}).then(()=>true,()=>false);
  check(again,`${label}: a second call starts straight away in the same session`);
  if(again){const offAt=Date.now();await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@qa-voice.invalid',on:false,confirm:true});
   const said=await frame.getByText(kill.SWITCHED_OFF_LINE).first().waitFor({timeout:30000}).then(()=>Date.now()-offAt,()=>null);
   check(said!==null&&said<=5000,`${label}: switching off during a call ends it within 5 s with one line`,said===null?'not ended in 30 s':said+' ms');
   check(await frame.getByText('Listening').count()===0,`${label}: no call controls remain after the switch`);
   if(shots)await page.screenshot({path:join(shots,'voice-switched-off-'+label.replace(/\W+/g,'-')+'.png')});
   await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@qa-voice.invalid',on:true,confirm:true});}
  check(!errors.length,`${label}: no page errors`,errors.join(' | '));
  await ctx.close();
 }
}catch(e){check(false,'harness',e.stack||e.message);}
finally{for(const s of stops.reverse())await Promise.resolve().then(s).catch(()=>{});rmSync(dir,{recursive:true,force:true});}
console.log(`\n${pass} passed, ${fail} failed`);process.exit(Math.min(fail,100));
