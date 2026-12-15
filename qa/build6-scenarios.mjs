// QA, build six: scenario checks across the three audiences (customer console, Detent staff view, website visitor).
// Not product code. Run from the checkout under test:
//
//   QA_ROOT=/path/to/checkout OLD_SNIPPET=/path/to/old-snippet.html node --import tsx qa/build6-scenarios.mjs
//
// Seeds a throwaway SQLite database with the bridal workspace under The Dressing Rooms Bridal demo key, runs the TDR
// next-step seed (server/shared/configure-demo-next-steps.ts), adds a knowledge source with a distinctive title, starts
// the real API with the provider stub (no model, no key) and the Vite front end, and serves a host page on another origin
// with the NEW embed code and, if OLD_SNIPPET is given, a second host page with the embed code copied before build six.
// Everything goes through the real API: no page.route stand-ins except the logo image. Exit code: failed checks (cap 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createServer as httpServer} from 'node:http';

const root=resolve(process.env.QA_ROOT||process.cwd());
const imp=p=>import(pathToFileURL(join(root,p)).href);
const {buildSnippet}=await imp('src/components/embed/buildSnippet.js');
const TDR=JSON.parse(readFileSync(join(root,'server/content/tdr-next-step-messages.json'),'utf8')).messages;
const seedSource=readFileSync(join(root,'scripts/e2e-booking-seed.ts'),'utf8');
const OWNER=/BRIDAL_OWNER='([^']+)'/.exec(seedSource)[1],OWNER_PASSWORD=/BRIDAL_PASSWORD='([^']+)'/.exec(seedSource)[1];
const DEMO_KEY=/bridalDemoKey = '([^']+)'/.exec(readFileSync(join(root,'server/shared/speech-engine.ts'),'utf8'))[1];
const apiPort=Number(process.env.E2E_API_PORT||3141),webPort=Number(process.env.E2E_WEB_PORT||5241),hostPort=Number(process.env.E2E_HOST_PORT||5341);
const dir=mkdtempSync(join(tmpdir(),'qa-b6-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort,hostOrigin='http://127.0.0.1:'+hostPort;
const staffPassword=randomBytes(18).toString('base64url');
const SECRET_TITLE='QA-Sentinel alterations price list.pdf';
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:hostOrigin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),PROVIDER_STUB_FIRST_MS:'50',PROVIDER_STUB_ANSWER_MS:'50',ANSWER_CACHE:'off',ANSWER_WARM:'off',QA_STAFF_PASSWORD:staffPassword};
const LOGO='https://logo.example.invalid/tdr.svg';
const started=[];let failures=0,passes=0;const results=[];
const check=(ok,label,detail='')=>{results.push({ok:!!ok,label,detail:ok?'':String(detail).slice(0,600)});if(ok){passes++;console.log('ok   '+label);}else{failures++;console.log('FAIL '+label+(detail?' ('+String(detail).slice(0,600)+')':''));}return ok;};
const note=text=>console.log('note '+text);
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
import {passwordHash} from './server/runtime/auth.ts';
import {configureDemoNextSteps} from './server/shared/configure-demo-next-steps.ts';
import {randomBytes} from 'node:crypto';
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN,embedKey:${JSON.stringify(DEMO_KEY)}});
await entity('Workspace').update(workspace.id,{logo_url:${JSON.stringify(LOGO)},logo_asset:null,accent_colour:'#7A1F3D'});
const body='Alterations: our in-house alterations team handles hems, bustles and straps. Alterations start from 95 pounds and fittings are booked eight weeks before the wedding.';
const source=await entity('KnowledgeSource').create({workspace_id:workspace.id,title:${JSON.stringify(SECRET_TITLE)},approved:true,status:'ready',type:'text',content:body,file_name:${JSON.stringify(SECRET_TITLE)}});
await entity('KnowledgeChunk').create({workspace_id:workspace.id,source_id:source.id,position:0,content:body,text:body,title:${JSON.stringify(SECRET_TITLE)}}).catch(()=>{});
await entity('AuthAccount').create({email:'staff@qa-b6.invalid',full_name:'QA Staff',role:'admin',staff_role:'owner',verified:true,password_hash:await passwordHash(process.env.QA_STAFF_PASSWORD),session_version:randomBytes(16).toString('hex')});
const service={entities:new Proxy({},{get:(_,name)=>entity(name)})};
const seeded=await configureDemoNextSteps(service,await entity('Workspace').get(workspace.id));
const {seededNextSteps}=await import('./server/shared/configure-demo-next-steps.ts');
const bare=(await seedBridalWorkspace({origin:process.env.HOST_ORIGIN,embedKey:'ek_qa_bare_'+randomBytes(6).toString('hex'),owner:'owner2@qa-b6.invalid'})).workspace;
for(const k of await entity('KnowledgeSource').filter({workspace_id:bare.id}))await entity('KnowledgeSource').delete(k.id);
for(const k of await entity('KnowledgeChunk').filter({workspace_id:bare.id}).catch(()=>[]))await entity('KnowledgeChunk').delete(k.id);
await entity('Workspace').update(bare.id,{next_step_messages:seededNextSteps([],new Date().toISOString()).list,assistant_behaviour:{...(await entity('Workspace').get(workspace.id)).assistant_behaviour}});
const row=await entity('Workspace').get(workspace.id);
const sources=(await entity('KnowledgeSource').filter({workspace_id:workspace.id})).map(s=>s.title);
console.log(JSON.stringify({bareKey:bare.embed_key,key:row.embed_key,id:row.id,seeded,pace:row.assistant_behaviour?.pace,steps:(row.next_step_messages||[]).length,sources}));
await closeDatabase();
`;
const SOURCE_KEYS=['"sources"','"source_title"','"sourceTitle"','"chunk_id"','"evidence"','"excerpt_id"','"citations"','"passages"','"file_name"'];
const leaks=(text,titles)=>[...SOURCE_KEYS.filter(k=>text.includes(k)),...titles.filter(t=>t&&text.includes(t))];

let browser;
try{
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(l=>l.startsWith('{"bareKey"')));
 const titles=[...new Set([...seeded.sources,SECRET_TITLE,'QA-Sentinel'])];
 check(seeded.key===DEMO_KEY,'TDR: the workspace carries The Dressing Rooms Bridal demo key');
 check(seeded.steps===6&&seeded.seeded.changed===6,'TDR: the seed stores the six approved next-step messages',JSON.stringify(seeded.seeded));
 check(seeded.pace==='helpful_first','TDR: the demo workspace is set to Helpful first',seeded.pace);
 const api=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,180000,'the API ('+api.output().slice(-500)+')');
 const req=createRequire(join(root,'package.json'));
 const {createServer}=await import(pathToFileURL(req.resolve('vite')).href);
 const react=(await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});
 const page=(snippet,label)=>`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${label}</title></head><body style="margin:0"><main style="padding:24px;min-height:2000px"><h1>${label}</h1></main>${snippet}</body></html>`;
 const newSnippet=buildSnippet(origin,seeded.key,'#7A1F3D',LOGO);
 const oldSnippet=process.env.OLD_SNIPPET?readFileSync(process.env.OLD_SNIPPET,'utf8').replaceAll('__ORIGIN__',origin).replaceAll('__KEY__',seeded.key):'';
 const host=httpServer((rq,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(rq.url.startsWith('/old')?page(oldSnippet,'Old code shop'):page(newSnippet,'New code shop'));});
 await new Promise(r=>host.listen(hostPort,'127.0.0.1',r));started.push({exitCode:null,kill:()=>host.close(),on:(_e,d)=>host.close(()=>d())});
 const fn=(name,body,headers={})=>fetch('http://127.0.0.1:'+apiPort+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin,...headers},body:JSON.stringify(body)});

 // ---- 1. Visitor over HTTP: TDR next-step messages verbatim, typed and voice; no source on any path ----
 const turn=async(fnName,messages,extra={})=>{let ids={};const out=[];for(const message of messages){const r=await fn(fnName,{key:seeded.key,message,hostOrigin,...extra,...ids});const text=await r.text();let body={};try{body=JSON.parse(text.trim().split('\n').pop());}catch{}ids={conversationId:body.conversationId||ids.conversationId,sessionToken:body.sessionToken||ids.sessionToken};out.push({status:r.status,body,text});}return out;};
 const cases=[['tdr-newly-engaged',["We've just got engaged!"]],['tdr-alterations',['Do you do alterations?']],['tdr-experience',['What happens at an appointment?']],
  ['tdr-christmas-hours',['Are you open over Christmas?']],['tdr-dress-enquiries',['What wedding dress styles do you have?','Which designers do you stock?']],['tdr-three-next-steps',['Do you sell veils?',"Thanks, that's all"]]];
 const allText=[];
 for(const [id,msgs] of cases){
  const want=TDR.find(m=>m.id===id);
  for(const [fnName,extra,channel] of [['chatWithAgent',{},'typed'],['converseWithAgent',{inputMode:'voice'},'voice (converseWithAgent)']]){
   const out=await turn(fnName,msgs,extra);out.forEach((o,i)=>{allText.push(o.text);const l=leaks(o.text,titles);if(l.length)note(`LEAK ${fnName} "${msgs[i]}": ${l.join(', ')} :: `+o.text.slice(0,700));});
   const last=out[out.length-1];const step=last.body.nextStep;
   check(last.status===200&&step&&step.text===want.message,`${channel}: "${msgs.at(-1)}" sends "${want.name}" word for word`,JSON.stringify({status:last.status,step:step?{name:step.name,same:step.text===want.message}:null,answer:last.body.answer?.slice(0,120)}));
   if(step){
    const links=(want.message.match(/https?:\/\/\S+/g)||[]);
    check(links.every(l=>step.text.includes(l)),`${channel}: "${want.name}" keeps its ${links.length} link(s)`);
    if(channel!=='typed')check(!/https?:|www\.|\b[a-z0-9-]+\.(?:co\.uk|com|uk|org|net)\b|@/i.test(step.spoken||''),`${channel}: the spoken version of "${want.name}" carries no web address, domain or email`,step.spoken);
    check(!/\b(?:at|on|visit)\s*[,.]/i.test(step.spoken||''),`${channel}: the spoken version of "${want.name}" has no hole where an address was`,step.spoken);
    check(last.body.answer&&last.body.answer!==step.text,`${channel}: the question is answered first, then "${want.name}"`,last.body.answer);
   }
  }
 }
 // A conversation is not sent a second message inside three turns, and never the same one twice.
 {const out=await turn('chatWithAgent',['Do you do alterations?','How much do alterations cost?','What happens at an appointment?']);
  out.forEach((o,i)=>{const l=leaks(o.text,titles);if(l.length)note('LEAK three-turn '+i+': '+l.join(', ')+' :: '+o.text.slice(0,900));});
  check(out[0].body.nextStep&&!out[1].body.nextStep&&!out[2].body.nextStep,'typed: once per conversation and at least three turns between two messages',JSON.stringify(out.map(o=>o.body.nextStep?.name||null)));out.forEach(o=>allText.push(o.text));}
 // A trigger the knowledge cannot answer: is the next-step message still sent?
 for(const [id,msgs] of cases){const want=TDR.find(m=>m.id===id);let ids={};let last;
  for(const message of msgs){const r=await fn('chatWithAgent',{key:seeded.bareKey,message,hostOrigin,...ids});last=JSON.parse((await r.text()).trim().split('\n').pop()||'{}');ids={conversationId:last.conversationId,sessionToken:last.sessionToken};}
  check(last.nextStep?.text===want.message,`no matching knowledge: "${msgs.at(-1)}" still sends "${want.name}"`,JSON.stringify({answer:(last.answer||'').slice(0,100),status:last.answerStatus,step:last.nextStep?.name||null}));}
 // Sources: none of the responses above, a resumed transcript, or a grounded answer carries a source or its title.
 const grounded=await turn('chatWithAgent',['How much do hems cost?']);allText.push(grounded[0].text);
 const resumed=await fn('resumeConversation',{key:seeded.key,conversationId:grounded[0].body.conversationId,sessionToken:grounded[0].body.sessionToken,hostOrigin});const resumedText=await resumed.text();allText.push(resumedText);
 for(const [n,t] of [['grounded',grounded[0].text],['resume',resumedText]]){const l=leaks(t,titles);if(l.length)note('LEAK '+n+': '+l.join(', ')+' :: '+t.slice(0,1500));}
 const leaked=[...new Set(allText.flatMap(t=>leaks(t,titles)))];
 check(leaked.length===0,'no visitor response (typed, voice, resume) carries a source field or a source title',leaked.join(', '));
 // The visitor-safe filter treats a request carrying workspaceId and no key as a console request: does a visitor get sources that way?
 const bypass=await fn('resumeConversation',{workspaceId:seeded.id,conversationId:grounded[0].body.conversationId,sessionToken:grounded[0].body.sessionToken,hostOrigin});const bypassText=await bypass.text();
 check(!leaks(bypassText,titles).length,'a visitor cannot get sources by adding workspaceId to a visitor call (resumeConversation)',`status ${bypass.status}: `+leaks(bypassText,titles).join(', '));
 const bypass2=await fn('chatWithAgent',{workspaceId:seeded.id,message:'How much do hems cost?',hostOrigin});const bypass2Text=await bypass2.text();
 check(!leaks(bypass2Text,titles).length,'a visitor cannot get sources by sending workspaceId instead of key (chatWithAgent)',`status ${bypass2.status}: `+leaks(bypass2Text,titles).join(', '));

 // ---- 2. Customer console and staff view: the same settings, saved through the real API ----
 const pw=createRequire(join(root,'package.json'))('playwright');
 browser=await pw.chromium.launch();
 const signIn=async(ctx,email,password)=>{const p=await ctx.newPage();await p.goto(origin+'/login',{waitUntil:'domcontentloaded'});await p.locator('#email').fill(email);await p.locator('#password').fill(password);await p.locator('button[type="submit"]').click();await p.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:60000});return p;};
 const owner=await browser.newContext({viewport:{width:1360,height:1000}});
 const ownerPage=await signIn(owner,OWNER,OWNER_PASSWORD);
 const pageErrors=[];ownerPage.on('pageerror',e=>pageErrors.push(e.message.slice(0,200)));
 await ownerPage.goto(origin+'/portal?section=agent',{waitUntil:'domcontentloaded'}).catch(()=>{});
 const banner=ownerPage.locator('#chat_banner_colour_hex');
 const haveColours=await banner.waitFor({timeout:60000}).then(()=>true,()=>false);
 check(haveColours,'customer: Assistant settings shows the chat colour fields',ownerPage.url());
 const COLOURS={banner_colour:'#1F3A5F',background_colour:'#FFF8F0',text_colour:'#222222'};
 if(haveColours){
  for(const [f,v] of Object.entries(COLOURS)){await ownerPage.locator('#chat_'+f+'_hex').fill(v);}
  const save=ownerPage.getByRole('button',{name:/^Save/}).first();await save.click();
  await wait(3000);
  const cfg=await (await fetch(origin+'/api/widget-config?key='+encodeURIComponent(seeded.key))).text();
  check(Object.values(COLOURS).every(v=>cfg.toUpperCase().includes(v)),'customer: the saved colours reach the visitor widget configuration',cfg.slice(0,400));
  if(shots)await ownerPage.screenshot({path:join(shots,'customer-colours.png'),fullPage:false});
 }
 // Pace: the customer's Enquiry setup shows Helpful first for TDR.
 await ownerPage.goto(origin+'/portal?section=bd',{waitUntil:'domcontentloaded'});
 const paceShown=await ownerPage.locator('[data-next-step-pace]').waitFor({timeout:30000}).then(()=>ownerPage.locator('[data-next-step-pace]').innerText(),()=>'');
 check(/Helpful first/.test(paceShown),'customer: Enquiry setup shows the pace (Helpful first for TDR)',paceShown.slice(0,200));
 const custList=await ownerPage.locator('body').innerText();
 check(TDR.every(m=>custList.includes(m.name)),'customer: the six TDR next-step messages are listed',TDR.filter(m=>!custList.includes(m.name)).map(m=>m.name).join(', '));
 // Staff see the same customer's settings.
 const staff=await browser.newContext({viewport:{width:1360,height:1000}});
 const staffPage=await signIn(staff,'staff@qa-b6.invalid',staffPassword);
 await staffPage.goto(origin+'/admin/customers/'+seeded.id+'?section=bd',{waitUntil:'domcontentloaded'});
 const staffPace=await staffPage.locator('[data-next-step-pace]').waitFor({timeout:60000}).then(()=>staffPage.locator('[data-next-step-pace]').innerText(),()=>'');
 check(/Helpful first/.test(staffPace),'staff: the customer\'s pace reads Helpful first',staffPace.slice(0,200));
 const staffList=await staffPage.locator('body').innerText();
 check(TDR.every(m=>staffList.includes(m.name)),'staff: the same six next-step messages are listed for the customer');
 await staffPage.goto(origin+'/admin/customers/'+seeded.id+'?section=agent',{waitUntil:'domcontentloaded'});
 const staffBanner=await staffPage.locator('#chat_banner_colour_hex').waitFor({timeout:60000}).then(()=>staffPage.locator('#chat_banner_colour_hex').inputValue(),()=>'');
 check(staffBanner.toUpperCase()===COLOURS.banner_colour,'staff: the customer\'s banner colour reads back as the customer saved it',staffBanner);
 // Knowledge sources stay visible in the console (customer Knowledge page).
 await ownerPage.goto(origin+'/portal?section=knowledge',{waitUntil:'domcontentloaded'});
 const kn=await until(async()=>{const t=await ownerPage.locator('body').innerText();return t.includes('QA-Sentinel')?t:'';},30000,'knowledge list').catch(()=>'');
 check(!!kn,'customer: the knowledge source is still listed in the console');

 // ---- 3. Visitor in a browser, phone and desktop, new and old embed code ----
 const visitor=async({path='/',viewport,mobile})=>{const ctx=await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile});
  await ctx.route('https://logo.example.invalid/**',r=>r.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#7A1F3D"/></svg>'}));
  await ctx.route('https://www.thedressingroomsbridal.co.uk/**',r=>r.fulfill({status:200,body:'ok'}));
  const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message.slice(0,200)));await p.goto(hostOrigin+path,{waitUntil:'domcontentloaded'});return {ctx,p,errs};};
 const launcher=p=>p.locator('button[aria-label*="hat" i]').filter({hasText:/Chat/}).first();
 const phone={width:390,height:844};
 {const {ctx,p,errs}=await visitor({viewport:phone,mobile:true});
  const btn=launcher(p);await btn.waitFor({timeout:60000});
  await until(async()=>(await btn.locator('img').count())>0,30000,'launcher logo').catch(()=>{});
  const logo=await btn.locator('img').evaluate(i=>({src:i.src,h:i.getBoundingClientRect().height,ok:i.complete&&i.naturalWidth>0})).catch(()=>null);
  check(logo&&logo.src===LOGO&&logo.ok&&Math.round(logo.h)===22,'visitor (phone, new code): the launcher shows the customer\'s logo, 22px tall',JSON.stringify(logo));
  await btn.click();
  const frame=p.frameLocator('iframe').first();
  await frame.locator('textarea[aria-label="Your question"]').waitFor({timeout:60000});
  const geo=await p.evaluate(()=>{const f=document.getElementById('detent-engage-widget').shadowRoot.querySelector('iframe');const fr=f.getBoundingClientRect();return {fw:fr.width,fh:fr.height,ft:fr.top,fl:fr.left,vw:innerWidth,vh:innerHeight,overflow:getComputedStyle(document.documentElement).overflow};});
  check(Math.abs(geo.fw-geo.vw)<=1&&geo.fh>=geo.vh-2&&geo.ft<=1&&geo.fl<=1,'visitor (phone, new code): the open chat fills the screen',JSON.stringify(geo));
  check(!(await btn.isVisible()),'visitor (phone, new code): the launcher is hidden while the chat is open');
  check(geo.overflow==='hidden','visitor (phone, new code): the page behind stops scrolling',geo.overflow);
  const x=frame.locator('button[aria-label="Close chat"]');
  const xb=await x.boundingBox();
  check(xb&&xb.width>=44&&xb.height>=44,'visitor (phone, new code): the close X is at least 44 by 44',JSON.stringify(xb));
  check(xb&&xb.x+xb.width>=phone.width-24&&xb.y<=80,'visitor (phone, new code): the close X is top right',JSON.stringify(xb));
  const voice=frame.getByRole('button',{name:'Start voice conversation'}).first();
  note('voice buttons: '+JSON.stringify(await frame.locator('button').evaluateAll(bs=>bs.filter(b=>/voice|mic/i.test((b.getAttribute('aria-label')||'')+(b.title||'')+b.textContent)).map(b=>({label:b.getAttribute('aria-label'),title:b.title,text:b.textContent.trim().slice(0,40),w:b.offsetWidth,h:b.offsetHeight,visible:!!b.offsetParent,disabled:b.disabled})))));
  const vb=await voice.boundingBox().catch(()=>null);
  check(!vb&&(await frame.locator('button[title="Voice awaiting setup"]').isDisabled()),'visitor (phone, voice not set up): no voice button is offered, the microphone says Voice awaiting setup and is disabled',JSON.stringify(vb));
  const box=frame.locator('textarea[aria-label="Your question"]');
  await box.fill('Do you do alterations?');await box.press('Enter');
  const want=TDR.find(m=>m.id==='tdr-alterations');
  const stepEl=await until(async()=>{const t=await frame.locator('[role="log"]').innerText();return t.includes(want.message.split('\n')[0].slice(0,60))?t:'';},60000,'the next-step bubble').catch(()=>'');
  check(!!stepEl,'visitor (phone): the Alterations next-step message appears after the answer');
  const hrefs=await frame.locator('[role="log"] a[href]').evaluateAll(as=>as.map(a=>({href:a.href,target:a.target,rel:a.rel})));
  const wantLinks=want.message.match(/https?:\/\/[^\s)]+/g)||[];
  check(wantLinks.every(l=>hrefs.some(h=>h.href.replace(/\/$/,'')===l.replace(/[.,]$/,'').replace(/\/$/,''))),'visitor (phone): its links are real, clickable links',JSON.stringify({hrefs,wantLinks}));
  const logText=await frame.locator('[role="log"]').innerText();
  check(!titles.some(t=>logText.includes(t)),'visitor (phone): no knowledge source title on screen',titles.filter(t=>logText.includes(t)).join(', '));
  // Privacy notice carries the ICO line.
  await frame.getByRole('button',{name:/privacy/i}).first().click({timeout:5000}).catch(e=>note('privacy click: '+e.message.slice(0,120)));
  const ico=await until(async()=>{const t=await frame.locator('body').innerText();return /Information Commissioner/.test(t)?t:'';},10000,'ICO line').catch(()=>'');
  const icoLine=(ico.match(/[^\n]*Information Commissioner[^\n]*/)||[''])[0];
  check(!!icoLine,'visitor: the privacy notice states the ICO registration',icoLine);
  if(icoLine)note('ICO line shown to visitors: '+icoLine);
  {const priv=(ico.split('\n').filter(l=>/privacy|data|record|store|ICO|Information Commissioner|delete|days|voice|AI/i.test(l)).join(' / ')).slice(0,1500);
   note('privacy notice (visitor, phone): '+priv);
   check(!/—/.test(ico),'visitor: the privacy notice has no em dash',(ico.match(/[^\n]*—[^\n]*/)||[''])[0]);
   if(shots)await p.screenshot({path:join(shots,'visitor-privacy-phone.png')});}
  await p.keyboard.press('Escape').catch(()=>{});await wait(500);
  if(shots)await p.screenshot({path:join(shots,'visitor-phone-new.png')});
  await x.click({timeout:10000}).catch(async e=>{note('X click: '+e.message.slice(0,200));if(shots)await p.screenshot({path:join(shots,'x-click-fail.png')});});
  await until(async()=>await btn.isVisible(),5000,'launcher back').catch(()=>{});
  const after=await p.evaluate(()=>getComputedStyle(document.documentElement).overflow);
  check(await btn.isVisible()&&after!=='hidden','visitor (phone, new code): X closes the chat, the launcher returns and the page scrolls again',after);
  check(!errs.length,'visitor (phone, new code): no page errors',errs.join(' | '));
  await ctx.close();}
 // Voice ready (no OpenAI key here, so voiceReady is set in the browser's copy of the configuration only): the labelled button.
 for(const [vp,label] of [[phone,'phone 390x844'],[{width:375,height:667},'phone 375x667'],[{width:1280,height:800},'desktop']]){
  const {ctx,p}=await visitor({viewport:vp,mobile:vp.width<700});
  await ctx.route('**/api/functions/getWidgetConfig',async r=>{const res=await r.fetch();const j=await res.json();const patch=o=>({...o,voiceEnabled:true,voiceReady:true});const fix=o=>o&&o.config?{...o,config:patch(o.config)}:o;await r.fulfill({response:res,json:j&&j.data?{...j,data:fix(j.data)}:fix(j)});});
  await p.reload();const btn=launcher(p);await btn.waitFor({timeout:60000});await btn.click();
  const frame=p.frameLocator('iframe').first();await frame.locator('textarea[aria-label="Your question"]').waitFor({timeout:60000});
  const v=frame.getByRole('button',{name:'Start voice conversation'}).first();
  const vb=await v.boundingBox({timeout:5000}).catch(()=>null);const shown=vb&&await v.isVisible();
  const txt=shown?await v.innerText():'';
  check(shown&&vb.height>=44&&/Start voice conversation/.test(txt),`visitor (${label}, voice ready): a labelled "Start voice conversation" button at least 44px tall`,JSON.stringify({vb,txt}));
  if(shown)note(`voice button ${label}: ${Math.round(vb.width)}x${Math.round(vb.height)} at y ${Math.round(vb.y)}`);
  if(shots)await p.screenshot({path:join(shots,'voice-ready-'+label.replace(/\W+/g,'-')+'.png')});
  await ctx.close();}
 // Desktop, new code: nothing full screen.
 {const {ctx,p}=await visitor({viewport:{width:1280,height:800},mobile:false});
  const btn=launcher(p);await btn.waitFor({timeout:60000});await btn.click();
  await p.frameLocator('iframe').first().locator('textarea[aria-label="Your question"]').waitFor({timeout:60000});
  const fr=await p.evaluate(()=>{const r=document.getElementById('detent-engage-widget').shadowRoot.querySelector('iframe').getBoundingClientRect();return {w:r.width,h:r.height};});
  check(fr.w<700&&fr.h<800,'visitor (desktop, new code): the chat stays a floating panel',JSON.stringify(fr));
  await ctx.close();}
 // Old embed code (copied before build six) still works on a phone and a desktop.
 if(oldSnippet){for(const [vp,mob,label] of [[phone,true,'phone'],[{width:1280,height:800},false,'desktop']]){
  const {ctx,p,errs}=await visitor({path:'/old',viewport:vp,mobile:mob});
  const btn=launcher(p);const shown=await btn.waitFor({timeout:60000}).then(()=>true,()=>false);
  check(shown,`visitor (${label}, old code): the launcher appears`);
  if(shown){await btn.click();const frame=p.frameLocator('iframe').first();const box=frame.locator('textarea[aria-label="Your question"]');await box.waitFor({timeout:60000});
   await box.fill("We've just got engaged!");await box.press('Enter');
   const want=TDR.find(m=>m.id==='tdr-newly-engaged');
   const got=await until(async()=>{const t=await frame.locator('[role="log"]').innerText();return t.includes(want.message.split('\n')[0].slice(0,50))?t:'';},60000,'reply').catch(()=>'');
   check(!!got,`visitor (${label}, old code): chat works and the next-step message arrives`);
   const xb=await frame.locator('button[aria-label="Close chat"]').boundingBox().catch(()=>null);
   note(`old code on ${label}: close X ${xb?Math.round(xb.width)+'x'+Math.round(xb.height):'absent'}`);
   if(mob){const fr=await p.evaluate(()=>{const h=document.getElementById('detent-engage-widget');const r=(h.shadowRoot||h).querySelector('iframe').getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};});note('old code on phone: chat '+fr.w+'x'+fr.h+' (full screen needs the new code)');}
   check(!errs.length,`visitor (${label}, old code): no page errors`,errs.join(' | '));}
  await ctx.close();}}
 else note('OLD_SNIPPET not given: old embed code not checked');

 // ---- 4. Customer switches the assistant off: the launcher goes within 60 s (real time, new and old code) ----
 {const {ctx,p}=await visitor({viewport:{width:1280,height:800},mobile:false});
  const old=oldSnippet?await visitor({path:'/old',viewport:{width:1280,height:800},mobile:false}):null;
  const open=await visitor({viewport:phone,mobile:true});
  const ob=launcher(open.p);await ob.waitFor({timeout:60000});await ob.click();
  const of=open.p.frameLocator('iframe').first();const obox=of.locator('textarea[aria-label="Your question"]');await obox.waitFor({timeout:60000});
  await obox.fill('Do you do alterations?');await obox.press('Enter');
  await until(async()=>(await of.locator('[role="log"]').innerText()).includes('alterations team'),60000,'typed reply before switch').catch(()=>{});
  await launcher(p).waitFor({timeout:60000});if(old)await launcher(old.p).waitFor({timeout:60000});
  const r=await ownerPage.request.post(origin+'/api/functions/manageAssistantSwitch',{data:{action:'setCustomer',workspaceId:seeded.id,on:false,confirm:true,reason:'QA build six'}});
  const offAt=Date.now();const body=await r.text();
  check(r.ok(),'customer: switching the assistant off is accepted',r.status()+' '+body.slice(0,200));
  const gone=async q=>{const end=Date.now()+90000;while(Date.now()<end){if(!(await launcher(q).isVisible().catch(()=>false)))return (Date.now()-offAt)/1000;await wait(500);}return null;};
  const typedOff=await (async()=>{const end=Date.now()+90000;while(Date.now()<end){const t=await of.locator('body').innerText().catch(()=>'');if(t.includes('Sorry, this chat has been switched off.'))return (Date.now()-offAt)/1000;await wait(500);}return null;})();
  check(typedOff!==null&&typedOff<=60,'visitor (phone, open typed chat): the chat says it has been switched off within 60 s',typedOff===null?'not shown after 90 s':typedOff.toFixed(1)+' s');
  if(typedOff!==null)note(`open typed chat told it was switched off after ${typedOff.toFixed(1)} s`);
  await obox.fill('Are you still there?').catch(()=>{});
  check(await obox.isDisabled().catch(()=>true),'visitor (phone, open typed chat): the question box accepts nothing more');
  if(shots)await open.p.screenshot({path:join(shots,'visitor-switched-off-phone.png')});
  await open.ctx.close();
  const [tNew,tOld]=await Promise.all([gone(p),old?gone(old.p):Promise.resolve(-1)]);
  check(tNew!==null&&tNew<=60,'visitor (new code): the launcher is hidden within 60 s of the switch',tNew===null?'still shown after 90 s':tNew.toFixed(1)+' s');
  if(old)check(tOld!==null&&tOld<=60,'visitor (old code): the launcher is hidden within 60 s of the switch',tOld===null?'still shown after 90 s':tOld.toFixed(1)+' s');
  note(`launcher hidden after ${tNew?.toFixed(1)} s (new code)`+(old?`, ${tOld?.toFixed(1)} s (old code)`:''));
  const chat=await fn('chatWithAgent',{key:seeded.key,message:'Hello',hostOrigin});
  check(chat.status>=400||/switched off|unavailable|not available/i.test(await chat.text()),'visitor: a chat request is refused while switched off',String(chat.status));
  await staffPage.goto(origin+'/admin/customers/'+seeded.id+'?section=dashboard',{waitUntil:'domcontentloaded'});
  const st=await until(async()=>{const t=await staffPage.locator('body').innerText();return /Switched off by customer|The customer has switched the assistant off|Switched off/i.test(t)?t:'';},30000,'staff status').catch(()=>'');
  check(!!st,'staff: the customer shows as switched off by the customer',(await staffPage.locator('body').innerText()).match(/[^\n]*(switch|Live|off)[^\n]*/gi)?.slice(0,8).join(' | '));
  await ownerPage.request.post(origin+'/api/functions/manageAssistantSwitch',{data:{action:'setCustomer',workspaceId:seeded.id,on:true,confirm:false}});
  await ctx.close();if(old)await old.ctx.close();}
 if(shots){for(const [who,pg,base] of [['customer',ownerPage,origin+'/portal'],['staff',staffPage,origin+'/admin/customers/'+seeded.id]]){for(const sec of ['agent','bd','dashboard']){for(const [w,h] of [[1360,1000],[390,844]]){await pg.setViewportSize({width:w,height:h});await pg.goto(base+'?section='+sec,{waitUntil:'domcontentloaded'});await wait(2500);await pg.screenshot({path:join(shots,`console-${who}-${sec}-${w}.png`),fullPage:true});const over=await pg.evaluate(()=>document.scrollingElement.scrollWidth-innerWidth);check(over<=1,`${who} console ${sec} at ${w}px: no sideways scrolling`,over+'px');}}}}
 check(!pageErrors.length,'customer console: no page errors',pageErrors.join(' | '));
}catch(error){check(false,'harness',error.stack||error.message);}
finally{try{await browser?.close();}catch{}await stopAll();if(!process.env.E2E_KEEP)rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
if(process.env.QA_JSON)(await import('node:fs')).writeFileSync(process.env.QA_JSON,JSON.stringify(results,null,1));
process.exit(Math.min(failures,100));
