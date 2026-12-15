// Build five: Shift-click range selection in a real browser, on Instant replies, the Knowledge approval list, Leads,
// Website pages, the Suggested quick replies drawer and the Conversation Web list.
//
//   node --import tsx scripts/e2e-select.mjs
//
// Seeds a throwaway SQLite database with the bridal workspace (scripts/e2e-booking-seed.ts) plus eight instant replies,
// eight knowledge sources waiting for approval, eight leads and eight Conversation Web routes, starts the API with the provider stub (never a real model) and the
// Vite front end, signs the owner in through the login page and, on each list: ticks row 2, Shift-ticks row 6 and checks
// rows 2 to 6 (and only those) are selected, then Shift-unticks row 4 and checks rows 2 to 4 clear. It also checks that
// Shift+click leaves no page text selected, that the range is announced, that Shift+Space extends from the anchor, and
// that a search forgets the anchor and drops ticked rows it hides, that Clear selection and Select all reset the count
// and the anchor. Website discovery and the suggestions list are answered in the browser (page.route) with synthetic
// data, so nothing is fetched from outside. Uses the pre-installed Playwright and Chromium. Nothing is sent anywhere else.
// Environment (all optional): E2E_API_PORT (3124), E2E_WEB_PORT (5224), E2E_SHOTS (screenshot folder).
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
const apiPort=Number(process.env.E2E_API_PORT||3124),webPort=Number(process.env.E2E_WEB_PORT||5224);
const dir=mkdtempSync(join(tmpdir(),'engage-select-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort;
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:origin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),ENGAGE_INTERNAL_SECRET:randomBytes(24).toString('hex'),ANSWER_CACHE:'off',ANSWER_WARM:'off'};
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
// Synthetic content only. Instant reply answers state no figures, so none needs checking against knowledge.
const SEED=`
import {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD} from './scripts/e2e-booking-seed.ts';
import {entity,closeDatabase} from './server/runtime/store.ts';
import {setInstantReply} from './server/shared/instant-replies.ts';
const {workspace}=await seedBridalWorkspace({origin:process.env.HOST_ORIGIN});
let latest=workspace;const now=new Date().toISOString();
for(let i=1;i<=8;i++){latest={...latest,instant_replies:setInstantReply(latest,'Synthetic question number '+i+'?',{status:'edited',answer:'Synthetic answer for question '+i+'.',actor:BRIDAL_OWNER,now,source:'manual'})};}
await entity('Workspace').update(workspace.id,{instant_replies:latest.instant_replies,instant_reply_version:1});
for(let i=1;i<=8;i++)await entity('KnowledgeSource').create({workspace_id:workspace.id,title:'Synthetic guide '+i,approved:false,status:'ready',type:'text',content:'Synthetic guide '+i+' text for the selection check.'});
for(let i=1;i<=8;i++)await entity('LeadRequest').create({workspace_id:workspace.id,name:'Synthetic lead '+i,email:'synthetic-lead-'+i+'@example.invalid',need:'Synthetic enquiry '+i,status:'New'});
const routes=[],nodes=[];
for(let i=1;i<=8;i++){routes.push({id:'synthetic_route_'+i,label:'Synthetic route '+i,entry:'synthetic_step_'+i});nodes.push({id:'synthetic_step_'+i,purpose:'Synthetic step '+i,phrases:['Synthetic phrase '+i]});}
const [published]=await entity('BDConfigVersion').filter({workspace_id:workspace.id,status:'published'});
await entity('BDConfigVersion').update(published.id,{conversation_web:{routes,nodes,edges:[]}});
await entity('BDConfigVersion').create({workspace_id:workspace.id,owner_email:BRIDAL_OWNER,version:2,status:'draft',goal:'qualify_and_book',booking_mode:'callback_request',conversation_web:{routes,nodes,edges:[]},conversation_web_revision:1});
console.log(JSON.stringify({owner:BRIDAL_OWNER,password:BRIDAL_PASSWORD}));
await closeDatabase();
`;

