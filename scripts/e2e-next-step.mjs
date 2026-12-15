// Build six: Next-step messages and the booking pace in Enquiry setup, in a real browser.
//
//   node --import tsx scripts/e2e-next-step.mjs
//
// Seeds a throwaway SQLite database with the bridal workspace (scripts/e2e-booking-seed.ts, goal qualify_and_book) and a
// Detent staff account, starts the API with the provider stub (never a real model) and the Vite front end, and signs in
// through the login page. manageNextStepMessages is answered in the browser (page.route) by a small in-memory stand-in
// that follows the API in the build six contract, so this checks the console on its own and records every call it
// makes. Checks: the empty state, the pace setting and its save, the list (status, timing, triggers, dates, fires),
// Shift-click range selection, bulk Publish, Pause and Delete (with confirmation), editor validation and limits, the
// live preview with links, clash warnings, the Test box and Add as trigger, the check against past conversations, the
// report, history and Restore this version, labels and keyboard use, and the staff view of the same screen.
// Uses the pre-installed Playwright and Chromium. Nothing is sent anywhere else.
// Environment (all optional): E2E_API_PORT (3125), E2E_WEB_PORT (5225), E2E_SHOTS (screenshot folder; three shots at
// deviceScaleFactor 2: the list, the editor with its preview, and a Test box result).
// The exit code is the number of failed checks (capped at 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
// 15/12/2026: Chromium starts in UK English (--lang=en-GB, LANG=en_GB.UTF-8), so navigator.language, Intl defaults and
// native date fields read as they do for a UK owner, and screenshots match. A context's own locale still wins.
const UK_BROWSER={args:['--lang=en-GB'],env:{...process.env,LANG:'en_GB.UTF-8',LANGUAGE:'en_GB:en'}};

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const apiPort=Number(process.env.E2E_API_PORT||3125),webPort=Number(process.env.E2E_WEB_PORT||5225);
const dir=mkdtempSync(join(tmpdir(),'engage-next-step-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort;
const staffPassword=randomBytes(18).toString('base64url');
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:origin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),ANSWER_CACHE:'off',ANSWER_WARM:'off',E2E_STAFF_PASSWORD:staffPassword};
const started=[];let failures=0,passes=0;
const check=(ok,label,detail='')=>{if(ok){passes++;console.log('ok   '+label);}else{failures++;console.log('FAIL '+label+(detail?' ('+detail+')':''));}return ok;};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test,ms,label){const end=Date.now()+ms;let last;while(Date.now()<end){try{const v=await test();if(v)return v;}catch(error){last=error;}await wait(150);}throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));}
function run(args,{wait:waitFor=false}={}){
 const child=spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!waitFor){started.push(child);return {child,output:()=>out};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+out.slice(-2000)))));
}
async function stopAll(){for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}}

const SEED=`
import {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD} from './scripts/e2e-booking-seed.ts';
import {entity,closeDatabase} from './server/runtime/store.ts';
import {passwordHash,secret} from './server/runtime/auth.ts';
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN});
await entity('AuthAccount').create({email:'staff@next-step-e2e.invalid',full_name:'Staff Tester',role:'admin',staff_role:'owner',verified:true,password_hash:await passwordHash(process.env.E2E_STAFF_PASSWORD),session_version:secret()});
console.log(JSON.stringify({owner:BRIDAL_OWNER,password:BRIDAL_PASSWORD,workspaceId:workspace.id}));
await closeDatabase();
`;

// ---- In-memory stand-in for manageNextStepMessages (build six contract). Synthetic and sample content only.
const LINK='https://www.example.invalid/';
const sample=(id,name,status,timing,triggers,message,extra={})=>({id,name,status,timing,repeats:2,strict:false,triggers,message,spoken:'',active_from:'',active_to:'',version:2,updated_at:'2026-12-10T10:00:00Z',updated_by:'owner@bridal-e2e.invalid',
 history:[{version:1,at:'2026-12-09T09:00:00Z',by:'owner@bridal-e2e.invalid',snapshot:{name,triggers:triggers.slice(0,1),message:'Earlier wording.'}},{version:2,at:'2026-12-10T10:00:00Z',by:'owner@bridal-e2e.invalid',snapshot:{name,triggers,message}}],...extra});
