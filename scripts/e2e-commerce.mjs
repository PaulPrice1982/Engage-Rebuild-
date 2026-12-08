// v0.7 commerce end-to-end check with the built-in test store and test payments (no Shopify, no Stripe, no model key).
// It seeds a throwaway SQLite database, starts the API and the Vite front end, drives the chat widget in Chrome
// through playwright-core, and stops everything it started, pass or fail.
//
//   pnpm test:e2e:commerce   (node --import tsx scripts/e2e-commerce.mjs)
//
// Environment (all optional): E2E_API_PORT (3108), E2E_WEB_PORT (5208), E2E_DIR (a fresh folder under the system temp
// folder), CHROME_PATH (/usr/bin/google-chrome), E2E_KEEP=1 keeps the scratch folder for inspection.
// The journey: ask for a product, add it, see the upsell and decline it, check the total, add delivery details,
// answer "yes" (read back, not treated as consent), tick and place the order, pay on the test payment page in a new
// window, come back to the same conversation, see the store's confirmed order number, then reload and see it again.
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const apiPort=Number(process.env.E2E_API_PORT||3108),webPort=Number(process.env.E2E_WEB_PORT||5208);
const dir=process.env.E2E_DIR||mkdtempSync(join(tmpdir(),'engage-commerce-e2e-'));
const origin='http://localhost:'+webPort;
const env={...process.env,NODE_ENV:'development',ENGAGE_ROLE:'all',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'uploads'),
 PORT:String(apiPort),HOST:'0.0.0.0',PUBLIC_ORIGIN:origin,ENGAGE_CAPABILITIES:'commerce_v1',TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),
 OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ELEVENLABS_API_KEY:''};
const started=[];
let failures=0,passes=0;
const check=(ok,label)=>{if(ok){passes++;console.log('ok   '+label);}else{failures++;console.log('FAIL '+label);}};

function run(args,{wait=false}={}){
 const child=spawn(process.execPath,args,{cwd:root,env,stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>{out+=d;});child.stderr.on('data',d=>{out+=d;});
 if(!wait){started.push(child);return {child,output:()=>out};}
 return new Promise((ok,fail)=>child.on('exit',code=>code===0?ok(out):fail(new Error('Exited '+code+': '+out.slice(-2000)))));
}
async function until(test,ms,label){
 const end=Date.now()+ms;let last;
 while(Date.now()<end){try{if(await test())return;}catch(error){last=error;}await new Promise(r=>setTimeout(r,250));}
 throw new Error('Timed out waiting for '+label+(last?': '+last.message:''));
}
async function stopAll(){
 for(const child of started.reverse())if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{child.kill('SIGKILL');r();},5000);child.on('exit',()=>{clearTimeout(t);r();});});}
}

const SEED=`
import {entity,closeDatabase} from './server/runtime/store.ts';
import {sealCredential} from './server/shared/commerce/credentials.ts';
import {DEFAULT_SETTINGS} from './server/shared/commerce/settings.ts';
import {randomBytes} from 'node:crypto';
const owner='shop-owner@e2e.invalid';
const ws=await entity('Workspace').create({business_name:'Test Pottery Shop',owner_email:owner,status:'active',customer_state:'active',agent_name:'Sam',
 embed_key:'ek_e2e_'+randomBytes(8).toString('hex'),onboarding:{status:'complete'},daily_message_limit:1000,access_mode:'public',
 allowed_origins:[process.env.PUBLIC_ORIGIN],access_version:'',voice_enabled:false,capabilities:['commerce_v1']});
await entity('CommerceSettings').create({workspace_id:ws.id,...DEFAULT_SETTINGS,purchases_enabled:true,store_provider:'test',payment_mode:'test_payment',
 test_webhook_secret_cipher:sealCredential(ws.id,'test_webhook_secret',randomBytes(32).toString('hex'))});
console.log(JSON.stringify({key:ws.embed_key,workspaceId:ws.id}));
await closeDatabase();
`;

