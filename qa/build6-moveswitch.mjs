// QA, build six: the Move booking switch ("Let your team move bookings", Calendar, Moving bookings) as the customer and
// as Detent staff, at 1360 and 390 wide, through the real API and the real console.
//
//   QA_ROOT=/path/to/checkout node --import tsx qa/build6-moveswitch.mjs
//
// Seeds a throwaway SQLite store with the bridal workspace (scripts/e2e-booking-seed.ts), one confirmed booking with its
// lead, and a Detent staff owner; starts the API (provider stub) and Vite. Exit code: failed checks (cap 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const root=resolve(process.env.QA_ROOT||process.cwd());
const seedSource=readFileSync(join(root,'scripts/e2e-booking-seed.ts'),'utf8');
const OWNER=/BRIDAL_OWNER='([^']+)'/.exec(seedSource)[1],OWNER_PASSWORD=/BRIDAL_PASSWORD='([^']+)'/.exec(seedSource)[1];
const MOVE_OFF=/MOVE_SWITCHED_OFF='([^']+)'/.exec(readFileSync(join(root,'server/shared/booking-move.ts'),'utf8'))[1];
const apiPort=Number(process.env.E2E_API_PORT||3181),webPort=Number(process.env.E2E_WEB_PORT||5281);
const dir=mkdtempSync(join(tmpdir(),'qa-b6-move-'));const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort,staffPassword=randomBytes(18).toString('base64url');
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:origin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),ANSWER_CACHE:'off',ANSWER_WARM:'off',QA_STAFF_PASSWORD:staffPassword};
let pass=0,fail=0;const check=(ok,label,detail='')=>{if(ok){pass++;console.log('ok   '+label);}else{fail++;console.log('FAIL '+label+(detail?' ('+String(detail).slice(0,500)+')':''));}return ok;};
const note=t=>console.log('note '+t);const wait=ms=>new Promise(r=>setTimeout(r,ms));
const started=[];
function run(args,{wait:w=false}={}){const c=spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe']});let out='';c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>out+=d);
 if(!w){started.push(c);return {output:()=>out};}return new Promise((ok,no)=>c.on('exit',code=>code===0?ok(out):no(new Error('exit '+code+': '+out.slice(-1500)))));}
