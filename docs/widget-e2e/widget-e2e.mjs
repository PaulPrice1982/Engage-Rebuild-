// Exploratory end-to-end run of the real Engage widget in Chromium, on a third-party host page with the embed snippet,
// on iPhone 14, iPad and desktop profiles. Real API on SQLite (dev mode), provider stub in place of OpenAI.
// Run from the repository root: node --import tsx docs/widget-e2e/widget-e2e.mjs [area,...]   (DEVICES='iPhone 14,iPad,desktop' to narrow)
// Areas: load, chat, booking, person, voice, kill, killworst, a11y, network, storage, logo. Builds dist, serves it with vite preview and removes it after.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer as createHttpServer} from 'node:http';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const repo=process.cwd();
const require=createRequire(join(repo,'package.json'));
const {chromium,devices}=require('playwright');
const API_PORT=3121,VITE_PORT=5221,APP=`http://127.0.0.1:${VITE_PORT}`;
const SHOTS=process.env.SHOTS||join(tmpdir(),'engage-widget-e2e-shots');mkdirSync(SHOTS,{recursive:true});
const dir=mkdtempSync(join(tmpdir(),'engage-widget-e2e-'));
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 ENGAGE_INTERNAL_SECRET:'w'.repeat(48),PUBLIC_ORIGIN:APP,PORT:String(API_PORT),ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'60',PROVIDER_STUB_ANSWER_MS:'80',
 ANSWER_CACHE:'off',ANSWER_WARM:'off',ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,conversation_web_v1,platform_guardrails'});
// Never reach a real provider from this process.
const realFetch=globalThis.fetch;globalThis.fetch=(url,...rest)=>{const u=String(url?.url||url);if(/openai\.com|elevenlabs\.io|anthropic\.com/.test(u))return Promise.reject(Error('provider call blocked in e2e: '+u));return realFetch(url,...rest);};

const only=(process.argv[2]||'').split(',').filter(Boolean);
const want=area=>!only.length||only.includes(area);
const results=[];const record=(device,area,ok,note='')=>{results.push({device,area,ok,note});console.log((ok?'  PASS ':'  FAIL ')+device+' · '+area+(note?' · '+note:''));};

