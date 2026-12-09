// Commerce live checks (scripts/commerce-live-check.mjs) and the "Live checks passed" release gate. The script's check
// functions run here against stub Shopify and Stripe APIs built from the shapes in tests/fixtures/commerce/, through
// Engage's real connectors. Covers PASS, FAIL and SKIP, the Stripe test-mode and Shopify development-store refusals,
// cleanup on failure and on a stop part way, and that no key or secret ever reaches stdout or the JSON file.
// No live Shopify or Stripe account is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-live-check-'));
const live=await import('../../scripts/commerce-live-check.mjs');
const gate=await import('../../server/shared/commerce/live-checks.ts');
const fixture=(name:string)=>JSON.parse(readFileSync(new URL('../fixtures/commerce/'+name,import.meta.url),'utf8'));
const SHOP='engage-dev.myshopify.com';
const SENTINEL={SHOPIFY_ADMIN_TOKEN:'shpat_SENTINELshopify0123456789',STRIPE_SECRET_KEY:'sk_'+'test_SENTINELstripe0123456789' /* split so secret scanners do not flag this fake sentinel */,SHOPIFY_WEBHOOK_SECRET:'SENTINELshopifyhook0123456789',STRIPE_WEBHOOK_SECRET:'whsec_SENTINELstripehook0123456789'};