// The checked state of each row checkbox, in the order shown. Native inputs and the Radix checkbox (a button).
const states=(page,list)=>page.locator(list).evaluate(ul=>[...ul.querySelectorAll(':scope > li')].map(li=>{const box=li.querySelector('input[type="checkbox"],button[role="checkbox"]');return box?(box.tagName==='INPUT'?box.checked:box.getAttribute('aria-checked')==='true'):null;}));
const rowBox=(page,list,n)=>page.locator(list+' > li').nth(n-1).locator('input[type="checkbox"],button[role="checkbox"]').first();
const pattern=list=>list.map(on=>on?'x':'.').join('');
// Every live region on the page (role status or alert, or aria-live) with its text, so a check can count how many a
// single action changed. Regions are tagged on first sight so one that appears afterwards counts as changed.
const liveRegions=page=>page.evaluate(()=>{let next=Number(globalThis.__liveId||0);const out={};
 for(const el of document.querySelectorAll('[role="status"],[role="alert"],[aria-live]')){if(el.closest('[aria-live="off"]'))continue;if(!el.dataset.liveId)el.dataset.liveId=String(++next);out[el.dataset.liveId]=el.textContent.trim();}
 globalThis.__liveId=next;return out;});
const reads0=async(page,selector,label)=>{const got=((await page.locator(selector).first().textContent())||'').trim();check(got==='0 selected',label,'reads "'+got+'"');};
const changedRegions=(before,after)=>Object.keys(after).filter(id=>after[id]!==(before[id]??'')&&after[id]!=='');

// Expected pattern for the whole list: the given rows (1-based) ticked, every other row clear.
const expect=(length,rows)=>Array.from({length},(_,i)=>rows.includes(i+1)?'x':'.').join('');

