// Build five: Shift-click range selection in a real browser, on Instant replies and the Knowledge approval list.
//
//   node --import tsx scripts/e2e-select.mjs
//
// Seeds a throwaway SQLite database with the bridal workspace (scripts/e2e-booking-seed.ts) plus eight instant replies
// and eight knowledge sources waiting for approval, starts the API with the provider stub (never a real model) and the
// Vite front end, signs the owner in through the login page and, on each list: ticks row 2, Shift-ticks row 6 and checks
// rows 2 to 6 (and only those) are selected, then Shift-unticks row 4 and checks rows 2 to 4 clear. It also checks that
// Shift+click leaves no page text selected, that the range is announced, that Shift+Space extends from the anchor, and
// that a search forgets the anchor. Uses the pre-installed Playwright and Chromium. Nothing is sent anywhere else.
// Environment (all optional): E2E_API_PORT (3124), E2E_WEB_PORT (5224), E2E_SHOTS (screenshot folder).
// The exit code is the number of failed checks (capped at 100).
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const apiPort=Number(process.env.E2E_API_PORT||3124),webPort=Number(process.env.E2E_WEB_PORT||5224);
const dir=mkdtempSync(join(tmpdir(),'engage-select-e2e-'));
const shots=process.env.E2E_SHOTS||'';if(shots)mkdirSync(shots,{recursive:true});
const origin='http://localhost:'+webPort;
const env={...process.env,NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,HOST_ORIGIN:origin,ENGAGE_PROVIDER_STUB:'on',ENGAGE_ROLE:'all',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:'',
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
const changedRegions=(before,after)=>Object.keys(after).filter(id=>after[id]!==(before[id]??'')&&after[id]!=='');

// Expected pattern for the whole list: the given rows (1-based) ticked, every other row clear.
const expect=(length,rows)=>Array.from({length},(_,i)=>rows.includes(i+1)?'x':'.').join('');

async function rangeChecks(page,name,list,{search}){
 await page.locator(list+' > li').nth(7).waitFor({timeout:30000});
 const total=(await states(page,list)).length;
 const is=async(rows,label)=>{const now=pattern(await states(page,list));return check(now===expect(total,rows),name+': '+label,now+' expected '+expect(total,rows));};
 const announcer=page.locator('[data-selected-count]').first();
 await rowBox(page,list,2).click();
 await is([2],'a tick selects row 2 only');
 const quiet=await liveRegions(page);
 await rowBox(page,list,6).click({modifiers:['Shift']});
 await is([2,3,4,5,6],'Shift-tick on row 6 selects rows 2 to 6 and nothing else');
 await wait(150);
 const changed=changedRegions(quiet,await liveRegions(page));
 check(changed.length===1,name+': a range change updates exactly one live region',changed.length+' changed');
 check(await page.evaluate(()=>String(globalThis.getSelection?.()||'').trim()===''),name+': Shift-click leaves no page text selected');
 check(/^5 selected$/.test((await announcer.textContent())||''),name+': the range is announced through the existing selected count',await announcer.textContent());
 check(await announcer.getAttribute('role')==='status'&&await page.locator('[data-range-announcer]').count()===0,name+': the selected count is the only live region for selection, with no second announcer');
 const beforeClear=await liveRegions(page);
 await rowBox(page,list,4).click({modifiers:['Shift']});
 await is([5,6],'Shift-untick on row 4 clears rows 2 to 4 (the anchor stays on row 2)');
 check(/^2 selected$/.test((await announcer.textContent())||''),name+': the cleared range is announced',await announcer.textContent());
 check(changedRegions(beforeClear,await liveRegions(page)).length===1,name+': clearing a range also updates exactly one live region');
 // Keyboard: Space toggles the focused box and sets the anchor; Shift+Space extends from it.
 await rowBox(page,list,7).focus();await page.keyboard.press('Space');
 await is([5,6,7],'Space on a focused box ticks row 7');
 await rowBox(page,list,8).focus();await page.keyboard.press('Shift+Space');
 await is([5,6,7,8],'Shift+Space on row 8 extends the range from row 7');
 await rowBox(page,list,8).focus();await page.keyboard.press('Shift+Space');
 await is([5,6],'Shift+Space again on row 8 clears rows 7 to 8');
 // A range that clears every ticked row is still announced, as 0 selected, in the same region.
 await rowBox(page,list,5).click();await rowBox(page,list,5).click();await rowBox(page,list,6).click({modifiers:['Shift']});
 await is([],'Shift-untick from row 5 to row 6 clears the last two rows');
 check(/^0 selected$/.test((await announcer.textContent())||''),name+': clearing everything with a range is announced as 0 selected',await announcer.textContent());
 // A search forgets the anchor: a Shift-tick afterwards adds only the row clicked.
 // The anchor is a row that stays shown after the search, so only the reset can explain a single-row result.
 await page.locator(list+' > li').filter({hasText:'Synthetic'}).first().locator('input[type="checkbox"],button[role="checkbox"]').first().click();
 await page.locator(search).first().fill('Synthetic');
 await until(async()=>(await states(page,list)).length===8,10000,'the search').catch(()=>{});
 const before=(await states(page,list)).filter(Boolean).length;
 await rowBox(page,list,6).click({modifiers:['Shift']});
 const shown=await states(page,list);
 check(shown.filter(Boolean).length===before+1&&shown[5]===true,name+': after a search, Shift-tick selects only that row (the anchor was cleared)',pattern(shown));
 // Ranges cover only the rows shown: with the search on, Shift-tick from row 6 to row 8 selects 6 to 8 of the 8 shown.
 await rowBox(page,list,8).click({modifiers:['Shift']});
 check(pattern(await states(page,list)).endsWith('xxx'),name+': a range within the filtered rows',pattern(await states(page,list)));
 await page.locator(search).first().fill('');
 await page.getByRole('button',{name:'Clear selection'}).click();
 if(shots)await page.screenshot({path:join(shots,name.toLowerCase().replace(/[^a-z]+/g,'-')+'.png')});
}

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
 browser=await chromium.launch();
 const context=await browser.newContext({viewport:{width:1280,height:900}});const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message.slice(0,300)));
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 await page.locator('#email').fill(seeded.owner);await page.locator('#password').fill(seeded.password);
 await page.locator('button[type="submit"]').click();
 await page.waitForURL(url=>!url.pathname.startsWith('/login'),{timeout:30000});
 check(true,'the owner signs in through the login page');

 await page.goto(origin+'/portal?section=instant',{waitUntil:'domcontentloaded'});
 await rangeChecks(page,'Instant replies','ul[aria-label="Instant replies"]',{search:'input[type="search"]'});

 await page.goto(origin+'/portal?section=knowledge',{waitUntil:'domcontentloaded'});
 await rangeChecks(page,'Knowledge approval list','ul[aria-label="Knowledge sources"]',{search:'input[type="search"]'});
 // The bulk action still works on a range: approve rows 2 to 6 with Approve selected.
 await rowBox(page,'ul[aria-label="Knowledge sources"]',2).click();
 await rowBox(page,'ul[aria-label="Knowledge sources"]',6).click({modifiers:['Shift']});
 await page.getByRole('button',{name:'Approve selected'}).click();
 await until(async()=>/5 (?:sources? )?approved|approved/i.test(await page.locator('.ep-notice').first().textContent({timeout:1000}).catch(()=>'')),20000,'the approval notice').catch(()=>{});
 const approvedCount=await page.locator('ul[aria-label="Knowledge sources"] > li').filter({hasText:'In use'}).count();
 check(approvedCount>=6,'Knowledge approval list: Approve selected approves the Shift-selected range',approvedCount+' in use, 1 seeded plus 5 approved');
 check(!errors.length,'no page errors',errors.join(' | '));
 await context.close();
}catch(error){failures++;console.log('FAIL '+String(error?.message||error).slice(0,600));}
finally{await browser?.close().catch(()=>{});await stopAll();rmSync(dir,{recursive:true,force:true});}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(Math.min(failures,100));