// --- stub Shopify Admin GraphQL API ----------------------------------------------------------------------------
function fakeShopify(opts:any={}){
 const f=fixture('shopify-graphql.json');
 const state:any={available:5,reserved:0,drafts:new Map(),orders:new Map(),seq:0,calls:[] as string[],tokens:[] as string[],
  scopes:opts.scopes||['read_products','read_inventory','write_draft_orders','read_orders','write_orders'],
  topics:opts.topics||['ORDERS_PAID','ORDERS_CANCELLED']};
 // A draft's total is what Shopify calculated for the quote (the connector refuses a draft whose total differs).
 const draftNode=(d:any)=>({id:d.id,name:d.name,invoiceUrl:'https://'+SHOP+'/1/invoices/'+d.n,status:d.status,reserveInventoryUntil:d.reserveInventoryUntil,totalPriceSet:f.calculate.data.draftOrderCalculate.calculatedDraftOrder.totalPriceSet,order:d.order?orderNode(state.orders.get(d.order)):null});
 const orderNode=(o:any)=>({id:o.id,name:o.name,email:'live-check@example.com',createdAt:o.createdAt,cancelledAt:o.cancelledAt,closed:o.closed,displayFinancialStatus:'PAID',displayFulfillmentStatus:'UNFULFILLED',customAttributes:o.customAttributes,totalPriceSet:{shopMoney:{amount:'28.95',currencyCode:'GBP'}},fulfillments:[]});
 const tagFilter=(q:string)=>{const tags=[...q.matchAll(/tag:(\S+)/g)].map(m=>m[1]);return (item:any)=>tags.every(t=>item.tags.includes(t));};
 const fetch=async(url:string,init:any)=>{
  assert.equal(url,'https://'+SHOP+'/admin/api/2025-01/graphql.json');
  state.tokens.push(init.headers['X-Shopify-Access-Token']);
  const {query,variables}=JSON.parse(init.body);state.calls.push(query);
  if(opts.onCall)opts.onCall(query,state);
  const data=(d:any)=>Response.json({data:d});
  if(query.includes('currentAppInstallation'))return data({shop:{name:'Engage dev',myshopifyDomain:SHOP,currencyCode:'GBP',plan:{displayName:opts.dev===false?'Basic':'Development',partnerDevelopment:opts.dev!==false,shopifyPlus:false}},currentAppInstallation:{accessScopes:state.scopes.map((handle:string)=>({handle}))}});
  if(query.includes('shop {'))return data({shop:{currencyCode:'GBP',primaryDomain:{url:'https://'+SHOP}}});
  if(query.includes('products(first')){const p=f.products.data.products.nodes[0];return data({products:{nodes:[{...p,handle:'linen-apron',onlineStoreUrl:null,variants:{nodes:[{...p.variants.nodes[0],inventoryQuantity:state.available}]}}]}});}
  if(query.includes('draftOrderCalculate'))return Response.json(variables.input.shippingAddress?.countryCode==='GB'?f.calculate:f.calculate_no_rates);
  if(query.includes('productVariant(id'))return data({productVariant:{id:variables.id,inventoryItem:{tracked:true,inventoryLevels:{nodes:[{quantities:[{name:'available',quantity:state.available},{name:'reserved',quantity:state.reserved},{name:'on_hand',quantity:state.available+state.reserved}]}]}}}});
  if(query.includes('draftOrders(first')){const all=[...state.drafts.values()].filter(tagFilter(variables.q));return data({draftOrders:{nodes:(opts.searchLag?[]:all).map(draftNode)}});}
  if(query.includes('draftOrderCreate')){
   const n=++state.seq,d={n,id:'gid://shopify/DraftOrder/'+n,name:'#D'+n,status:'OPEN',tags:[...variables.input.tags],customAttributes:variables.input.customAttributes,reserveInventoryUntil:variables.input.reserveInventoryUntil,order:null as any};
   state.drafts.set(d.id,d);state.available--;state.reserved++;
   return data({draftOrderCreate:{draftOrder:draftNode(d),userErrors:[]}});}
  if(query.includes('tagsAdd')){const item=state.drafts.get(variables.id)||state.orders.get(variables.id);item?.tags.push(...variables.tags);return data({tagsAdd:{node:{id:variables.id},userErrors:item?[]:[{field:['id'],message:'not found'}]}});}
  if(query.includes('draftOrderDelete')){const d=state.drafts.get(variables.input.id);if(d&&d.status==='OPEN'){state.drafts.delete(d.id);state.available++;state.reserved--;}
   return data({draftOrderDelete:{deletedId:d?d.id:null,userErrors:d?[]:[{field:['id'],message:'Draft order does not exist'}]}});}
  if(query.includes('draftOrderComplete')){
   if(opts.failComplete)return Response.json({errors:[{message:'Internal error'}]});
   const d=state.drafts.get(variables.id);const n=++state.seq;
   const o={id:'gid://shopify/Order/'+n,name:'#10'+String(n).padStart(2,'0'),tags:[...d.tags],customAttributes:d.customAttributes,createdAt:new Date().toISOString(),cancelledAt:null,closed:false};
   state.orders.set(o.id,o);d.status='COMPLETED';d.order=o.id;state.reserved--;
   return data({draftOrderComplete:{draftOrder:draftNode(d),userErrors:[]}});}
  if(query.includes('draftOrder(id')){const d=state.drafts.get(variables.id);return data({draftOrder:d?draftNode(d):null});}
  if(query.includes('webhookSubscriptions')){if(opts.echoToken)return Response.json({errors:[{message:'Access denied for token '+init.headers['X-Shopify-Access-Token']}]});
   return data({webhookSubscriptions:{nodes:state.topics.map((topic:string,i:number)=>({id:'gid://shopify/WebhookSubscription/'+i,topic,endpoint:{__typename:'WebhookHttpEndpoint',callbackUrl:'https://dev.engage.example/api/commerce/webhooks/shopify/ws1'}}))}});}
  if(query.includes('orderCancel')){const o=state.orders.get(variables.id);o.cancelledAt=new Date().toISOString();if(variables.id&&query.includes('restock:true'))state.available++;return data({orderCancel:{job:{id:'gid://shopify/Job/1'},orderCancelUserErrors:[],userErrors:[]}});}
  if(query.includes('orderClose')){const o=state.orders.get(variables.input.id);o.closed=true;return data({orderClose:{order:{id:o.id,closed:true},userErrors:[]}});}
  if(query.includes('orders(first')){const q=String(variables.q);return data({orders:{nodes:[...state.orders.values()].filter(tagFilter(q.replace(/created_at:\S+/,''))).map(orderNode)}});}
  if(query.includes('order(id')){const o=state.orders.get(variables.id);return data({order:o?orderNode(o):null});}
  return Response.json({errors:[{message:'unexpected query'}]});
 };
 return {fetch,state};
}