const FIXTURES=()=>[
 sample('ns1','Dress enquiries','live','after_repeats',['What wedding dress styles do you have?','Which designers do you stock?','What silhouettes do you have?','Do you have A-line dresses?','Do you have fitted or fishtail dresses?','What styles would suit me?','Do you have boho or lace dresses?','Which wedding dress designers do you carry?'],'We\'ve loved chatting all things wedding dresses with you.\nExplore our dresses: '+LINK+'dresses'),
 sample('ns2','Newly engaged','live','immediate',['We\'ve just got engaged','I just got engaged','I\'m newly engaged'],'Firstly, HUGE congratulations on your engagement! Download your FREE guide here: '+LINK+'freeguide'),
 sample('ns3','Alterations','draft','immediate',['Do you do alterations?','How much do alterations cost?','Do you have a seamstress?'],'We have our own in-house alterations team.\nFind out more: '+LINK+'alterations'),
 sample('ns4','The experience','draft','immediate',['What happens at an appointment?','How long is an appointment?'],'Every visit is a relaxed two-hour appointment. '+LINK+'experience'),
 sample('ns5','Three next steps','paused','conversation_end',['Thanks, that\'s all','No more questions'],'It\'s been lovely chatting with you!'),
 sample('ns6','Christmas hours','live','immediate',['Are you open over Christmas?','What are your festive opening times?'],'We\'re taking a little Christmas break. '+LINK+'festive-break',{active_from:'2026-12-01',active_to:'2027-01-06'}),
 sample('ns7','Synthetic message 7','draft','immediate',['Synthetic trigger seven'],'Synthetic message seven.'),
 sample('ns8','Synthetic message 8','draft','immediate',['Synthetic trigger eight'],'Synthetic message eight.'),
];
const norm=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function standIn(){
 const state={pace:undefined,messages:[],calls:[],next:100};
 const find=id=>state.messages.find(m=>m.id===id);
 const handle=body=>{
  state.calls.push(body);const {action}=body;
  if(action==='list')return {messages:state.messages,pace:state.pace};
  if(action==='set_pace'){state.pace=body.pace;return {pace:state.pace};}
  if(action==='save'){
   const input=body.message;let item=input.id&&find(input.id);
   if(!item){item={id:'ns'+(state.next++),version:0,history:[]};state.messages.push(item);}
   Object.assign(item,input,{status:'draft',version:(item.version||0)+1,updated_at:new Date().toISOString(),updated_by:'owner@bridal-e2e.invalid'});
   item.history=[...(item.history||[]),{version:item.version,at:item.updated_at,by:item.updated_by,snapshot:{...input}}].slice(-10);
   const clashes=[];for(const t of item.triggers)for(const other of state.messages)if(other.id!==item.id&&other.triggers.some(o=>norm(o)===norm(t)))clashes.push({trigger:t,other_id:other.id,other_name:other.name});
   return {message:item,clashes};
  }
  if(action==='publish'||action==='pause'){find(body.id).status=action==='publish'?'live':'paused';return {message:find(body.id)};}
  if(action==='bulk_status'){for(const id of body.ids)find(id).status=body.status;return {messages:state.messages};}
  if(action==='delete'){state.messages=state.messages.filter(m=>!body.ids.includes(m.id));return {messages:state.messages};}
  if(action==='rollback'){const item=find(body.id);const snap=item.history.find(h=>h.version===body.version).snapshot;Object.assign(item,snap,{status:'draft',version:item.version+1});item.history.push({version:item.version,at:new Date().toISOString(),by:'owner@bridal-e2e.invalid',snapshot:snap});return {message:item};}
  if(action==='test'){
   const t=norm(body.text);
   if(t.includes('seamstress'))return {match:{id:'ns3',name:'Alterations',trigger:'Do you have a seamstress?',score:1,timing:'immediate',would_fire:true,reason:'Matched a trigger. Drafts are included when you test.'},near_misses:[]};
   if(t.includes('dress styles'))return {match:{id:'ns1',name:'Dress enquiries',trigger:'What wedding dress styles do you have?',score:0.92,timing:'after_repeats',would_fire:false,reason:'Waits until asked twice.'},near_misses:[]};
   return {match:null,near_misses:[{id:'ns3',name:'Alterations',trigger:'Can my dress be altered?',score:0.71}]};
  }
  if(action==='coverage')return {per_message:[{id:'ns1',name:'Dress enquiries',count:14,samples:['what styles do you have','do you stock any lace designers']},{id:'ns3',name:'Alterations',count:3,samples:['do you do alterations?']}],
   near_misses:[{text:'can someone take my dress in',id:'ns3',name:'Alterations',trigger:'Can my dress be altered?',score:0.68}],unmatched_sample:['where do I park?']};
  if(action==='report'){const k=body.days===7?1:body.days===90?9:3;return {per_message:state.messages.filter(m=>m.status==='live').map((m,i)=>({id:m.id,name:m.name,fired:k*(i+2),clicks:[{url:LINK+'page-'+(i+1),count:k*(i+1)}],conversations_with_lead_after:i}))};}
  return {error:'Unknown action'};
 };
 return {state,handle};
}