const SEED=`
import {seedBridalWorkspace} from './scripts/e2e-booking-seed.ts';
import {closeDatabase,entity} from './server/runtime/store.ts';
import {passwordHash} from './server/runtime/auth.ts';
import {randomBytes} from 'node:crypto';
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN});
const ws=workspace.id;
// The next Tuesday at least two days ahead, 11:00 London (10:00 or 11:00 UTC; inside opening hours either way).
const d=new Date();d.setUTCDate(d.getUTCDate()+2);while(d.getUTCDay()!==2)d.setUTCDate(d.getUTCDate()+1);
const day=d.toISOString().slice(0,10),start=new Date(day+'T11:00:00Z').toISOString(),end=new Date(Date.parse(start)+90*60000).toISOString();
const conversation=await entity('Conversation').create({workspace_id:ws,owner_email:workspace.owner_email,status:'open',preview:'Bridal appointment',message_count:2,last_activity:new Date().toISOString()});
const row=await entity('CallbackRequest').create({workspace_id:ws,website_id:ws,provider:'internal',host_account_id:'internal:'+ws,status:'Scheduled',reservation_state:'reserved',internal_reserved:true,appointment_kind:'appointment',start,end,reserved_end:end,timezone:'Europe/London',name:'Mona Movable',email:'mona@example.invalid',phone:'07700 900123',conversation_id:conversation.id,source:'internal',answers:{appointment_type:'Bridal appointment'}});
const lead=await entity('LeadRequest').create({workspace_id:ws,owner_email:workspace.owner_email,conversation_id:conversation.id,name:'Mona Movable',email:'mona@example.invalid',details:'Bridal appointment',source:'bd',request_type:'appointment',appointment_request:true,appointment_id:row.id,callback_state:'confirmed',stage:'qualified'});
await entity('CallbackRequest').update(row.id,{lead_id:lead.id});
await entity('AuthAccount').create({email:'staff@qa-move.invalid',full_name:'QA Staff',role:'admin',staff_role:'owner',verified:true,password_hash:await passwordHash(process.env.QA_STAFF_PASSWORD),session_version:randomBytes(16).toString('hex')});
console.log(JSON.stringify({id:ws,booking:row.id,lead:lead.id,day}));
await closeDatabase();
`;
let browser;
try{
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(l=>l.startsWith('{"id"')));
 const api=run(['--import','tsx','server/index.ts']);
 const until=async(t,ms,label)=>{const e=Date.now()+ms;while(Date.now()<e){try{if(await t())return true;}catch{}await wait(250);}throw new Error('timed out: '+label);};
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,180000,'API '+api.output().slice(-300));
 const req=createRequire(join(root,'package.json'));
 const {createServer}=await import(pathToFileURL(req.resolve('vite')).href);const react=(await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();started.push({exitCode:null,kill:()=>vite.close(),on:(_e,d)=>vite.close().then(d)});
 browser=await req('playwright').chromium.launch();
 const signIn=async(email,password,viewport)=>{const ctx=await browser.newContext({viewport,locale:'en-GB',isMobile:viewport.width<700,hasTouch:viewport.width<700});const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message.slice(0,200)));
  await p.goto(origin+'/login',{waitUntil:'domcontentloaded'});await p.locator('#email').fill(email);await p.locator('#password').fill(password);await p.locator('button[type="submit"]').click();await p.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:60000});return {ctx,p,errs};};
 const fnCall=(p,name,body)=>p.evaluate(async([n,b])=>{const r=await fetch('/api/functions/'+n,{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify(b)});let data={};try{data=await r.json();}catch{}return {status:r.status,data};},[name,body]);
 const isOn=async l=>(await l.getAttribute('aria-checked'))==='true'||(await l.isChecked().catch(()=>false));
 const moveButtons=p=>p.getByRole('button',{name:/^Move booking/i});
 const openBooking=async p=>{await until(async()=>!(await p.getByText('Loading calendar').count()),30000,'calendar loaded').catch(()=>{});
  for(let i=0;i<10&&!(await p.getByText('Mona Movable').first().isVisible().catch(()=>false));i++){await p.getByRole('button',{name:'Next'}).first().click();await wait(1500);}
  const item=p.getByText('Mona Movable').first();if(!(await item.isVisible().catch(()=>false)))return false;await item.click();await p.getByRole('dialog').first().waitFor({timeout:10000}).catch(()=>{});return true;};
 const closeDialog=async p=>{await p.keyboard.press('Escape');await wait(500);};
 const sideways=p=>p.evaluate(()=>document.scrollingElement.scrollWidth-innerWidth);
 const shot=async(p,name)=>{if(shots)await p.screenshot({path:join(shots,'move-'+name+'.png'),fullPage:true});};
 for(const viewport of [{width:1360,height:1000},{width:390,height:844}]){
  const w=viewport.width;
  // ---- Customer (owner): on by default, switches it off, buttons go, API refuses, switches back on.
  const c=await signIn(OWNER,OWNER_PASSWORD,viewport);
  await c.p.goto(origin+'/portal?section=calendar',{waitUntil:'domcontentloaded'});
  const sw=c.p.locator('#calendar-moving-bookings [role="switch"]');
  const has=await sw.waitFor({timeout:60000}).then(()=>true,()=>false);
  check(has,`customer ${w}: Calendar shows "Moving bookings" with the switch`);
  if(!has){await shot(c.p,'customer-missing-'+w);await c.ctx.close();continue;}
  check(await isOn(sw)&&await sw.isEnabled(),`customer ${w}: the switch is on by default and can be changed`);
  const box=await sw.boundingBox();note(`customer ${w}: switch control ${Math.round(box.width)}x${Math.round(box.height)} (a 16px checkbox; its label is part of the target)`);
  const labelBox=await c.p.locator('#calendar-moving-bookings label').boundingBox();
  check(labelBox&&labelBox.height>=44,`customer ${w}: the switch's clickable label is at least 44px tall`,JSON.stringify(labelBox));
  const opened=await openBooking(c.p);check(opened,`customer ${w}: the booking is shown on Calendar and opens`);
  const mvOn=await moveButtons(c.p).count();
  check(mvOn>=1,`customer ${w}: Move booking is offered on the booking while on`,String(mvOn));
  await shot(c.p,'customer-booking-on-'+w);
  if(mvOn){await moveButtons(c.p).first().click();const md=c.p.getByRole('dialog',{name:'Move booking'});await md.waitFor({timeout:10000}).catch(()=>{});
   const words=await md.locator('[data-date-words]').first().innerText({timeout:5000}).catch(()=>'');
   check(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/.test(words.trim()),`customer ${w}: the Move booking Day field shows its date in words, UK style`,words);
   await shot(c.p,'customer-move-dialog-'+w);}
  await closeDialog(c.p);await closeDialog(c.p);
  check(await sideways(c.p)<=1,`customer ${w}: Calendar has no sideways scrolling`);
  await shot(c.p,'customer-on-'+w);
  // N1: a second tab with the booking already open, before the switch goes off.
  const tabB=await c.ctx.newPage();await tabB.goto(origin+'/portal?section=calendar',{waitUntil:'domcontentloaded'});const bOpen=await openBooking(tabB);
  const bHad=bOpen?await moveButtons(tabB).count():0;
  await sw.click();
  const saved=await c.p.locator('#calendar-moving-bookings [role="status"]').innerText({timeout:10000}).catch(()=>'');
  check(saved.trim()==='Saved.',`customer ${w}: switching off confirms with just "Saved."`,saved);
  check(!(await isOn(sw)),`customer ${w}: the switch shows off`);
  if(bHad){await moveButtons(tabB).first().click().catch(()=>{});await wait(2500);
   const reason=await tabB.locator('[role="alert"],[role="dialog"]').allInnerTexts().then(t=>t.join(' | ')).catch(()=>'');
   check(reason.includes(MOVE_OFF.split('.')[0]),`customer ${w}: a stale tab pressing Move booking is shown the reason`,reason.slice(0,300));
   check(await moveButtons(tabB).count()===0||!(await moveButtons(tabB).first().isVisible().catch(()=>false)),`customer ${w}: the stale tab's Move booking button is gone after the refusal`);
   await tabB.screenshot({path:shots?join(shots,'move-stale-tab-'+w+'.png'):'/dev/null'}).catch(()=>{});}
  else note(`customer ${w}: stale-tab check skipped (booking not opened in tab B)`);
  await tabB.close();
  await openBooking(c.p);
  check(await moveButtons(c.p).count()===0,`customer ${w}: no Move booking on the booking while off`,String(await moveButtons(c.p).count()));
  const dlg=await c.p.getByRole('dialog').first().innerText().catch(()=>'');note(`customer ${w}: booking window while off says: `+((dlg.match(/[^\n]*(switched off|Moving bookings)[^\n]*/i)||['(no mention)'])[0]));
  await shot(c.p,'customer-booking-off-'+w);
  const link=c.p.getByRole('dialog').first().getByRole('link',{name:/Moving bookings/});
  if(check(await link.count()===1,`customer ${w}: the reason links to Moving bookings`)){await link.click();await wait(1500);
   const vis=await c.p.locator('#calendar-moving-bookings').evaluate(e=>{const r=e.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0;});
   check(vis&&!(await c.p.getByRole('dialog').count()),`customer ${w}: the link closes the window and shows the switch`,String(vis));}
  else await closeDialog(c.p);
  const calText=await c.p.locator('body').innerText();
  check(/Off: Move booking is hidden/.test(calText),`customer ${w}: Calendar says moving is off`);
  check(/Last changed \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/.test(calText),`customer ${w}: "Last changed" is shown in UK date and 24-hour time`,(calText.match(/Last changed[^\n]*/)||[''])[0]);
  await shot(c.p,'customer-off-'+w);
  const times=await fnCall(c.p,'manageInternalCalendar',{workspaceId:seeded.id,action:'moveTimes',bookingId:seeded.booking,date:seeded.day});
  check(times.status===403&&times.data.error===MOVE_OFF,`customer ${w}: the API refuses to list times while off`,JSON.stringify(times).slice(0,200));
  await c.p.goto(origin+'/portal?section=leads',{waitUntil:'domcontentloaded'});await wait(3000);
  const leadRow=c.p.getByText('Mona Movable').first();await leadRow.click({timeout:20000}).catch(()=>{});await wait(1500);
  check(await moveButtons(c.p).count()===0,`customer ${w}: no Move booking on the lead while off`);
  const leadText=await c.p.locator('body').innerText();
  note(`customer ${w}: lead view while off says: `+((leadText.match(/[^\n]*(switched off|Moving bookings|Move booking)[^\n]*/gi)||[]).slice(0,3).join(' | ')||'(no mention)'));
  await shot(c.p,'customer-lead-off-'+w);
  // ---- Staff: read-only, same value, API refuses a change.
  const s=await signIn('staff@qa-move.invalid',staffPassword,viewport);
  await s.p.goto(origin+'/admin/customers/'+seeded.id+'?section=calendar',{waitUntil:'domcontentloaded'});
  const ssw=s.p.locator('#calendar-moving-bookings [role="switch"]');
  const shas=await ssw.waitFor({timeout:60000}).then(()=>true,()=>false);
  check(shas,`staff ${w}: the customer's Calendar shows the switch`);
  if(shas){check(!(await isOn(ssw))&&await ssw.isDisabled(),`staff ${w}: the switch shows the customer's off and is read-only`);
   check(/This is the customer's choice/.test(await s.p.locator('#calendar-moving-bookings').innerText()),`staff ${w}: it says it is the customer's choice`);
   await openBooking(s.p);check(await moveButtons(s.p).count()===0,`staff ${w}: no Move booking for staff on the customer's booking`);await closeDialog(s.p);
   check(await sideways(s.p)<=1,`staff ${w}: the customer's Calendar has no sideways scrolling`);}
  const staffTry=await fnCall(s.p,'manageInternalCalendar',{workspaceId:seeded.id,action:'setMoveSwitch',on:true});
  check(staffTry.status===403,`staff ${w}: the API refuses a staff change`,JSON.stringify(staffTry).slice(0,200));
  await s.p.goto(origin+'/admin/customers/'+seeded.id+'?section=dashboard',{waitUntil:'domcontentloaded'});await wait(3000);
  await s.p.locator('summary').filter({hasText:/Staff controls|controls/i}).first().click().catch(()=>{});
  const card=await s.p.locator('[aria-label="Staff controls"]').innerText().catch(()=>'');
  check(/Moving bookings|move bookings/i.test(card),`staff ${w}: the Staff controls card shows the Move booking setting`,card.slice(0,300));
  await shot(s.p,'staff-'+w);
  const wide=[];for(const sec of ['dashboard','agent','instant','knowledge','bd','seller','flows','catalogue','proactive','leads','calendar','team','content','live','embed','preview','conversations','preferences','connections','actions','shop','orders','charges','billing','data','company','timeline','audit','ai','users','support','care']){
   await s.p.goto(origin+'/admin/customers/'+seeded.id+'?section='+sec,{waitUntil:'domcontentloaded'});await wait(2000);const o=await sideways(s.p);if(o>1)wide.push(sec+' +'+o+'px');}
  check(!wide.length,`staff ${w}: no customer section scrolls sideways (32 sections)`,wide.join(', '));
  check(!s.errs.length,`staff ${w}: no page errors`,s.errs.join(' | '));await s.ctx.close();
  // ---- Customer switches back on: buttons return.
  await c.p.goto(origin+'/portal?section=calendar',{waitUntil:'domcontentloaded'});
  await sw.waitFor({timeout:60000});await sw.click();
  await until(async()=>await isOn(sw),10000,'switch on').catch(()=>{});
  await wait(1500);await openBooking(c.p);
  check(await isOn(sw)&&(await moveButtons(c.p).count())>=1,`customer ${w}: switching back on brings Move booking back`);await closeDialog(c.p);
  check(!c.errs.length,`customer ${w}: no page errors`,c.errs.join(' | '));
  await c.ctx.close();
 }
}catch(e){check(false,'harness',e.stack||e.message);}
finally{try{await browser?.close();}catch{}for(const c of started.reverse())if(c.exitCode===null){c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{c.kill('SIGKILL');r();},5000);c.on('exit',()=>{clearTimeout(t);r();});});}rmSync(dir,{recursive:true,force:true});}
console.log(`\n${pass} passed, ${fail} failed`);process.exit(Math.min(fail,100));