// One list on one screen. list: the <ul> of rows; count: its "N selected" live region; clear(): Clear selection (or the
// equivalent); selectAll: the Select all box; search/submit: the search box and whether it needs Enter; title: the text
// that names a row, used to search for exactly one row.
async function rangeChecks(page,name,{list,count,clear,selectAll,search=null,submit=false,title='strong'}){
 const rows=()=>page.locator(list+' > li');
 const wantRows=async n=>until(async()=>(await states(page,list)).length===n,15000,name+' showing '+n+' rows');
 const find=async term=>{await page.locator(search).first().fill(term);if(submit)await page.locator(search).first().press('Enter');};
 await rows().nth(7).waitFor({timeout:30000});
 if(search){await find('Synthetic');await wantRows(8);}
 const total=(await states(page,list)).length;
 const is=async(rows,label)=>{const now=pattern(await states(page,list));return check(now===expect(total,rows),name+': '+label,now+' expected '+expect(total,rows));};
 const counter=page.locator(count).first();
 const reads=async(text,label)=>{const got=((await counter.textContent())||'').trim();return check(got===text,name+': '+label,'reads "'+got+'"');};
 await rowBox(page,list,2).click();
 await is([2],'a tick selects row 2 only');
 const quiet=await liveRegions(page);
 await rowBox(page,list,6).click({modifiers:['Shift']});
 await is([2,3,4,5,6],'Shift-tick on row 6 selects rows 2 to 6 and nothing else');
 await wait(150);
 const changed=changedRegions(quiet,await liveRegions(page));
 check(changed.length===1,name+': a range change updates exactly one live region',changed.length+' changed');
 check(await page.evaluate(()=>String(globalThis.getSelection?.()||'').trim()===''),name+': Shift-click leaves no page text selected');
 await reads('5 selected','the range is announced through the selected count');
 check(await counter.getAttribute('role')==='status'&&await page.locator('[data-range-announcer]').count()===0,name+': the selected count is the only live region for selection');
 const beforeClear=await liveRegions(page);
 await rowBox(page,list,4).click({modifiers:['Shift']});
 await is([5,6],'Shift-untick on row 4 clears rows 2 to 4 (the anchor stays on row 2)');
 await reads('2 selected','the cleared range is announced');
 check(changedRegions(beforeClear,await liveRegions(page)).length===1,name+': clearing a range also updates exactly one live region');
 // Keyboard: Space toggles the focused box and sets the anchor; Shift+Space extends from it.
 await rowBox(page,list,7).focus();await page.keyboard.press('Space');
 await is([5,6,7],'Space on a focused box ticks row 7');
 await rowBox(page,list,8).focus();await page.keyboard.press('Shift+Space');
 await is([5,6,7,8],'Shift+Space on row 8 extends the range from row 7');
 await rowBox(page,list,8).focus();await page.keyboard.press('Shift+Space');
 await is([5,6],'Shift+Space again on row 8 clears rows 7 to 8');
 // A range that clears every ticked row is announced, as 0 selected, in the same region.
 await rowBox(page,list,5).click();await rowBox(page,list,5).click();await rowBox(page,list,6).click({modifiers:['Shift']});
 await is([],'Shift-untick from row 5 to row 6 clears the last two rows');
 await reads('0 selected','clearing everything with a range reads 0 selected');
 // D3: after a range, Clear selection leaves the count at the real number, not the old range text.
 await rowBox(page,list,1).click();await rowBox(page,list,4).click({modifiers:['Shift']});
 await reads('4 selected','a range of rows 1 to 4 reads 4 selected');
 await clear();
 await is([],'Clear selection after a range clears every row');
 await reads('0 selected','after Clear selection the count reads 0 selected, not the old range');
 // D5: Clear selection forgets the anchor, so a Shift-tick afterwards selects only the row clicked.
 await rowBox(page,list,2).click();await clear();
 await rowBox(page,list,5).click({modifiers:['Shift']});
 await is([5],'after Clear selection, Shift-tick selects only that row (the anchor was cleared)');
 await reads('1 selected','the count then reads 1 selected');
 await clear();
 // D5: Select all on and off forgets the anchor too.
 if(selectAll){
 await rowBox(page,list,2).click();
 await page.locator(selectAll).first().click();
 check((await states(page,list)).every(Boolean),name+': Select all ticks every row shown');
 await reads(total+' selected','Select all reads the real count');
 await page.locator(selectAll).first().click();
 await is([],'Select all again clears every row');
 await rowBox(page,list,5).click({modifiers:['Shift']});
 await is([5],'after Select all on and off, Shift-tick selects only that row');
 await clear();
 }
 if(search){
  // A search forgets the anchor: a Shift-tick afterwards adds only the row clicked. The anchor (row 1) stays shown.
  await find('');await find('Synthetic');await wantRows(8);
  await rowBox(page,list,1).click();
  await find('ynthetic');await wantRows(8);
  await rowBox(page,list,6).click({modifiers:['Shift']});
  await is([1,6],'after a search, Shift-tick selects only that row (the anchor was cleared)');
  await clear();
  // D4: a search drops ticked rows it hides, and the count says so.
  await rowBox(page,list,1).click();await rowBox(page,list,6).click({modifiers:['Shift']});
  await reads('6 selected','rows 1 to 6 are ticked before the search');
  const only=((await rows().nth(0).locator(title).first().textContent())||'').trim();
  await find(only);await wantRows(1);
  check(pattern(await states(page,list))==='x',name+': a search showing one ticked row keeps it ticked');
  await reads('1 selected','a search drops the ticked rows it hides and the count says 1 selected');
  await find('Synthetic');await wantRows(8);
  check((await states(page,list)).filter(Boolean).length===1,name+': clearing the search does not bring the hidden rows back as ticked',pattern(await states(page,list)));
  await reads('1 selected','the count still reads the real number');
  await clear();
 }
 if(shots)await page.screenshot({path:join(shots,name.toLowerCase().replace(/[^a-z]+/g,'-')+'.png')});
}