const rows='ul[aria-label="Next-step messages"] > li';
const states=page=>page.locator(rows).evaluateAll(list=>list.map(li=>li.querySelector('input[type="checkbox"]').checked));
const pattern=list=>list.map(on=>on?'x':'.').join('');
const expectRows=(n,on)=>Array.from({length:n},(_,i)=>on.includes(i+1)?'x':'.').join('');
const box=(page,n)=>page.locator(rows).nth(n-1).locator('input[type="checkbox"]');
const lastCall=(api,action)=>[...api.state.calls].reverse().find(c=>c.action===action);

// Every form control inside the root has a name a screen reader announces.
const unnamed=(page,root)=>page.locator(root).evaluateAll(roots=>{const out=[];for(const r of roots)for(const el of r.querySelectorAll('input,select,textarea,button')){
 if(el.type==='hidden'||el.closest('[hidden]'))continue;
 const labelled=(el.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.textContent||'').join(' ').trim();
 const name=(el.getAttribute('aria-label')||labelled||(el.labels&&[...el.labels].map(l=>l.textContent).join(' '))||(el.tagName==='BUTTON'?el.textContent:'')||el.getAttribute('title')||'').trim();
 if(!name)out.push(el.outerHTML.slice(0,120));}return out;});

async function routeStandIn(page,api){
 await page.route('**/api/functions/manageNextStepMessages',async route=>{
  const body=JSON.parse(route.request().postData()||'{}');const data=api.handle(body);
  await route.fulfill({status:data.error?400:200,json:data});
 });
}