// --- stub Stripe API -------------------------------------------------------------------------------------------
const STRIPE_EVENTS=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','payment_intent.succeeded','payment_intent.payment_failed'];
function fakeStripe(opts:any={}){
 const f=fixture('stripe.json');
 const state:any={sessions:new Map(),byKey:new Map(),seq:0,calls:[] as string[],auth:[] as string[]};
 const fetch=async(url:string,init:any)=>{
  const path=url.replace('https://api.stripe.com/v1/','');const method=init.method;
  state.calls.push(method+' '+path);state.auth.push(init.headers.Authorization);
  assert.equal(init.headers['Stripe-Version'],'2024-06-20');
  const json=(body:any,status=200)=>Response.json(body,{status});
  if(method==='GET'&&path==='checkout/sessions?limit=1')return json({object:'list',data:[],has_more:false});
  if(path==='balance')return opts.balance===403?json({error:{message:'permission'}},403):json({object:'balance',livemode:opts.live===true,available:[]});
  if(path==='account')return json({id:'acct_1LiveCheckTest'});
  if(path.startsWith('events'))return json({object:'list',data:[]});
  if(path.startsWith('webhook_endpoints')){
   if(opts.echoKey)return json({error:{message:'Invalid API Key provided: '+init.headers.Authorization.replace('Bearer ','')+' (sk_test_****6789)'}},400);
   return json({object:'list',data:[{id:'we_1',url:'https://dev.engage.example/api/commerce/webhooks/stripe/ws1',status:'enabled',livemode:false,enabled_events:opts.events||STRIPE_EVENTS}]});}
  if(method==='POST'&&path==='checkout/sessions'){
   const key=init.headers['Idempotency-Key'];
   if(key&&state.byKey.has(key)){const prior=state.byKey.get(key);if(prior.body!==init.body)return json({error:{type:'idempotency_error',message:'Keys for idempotent requests can only be used with the same parameters.'}},400);return json(prior.session);}
   const form=new URLSearchParams(init.body);let total=0;const lines:any[]=[];
   for(let i=0;form.has('line_items['+i+'][quantity]');i++){const amount=Number(form.get('line_items['+i+'][price_data][unit_amount]'))*Number(form.get('line_items['+i+'][quantity]'));total+=amount;lines.push({description:form.get('line_items['+i+'][price_data][product_data][name]'),amount_total:amount});}
   const n=++state.seq,id='cs_test_live'+n,created=Math.floor(Date.now()/1000);
   const session={...f.checkout_session_open,id,url:'https://checkout.stripe.com/c/pay/'+id,livemode:opts.sessionLive===true,amount_total:total,created,expires_at:Number(form.get('expires_at')),client_reference_id:form.get('client_reference_id'),metadata:{engage_order_id:form.get('metadata[engage_order_id]')},_lines:lines};
   state.sessions.set(id,session);if(key)state.byKey.set(key,{body:init.body,session});return json(session);}
  const m=path.match(/^checkout\/sessions\/([^/?]+)(\/expire)?/);
  if(m&&!path.startsWith('checkout/sessions?')){const s=state.sessions.get(m[1]);if(!s)return json({error:{message:'No such session'}},404);
   if(m[2]){s.status='expired';return json(s);}
   return json(path.includes('expand')?{...s,line_items:{object:'list',data:s._lines}}:s);}
  if(path.startsWith('checkout/sessions?limit=100'))return json({object:'list',data:[...state.sessions.values()],has_more:false});
  return json({error:{message:'unexpected '+path}},404);
 };
 return {fetch,state};
}

// One fetch for both stubs, as the script makes requests to both hosts.
const both=(s:any,p:any)=>async(url:string,init:any)=>String(url).startsWith('https://api.stripe.com/')?p.fetch(url,init):s.fetch(url,init);
async function run(argv:string[],env:any,{shopify=fakeShopify(),stripe=fakeStripe(),signal}:any={}){
 let stdout='';const files:Record<string,string>={};
 const result=await live.runLiveChecks({argv:['--run-id','test-run',...argv],env,fetch:both(shopify,stripe) as any,write:(t:string)=>{stdout+=t;},writeFile:(p:string,t:string)=>{files[p]=t;},sleep:async()=>{},signal});
 const by=(id:string)=>[...(result.summary?.shopify?.results||[]),...(result.summary?.stripe?.results||[])].find((r:any)=>r.id===id);
 return {...result,stdout,files,by,shopify,stripe};
}
const ENV={SHOPIFY_STORE_DOMAIN:SHOP};