// Synthetic suggestions for the drawer: eight ready quick replies, filtered by the search the panel sends.
const SUGGESTIONS=Array.from({length:8},(_,i)=>({id:'synthetic-suggestion-'+(i+1),title:'Synthetic suggestion '+(i+1)+'?',status:'ready',kind:'quick_reply',distinct_count:3,sample_count:5,imported_count:0,unanswered_count:0,proposed_answer:'Synthetic answer '+(i+1)+'.',revision:1}));
const PAGES=Array.from({length:8},(_,i)=>({url:'https://synthetic.invalid/page-'+(i+1),title:'Synthetic page '+(i+1)}));

let browser;
try{
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"owner"')));
 const api=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,60000,'the API ('+api.output().slice(-500)+')');
 const {createServer}=await import('vite');
 const react=(await import('@vitejs/plugin-react')).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
  server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();
 started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});

 const {chromium}=createRequire(import.meta.url)('playwright');
 browser=await chromium.launch(UK_BROWSER);
 const context=await browser.newContext({viewport:{width:1280,height:900}});const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message.slice(0,300)));
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 await page.locator('#email').fill(seeded.owner);await page.locator('#password').fill(seeded.password);
 await page.locator('button[type="submit"]').click();
 await page.waitForURL(url=>!url.pathname.startsWith('/login'),{timeout:30000});
 check(true,'the owner signs in through the login page');

 // Answered in the browser: suggestions for the drawer, and website discovery (nothing is fetched from outside).
 await page.route('**/api/functions/manageInstantReplies',async route=>{
  const body=JSON.parse(route.request().postData()||'{}');
  if(body.action!=='proposals')return route.continue();
  const needle=String(body.q||'').toLowerCase(),items=SUGGESTIONS.filter(item=>!needle||item.title.toLowerCase().includes(needle));
  await route.fulfill({json:{items,counts:{total:8,open:8,ready:8},page:1,pages:1,matching:items.length,job:null,lastRun:null}});
 });
 await page.route('**/api/functions/manageWebsite',async route=>{
  const body=JSON.parse(route.request().postData()||'{}');
  if(body.action!=='discover')return route.continue();
  await route.fulfill({json:{pages:PAGES}});
 });
 await page.route('https://synthetic.invalid/**',route=>route.abort());

 await page.goto(origin+'/portal?section=instant',{waitUntil:'domcontentloaded'});
 await rangeChecks(page,'Instant replies',{list:'ul[aria-label="Instant replies"]',count:'.ep-bulk [data-selected-count]',search:'.ep-toolbar input[type="search"], input[type="search"]',
  clear:async()=>{const button=page.locator('.ep-bulk').getByRole('button',{name:'Clear selection'});if(await button.count())await button.click();},selectAll:'.ep-bulk label:has-text("Select all") input'});
 await page.locator('.ep-toolbar input[type="search"], input[type="search"]').first().fill('');

 // The Suggested quick replies drawer on the same page.
 await page.getByRole('button',{name:/^Suggested quick replies/}).first().click();
 const drawer='ul[aria-label="Suggested quick replies"]';
 await page.locator(drawer).waitFor({timeout:30000});
 // The drawer has no Select all; its count and Clear selection sit in .ep-suggest-tools.
 await rangeChecks(page,'Suggested quick replies',{list:drawer,count:'.ep-suggest-tools [data-selected-count]',
  search:'input[placeholder="Search suggestions…"]',submit:true,
  clear:async()=>{const button=page.locator('.ep-suggest-tools').getByRole('button',{name:'Clear selection'});if(await button.count())await button.first().click();},
  selectAll:null});

 await page.goto(origin+'/portal?section=knowledge',{waitUntil:'domcontentloaded'});
 await rangeChecks(page,'Knowledge approval list',{list:'ul[aria-label="Knowledge sources"]',count:'.ep-bulk [data-selected-count]',search:'input[type="search"]',
  clear:async()=>{const button=page.locator('.ep-bulk').getByRole('button',{name:'Clear selection'});if(await button.count())await button.click();},selectAll:'#knowledge-select-all'});
 await page.locator('input[type="search"]').first().fill('');
 // The bulk action still works on a range, and forgets the anchor afterwards (D5).
 await page.locator('input[type="search"]').first().fill('Synthetic');
 await until(async()=>(await states(page,'ul[aria-label="Knowledge sources"]')).length===8,10000,'the knowledge search');
 await rowBox(page,'ul[aria-label="Knowledge sources"]',2).click();
 await rowBox(page,'ul[aria-label="Knowledge sources"]',6).click({modifiers:['Shift']});
 await page.getByRole('button',{name:'Approve selected'}).click();
 await until(async()=>(await page.locator('ul[aria-label="Knowledge sources"] > li').filter({hasText:'In use'}).count())>=5,20000,'the approval').catch(()=>{});
 const approvedCount=await page.locator('ul[aria-label="Knowledge sources"] > li').filter({hasText:'In use'}).count();
 check(approvedCount>=5,'Knowledge approval list: Approve selected approves the Shift-selected range',approvedCount+' in use among the synthetic rows');
 await reads0(page,'.ep-bulk [data-selected-count]','Knowledge approval list: after Approve selected the count reads 0 selected');
 await rowBox(page,'ul[aria-label="Knowledge sources"]',8).click({modifiers:['Shift']});
 check((await states(page,'ul[aria-label="Knowledge sources"]')).filter(Boolean).length===1,'Knowledge approval list: after a bulk action, Shift-tick selects only that row (the anchor was cleared)');
 await page.locator('.ep-bulk').getByRole('button',{name:'Clear selection'}).click();
 await page.locator('input[type="search"]').first().fill('');

 // Website pages: Knowledge, Add knowledge, Website, Discover pages (answered with eight synthetic pages).
 await page.getByRole('button',{name:'Add knowledge'}).first().click();
 await page.getByRole('tab',{name:'Website'}).click();
 await page.getByLabel('Website or sitemap address').fill('https://synthetic.invalid/sitemap.xml');
 await page.getByRole('button',{name:'Discover pages'}).click();
 const pagesList='section:has(h3:text-is("Website pages")) ul.divide-y';
 await page.locator(pagesList+' > li').nth(7).waitFor({timeout:30000});
 const selectPages='section:has(h3:text-is("Website pages")) label:has-text("Select all pages") input';
 await rangeChecks(page,'Website pages',{list:pagesList,count:'section:has(h3:text-is("Website pages")) [data-selected-count]',selectAll:selectPages,
  clear:async()=>{const box=page.locator(selectPages).first();const any=(await states(page,pagesList)).some(Boolean);if(any){await box.click();if((await states(page,pagesList)).some(Boolean))await box.click();}}});
 await page.keyboard.press('Escape');

 await page.goto(origin+'/portal?section=leads',{waitUntil:'domcontentloaded'});
 await rangeChecks(page,'Leads',{list:'ul[aria-label="Leads"]',count:'.ep-bulk [data-selected-count]',search:'input[aria-label="Search leads"]',title:'.ep-lead-name',
  clear:async()=>{const button=page.locator('.ep-bulk').getByRole('button',{name:'Clear selection'});if(await button.count())await button.click();},selectAll:'.ep-bulk label:has-text("Select all") input'});

 await page.goto(origin+'/portal?section=flows',{waitUntil:'domcontentloaded'});
 await rangeChecks(page,'Conversation Web list',{list:'ul[aria-label="Conversations"]',count:'.ep-bulk [data-selected-count]',search:'input[placeholder="Search conversation web..."]',
  clear:async()=>{const button=page.locator('.ep-bulk').getByRole('button',{name:'Clear selection'});if(await button.count())await button.click();},selectAll:'.ep-bulk label:has-text("Select all") input'});
 check(!errors.length,'no page errors',errors.join(' | '));
 await context.close();
}catch(error){failures++;console.log('FAIL '+String(error?.message||error).slice(0,600));}
finally{await browser?.close().catch(()=>{});await stopAll();rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures,100));