const {createApp}=await import(join(repo,'server/app.ts'));
const store=await import(join(repo,'server/runtime/store.ts'));
const killAdmin=await import(join(repo,'server/shared/kill-switch-admin.ts'));
const {seedBridalWorkspace}=await import(join(repo,'scripts/e2e-booking-seed.ts'));
const {buildSnippet}=await import(join(repo,'src/components/embed/buildSnippet.js'));
const {createServer:createVite}=await import(require.resolve('vite'));
const stops=[];
try{
 const app=await createApp();const api=app.listen(API_PORT,'0.0.0.0');await new Promise(r=>api.once('listening',r));stops.push(()=>new Promise(r=>api.close(r)));
 // A production build served by vite preview (as IIS or Caddy would serve dist), proxying /api to the API.
 const {execSync}=await import('node:child_process');execSync('pnpm -s build',{cwd:repo,stdio:'ignore'});stops.push(()=>rmSync(join(repo,'dist'),{recursive:true,force:true}));
 const {preview}=await import(require.resolve('vite'));
 const vite=await preview({configFile:join(repo,'vite.config.js'),logLevel:'error',preview:{host:'0.0.0.0',port:VITE_PORT,strictPort:true,proxy:{'/api':`http://127.0.0.1:${API_PORT}`}}});
 stops.push(()=>new Promise(r=>vite.httpServer.close(r)));
 // Host site: one page per workspace key, with a strict-ish CSP (the snippet allowed by hash, no unsafe-inline).
 let pages={};
 const site=createHttpServer((req,res)=>{
  const url=new URL(req.url,'http://x');const p=pages[url.pathname];
  if(!p){res.statusCode=404;return res.end('no');}
  const snippet=p.snippet;const body=snippet.replace(/^<script>/,'').replace(/<\/script>$/,'');
  const hash=createHash('sha256').update(body).digest('base64');
  if(p.csp!==false)res.setHeader('content-security-policy',`default-src 'self'; script-src 'self' 'sha256-${hash}'; style-src 'self'; img-src 'self' data: ${APP}; connect-src 'self' ${APP}; frame-src ${APP}; object-src 'none'; base-uri 'self'`);
  res.setHeader('content-type','text/html');
  res.end(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ivory Lane Bridal</title></head><body><main><h1>Ivory Lane Bridal</h1>${'<p>Gowns, fittings and appointments in our Harrogate studio.</p>'.repeat(30)}<a href="#top">Top</a></main>${snippet}</body></html>`);
 });
 site.listen(0,'127.0.0.1');await new Promise(r=>site.once('listening',r));stops.push(()=>new Promise(r=>site.close(r)));
 const SITE='http://127.0.0.1:'+site.address().port;

 const seed=await seedBridalWorkspace({origin:SITE,embedKey:'ek_widget_e2e_on_0001'});
 const wsOn=seed.workspace; // booking on: internal calendar, callback times
 // Booking off: same business shape, manual follow-up (no times). Seeded under another owner email via a copy.
 const wsOff=await store.entity('Workspace').create({...Object.fromEntries(Object.entries(wsOn).filter(([k])=>!['id','created_date','updated_date'].includes(k))),embed_key:'ek_widget_e2e_off_0001',business_name:'Ivory Lane Bridal (no booking)',voice_enabled:false});
 for(const row of await store.entity('BDConfigVersion').filter({workspace_id:wsOn.id}))await store.entity('BDConfigVersion').create({...row,id:undefined,workspace_id:wsOff.id});
 for(const row of await store.entity('BDQuestion').filter({workspace_id:wsOn.id}))await store.entity('BDQuestion').create({...row,id:undefined,workspace_id:wsOff.id});
 for(const row of await store.entity('KnowledgeSource').filter({workspace_id:wsOn.id}))await store.entity('KnowledgeSource').create({...row,id:undefined,workspace_id:wsOff.id});
 const cb=(await store.entity('CallbackConfig').filter({workspace_id:wsOn.id}))[0];
 await store.entity('CallbackConfig').create({...cb,id:undefined,workspace_id:wsOff.id,config:{...cb.config,provider:'manual',host_account_id:''}});
 // A workspace with a logo that fails to load (fallback check).
 const wsLogo=await store.entity('Workspace').create({...Object.fromEntries(Object.entries(wsOn).filter(([k])=>!['id','created_date','updated_date'].includes(k))),embed_key:'ek_widget_e2e_logo_0001',logo_url:'https://logo.invalid/missing.png'});
 pages={'/on':{snippet:buildSnippet(APP,wsOn.embed_key)},'/off':{snippet:buildSnippet(APP,wsOff.embed_key)},'/logo':{snippet:buildSnippet(APP,wsLogo.embed_key,'#7A4E6B','https://logo.invalid/missing.png')},'/nocsp':{snippet:buildSnippet(APP,wsOn.embed_key),csp:false}};
 const service={entities:store.entities()};

 const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});stops.unshift(()=>browser.close());
 const profiles={
  'iPhone 14':{...devices['iPhone 14'],deviceScaleFactor:1},
  'iPad':{...devices['iPad (gen 7)'],deviceScaleFactor:1},
  'desktop':{viewport:{width:1366,height:768},deviceScaleFactor:1},
 };
 const shot=async(page,name)=>{const file=join(SHOTS,name.replace(/[^a-z0-9-]+/gi,'-').toLowerCase()+'.png');await page.screenshot({path:file}).catch(()=>{});return file;};
 async function open(profileName,path='/on',contextOptions={}){
  const context=await browser.newContext({...profiles[profileName],...contextOptions});
  // Belt and braces: no browser request to a provider either.
  await context.route(/openai\.com|elevenlabs\.io/,route=>route.abort());
  const page=await context.newPage();
  const errors=[],csp=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('pageerror',e=>errors.push('pageerror: '+e.message));
  await page.addInitScript(()=>{window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI));window.__cfg=[];const of=window.fetch;window.fetch=function(u,o){const t=Date.now();const p=of.apply(this,arguments);if(String(u).includes('widget-config'))p.then(r=>r.clone().json()).then(d=>window.__cfg.push({t,status:d.status,fresh:String(u).includes('fresh=1')})).catch(()=>{});return p;};window.__cls=0;try{new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.__cls+=e.value;}).observe({type:'layout-shift',buffered:true});}catch{}});
  await page.goto(SITE+path);
  const launcher=page.locator('#detent-engage-widget button').last();
  const frame=page.frameLocator('#detent-engage-chat-panel iframe');
  return {context,page,launcher,frame,errors,csp};
 }
 const waitFor=async(page,fn,limit=30_000,step=200)=>{const t=Date.now();while(Date.now()-t<limit){if(await fn().catch(()=>false))return Date.now()-t;await page.waitForTimeout(step);}return -1;};
 const say=async(frame,text)=>{const box=frame.getByLabel('Your question');await box.fill(text);await box.press('Enter');};
 const agentCount=frame=>frame.locator('.kb-history > div.flex.justify-start').count();

 for(const device of Object.keys(profiles).filter(d=>!process.env.DEVICES||process.env.DEVICES.split(',').includes(d))){
  console.log('== '+device);
  // 1. Load and first paint.
  if(want('load')){const s=await open(device);try{
   const t=await waitFor(s.page,()=>s.launcher.isVisible());
   await s.page.waitForTimeout(1500);
   const cls=await s.page.evaluate(()=>window.__cls),csp=await s.page.evaluate(()=>window.__csp);
   const box=await s.launcher.boundingBox();const vp=s.page.viewportSize();
   record(device,'load: launcher drawn under strict CSP',t>=0,'ms='+t);
   record(device,'load: no CSP violations',csp.length===0,csp.join(' | '));
   record(device,'load: no layout shift',cls<0.01,'cls='+cls);
   record(device,'load: launcher inside viewport, 44px+ target',box&&box.x>=0&&box.y+box.height<=vp.height&&box.height>=44&&box.width>=44,JSON.stringify(box));
   await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});await s.page.waitForTimeout(800);
   const panel=await s.page.locator('#detent-engage-chat-panel').boundingBox();
   record(device,'load: open panel fits viewport',panel&&panel.x>=0&&panel.y>=0&&panel.x+panel.width<=vp.width&&panel.y+panel.height<=vp.height,JSON.stringify(panel)+' vp '+JSON.stringify(vp));
   record(device,'load: no console errors',s.errors.length===0,s.errors.slice(0,4).join(' | '));
   if(s.errors.length||csp.length)await shot(s.page,device+'-load');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);await shot(s.page,device+'-harness-'+Date.now());}finally{await s.context.close();}}

  // 2. Typed chat.
  if(want('chat')){const s=await open(device);try{
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();
   const box=s.frame.getByLabel('Your question');await box.waitFor({timeout:20_000});
   const greeting=await s.frame.getByText('Hello, welcome to Ivory Lane Bridal').count();
   record(device,'chat: greeting shown',greeting>0);
   const privacy=await s.frame.locator('form').innerText();
   record(device,'consent: privacy line visible before first message',/privacy/i.test(privacy),privacy.replace(/\s+/g,' ').slice(0,160));
   const fs=await box.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
   record(device,'chat: question box font 16px+ (no iOS focus zoom)',device==='desktop'||fs>=16,'font '+fs+'px');
   const before=await agentCount(s.frame);
   await say(s.frame,'What are your opening hours on Saturday?');
   const t=await waitFor(s.page,async()=>(await agentCount(s.frame))>before&&!(await box.isDisabled()),30_000);
   const last=(await s.frame.locator('.kb-history > div.flex.justify-start').last().innerText());
   record(device,'chat: question answered',t>=0&&/Saturday|10:00|open/i.test(last),'ms='+t+' '+last.slice(0,100));
   // Long message.
   const long='I am getting married next June and I would love to know more about your bridal appointments. '.repeat(14).slice(0,1190);
   await box.fill(long);const h=await box.evaluate(el=>el.getBoundingClientRect().height);
   record(device,'chat: long message box grows but is capped',h>20&&h<=150,'height '+h);
   await box.press('Enter');
   await waitFor(s.page,async()=>!(await box.isDisabled())&&(await s.frame.getByText(long.slice(0,60)).count())>0,30_000);
   await s.page.waitForTimeout(2000);
   const overflow=await s.frame.locator('.kb-history').evaluate(el=>({sw:el.scrollWidth,cw:el.clientWidth,st:el.scrollTop,sh:el.scrollHeight,ch:el.clientHeight}));
   record(device,'chat: no horizontal overflow; history scrolls to latest',overflow.sw<=overflow.cw+1&&overflow.sh-overflow.st-overflow.ch<120,JSON.stringify(overflow));
   // Scroll up shows "Back to latest".
   await s.frame.locator('.kb-history').evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
   const back=await waitFor(s.page,()=>s.frame.getByRole('button',{name:'Back to latest'}).isVisible(),3000);
   record(device,'chat: back to latest after scrolling up',back>=0);
   // Keyboard covering: question box within the frame's visible area when focused.
   await box.focus();const pos=await box.evaluate(el=>{const r=el.getBoundingClientRect();return {bottom:r.bottom,ih:innerHeight,vv:visualViewport?.height};});
   record(device,'chat: question box visible when focused (emulated, no real keyboard)',pos.bottom<=pos.ih,JSON.stringify(pos));
   const noise=s.errors.filter(e=>/status of 409/.test(e));
   record(device,'chat: no console errors (other than the known 409 lines)',s.errors.length===noise.length,s.errors.filter(e=>!noise.includes(e)).slice(0,4).join(' | '));
   record(device,'chat: 409 lines from collecting an early answer (known, reported)',true,noise.length+' lines');
   if(s.errors.length)await shot(s.page,device+'-chat');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);await shot(s.page,device+'-harness-'+Date.now());}finally{await s.context.close();}}

  // 3a. Booking on: callback with calendar times.
  if(want('booking')){const s=await open(device);try{
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();
   const box=s.frame.getByLabel('Your question');await box.waitFor({timeout:20_000});
   await say(s.frame,'Hi, my name is Amelia Rose, my email is amelia@example.invalid and my phone is 07700 900123. Could you call me back about a fitting please?');
   const form=s.frame.getByRole('region',{name:'Arrange a callback'});
   const t=await waitFor(s.page,()=>form.isVisible(),30_000);
   record(device,'booking on: callback form opens from chat',t>=0);
   if(t>=0){
    const name=await form.getByLabel('Name').inputValue().catch(()=>''),email=await form.getByLabel('Email address (required)').inputValue().catch(()=>'');
    record(device,'booking on: form pre-filled from chat',/Amelia/.test(name)&&/amelia@/.test(email),'name='+name+' email='+email);
    const fs=await form.getByLabel('Email address (required)').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    record(device,'booking on: form inputs 16px+ on touch',device==='desktop'||fs>=16,'font '+fs+'px');
    // Validation: bad phone shows the error next to the phone field.
    if(!name)await form.getByLabel('Name').fill('Amelia Rose');
    await form.getByLabel('Phone number (required)').fill('12');
    await form.getByLabel('Appointment type (required)').selectOption('Fitting');
    await form.getByRole('checkbox',{name:/I agree to share/}).check();
    await form.getByRole('button',{name:'Check callback times'}).click();
    const times=await waitFor(s.page,()=>form.getByRole('radio').first().isVisible(),15_000);
    const slots=await form.getByRole('radio').count();
    record(device,'booking on: times appear',times>=0&&slots>1,'radios='+slots);
    await form.getByRole('radio').first().check();
    await form.getByRole('button',{name:'Review callback'}).click();
    await form.getByRole('button',{name:'Confirm callback'}).click();
    const err=await waitFor(s.page,()=>form.locator('#cb-error-phone').isVisible(),10_000);
    record(device,'booking on: invalid phone error next to phone field',err>=0,err<0?await form.innerText().then(t=>t.slice(0,200)):'');
    await form.getByLabel('Phone number (required)').fill('07700 900123');
    await s.page.waitForTimeout(10_500);
    await form.getByRole('button',{name:'Check callback times'}).click();
    await waitFor(s.page,()=>form.getByRole('radio').first().isVisible(),15_000);
    await form.getByRole('radio').first().check();
    await form.getByRole('button',{name:'Review callback'}).click();
    await form.getByRole('button',{name:'Confirm callback'}).click();
    const done=await waitFor(s.page,async()=>!(await form.isVisible()),15_000);
    const lastAgent=await s.frame.locator('.kb-history > div.flex.justify-start').last().innerText();
    record(device,'booking on: submit and confirmation',done>=0&&/call|confirm|booked|scheduled/i.test(lastAgent),lastAgent.slice(0,140));
    const row=(await store.entity('CallbackRequest').filter({workspace_id:wsOn.id})).at(-1);
    record(device,'booking on: saved with a time zone',!!row?.timezone,row?.timezone+' '+row?.status);
   }
   record(device,'booking on: no console errors (other than the 400 from the deliberate invalid phone)',s.errors.filter(e=>!/status of (409|400)/.test(e)).length===0,s.errors.filter(e=>!/status of (409|400)/.test(e)).slice(0,4).join(' | '));
   if(!results.at(-1).ok||results.slice(-8).some(r=>!r.ok))await shot(s.page,device+'-booking-on');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);await shot(s.page,device+'-harness-'+Date.now());}finally{await s.context.close();}}

  // 3b. Booking off: appointment request goes to the enquiry form only.
  if(want('booking')){const s=await open(device,'/off');try{
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();
   await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   await say(s.frame,'My name is Beth Green and my email is beth@example.invalid. Can I book a bridal appointment please?');
   const t=await waitFor(s.page,()=>s.frame.getByText('Appointment request').isVisible(),30_000);
   record(device,'booking off: enquiry form opens',t>=0);
   if(t>=0){
    record(device,'booking off: no times shown',(await s.frame.getByRole('radio').count())===0);
    const name=await s.frame.getByLabel('Your name').inputValue(),email=await s.frame.getByLabel('Email address').inputValue();
    record(device,'booking off: pre-filled from chat',/Beth/.test(name)&&/beth@/.test(email),name+' '+email);
    const fs=await s.frame.getByLabel('Your name').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    record(device,'booking off: form inputs 16px+ on touch',device==='desktop'||fs>=16,'font '+fs+'px');
    let sentBody=null;s.page.on('request',r=>{if(r.url().includes('/manageLeadRequest'))sentBody=JSON.parse(r.postData()||'{}');});
    await s.frame.getByLabel('Phone number').fill('12');
    await s.frame.getByLabel('What you need').fill('Bridal appointment for a June wedding');
    await s.frame.getByRole('checkbox',{name:/I agree to share/}).check();
    await s.frame.getByRole('button',{name:'Send request'}).click();
    await s.page.waitForTimeout(1500);
    const phoneInvalid=await s.frame.getByLabel('Phone number').getAttribute('aria-invalid');
    const alertText=await s.frame.getByRole('alert').allInnerTexts();
    record(device,'booking off: invalid phone error next to phone field',phoneInvalid==='true',JSON.stringify(alertText));
    record(device,'booking off: browser time zone sent',!!sentBody?.timezone,sentBody?.timezone);
    await s.frame.getByLabel('Phone number').fill('07700 900456');
    await s.frame.getByRole('button',{name:'Send request'}).click();
    const done=await waitFor(s.page,()=>s.frame.getByText(/appointment request has been saved/i).first().isVisible(),15_000);
    record(device,'booking off: submit and confirmation',done>=0);
   }
   if(results.slice(-7).some(r=>!r.ok))await shot(s.page,device+'-booking-off');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);await shot(s.page,device+'-harness-'+Date.now());}finally{await s.context.close();}}

  // 4. Talk to a person with nobody available.
  if(want('person')){const s=await open(device);try{
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();
   await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   await s.frame.getByRole('button',{name:'Talk to a person'}).click();
   const t=await waitFor(s.page,()=>s.frame.getByRole('region',{name:'Arrange a callback'}).isVisible(),15_000);
   record(device,'person: nobody available ends in the callback form',t>=0);
   if(t<0)await shot(s.page,device+'-person');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);await shot(s.page,device+'-harness-'+Date.now());}finally{await s.context.close();}}

  // 5. Voice.
  if(want('voice')){
   const s=await open(device,'/off');try{await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
    record(device,'voice: button hidden when voice is off',(await s.frame.getByRole('button',{name:/voice/i}).count())===0);}finally{await s.context.close();}
   const d=await open(device,'/on',{permissions:[]});try{
    // Microphone denied: getUserMedia rejects with NotAllowedError.
    await d.page.addInitScript(()=>{});
    await waitFor(d.page,()=>d.launcher.isVisible());await d.launcher.click();await d.frame.getByLabel('Your question').waitFor({timeout:20_000});
    const fr=d.page.frames().find(f=>f.url().includes('/widget'));
    await fr.evaluate(()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Permission denied','NotAllowedError'));});
    let liveCalls=0;await d.context.route(/manageLiveVoice/,route=>{liveCalls++;route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Voice is unavailable just now. Please type your question.'})});});
    const btn=d.frame.getByRole('button',{name:'Start voice conversation'});
    record(device,'voice: button visible when voice is on',await btn.isVisible());
    await btn.click();
    const alert=await waitFor(d.page,()=>d.frame.getByRole('alert').isVisible(),15_000);
    const text=alert>=0?await d.frame.getByRole('alert').innerText():'';
    record(device,'voice: microphone denied gives a clear line',/microphone|type/i.test(text),text+' liveCalls='+liveCalls);
    record(device,'voice: after denial typing still works',!(await d.frame.getByLabel('Your question').isDisabled()));
    if(results.slice(-3).some(r=>!r.ok))await shot(d.page,device+'-voice-denied');
    // Voice unavailable: the provider refuses; text still works.
    await fr.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{const ctx=new AudioContext();const dest=ctx.createMediaStreamDestination();return dest.stream;};Object.defineProperty(RTCPeerConnection.prototype,'iceGatheringState',{get(){return 'complete';}});});
    await d.frame.getByRole('button',{name:'Start voice conversation'}).click();
    const a2=await waitFor(d.page,async()=>/unavailable|type/i.test(await d.frame.getByRole('alert').innerText()),20_000);
    const t2=await d.frame.getByRole('alert').innerText().catch(()=>'');
    record(device,'voice: unavailable falls back to text',!(await d.frame.getByLabel('Your question').isDisabled())&&(await d.frame.getByRole('button',{name:'Start voice conversation'}).isVisible()),t2+' liveCalls='+liveCalls);
    if(!results.at(-1).ok)await shot(d.page,device+'-voice-unavailable');
   }catch(e){record(device,'harness error (voice)',false,String(e.message).split('\n')[0]);}finally{await d.context.close();}
  }

  // 6. Kill switch.
  if(want('kill')){const s=await open(device);try{
   const current=()=>store.entity('Workspace').get(wsOn.id);
   await waitFor(s.page,()=>s.launcher.isVisible());
   // Mid-conversation: the chat is open when the switch goes off.
   await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   await say(s.frame,'What are your opening hours?');await s.page.waitForTimeout(2000);
   const off=Date.now();await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on:false,confirm:true});
   const seen=await waitFor(s.page,()=>s.frame.getByText('Sorry, this chat has been switched off.').first().isVisible(),45_000,500);
   record(device,'kill: open chat shows the polite line without the visitor typing',seen>=0&&seen<=21_000,'ms='+seen);
   console.log('    cfg log', JSON.stringify((await s.page.evaluate(()=>window.__cfg)).map(c=>({dt:c.t-off,status:c.status,fresh:c.fresh}))));
   if(seen<0){await say(s.frame,'Hello?');const after=await waitFor(s.page,()=>s.frame.getByText('Sorry, this chat has been switched off.').first().isVisible(),10_000);record(device,'kill: line shown once the visitor types',after>=0);}
   await s.launcher.click();const gone=await waitFor(s.page,async()=>(await s.page.locator('#detent-engage-widget').count())===0,5000);
   record(device,'kill: closing removes the widget',gone>=0);
   await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on:true,confirm:true});
   const back=await waitFor(s.page,()=>s.launcher.isVisible(),45_000,500);
   record(device,'kill: switching on restores within 20 s',back>=0&&back<=21_000,'ms='+back);
   // Idle (closed) launcher.
   await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on:false,confirm:true});
   const idle=await waitFor(s.page,async()=>(await s.page.locator('#detent-engage-widget').count())===0,45_000,500);
   const offIdle=Date.now()-idle;
   record(device,'kill: idle launcher removed within 20 s',idle>=0&&idle<=21_000,'ms='+idle);
   console.log('    cfg log idle', JSON.stringify((await s.page.evaluate(()=>window.__cfg)).slice(-4).map(c=>({dt:c.t-(Date.now()-idle),status:c.status,fresh:c.fresh}))));
   await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on:true,confirm:true});
   await waitFor(s.page,()=>s.launcher.isVisible(),45_000,500);
   if(results.slice(-4).some(r=>!r.ok))await shot(s.page,device+'-kill');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);await shot(s.page,device+'-harness-'+Date.now());}finally{await s.context.close();}}
  // 6b. Kill switch worst case: switch off just after a re-check.
  if(want('killworst')){const s=await open(device);try{
   const current=()=>store.entity('Workspace').get(wsOn.id);
   await waitFor(s.page,()=>s.launcher.isVisible());
   const cdp=await s.context.newCDPSession(s.page);await cdp.send('Network.enable');let cached=0,net=0;
   cdp.on('Network.requestServedFromCache',()=>{cached++;});cdp.on('Network.responseReceived',e=>{if(e.response.url.includes('widget-config'))net++;});
   await s.page.waitForResponse(r=>r.url().includes('/api/widget-config'),{timeout:30_000});
   const off=Date.now();await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on:false,confirm:true});
   const idle=await waitFor(s.page,async()=>(await s.page.locator('#detent-engage-widget').count())===0,60_000,250);
   record(device,'kill: worst case idle removal within 20 s',idle>=0&&idle<=21_000,'ms='+idle+' cacheHits='+cached+' networkResponses='+net);
   await killAdmin.setCustomerSwitch(service,await current(),{actor:'owner@example.invalid',on:true,confirm:true});
   await waitFor(s.page,()=>s.launcher.isVisible(),60_000,500);
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  // 7. Accessibility.
  if(want('a11y')){const s=await open(device,'/on');try{
   await waitFor(s.page,()=>s.launcher.isVisible());
   const launcherName=await s.launcher.getAttribute('aria-label');
   record(device,'a11y: launcher has a name and expanded state',launcherName==='Open AI assistant'&&(await s.launcher.getAttribute('aria-expanded'))==='false');
   // Keyboard only: tab from the page to the launcher, open with Enter, tab into the chat.
   await s.page.keyboard.press('Tab');let hops=0;
   while(hops<40&&!(await s.page.evaluate(()=>document.activeElement?.id==='detent-engage-widget')))(await s.page.keyboard.press('Tab'),hops++);
   record(device,'a11y: launcher reachable by Tab',hops<40,'tabs='+(hops+1));
   await s.page.keyboard.press('Enter');
   await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   const order=[];for(let i=0;i<14;i++){await s.page.keyboard.press('Tab');order.push(await s.page.evaluate(()=>{const host=document.activeElement;const inner=host?.shadowRoot?.activeElement;return inner?.tagName==='IFRAME'?'IFRAME':(inner?.getAttribute?.('aria-label')||host?.tagName);}).catch(()=>'?'));}
   const inFrame=[];const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   await s.page.keyboard.press('Shift+Tab');
   // Focus order inside the frame.
   await fr.focus('body').catch(()=>{});
   const seq=[];await fr.evaluate(()=>document.querySelector('button[aria-label="Close chat"]')?.focus());
   for(let i=0;i<12;i++){seq.push(await fr.evaluate(()=>{const e=document.activeElement;return (e.getAttribute('aria-label')||e.textContent||e.tagName).trim().slice(0,30);}));await s.page.keyboard.press('Tab');}
   record(device,'a11y: focus order inside chat',seq[0]==='Close chat'&&seq.includes('Your question'),seq.join(' > '));
   // Focus visible on the question box and buttons.
   const ring=await fr.evaluate(()=>{const b=document.querySelector('button[aria-label="Talk to a person"]');b.focus();const st=getComputedStyle(b);return st.outlineStyle+' '+st.outlineWidth+' '+st.boxShadow;});
   record(device,'a11y: visible focus on buttons',!/^none 0px none$/.test(ring)&&!/none/.test(ring.split(' ')[0]+ring.split(' ')[2]==='nonenone'?'none':''),ring);
   // Screen-reader: new answers are announced (live region on the history).
   const live=await fr.evaluate(()=>{const h=document.querySelector('.kb-history');return {role:h.getAttribute('role'),live:h.getAttribute('aria-live')};});
   record(device,'a11y: answers announced (log/live region)',live.role==='log'||live.live==='polite',JSON.stringify(live));
   const unlabeled=await fr.evaluate(()=>[...document.querySelectorAll('button,input,textarea,select')].filter(e=>!(e.getAttribute('aria-label')||e.labels?.length||e.textContent.trim()||e.title)).map(e=>e.outerHTML.slice(0,80)));
   record(device,'a11y: every control has a name',unlabeled.length===0,unlabeled.join(' | '));
   // Close button target size.
   const close=await fr.evaluate(()=>{const r=document.querySelector('button[aria-label="Close chat"]').getBoundingClientRect();return [r.width,r.height];});
   record(device,'a11y: close button target 24px+',close[0]>=24&&close[1]>=24,close.join('x'));
   // Contrast of small text.
   const contrast=await fr.evaluate(()=>{const parse=c=>c.match(/[\d.]+/g).map(Number);const lum=([r,g,b])=>{const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b);};
    const bgOf=e=>{while(e){const c=getComputedStyle(e).backgroundColor;if(c&&!/rgba\(0, 0, 0, 0\)|transparent/.test(c)){const p=parse(c);if(p.length<4||p[3]>0.9)return p;}e=e.parentElement;}return [255,255,255];};
    const out=[];for(const e of document.querySelectorAll('p,span,summary,button,label,a')){if(!e.textContent.trim()||e.offsetParent===null)continue;const fg=parse(getComputedStyle(e).color),bg=bgOf(e);const a=lum(fg),b=lum(bg);const ratio=(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);if(ratio<4.5)out.push(e.textContent.trim().slice(0,30)+' '+ratio.toFixed(2));}return out;});
   record(device,'a11y: text contrast 4.5:1',contrast.length===0,contrast.slice(0,6).join(' | '));
   // Escape closes and returns focus to the launcher.
   await s.page.keyboard.press('Escape');await s.page.waitForTimeout(300);
   const focusBack=await s.page.evaluate(()=>document.activeElement?.id==='detent-engage-widget'&&document.activeElement.shadowRoot.activeElement?.tagName==='BUTTON');
   record(device,'a11y: Escape inside the chat closes it and returns focus',focusBack&&!(await s.page.locator('#detent-engage-chat-panel').isVisible()));
   if(results.slice(-9).some(r=>!r.ok))await shot(s.page,device+'-a11y');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  if(want('a11y')){const s=await open(device,'/on',{reducedMotion:'reduce'});try{
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   const motion=await fr.evaluate(()=>{const out=[];for(const e of document.querySelectorAll('*')){const st=getComputedStyle(e);if((st.animationName!=='none'&&parseFloat(st.animationDuration)>0.01)||(parseFloat(st.transitionDuration)>0.01&&/transform|top|left|height|width|all/.test(st.transitionProperty)&&!/color/.test(st.transitionProperty)))out.push(e.tagName+'.'+String(e.className).slice(0,40)+' '+st.animationName+' '+st.transitionDuration);}return {out,smooth:getComputedStyle(document.documentElement).scrollBehavior};});
   const behaviours=[];await fr.evaluate(()=>{window.__b=[];const o=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(a){window.__b.push(a?.behavior);return o.call(this,a);};});
   await say(s.frame,'What are your opening hours?');await s.page.waitForTimeout(2500);
   const used=await fr.evaluate(()=>window.__b);
   record(device,'a11y: prefers-reduced-motion honoured',motion.out.length===0&&used.length>0&&used.every(b=>b!=='smooth'),motion.out.slice(0,5).join(' | ')+' scroll='+used.join(','));
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  if(want('a11y')&&device==='desktop'){const s=await open(device,'/on',{viewport:{width:683,height:384}});try{
   // 200% zoom on a 1366x768 screen is a 683x384 CSS viewport.
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   const panel=await s.page.locator('#detent-engage-chat-panel').boundingBox();const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   const inner=await fr.evaluate(()=>{const q=document.querySelector('textarea').getBoundingClientRect();const h=document.querySelector('.kb-history').getBoundingClientRect();return {q:q.bottom,ih:innerHeight,history:h.height,scrollW:document.documentElement.scrollWidth,w:innerWidth};});
   record(device,'a11y: 200% zoom, panel fits and question box reachable',panel.y>=0&&inner.q<=inner.ih&&inner.scrollW<=inner.w,JSON.stringify({panel,inner}));
   record(device,'a11y: 200% zoom, chat history still visible',inner.history>=60,'history px '+inner.history);
   await shot(s.page,'desktop-zoom-200');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  // 8. Network.
  if(want('network')){const s=await open(device,'/on');try{
   const cdp=await s.context.newCDPSession(s.page);
   await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:400,downloadThroughput:500*1024/8,uploadThroughput:500*1024/8});
   await s.page.reload();const t0=Date.now();
   const drawn=await waitFor(s.page,()=>s.launcher.isVisible(),60_000,250);
   await s.launcher.click();const ready=await waitFor(s.page,()=>s.frame.getByLabel('Your question').isVisible(),120_000,250);
   record(device,'network: slow 3G launcher and chat load',drawn>=0&&ready>=0,'launcher ms='+drawn+' chat ready ms='+ready);
   await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
   // Server unreachable mid-chat.
   await s.context.route(/\/api\/functions\/(chatWithAgent|converseWithAgent)/,route=>route.abort('connectionrefused'));
   await say(s.frame,'Do you have plus size gowns?');
   const err=await waitFor(s.page,()=>s.frame.getByRole('alert').isVisible(),20_000);
   const text=err>=0?await s.frame.getByRole('alert').innerText():'';
   const spinner=await s.frame.getByRole('status').count();
   record(device,'network: unreachable server gives a friendly error, no spinner',err>=0&&!/failed to fetch|load failed|networkerror|typeerror/i.test(text)&&spinner===0,'alert="'+text+'" spinners='+spinner);
   record(device,'network: typed text kept for retry',(await s.frame.getByLabel('Your question').inputValue())==='Do you have plus size gowns?');
   if(results.slice(-2).some(r=>!r.ok))await shot(s.page,device+'-unreachable');
   await s.context.unroute(/\/api\/functions\/(chatWithAgent|converseWithAgent)/);
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  if(want('network')){const s=await open(device,'/on');try{
   // The chat frame loads but its configuration request never answers (server hung) or fails.
   await s.context.route(/\/api\/functions\/getWidgetConfig/,()=>{});
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();
   await s.page.waitForTimeout(25_000);
   const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   const body=await fr.evaluate(()=>document.body.innerText.trim());
   const spinning=await fr.evaluate(()=>!!document.querySelector('.animate-spin'));
   record(device,'network: hung config request ends in a message, not an endless spinner',!spinning&&body.length>0,'text="'+body.slice(0,100)+'" spinning='+spinning);
   if(!results.at(-1).ok)await shot(s.page,device+'-config-hang');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  if(want('network')){const s=await open(device,'/on');try{
   await s.context.route(/\/api\/functions\/getWidgetConfig/,route=>route.abort('connectionrefused'));
   await waitFor(s.page,()=>s.launcher.isVisible());await s.launcher.click();await s.page.waitForTimeout(3000);
   const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   const body=await fr.evaluate(()=>document.body.innerText.trim());
   record(device,'network: config unreachable gives a friendly message',body&&!/failed to fetch|load failed|typeerror/i.test(body),'text="'+body.slice(0,100)+'"');
   if(!results.at(-1).ok)await shot(s.page,device+'-config-unreachable');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  // 9. Storage.
  if(want('storage')){const s=await open(device,'/on');try{
   await waitFor(s.page,()=>s.launcher.isVisible());
   const hostBefore=await s.page.evaluate(()=>({ls:Object.keys(localStorage),ss:Object.keys(sessionStorage),cookie:document.cookie}));
   await s.page.waitForTimeout(3000);const closedFrame=s.page.frames().find(f=>f.url().includes('/widget'));const frameClosed=await closedFrame.evaluate(()=>({ls:Object.keys(localStorage),ss:Object.keys(sessionStorage),cookie:document.cookie}));
   record(device,'storage: nothing in the hidden chat frame before the visitor opens it',frameClosed.ls.length===0&&frameClosed.ss.length===0&&!frameClosed.cookie,JSON.stringify(frameClosed));
   await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});
   const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   const frameBefore=await fr.evaluate(()=>({ls:Object.keys(localStorage),ss:Object.keys(sessionStorage),cookie:document.cookie}));
   await say(s.frame,'What are your opening hours?');await s.page.waitForTimeout(3000);
   const frameAfter=await fr.evaluate(()=>({ls:Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k).slice(0,12)])),ss:Object.keys(sessionStorage),cookie:document.cookie}));
   const cookies=await s.context.cookies();
   record(device,'storage: nothing on the host page',hostBefore.ls.length===0&&hostBefore.ss.length===0&&!hostBefore.cookie,JSON.stringify(hostBefore));
   record(device,'storage: after opening, before the first message (info)',true,JSON.stringify(frameBefore));
   record(device,'storage: after a message (info)',true,JSON.stringify({frameAfter,cookies:cookies.map(c=>c.name+'@'+c.domain)}));
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}

  // Logo fallback.
  if(want('logo')){const s=await open(device,'/logo');try{
   await waitFor(s.page,()=>s.launcher.isVisible());await s.page.waitForTimeout(1500);
   const mark=await s.page.evaluate(()=>{const b=document.getElementById('detent-engage-widget').shadowRoot.querySelector('button');return {svg:!!b.querySelector('svg'),img:!!b.querySelector('img')};});
   record(device,'logo: launcher falls back to the Detent mark',mark.svg,JSON.stringify(mark));
   await s.launcher.click();await s.frame.getByLabel('Your question').waitFor({timeout:20_000});await s.page.waitForTimeout(1500);
   const fr=s.page.frames().find(f=>f.url().includes('/widget'));
   const avatar=await fr.evaluate(()=>{const i=document.querySelector('header img');return {src:i.getAttribute('src'),ok:i.complete&&i.naturalWidth>0};});
   record(device,'logo: chat header avatar falls back when the logo fails',avatar.ok,JSON.stringify(avatar));
   if(!results.at(-1).ok)await shot(s.page,device+'-logo');
  }catch(e){record(device,'harness error',false,String(e.message).split('\n')[0]);}finally{await s.context.close();}}
 }
 console.log(JSON.stringify(results.filter(r=>!r.ok),null,1));
}finally{
 for(const stop of stops)await Promise.resolve().then(stop).catch(()=>{});
 await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});
}
process.exit(0);