test('every check passes against stubs that behave as documented; manual checks carry their steps; records are offered',async()=>{
 const r=await run(['--json','out.json'],{...ENV,SHOPIFY_WEBHOOK_SECRET:'hook-secret-for-test',STRIPE_WEBHOOK_SECRET:'whsec_testsecret0123456789'});
 for(const id of ['shopify-1','shopify-2','shopify-3','shopify-4','shopify-5','shopify-6','shopify-7a','shopify-7b','shopify-8','shopify-9','stripe-1','stripe-2','stripe-3a','stripe-3b','stripe-6','stripe-7'])
  assert.equal(r.by(id).status,'PASS',id+': '+r.by(id).reason);
 assert.equal(r.by('stripe-4').status,'MANUAL');assert.ok(r.by('stripe-4').steps.some((s:string)=>s.includes('4000 0027 6000 3184')));
 assert.ok(r.by('stripe-4').steps.some((s:string)=>/https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_live/.test(s)),'the URL to open is printed');
 assert.equal(r.by('stripe-5').status,'MANUAL');assert.match(r.stdout,/Manual steps for a person/);
 assert.equal(r.exitCode,0);assert.match(r.stdout,/Result: PASSED\./);
 // Every created Shopify object carries the run's tag and is gone or cancelled and archived at the end.
 const {state}=r.shopify;
 assert.equal([...state.drafts.values()].filter((d:any)=>d.status==='OPEN').length,0,'no open draft is left');
 assert.ok([...state.orders.values()].every((o:any)=>o.cancelledAt&&o.closed&&o.tags.includes('engage-live-check-test-run')),'test orders are tagged, cancelled and archived');
 assert.ok([...state.drafts.values()].every((d:any)=>d.tags.includes('engage-live-check-test-run')));
 assert.equal(state.available,5,'stock is back where it started');
 // Placeholders go in the documented headers when no key is in the environment.
 assert.ok(state.tokens.every((t:string)=>t==='shpat_placeholder'));assert.ok(r.stripe.state.auth.every((a:string)=>a==='Bearer sk_test_placeholder'));
 const json=JSON.parse(r.files['out.json']);
 assert.equal(json.passed,true);assert.equal(json.records.shopify.store,SHOP);assert.equal(json.records.stripe.account,'acct_1LiveCheckTest');assert.equal(json.records.shopify.recorded_by,'');
 assert.equal(json.records.stripe.mode,'test');
 for(const name of ['shopify','stripe'] as const)assert.equal(gate.liveCheckStatus({connectors:{[name]:{...json.records[name],recorded_by:'staff@detent.invalid'}}},name).passed,true,'the offered '+name+' record passes the release gate once recorded_by is added');
});

test('FAIL and SKIP: missing scopes, topics and events, a retry that creates a second draft, no secrets, no write_orders',async()=>{
 const r=await run([],ENV,{shopify:fakeShopify({scopes:['read_products','write_draft_orders','read_orders','write_orders'],topics:['ORDERS_PAID'],searchLag:true}),stripe:fakeStripe({events:STRIPE_EVENTS.slice(0,4)})});
 assert.equal(r.by('shopify-1').status,'FAIL');assert.match(r.by('shopify-1').reason,/Missing scopes: read_inventory/);
 assert.equal(r.by('shopify-7b').status,'FAIL');assert.match(r.by('shopify-7b').reason,/Missing: orders\/cancelled/);
 assert.equal(r.by('shopify-4').status,'FAIL');assert.match(r.by('shopify-4').reason,/second draft/);
 assert.equal(r.by('stripe-3a').status,'FAIL');assert.match(r.by('stripe-3a').reason,/missing: payment_intent\.succeeded, payment_intent\.payment_failed/);
 assert.equal(r.by('shopify-7a').status,'SKIP');assert.match(r.by('shopify-7a').reason,/SHOPIFY_WEBHOOK_SECRET/);
 assert.equal(r.by('stripe-3b').status,'SKIP');
 assert.equal(r.exitCode,1);assert.match(r.stdout,/Result: FAILED/);
 assert.equal([...r.shopify.state.drafts.values()].filter((d:any)=>d.status==='OPEN').length,0,'both drafts, the duplicate included, are deleted');
 const noWrite=await run(['--shopify'],ENV,{shopify:fakeShopify({scopes:['read_products','read_inventory','write_draft_orders','read_orders']})});
 assert.equal(noWrite.by('shopify-1').status,'PASS');assert.match(noWrite.by('shopify-1').reason,/write_orders is not granted/);
 assert.equal(noWrite.by('shopify-5').status,'SKIP');assert.equal(noWrite.by('shopify-9').status,'SKIP');
 assert.equal(noWrite.shopify.state.orders.size,0,'no order is created when it could not be cleaned up');
 const none=await run(['--shopify'],{});
 assert.ok(none.summary.shopify.results.every((x:any)=>x.status==='SKIP'&&/SHOPIFY_STORE_DOMAIN/.test(x.reason)));assert.equal(none.exitCode,0);assert.match(none.stdout,/NOTHING RUN/);
 assert.equal((await run(['--bogus'],{})).exitCode,2);
});