let browser;
try{
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"owner"')));
 const api0=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,60000,'the API ('+api0.output().slice(-500)+')');
 const {createServer}=await import('vite');
 const react=(await import('@vitejs/plugin-react')).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
  server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();
 started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});

 const {chromium}=createRequire(import.meta.url)('playwright');
 browser=await chromium.launch(UK_BROWSER);
 const context=await browser.newContext({viewport:{width:1360,height:1000},deviceScaleFactor:2});const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message.slice(0,300)));
 const api=standIn();await routeStandIn(page,api);
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 await page.locator('#email').fill(seeded.owner);await page.locator('#password').fill(seeded.password);
 await page.locator('button[type="submit"]').click();
 await page.waitForURL(url=>!url.pathname.startsWith('/login'),{timeout:30000});
 check(true,'the owner signs in through the login page');

 // ---- Empty state and pace.
 await page.goto(origin+'/portal?section=bd',{waitUntil:'domcontentloaded'});
 const empty=page.locator('[data-next-step-empty]');
 await empty.waitFor({timeout:30000});
 const emptyText=await empty.innerText();
 check(/No next-step messages yet/.test(emptyText)&&/exactly as you wrote it/.test(emptyText)&&/For example/.test(emptyText),'empty state explains next-step messages with an example');
 check(!/bridal|wedding|dress/i.test(emptyText),'empty state wording is neutral (not bridal-specific)');
 check(await page.locator('[data-next-step-test]').count()===1,'the Test box is on the screen even with no messages');
 const pace=page.locator('[data-next-step-pace]');
 await pace.waitFor({timeout:15000});
 check(/How hard should the assistant work towards a booking\?/.test(await pace.innerText()),'pace setting asks how hard the assistant should work towards a booking');
 check(await pace.getByRole('radio',{name:/Helpful first \(recommended\)/}).isChecked(),'pace: Helpful first is chosen when nothing is saved');
 const paceBox=await pace.boundingBox(),bookingBox=await page.locator('form[aria-label="Enquiry setup"]').boundingBox();
 check(paceBox&&bookingBox&&paceBox.y<bookingBox.y,'pace setting sits beside the booking choices, above How visitors book');
 // Keyboard: arrow from the checked radio moves to and saves Book actively.
 await pace.getByRole('radio',{name:/Helpful first/}).focus();await page.keyboard.press('ArrowDown');
 await until(async()=>lastCall(api,'set_pace'),5000,'set_pace');
 check(lastCall(api,'set_pace')?.pace==='book_actively','pace: choosing Book actively with the keyboard calls set_pace with book_actively');
 await until(async()=>/Saved\. New conversations use Book actively/.test(await pace.innerText()),5000,'the pace saved notice');
 check(true,'pace: the saved choice is confirmed');
 await pace.getByRole('radio',{name:/Helpful first/}).click();
 await until(async()=>lastCall(api,'set_pace')?.pace==='helpful_first',5000,'set_pace back');
 check(true,'pace: Helpful first saves again');
 check(!(await unnamed(page,'[data-next-step-pace],[data-next-step]')).length,'every control in the pace card and empty screen has a label',(await unnamed(page,'[data-next-step-pace],[data-next-step]')).join(' | '));

 // ---- The list.
 api.state.messages=FIXTURES();
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator(rows).nth(7).waitFor({timeout:30000});
 const rowText=n=>page.locator(rows).nth(n-1).innerText();
 const r1=await rowText(1),r6=await rowText(6),r3=await rowText(3),r5=await rowText(5);
 check(/Dress enquiries/.test(r1)&&/Live/.test(r1)&&/After asked 2 times/.test(r1)&&/8 triggers/.test(r1)&&/Any date/.test(r1),'list row: name, Live, timing, trigger count and date window',r1.replace(/\s+/g,' '));
 await until(async()=>/fires in the last 30 days/.test(await rowText(1)),10000,'fires');
 check(/6 fires in the last 30 days/.test(await rowText(1)),'list row: fires in the last 30 days come from the report',(await rowText(1)).replace(/\s+/g,' '));
 check(/Draft/.test(r3)&&/0 fires/.test(await rowText(3)),'list row: a draft shows Draft and no fires');
 check(/Paused/.test(r5)&&/When the conversation is ending/.test(r5),'list row: a paused message shows Paused and its timing');
 check(/01\/12\/2026 to 06\/01\/2027/.test(r6),'list row: the date window is shown in UK format');
 check(api.state.calls.some(c=>c.action==='report'&&c.days===30),'the list asks the report for the last 30 days');
 if(shots)await page.locator('[data-next-step]').screenshot({path:join(shots,'next-step-list.png')});

 // ---- Shift-click range selection (the build five hook).
 const count=page.locator('[data-next-step] .ep-bulk [data-selected-count]');
 await box(page,2).click();
 check(pattern(await states(page))===expectRows(8,[2]),'a tick selects row 2 only');
 await box(page,6).click({modifiers:['Shift']});
 check(pattern(await states(page))===expectRows(8,[2,3,4,5,6]),'Shift-tick on row 6 selects rows 2 to 6',pattern(await states(page)));
 check((await count.textContent()).trim()==='5 selected','the range is announced as 5 selected');
 check(await page.evaluate(()=>String(globalThis.getSelection?.()||'').trim()===''),'Shift-click leaves no page text selected');
 await box(page,4).click({modifiers:['Shift']});
 check(pattern(await states(page))===expectRows(8,[5,6]),'Shift-untick on row 4 clears rows 2 to 4',pattern(await states(page)));
 await box(page,7).focus();await page.keyboard.press('Space');
 await box(page,8).focus();await page.keyboard.press('Shift+Space');
 check(pattern(await states(page))===expectRows(8,[5,6,7,8]),'Space ticks row 7 and Shift+Space extends to row 8',pattern(await states(page)));
 await page.locator('[data-next-step] .ep-bulk').getByRole('button',{name:'Clear selection'}).click();
 check(pattern(await states(page))===expectRows(8,[]),'Clear selection clears every row');

 // ---- Bulk Publish, Pause and Delete.
 await box(page,3).click();await box(page,4).click({modifiers:['Shift']});
 await page.getByRole('button',{name:'Publish selected'}).click();
 await until(async()=>lastCall(api,'bulk_status'),5000,'bulk publish');
 const pub=lastCall(api,'bulk_status');
 check(pub.status==='live'&&JSON.stringify([...pub.ids].sort())==='["ns3","ns4"]','Publish selected calls bulk_status with the two drafts and status live',JSON.stringify(pub));
 await until(async()=>/Live/.test(await rowText(3)),5000,'row 3 live');
 check((await count.textContent()).trim()==='0 selected','after a bulk action the selection is cleared');
 await box(page,1).click();await box(page,2).click({modifiers:['Shift']});
 await page.getByRole('button',{name:'Pause selected'}).click();
 await until(async()=>api.state.calls.filter(c=>c.action==='bulk_status').length===2,5000,'bulk pause');
 const pau=lastCall(api,'bulk_status');
 check(pau.status==='paused'&&JSON.stringify([...pau.ids].sort())==='["ns1","ns2"]','Pause selected calls bulk_status with the live rows and status paused',JSON.stringify(pau));
 await box(page,7).click();await box(page,8).click({modifiers:['Shift']});
 let confirmText='';
 page.once('dialog',d=>{confirmText=d.message();d.dismiss();});
 await page.getByRole('button',{name:'Delete selected'}).click();
 await wait(300);
 check(/Delete 2 next-step messages\?/.test(confirmText)&&!lastCall(api,'delete'),'Delete selected asks first, and Cancel deletes nothing',confirmText);
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Delete selected'}).click();
 await until(async()=>lastCall(api,'delete'),5000,'delete');
 check(JSON.stringify([...lastCall(api,'delete').ids].sort())==='["ns7","ns8"]','confirmed Delete calls delete with the selected ids');
 await until(async()=>(await page.locator(rows).count())===6,5000,'six rows');
 check(true,'the deleted rows leave the list');

 // ---- Editor: validation, limits, paste, preview, clashes.
 await page.getByRole('button',{name:'New next-step message'}).click();
 const editor=page.locator('[data-next-step-editor]');
 await editor.waitFor();
 check(await page.evaluate(()=>document.activeElement?.id==='ns-name'),'the editor opens with focus in Name');
 check(/Add the questions or statements visitors might use/.test(await editor.innerText()),'triggers have the helper text');
 const saves=()=>api.state.calls.filter(c=>c.action==='save').length;
 const before=saves();
 await editor.getByRole('button',{name:'Publish'}).click();
 const alert=editor.locator('[role=alert]').first();
 await alert.waitFor();
 const alertText=await alert.innerText();
 check(/Give the message a name/.test(alertText)&&/Add at least one question or statement/.test(alertText)&&/Write the message visitors will see/.test(alertText),'Publish with nothing filled in lists what is missing',alertText.replace(/\s+/g,' '));
 check(saves()===before,'nothing is saved while the editor has problems');
 check(await page.evaluate(()=>document.activeElement?.id==='ns-name'),'focus moves to the first problem');
 await page.locator('#ns-name').fill('Gift vouchers');
 // Paste several lines into Add a trigger.
 await page.locator('#ns-trigger-new').focus();
 await page.evaluate(()=>{const el=document.getElementById('ns-trigger-new');const data=new DataTransfer();data.setData('text/plain','Do you sell gift vouchers?\n- Can I buy a voucher?\n\nDo you sell gift vouchers?\nDo you have a seamstress?');el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});
 await until(async()=>(await editor.getByRole('textbox',{name:/^Trigger \d+$/}).count())===3,5000,'three triggers');
 check(true,'pasting four lines adds three triggers (the repeat is left out)');
 check(/3 triggers added, 1 left out/.test(await editor.innerText()),'the paste result is announced');
 check(await editor.getByRole('textbox',{name:'Trigger 2'}).inputValue()==='Can I buy a voucher?','a pasted list marker is removed');
 await page.locator('#ns-trigger-new').fill('Are vouchers valid for a year?');await page.keyboard.press('Enter');
 check(await editor.getByRole('textbox',{name:'Trigger 4'}).inputValue()==='Are vouchers valid for a year?','Enter adds one trigger');
 await editor.getByRole('button',{name:/^Remove trigger 4/}).click();
 check(await editor.getByRole('textbox',{name:/^Trigger \d+$/}).count()===3,'Remove takes a trigger out');
 // Message limit, count and preview.
 await page.locator('#ns-message').fill('x'.repeat(1501));
 check(/1,501 of 1,500 characters/.test(await editor.innerText()),'the character count shows 1,501 of 1,500');
 await page.locator('#ns-spoken').fill('Visit www.example.invalid to buy one.');
 await page.locator('#ns-timing-repeats').check();
 await page.getByLabel('Number of times').selectOption('3');
 await editor.getByRole('checkbox',{name:'Only show between'}).check();
 await page.locator('#ns-from').fill('2027-02-10');await page.locator('#ns-to').fill('2027-02-01');
 await editor.getByRole('button',{name:'Save as draft'}).click();
 const errs=await editor.locator('[role=alert]').first().innerText();
 check(/1,500 characters or fewer/.test(errs)&&/leave out web addresses/.test(errs)&&/on or after the first date/.test(errs),'over-long message, a web address in the spoken version and reversed dates are refused',errs.replace(/\s+/g,' '));
 check(saves()===before,'still nothing saved');
 await page.locator('#ns-message').fill('You can buy a gift voucher online in a couple of minutes: https://www.example.invalid/vouchers.\nThank you!');
 await page.locator('#ns-spoken').fill('');
 await page.locator('#ns-to').fill('2027-02-28');
 const link=editor.locator('.ep-ns-bubble a');
 check(await link.count()===1&&await link.getAttribute('href')==='https://www.example.invalid/vouchers'&&await link.getAttribute('target')==='_blank','the live preview shows the URL as a link (full stop left out) that opens in a new tab');
 check(/couple of minutes:/.test(await editor.locator('.ep-ns-bubble').innerText()),'the preview keeps the text exactly as written');
 check(/Spoken now: “You can buy a gift voucher online in a couple of minutes\. I['’]ve put the details on screen\.”/.test(await editor.innerText()),'the default spoken version is explained and shown, without the web address',(await editor.innerText()).match(/Spoken now:[^\n]*/)?.[0]);
 if(shots)await editor.screenshot({path:join(shots,'next-step-editor.png')});
 await editor.getByRole('button',{name:'Save as draft'}).click();
 await until(async()=>saves()===before+1,5000,'save');
 const saved=lastCall(api,'save').message;
 check(saved.name==='Gift vouchers'&&saved.triggers.length===3&&saved.timing==='after_repeats'&&saved.repeats===3&&saved.active_from==='2027-02-10'&&saved.active_to==='2027-02-28'&&saved.spoken===''&&!saved.id,'Save as draft sends the new message as written',JSON.stringify(saved).slice(0,300));
 const clash=editor.locator('.ep-ns-clashes');
 await clash.waitFor({timeout:5000});
 check(/This trigger is very close to one in Alterations\. Visitors saying this will get Alterations\./.test(await clash.innerText()),'a clash warning names the other message');
 check(await clash.getByRole('link',{name:'Go to Alterations'}).getAttribute('href')==='#next-step-ns3','the clash links to that message');
 await editor.getByRole('button',{name:'Publish'}).click();
 await until(async()=>lastCall(api,'publish'),5000,'publish');
 check(lastCall(api,'publish').id===saved.id||lastCall(api,'publish').id===api.state.messages.at(-1).id,'Publish publishes the saved message');
 await editor.getByRole('button',{name:'Close'}).click();

 // ---- Test box.
 const test=page.locator('[data-next-step-test]');
 await page.locator('#ns-test-text').fill('Do you have a seamstress?');await page.keyboard.press('Enter');
 await until(async()=>/Sends Alterations/.test(await test.innerText()),5000,'test result');
 const tr=await test.innerText();
 check(/Matched trigger: .?Do you have a seamstress\?/.test(tr)&&/Why: Matched a trigger/.test(tr),'Test shows the message, the matched trigger and why',tr.replace(/\s+/g,' '));
 if(shots)await test.screenshot({path:join(shots,'next-step-test.png')});
 await page.locator('#ns-test-text').fill('What dress styles do you have?');await test.getByRole('button',{name:'Test'}).click();
 await until(async()=>/Matches Dress enquiries, but it would not be sent now/.test(await test.innerText()),5000,'why not');
 check(/Waits until asked twice/.test(await test.innerText()),'Test explains why a match is not sent');
 await page.locator('#ns-test-text').fill('Can my gown be taken in?');await test.getByRole('button',{name:'Test'}).click();
 await until(async()=>/No next-step message would be sent/.test(await test.innerText()),5000,'no match');
 await test.getByRole('button',{name:/Add .Can my gown be taken in\?. as a trigger of Alterations/}).click();
 await until(async()=>/Edit Alterations/.test(await page.locator('[data-next-step-editor]').innerText()),5000,'editor for Alterations');
 const values=await page.locator('[data-next-step-editor]').getByRole('textbox',{name:/^Trigger \d+$/}).evaluateAll(list=>list.map(el=>el.value));
 check(values.includes('Can my gown be taken in?'),'Add as trigger opens the message with the visitor wording added');
 await page.locator('[data-next-step-editor]').getByRole('button',{name:'Cancel'}).click();

 // ---- Coverage.
 const cov=page.locator('[data-next-step-coverage]');
 await cov.getByRole('button',{name:'Check against past conversations'}).click();
 await until(async()=>/Dress enquiries: 14 visitor messages/.test(await cov.innerText()),5000,'coverage');
 await cov.locator('summary',{hasText:'Dress enquiries'}).click();
 check(/do you stock any lace designers/.test(await cov.innerText()),'coverage shows counts and sample visitor messages');
 await cov.getByRole('button',{name:/Add .can someone take my dress in. as a trigger of Alterations/}).click();
 const covValues=await page.locator('[data-next-step-editor]').getByRole('textbox',{name:/^Trigger \d+$/}).evaluateAll(list=>list.map(el=>el.value));
 check(covValues.includes('can someone take my dress in'),'coverage near miss: Add as trigger adds it in one click');
 await page.locator('[data-next-step-editor]').getByRole('button',{name:'Cancel'}).click();

 // ---- Report and history.
 const rep=page.locator('[data-next-step-report]');
 await rep.getByRole('button',{name:'7 days'}).click();
 await until(async()=>api.state.calls.some(c=>c.action==='report'&&c.days===7),5000,'report 7');
 await until(async()=>(await rep.locator('tbody tr').count())>0,5000,'report rows');
 check(await rep.getByRole('button',{name:'7 days'}).getAttribute('aria-pressed')==='true'&&/page-1: 1/.test(await rep.innerText()),'report: 7 days shows fired counts and clicks per link');
 await rep.getByRole('button',{name:'90 days'}).click();
 await until(async()=>api.state.calls.some(c=>c.action==='report'&&c.days===90),5000,'report 90');
 check(true,'report: 90 days asks the report for 90 days');
 const first=page.locator(rows).first();
 await first.getByRole('button',{name:/^History of/}).click();
 const hist=first.locator('[role=region]');
 check(/Version 2, saved .* \(current\)/.test(await hist.innerText())&&/Version 1, saved/.test(await hist.innerText()),'history lists the versions, newest first');
 await hist.getByRole('button',{name:/Restore version 1 of/}).click();
 await until(async()=>lastCall(api,'rollback'),5000,'rollback');
 check(lastCall(api,'rollback').version===1,'Restore this version calls rollback with that version');
 await until(async()=>/restored as a new draft/.test(await page.locator('[data-next-step]').innerText()),5000,'rollback notice');
 check(true,'the restored version is a new draft');

 // ---- Accessibility: labels, and the whole screen without an em dash.
 await page.getByRole('button',{name:'New next-step message'}).click();
 const missing=await unnamed(page,'[data-next-step-pace],[data-next-step]');
 check(!missing.length,'every control on the screen, with the editor open, has a label',missing.join(' | '));
 check(!/—/.test(await page.locator('[data-section="bd"]').innerText()),'no em dash on the screen');
 // Keyboard only: Tab from the test box input reaches the Test button.
 await page.locator('#ns-test-text').fill('Do you have a seamstress?');await page.locator('#ns-test-text').focus();await page.keyboard.press('Tab');
 check(await page.evaluate(()=>document.activeElement?.textContent?.trim()==='Test'),'Tab moves from the visitor message to Test');
 check(!errors.length,'no page errors (customer)',errors.join(' | '));
 await context.close();

 // ---- Staff view of the same screen.
 const staffContext=await browser.newContext({viewport:{width:1360,height:1000}});const staffPage=await staffContext.newPage();
 const staffErrors=[];staffPage.on('pageerror',e=>staffErrors.push(e.message.slice(0,300)));
 const staffApi=standIn();staffApi.state.messages=FIXTURES();await routeStandIn(staffPage,staffApi);
 await staffPage.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 await staffPage.locator('#email').fill('staff@next-step-e2e.invalid');await staffPage.locator('#password').fill(staffPassword);
 await staffPage.locator('button[type="submit"]').click();
 await staffPage.waitForURL(url=>!url.pathname.startsWith('/login'),{timeout:30000});
 await staffPage.goto(origin+'/admin/customers/'+seeded.workspaceId+'?section=bd',{waitUntil:'domcontentloaded'});
 await staffPage.locator(rows).nth(7).waitFor({timeout:30000});
 check(await staffPage.locator(rows).count()===8,'staff: the customer’s next-step messages are listed');
 check(staffApi.state.calls.some(c=>c.action==='list'&&c.workspaceId===seeded.workspaceId),'staff: the calls name the customer’s workspace');
 await staffPage.locator(rows).nth(2).getByRole('button',{name:/^Publish /}).click();
 await until(async()=>lastCall(staffApi,'publish'),5000,'staff publish');
 check(lastCall(staffApi,'publish').id==='ns3','staff: Publish works on the customer’s message');
 check(await staffPage.locator('[data-next-step-pace]').count()===1,'staff: the pace setting is shown');
 check(!staffErrors.length,'no page errors (staff)',staffErrors.join(' | '));
 await staffContext.close();
}catch(error){failures++;console.log('FAIL '+String(error?.message||error).slice(0,600));}
finally{await browser?.close().catch(()=>{});await stopAll();rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures,100));