let browser;
try{
 const {chromium}=await import('playwright-core');
 const seeded=JSON.parse((await run(['--import','tsx','--input-type=module','-e',SEED],{wait:true})).split('\n').find(line=>line.startsWith('{"key"')));
 const api=run(['--import','tsx','server/index.ts']);
 await until(async()=>(await fetch('http://127.0.0.1:'+apiPort+'/api/health/ready')).status===200,60000,'the API ('+api.output().slice(-500)+')');
 const {createServer}=await import('vite');
 const react=(await import('@vitejs/plugin-react')).default;
 const vite=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
  server:{port:webPort,strictPort:true,host:'0.0.0.0',proxy:{'/api':'http://127.0.0.1:'+apiPort}}});
 await vite.listen();
 started.push({exitCode:null,kill:()=>{vite.close();},on:(_e,done)=>{vite.close().then(done);}});

 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:420,height:900}});
 const page=await context.newPage();
 await page.goto(origin+'/widget?key='+encodeURIComponent(seeded.key),{waitUntil:'domcontentloaded'});
 const box=page.locator('textarea');
 await box.waitFor({timeout:60000});
 const say=async text=>{await box.fill(text);await box.press('Enter');};
 const shop=page.locator('section[aria-label="Shop"]');

 await say('Do you sell mugs?');
 const add=page.getByRole('button',{name:'Add Stoneware mug Blue'});
 await add.waitFor({timeout:30000});
 check(true,'product search shows product cards');
 check(await page.getByRole('button',{name:'Add Stoneware mug Green'}).isDisabled(),'an out-of-stock variant cannot be added');
 const cardText=await shop.innerText();
 check(/£12\.50/.test(cardText),'prices show as £ with two decimals');
 await add.click();
 await page.locator('[aria-label="Basket"]').waitFor({timeout:15000});
 check(true,'item added to the basket');
 const offer=page.locator('[aria-label="Suggestion"]');
 if(await offer.isVisible().catch(()=>false)){
  check(/£9\.00/.test(await offer.innerText()),'the suggestion states its price');
  await offer.getByRole('button',{name:'No thanks'}).click();
  await offer.waitFor({state:'hidden',timeout:10000});
  check(true,'declining the suggestion does not block the purchase');
 }
 await page.getByRole('button',{name:'One more Stoneware mug'}).click();
 await until(async()=>(await page.locator('[aria-label="Basket"] [aria-label="Quantity"]').first().innerText()).trim()==='2',10000,'quantity 2');
 check(true,'the basket is editable (quantity 2)');
 await page.getByRole('button',{name:/Check total and buy/}).click();
 const details=page.locator('form[aria-label="Delivery details"]');
 await details.waitFor({timeout:15000});
 await details.getByLabel('Full name').fill('Alex Tester');
 await details.getByLabel('Email address').fill('alex@e2e.invalid');
 await details.getByLabel('Address',{exact:true}).fill('1 Test Street');
 await details.getByLabel('Town or city').fill('Leeds');
 await details.getByLabel('Postcode').fill('LS1 1AA');
 await details.getByRole('button',{name:'Save details and show summary'}).click();
 const summary=page.locator('[aria-label="Order summary"]');
 await summary.waitFor({timeout:15000});
 const summaryText=await summary.innerText();
 check(/£28\.95/.test(summaryText),'the summary shows the total with delivery (£28.95)');
 check(!/\u2014/.test(summaryText),'the summary has no em dash');
 const place=page.getByRole('button',{name:/Place order for £28\.95/});
 check(await place.isDisabled(),'Place order stays disabled until consent is ticked');

 await say('yes');
 await page.getByText('Just to be sure: the total is £28.95',{exact:false}).waitFor({timeout:20000});
 check(await page.locator('[aria-label="Your order"]').count()===0,'a bare "yes" is read back and places no order');

 await summary.locator('input[type="checkbox"]').check();
 await place.click();
 const order=page.locator('[aria-label="Your order"]');
 await order.waitFor({timeout:20000});
 const payButton=order.getByRole('button',{name:/Pay £28\.95 securely/});
 await payButton.waitFor({timeout:20000});
 check(true,'consent creates one order and offers the payment page');
 const [popup]=await Promise.all([page.waitForEvent('popup',{timeout:15000}),payButton.click()]);
 await popup.waitForURL(/\/api\/commerce\/test-pay/,{timeout:15000}).catch(async error=>{throw new Error(error.message+' at '+popup.url()+': '+(await popup.content()).slice(0,500));});
 check(/£28\.95/.test(await popup.locator('[data-amount]').innerText({timeout:5000})),'the payment page charges the order total');
 check(!/card number|cvc|cvv/i.test(await popup.content()),'no card details are asked for on the test page');
 await popup.getByRole('button',{name:'Pay £28.95'}).click();
 await popup.waitForURL(/\/api\/commerce\/return/,{timeout:15000});
 await popup.close().catch(()=>{});
 await until(async()=>(await order.getAttribute('data-order-state'))==='complete',30000,'the order to complete');
 const confirmed=await order.innerText();
 check(/Your order \S+/.test(confirmed),'the store\'s order number is shown after payment');
 check(/The shop will email your confirmation\./.test(confirmed),'the store sends the confirmation, not Engage');

 await page.reload({waitUntil:'domcontentloaded'});
 await until(async()=>(await page.locator('[aria-label="Your order"]').getAttribute('data-order-state'))==='complete',30000,'the order after reload');
 check(true,'reloading returns to the same conversation with the confirmed order');
}catch(error){
 failures++;console.log('FAIL '+(error?.message||error));
}finally{
 await browser?.close().catch(()=>{});
 await stopAll();
 if(!process.env.E2E_KEEP&&!process.env.E2E_DIR)rmSync(dir,{recursive:true,force:true});
}
console.log('\n'+passes+' passed, '+failures+' failed');
process.exit(failures?1:0);