test('Stripe refuses anything but test mode: a live key, livemode:true from the account or a session, or an unknown mode',async()=>{
 const liveKey=await run(['--stripe'],{STRIPE_SECRET_KEY:'sk_'+'live_51LiveKey0123456789'});
 assert.equal(liveKey.stripe.state.calls.length,0,'no request is made with a live key');
 assert.equal(liveKey.exitCode,1);assert.match(liveKey.stdout,/REFUSED Refused: STRIPE_SECRET_KEY is a live-mode key/);
 assert.ok(!liveKey.stdout.includes('sk_live_51LiveKey'));
 const liveAccount=await run(['--stripe'],{},{stripe:fakeStripe({live:true})});
 assert.equal(liveAccount.by('stripe-1').status,'PASS');assert.equal(liveAccount.by('stripe-2').status,'SKIP');
 assert.ok(!liveAccount.stripe.state.calls.some((c:string)=>c.startsWith('POST')),'nothing is created in live mode');
 assert.match(liveAccount.stdout,/livemode:true/);assert.equal(liveAccount.exitCode,1);
 const liveSession=await run(['--stripe'],{},{stripe:fakeStripe({sessionLive:true})});
 assert.match(liveSession.stdout,/Refused: Stripe returned an object with livemode:true/);
 assert.ok(liveSession.stripe.state.calls.some((c:string)=>/^POST checkout\/sessions\/cs_test_live1\/expire$/.test(c)),'a session created before live mode showed is expired at once');
 assert.equal(liveSession.exitCode,1);
 const unknown=await run(['--stripe'],{},{stripe:fakeStripe({balance:403})});
 assert.match(unknown.stdout,/test mode could not be confirmed/);assert.equal(unknown.by('stripe-2').status,'SKIP');assert.equal(unknown.exitCode,1);
 // A _test_ key in the environment is not taken on trust: balance must still say livemode:false before any POST.
 const testKeyLive=await run(['--stripe'],{STRIPE_SECRET_KEY:'sk_'+'test_51TestKey0123456789'},{stripe:fakeStripe({live:true})});
 assert.ok(testKeyLive.stripe.state.calls.includes('GET balance'),'balance is read even with a _test_ key');
 assert.ok(!testKeyLive.stripe.state.calls.some((c:string)=>c.startsWith('POST')),'nothing is created when balance reports livemode:true');
 assert.match(testKeyLive.stdout,/livemode:true/);assert.equal(testKeyLive.by('stripe-2').status,'SKIP');assert.equal(testKeyLive.exitCode,1);
 const testKeyNoBalance=await run(['--stripe'],{STRIPE_SECRET_KEY:'sk_'+'test_51TestKey0123456789'},{stripe:fakeStripe({balance:403})});
 assert.match(testKeyNoBalance.stdout,/test mode could not be confirmed/);
 assert.ok(!testKeyNoBalance.stripe.state.calls.some((c:string)=>c.startsWith('POST')),'nothing is created when balance cannot be read');
 const ok=await run(['--stripe'],{STRIPE_SECRET_KEY:'sk_'+'test_51TestKey0123456789'});
 const firstPost=ok.stripe.state.calls.findIndex((c:string)=>c.startsWith('POST'));
 assert.ok(firstPost>ok.stripe.state.calls.indexOf('GET balance')&&ok.stripe.state.calls.indexOf('GET balance')>=0,'balance is confirmed before the first POST');
});

test('Shopify write checks run only on a development store; --allow-production-store allows the read-only checks',async()=>{
 const writes=/draftOrderCreate|draftOrderComplete|draftOrderDelete|tagsAdd|orderCancel|orderClose/;
 const refused=await run(['--shopify'],ENV,{shopify:fakeShopify({dev:false})});
 assert.match(refused.stdout,/REFUSED Refused: engage-dev\.myshopify\.com is not a development store/);
 assert.ok(refused.summary.shopify.results.every((x:any)=>x.status==='SKIP'));assert.equal(refused.exitCode,1);
 assert.ok(!refused.shopify.state.calls.some((q:string)=>writes.test(q)));
 const readOnly=await run(['--shopify','--allow-production-store'],{...ENV,SHOPIFY_WEBHOOK_SECRET:'hook-secret-for-test'},{shopify:fakeShopify({dev:false})});
 for(const id of ['shopify-1','shopify-2','shopify-3','shopify-7a','shopify-7b'])assert.equal(readOnly.by(id).status,'PASS',id);
 for(const id of ['shopify-4','shopify-5','shopify-6','shopify-8','shopify-9']){assert.equal(readOnly.by(id).status,'SKIP');assert.match(readOnly.by(id).reason,/not a development store/);}
 assert.ok(!readOnly.shopify.state.calls.some((q:string)=>writes.test(q)),'no write call on a production store');
 assert.equal(readOnly.exitCode,0);assert.equal(readOnly.summary.records.shopify,null,'a partial run offers no record');
});

test('cleanup runs when a check fails and when the run is stopped part way',async()=>{
 const failed=await run(['--shopify'],ENV,{shopify:fakeShopify({failComplete:true})});
 assert.equal(failed.by('shopify-5').status,'FAIL');assert.equal(failed.exitCode,1);
 assert.equal([...failed.shopify.state.drafts.values()].filter((d:any)=>d.status==='OPEN').length,0,'the draft left by the failed completion is deleted');
 assert.ok(failed.summary.shopify.cleanup.some((c:any)=>c.object==='draft order'&&c.ok));assert.equal(failed.shopify.state.available,5);
 const controller=new AbortController();
 const stopped=await run(['--shopify'],ENV,{shopify:fakeShopify({onCall:(q:string)=>{if(q.includes('draftOrderCreate'))controller.abort();}}),signal:controller.signal});
 assert.match(stopped.stdout,/Stopped: Stopped by request/);assert.equal(stopped.exitCode,1);
 assert.equal([...stopped.shopify.state.drafts.values()].filter((d:any)=>d.status==='OPEN').length,0,'a draft created before the stop is still deleted');
 assert.ok(stopped.summary.shopify.cleanup.length>=1&&stopped.summary.shopify.cleanup.every((c:any)=>c.ok));
});

test('no key, token or secret appears in stdout or the JSON file, even when a provider echoes one back',async()=>{
 const r=await run(['--json','out.json'],{...ENV,...SENTINEL},{shopify:fakeShopify({echoToken:true}),stripe:fakeStripe({echoKey:true})});
 assert.ok(r.shopify.state.tokens.every((t:string)=>t===SENTINEL.SHOPIFY_ADMIN_TOKEN),'the environment token is sent');
 assert.ok(r.stripe.state.auth.every((a:string)=>a==='Bearer '+SENTINEL.STRIPE_SECRET_KEY),'the environment key is sent');
 assert.equal(r.by('shopify-7b').status,'FAIL');assert.equal(r.by('stripe-3a').status,'FAIL');assert.match(r.by('stripe-3a').reason,/\[redacted\]/);
 for(const text of [r.stdout,r.files['out.json'],JSON.stringify(r.summary)]){
  assert.ok(!/SENTINEL/.test(text),'no sentinel, whole or in part');assert.ok(!/\*\*\*\*6789/.test(text),'no masked key');
  for(const value of Object.values(SENTINEL))assert.ok(!text.includes(value.slice(-8)),'not even the end of a secret');
 }
 const scrub=live.makeScrub({MY_TOKEN:'abcdefgh12345678'});
 assert.equal(scrub('x abcdefgh12345678 y rk_test_abcd1234 Bearer zzz shpss_abcdef'),'x [redacted] y [redacted] Bearer [redacted] [redacted]');
});

test('the release gate reads the live checks record, warns, refuses secret-shaped records, and ships a not-passed record',()=>{
 const shipped=gate.readLiveChecks(gate.LIVE_CHECKS_FILE);
 assert.equal(shipped.connectors.shopify.passed,false);assert.equal(shipped.connectors.stripe.passed,false);
 assert.ok(!/\b(?:sk|rk|pk)_(?:test|live)_|whsec_|shpat_/.test(JSON.stringify(shipped)),'the shipped record holds no secret');
 const good={connectors:{shopify:{passed:true,date:'2026-12-01',store:SHOP,development_store:true,api_version:'2025-01',run_id:'r1',recorded_by:'staff@detent.invalid'},stripe:{passed:false}}};
 const view=gate.liveCheckView({store_provider:'shopify',payment_mode:'store_checkout'},good);
 assert.deepEqual(view.in_use,['shopify']);assert.equal(view.connectors[0].passed,true);assert.equal(view.warning,'','Shopify passed and is the only connector in use');
 const both=gate.liveCheckView({store_provider:'shopify',payment_mode:'stripe_checkout'},good);
 assert.match(both.warning,/not passed for Stripe, which this customer has chosen/);
 const none=gate.liveCheckView({store_provider:'test',payment_mode:'test_payment'},good);
 assert.match(none.warning,/not passed for Stripe\. This customer has not chosen Shopify or Stripe yet/);
 assert.equal(gate.liveCheckStatus({connectors:{shopify:{...good.connectors.shopify,notes:'token shpat_abc123'}}},'shopify').passed,false);
 assert.equal(gate.liveCheckStatus({connectors:{shopify:{...good.connectors.shopify,recorded_by:''}}},'shopify').passed,false);
 assert.equal(gate.liveCheckStatus({connectors:{shopify:{...good.connectors.shopify,store:'shop.example.com'}}},'shopify').passed,false);
 assert.equal(gate.liveCheckStatus(null,'stripe').problem,'The live checks record could not be read.');
 // A record counts only when it shows what was checked: a run id, a development store or test mode, the API version
 // Engage uses now, and a real date that is not in the future.
 const NOW=Date.parse('2026-12-09T12:00:00Z');
 const shop=(patch:any)=>gate.liveCheckStatus({connectors:{shopify:{...good.connectors.shopify,...patch}}},'shopify',NOW);
 const stripeGood={passed:true,date:'2026-12-01',account:'acct_1LiveCheckTest',mode:'test',api_version:'2024-06-20',run_id:'r2',recorded_by:'staff@detent.invalid'};
 const stripe=(patch:any)=>gate.liveCheckStatus({connectors:{stripe:{...stripeGood,...patch}}},'stripe',NOW);
 assert.equal(shop({}).passed,true);assert.equal(stripe({}).passed,true);assert.equal(shop({date:'2026-12-09'}).passed,true,'today is allowed');
 for(const [name,status,problem] of [
  ['empty run_id',shop({run_id:''}),/run id/],['blank run_id',stripe({run_id:'  '}),/run id/],
  ['not a development store',shop({development_store:false}),/development store/],['development_store missing',shop({development_store:undefined}),/development store/],
  ['live mode',stripe({mode:'live'}),/test mode/],['mode missing',stripe({mode:undefined}),/test mode/],
  ['old Shopify API version',shop({api_version:'2024-10'}),/2024-10.*2025-01/],['old Stripe API version',stripe({api_version:'2023-10-16'}),/2024-06-20/],
  ['API version missing',stripe({api_version:undefined}),/\(none\)/],
  ['future date',shop({date:'2026-12-10'}),/valid date/],['not a calendar date',stripe({date:'2026-02-30'}),/valid date/],
  ['month 13',shop({date:'2026-13-01'}),/valid date/],['not ISO',stripe({date:'09/12/2026'}),/valid date/],
 ] as const){assert.equal(status.passed,false,name);assert.match(status.problem,problem,name);}
});

test('the staff commerce switch shows the live checks and records them in the staff audit when switched on',async()=>{
 const file=join(dir,'live-checks.json');
 writeFileSync(file,JSON.stringify({connectors:{shopify:{passed:true,date:'2026-12-01',store:SHOP,development_store:true,api_version:'2025-01',run_id:'r1',recorded_by:'staff@detent.invalid'},stripe:{passed:false}}}));
 Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),
  TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CUSTOMER_CARE:'off',ENGAGE_CAPABILITIES:'commerce_v1',COMMERCE_LIVE_CHECKS_FILE:file});
 const {createApp}=await import('../../server/app.ts');
 const store=await import('../../server/runtime/store.ts');
 const auth=await import('../../server/runtime/auth.ts');
 const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
  const base='http://127.0.0.1:'+(server.address() as any).port,password='live-'+randomBytes(12).toString('hex');
  await store.entity('AuthAccount').create({email:'owner@detent.invalid',password_hash:await auth.passwordHash(password),role:'admin',staff_role:'owner',verified:true,session_version:auth.secret()});
  const token=(await (await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'owner@detent.invalid',password})})).json()).access_token;
  const call=async(body:any)=>{const response=await fetch(base+'/api/functions/manageStaffControls',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});return {status:response.status,data:await response.json()};};
  const ws=await store.entity('Workspace').create({business_name:'Live Check Shop',owner_email:'shop@live.invalid',status:'active',customer_state:'active'});
  await store.entity('CommerceSettings').create({workspace_id:ws.id,store_provider:'shopify',payment_mode:'stripe_checkout',purchases_enabled:false});
  const got=await call({action:'get',workspaceId:ws.id});
  assert.equal(got.status,200);assert.deepEqual(got.data.commerceLiveChecks.connectors.map((c:any)=>[c.connector,c.passed,c.in_use]),[['shopify',true,true],['stripe',false,true]]);
  const saved=await call({action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','commerce_v1']}});
  assert.equal(saved.status,200,'the switch is not blocked');assert.match(saved.data.warning,/not passed for Stripe/);
  assert.ok((await store.entity('Workspace').get(ws.id)).capabilities.includes('commerce_v1'));
  const audit=(await store.entity('StaffAuditEvent').filter({workspace_id:ws.id})).find((e:any)=>e.action==='customer.commerce_live_checks');
  assert.ok(audit,'recorded in the staff audit');
  const after=JSON.parse(audit.detail).after;
  assert.deepEqual(after.connectors.map((c:any)=>[c.connector,c.passed,c.date]),[['Shopify',true,'2026-12-01'],['Stripe',false,'']]);assert.match(after.warning,/Stripe/);
  const again=await call({action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','commerce_v1']}});
  assert.equal(again.data.warning,'','no warning when nothing was switched on');
  const panel=readFileSync(new URL('../../src/components/admin/StaffControlsPanel.jsx',import.meta.url),'utf8');
  assert.match(panel,/feature\.key==='commerce_v1'&&<LiveChecks checks=\{data\.commerceLiveChecks\}\/>/);
  // What staff see under the switch, rendered from the response.
  const {mount,words}=await import('../helpers/ui-mount.mjs');
  const shown=words(mount('src/components/admin/StaffControlsPanel.jsx','LiveChecks',{base44:{},Button:'Button'}).render({checks:got.data.commerceLiveChecks}));
  assert.match(shown,/Shopify \(chosen by this customer\): live checks passed on 2026-12-01 \(engage-dev\.myshopify\.com\), recorded by staff@detent\.invalid\./);
  assert.match(shown,/Stripe \(chosen by this customer\): live checks not passed\./);assert.match(shown,/Live checks have not passed for Stripe/);
  assert.match(words(mount('src/components/admin/StaffControlsPanel.jsx','LiveChecks',{base44:{},Button:'Button'}).render({checks:null})),/could not be read/);
 }finally{await new Promise(r=>server.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});}
});
