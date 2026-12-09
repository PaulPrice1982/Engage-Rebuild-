// Commerce live checks: runs the numbered checks in docs/COMMERCE.md ("Not verified against live services") against a
// real Shopify development store and a real Stripe test-mode account, using Engage's own connector code.
//
//   node --import tsx scripts/commerce-live-check.mjs [--shopify] [--stripe] [--json out.json]
//        [--allow-production-store] [--run-id <id>]
//
// With neither --shopify nor --stripe, both run. Each check reports PASS, FAIL, SKIP or MANUAL with its reason. The
// exit code is non-zero when an automated check fails, a safety refusal stops a run, or cleanup could not finish.
//
// Keys. Where this runs with the environment's network secrets, a proxy adds the real key to requests for
// <shop>.myshopify.com and api.stripe.com, so the script sends a placeholder in the documented header
// (X-Shopify-Access-Token: shpat_placeholder, Authorization: Bearer sk_test_placeholder). Elsewhere it reads them from
// the environment:
//   SHOPIFY_STORE_DOMAIN        required for the Shopify checks, for example engage-dev.myshopify.com
//   SHOPIFY_ADMIN_TOKEN         optional, the custom app's Admin API access token
//   SHOPIFY_WEBHOOK_SECRET      optional, the key Shopify signs webhooks with (SHOPIFY_API_SECRET is also read)
//   STRIPE_SECRET_KEY           optional, a test-mode restricted key (rk_test_) or secret key (sk_test_)
//   STRIPE_WEBHOOK_SECRET       optional, the Engage webhook endpoint's signing secret (whsec_)
// Optional settings: SHOPIFY_TEST_PRODUCT_QUERY (search term), SHOPIFY_TEST_VARIANT_ID (variant to order),
// SHOPIFY_NO_SHIP_COUNTRY (default AQ), ENGAGE_SHOPIFY_WEBHOOK_URL and ENGAGE_STRIPE_WEBHOOK_URL (the Engage webhook
// address, checked as a prefix of the registered one), ENGAGE_PUBLIC_ORIGIN (return address for the manual session).
//
// Safety. No key, secret or signing secret is printed, logged or written, not even in part: every line and the JSON
// file pass through a scrubber that removes the configured values and anything shaped like a provider key.
// Stripe checks run only once the key, or the account Stripe reports, is in test mode, and every Stripe object that
// comes back is watched for livemode:true. Shopify write checks run only on a development store
// (shop.plan.partnerDevelopment); --allow-production-store permits the read-only checks on any other store.
// Every Shopify object the checks create is tagged engage-live-check-<run id> and is removed at the end (drafts
// deleted, test orders cancelled and archived), whether the checks passed or failed.
import {writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {shopifyConnector,validShopDomain,SHOPIFY_API_VERSION} from '../server/shared/commerce/connectors/shopify.ts';
import {stripeConnector,validStripeSecret,formEncode,STRIPE_API_VERSION} from '../server/shared/commerce/connectors/stripe.ts';
import {paymentAttemptExpiry} from '../server/shared/commerce/orders.ts';
import {DEFAULT_SETTINGS} from '../server/shared/commerce/settings.ts';
import {signShopify,verifyShopify,signStripeStyle,verifyStripeStyle} from '../server/shared/commerce/webhooks.ts';

export const SHOPIFY_PLACEHOLDER='shpat_placeholder';
export const STRIPE_PLACEHOLDER='sk_test_placeholder';
// docs/COMMERCE.md, "Needs a Shopify development store" 1. write_orders is for the live check's own cleanup only.
export const SHOPIFY_SCOPES=['read_products','read_inventory','write_draft_orders','read_orders'];
export const SHOPIFY_CLEANUP_SCOPE='write_orders';
export const SHOPIFY_TOPICS=[['orders/paid','ORDERS_PAID'],['orders/cancelled','ORDERS_CANCELLED']];
// The six events in the "Connect your Stripe account" help article, taken from the connector itself.
export const STRIPE_EVENTS=stripeConnector({secretKey:STRIPE_PLACEHOLDER}).manifest.webhooks;
export const STRIPE_3DS_CARD='4000 0027 6000 3184';

export const SHOPIFY_CHECKS=[
 ['shopify-1','App scopes present'],
 ['shopify-2','Product search returns variants with inventory fields'],
 ['shopify-3','draftOrderCalculate: rates for a UK address, none where the store does not ship'],
 ['shopify-4','draftOrderCreate holds stock; a retry finds the same draft by tag'],
 ['shopify-5','draftOrderComplete(paymentPending:false) gives an order number'],
 ['shopify-6','invoiceUrl is present'],
 ['shopify-7a','Webhook HMAC verification with the webhook secret'],
 ['shopify-7b','Webhook topics orders/paid and orders/cancelled registered'],
 ['shopify-8','draftOrderDelete releases the hold'],
 ['shopify-9','Reconciliation order query finds the test order'],
];
export const STRIPE_CHECKS=[
 ['stripe-1','Key accepted'],
 ['stripe-2','Checkout Session: idempotent, reference, metadata, expiry, delivery line, total'],
 ['stripe-3a','Webhook endpoint registered for the six events'],
 ['stripe-3b','Stripe-Signature verification with the signing secret'],
 ['stripe-4','3D Secure on hosted Checkout'],
 ['stripe-5','Apple Pay and Google Pay'],
 ['stripe-6','Expire a session'],
 ['stripe-7','Reconciliation listing finds the session'],
];

export class Refusal extends Error{}
// A stop request (Ctrl+C) ends the run at the next step; like a refusal it is not caught by a single check.
export class Stop extends Error{}
const fatal=(error)=>error instanceof Refusal||error instanceof Stop;
const iso=(ms)=>new Date(ms).toISOString();
const detail=(error)=>String(error?.message||error||'failed')+(error?.detail?' ('+error.detail+')':'')
 +(error?.cause?' ('+String(error.cause?.cause?.message||error.cause?.message||error.cause)+'; check the host is reachable and, where the network secrets supply the key, allowed)':'');

// Everything shown or written goes through this. It removes each configured secret value and anything shaped like a
// Shopify or Stripe key or a bearer token, including masked forms such as sk_test_****1234.
export function makeScrub(env={}){
 const values=new Set();
 for(const [name,value] of Object.entries(env))if(/TOKEN|SECRET|KEY|PASSWORD/i.test(name)&&typeof value==='string'&&value.length>=8)values.add(value);
 const sorted=[...values].sort((a,b)=>b.length-a.length);
 return (text)=>{
  let out=String(text??'');
  for(const value of sorted)out=out.split(value).join('[redacted]');
  return out.replace(/\b(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9*]{4,}|\bwhsec_[A-Za-z0-9+\/=*]{4,}|\bshp(?:at|ss|ca|pa)_[A-Za-z0-9*]{4,}/g,'[redacted]').replace(/\bBearer\s+(?!\[redacted\])\S+/gi,'Bearer [redacted]');
 };
}

// Wraps fetch so the checks can read the raw responses the connectors received (inventory fields, livemode, list
// contents) without changing the connector code. Bodies are kept in memory only and never printed.
export function observe(doFetch,sink,onJson){
 return async(url,init)=>{
  const response=await doFetch(url,init);
  try{const json=await response.clone().json();sink.push({url:String(url),request:init?.body?String(init.body):'',status:response.status,json});onJson?.(json);}catch{sink.push({url:String(url),request:'',status:response.status,json:null});}
  return response;
 };
}

function checkList(defs){
 const rows=new Map(defs.map(([id,title])=>[id,{id,title,status:'SKIP',reason:'Not run.'}]));
 return {
  set(id,status,reason,extra={}){Object.assign(rows.get(id),{status,reason,...extra});},
  pending(id){return rows.get(id).reason==='Not run.';},
  skipRest(reason){for(const row of rows.values())if(row.reason==='Not run.')Object.assign(row,{status:'SKIP',reason});},
  list(){return [...rows.values()];},
 };
}

// ---------------------------------------------------------------------------------------------------------------
// Shopify
// ---------------------------------------------------------------------------------------------------------------
function shopifyGqlFor(shop,token,doFetch){
 return async(query,variables={})=>{
  const response=await doFetch('https://'+shop+'/admin/api/'+SHOPIFY_API_VERSION+'/graphql.json',{method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':token},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(15000)});
  if(response.status===401||response.status===403)throw new Error('Shopify refused the access token ('+response.status+'). Check the token and the app scopes.');
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.errors)throw new Error('Shopify error '+response.status+': '+(Array.isArray(data.errors)?data.errors.map(e=>String(e?.message||'')).join('; '):String(data.errors||'')).slice(0,300));
  return data.data;
 };
}
const userErrorText=(result)=>(result?.userErrors||[]).concat(result?.orderCancelUserErrors||[]).map(e=>e.message).join('; ');
const INVENTORY_QUERY='query($id:ID!){ productVariant(id:$id){ id inventoryItem{ tracked inventoryLevels(first:20){ nodes{ quantities(names:["available","reserved","on_hand"]){ name quantity } } } } } }';
async function inventory(gql,variantId){
 const data=await gql(INVENTORY_QUERY,{id:variantId});
 const totals={available:0,reserved:0,on_hand:0,tracked:data.productVariant?.inventoryItem?.tracked===true};
 for(const level of data.productVariant?.inventoryItem?.inventoryLevels?.nodes||[])for(const q of level.quantities||[])if(q.name in totals)totals[q.name]+=Number(q.quantity)||0;
 return totals;
}
const describeStock=(s)=>'available '+s.available+', reserved '+s.reserved;

export async function runShopifyChecks(ctx){
 const {env,options}=ctx;
 const R=checkList(SHOPIFY_CHECKS);
 const shop=String(env.SHOPIFY_STORE_DOMAIN||'').trim().toLowerCase();
 const target={shop:shop||null,development_store:null,plan:null,api_version:SHOPIFY_API_VERSION,token_source:env.SHOPIFY_ADMIN_TOKEN?'environment variable':'network secret (placeholder sent)'};
 const cleanup=[],refusals=[],stopped=[],followUp=[];
 if(!shop){R.skipRest('SHOPIFY_STORE_DOMAIN is not set.');return {results:R.list(),target,cleanup,refusals};}
 if(!validShopDomain(shop)){R.set('shopify-1','FAIL','SHOPIFY_STORE_DOMAIN must be the shop\'s .myshopify.com address.');R.skipRest('The shop address is not valid.');return {results:R.list(),target,cleanup,refusals};}
 const token=env.SHOPIFY_ADMIN_TOKEN||SHOPIFY_PLACEHOLDER;
 const seen=[];const doFetch=observe(ctx.fetch,seen);
 const gql=shopifyGqlFor(shop,token,doFetch);
 const connector=shopifyConnector({shop,token,fetch:doFetch,now:ctx.now});
 const runTag='engage-live-check-'+ctx.runId,engageId='live-check-'+ctx.runId,paidId=engageId+'-paid';
 const drafts=new Set(),orders=new Set();
 const started=ctx.now();
 const uk={name:'Engage Live Check',email:env.SHOPIFY_TEST_EMAIL||'live-check@example.com',address1:'1 High Street',city:'York',postcode:'YO1 7HH',country:'GB'};
 const noShip={...uk,address1:'1 Main Road',city:'Test',postcode:'0000',country:String(env.SHOPIFY_NO_SHIP_COUNTRY||'AQ').toUpperCase()};
 let writes=false,scopes=new Set();
 const tagObject=async(id)=>{const data=await gql('mutation($id:ID!,$tags:[String!]!){ tagsAdd(id:$id, tags:$tags){ node{ id } userErrors{ field message } } }',{id,tags:[runTag]});const errors=userErrorText(data.tagsAdd);if(errors)throw new Error('Could not tag '+id+': '+errors);};
 try{
  // Preflight: who is this shop, is it a development store, which scopes does the token carry.
  let info;
  try{info=await gql('{ shop { name myshopifyDomain currencyCode plan { displayName partnerDevelopment shopifyPlus } } currentAppInstallation { accessScopes { handle } } }');}
  catch(error){R.set('shopify-1','FAIL','The shop could not be read: '+detail(error));R.skipRest('The shop could not be read.');return {results:R.list(),target,cleanup,refusals};}
  const development=info?.shop?.plan?.partnerDevelopment===true;
  target.development_store=development;target.plan=String(info?.shop?.plan?.displayName||'');
  if(!development&&!options.allowProductionStore){
   const message='Refused: '+shop+' is not a development store (shop.plan.partnerDevelopment is not true). The Shopify checks create and cancel orders, so they run only on a development store. Use --allow-production-store to run the read-only checks on this store.';
   refusals.push(message);R.skipRest(message);return {results:R.list(),target,cleanup,refusals};
  }
  writes=development;
  scopes=new Set((info?.currentAppInstallation?.accessScopes||[]).map(s=>String(s.handle)));
  const hasScope=(s)=>scopes.has(s)||(s.startsWith('read_')&&scopes.has('write_'+s.slice(5)));
  const missing=SHOPIFY_SCOPES.filter(s=>!hasScope(s));
  if(missing.length)R.set('shopify-1','FAIL','Missing scopes: '+missing.join(', ')+'. Granted: '+([...scopes].sort().join(', ')||'none')+'.');
  else R.set('shopify-1','PASS','Granted: '+SHOPIFY_SCOPES.join(', ')+(scopes.has(SHOPIFY_CLEANUP_SCOPE)?', plus write_orders for the live check\'s cleanup.':'. write_orders is not granted, so the checks that complete an order are skipped.'));
  if(!writes)for(const id of ['shopify-4','shopify-5','shopify-6','shopify-8','shopify-9'])R.set(id,'SKIP','Write checks are refused on a store that is not a development store.');

  // 2. Product search through the connector, and the raw variant fields it relied on.
  let variant=null;
  try{
   const products=await ctx.guard(connector.searchProducts(String(env.SHOPIFY_TEST_PRODUCT_QUERY||''),10));
   const raw=[...seen].reverse().find(e=>/products\(first/.test(e.request))?.json?.data?.products?.nodes||[];
   const variants=raw.flatMap(p=>p.variants?.nodes||[]);
   const withFields=variants.filter(v=>'inventoryQuantity' in v&&'inventoryPolicy' in v);
   const all=products.flatMap(p=>p.variants);
   variant=(env.SHOPIFY_TEST_VARIANT_ID?all.find(v=>v.variant_id===env.SHOPIFY_TEST_VARIANT_ID||v.variant_id.endsWith('/'+env.SHOPIFY_TEST_VARIANT_ID)):null)
    ||all.find(v=>v.purchasable&&typeof v.available==='number'&&v.available>=1)||null;
   if(!products.length)R.set('shopify-2','FAIL','The search returned no active products. Add an active product with stock, or set SHOPIFY_TEST_PRODUCT_QUERY.');
   else if(!variants.length||withFields.length!==variants.length)R.set('shopify-2','FAIL','Variants came back without inventoryQuantity and inventoryPolicy ('+withFields.length+' of '+variants.length+' had both).');
   else R.set('shopify-2','PASS',products.length+' product(s), '+variants.length+' variant(s), each with inventoryQuantity and inventoryPolicy.'+(variant?' Test variant: '+variant.title+(variant.variant_title?' ('+variant.variant_title+')':'')+', '+variant.available+' in stock.':''));
  }catch(error){if(fatal(error))throw error;R.set('shopify-2','FAIL','Product search failed: '+detail(error));}
  if(!variant){R.skipRest('No purchasable variant with tracked stock was found. Add an active product that tracks stock and has some in stock, or set SHOPIFY_TEST_VARIANT_ID.');}
  const line=variant&&{variant_id:variant.variant_id,product_id:variant.product_id,sku:variant.sku,title:variant.title,variant_title:variant.variant_title,quantity:1,unit_price_minor:variant.price_minor};

  // 3. Delivery rates for a UK address, and none for an address the store does not ship to.
  let totals=null;
  if(line&&R.pending('shopify-3')){
   try{
    totals=await ctx.guard(connector.quote([line],uk));
    const raw=[...seen].reverse().find(e=>/draftOrderCalculate/.test(e.request))?.json?.data?.draftOrderCalculate?.calculatedDraftOrder;
    const rates=raw?.availableShippingRates||[];
    let refused=null;
    try{await connector.quote([line],noShip);}catch(error){refused=error;}
    if(!rates.length)R.set('shopify-3','FAIL','No shipping rates for a UK address (YO1 7HH). Add a shipping zone for the United Kingdom.');
    else if(refused?.code!=='delivery_unavailable')R.set('shopify-3','FAIL','An address in '+noShip.country+' was not refused as "does not deliver" ('+(refused?detail(refused):'rates were returned')+'). Set SHOPIFY_NO_SHIP_COUNTRY to a country outside every shipping zone.');
    else R.set('shopify-3','PASS',rates.length+' rate(s) for YO1 7HH (first: '+totals.delivery_label+', '+(totals.delivery_minor/100).toFixed(2)+' '+totals.currency+'); none for '+noShip.country+'.');
   }catch(error){if(fatal(error))throw error;R.set('shopify-3','FAIL','draftOrderCalculate failed: '+detail(error));}
  }
  const quoted=totals||{subtotal_minor:line?.unit_price_minor||0,delivery_minor:0,tax_minor:0,tax_included:true,total_minor:line?.unit_price_minor||0,currency:'GBP',delivery_label:'Delivery'};

  // 4 and 6. A draft order with a hold; the same call again must find it by tag instead of creating a second one.
  let draftA=null;
  if(line&&writes&&R.pending('shopify-4')){
   try{
    const before=await inventory(gql,line.variant_id);
    const input={key:'engage:'+engageId+':pending',engageOrderId:engageId,lines:[line],customer:uk,reserveUntil:iso(ctx.now()+20*60000),totals:quoted};
    draftA=await ctx.guard(connector.createPendingOrder(input));drafts.add(draftA.store_order_id);
    await tagObject(draftA.store_order_id);
    let after=before;
    for(let i=0;i<5;i++){after=await inventory(gql,line.variant_id);if(after.available<before.available||after.reserved>before.reserved)break;await ctx.sleep(2000);}
    const held=after.available<before.available||after.reserved>before.reserved;
    const retry=await ctx.guard(connector.createPendingOrder(input));drafts.add(retry.store_order_id);
    const found=(await gql('query($q:String!){ draftOrders(first:10, query:$q){ nodes{ id } } }',{q:'tag:engage-order-'+engageId})).draftOrders.nodes.map(n=>n.id);
    for(const id of found)drafts.add(id);
    const problems=[];
    if(!before.tracked)problems.push('the variant does not track inventory');
    if(!draftA.reservation_expires_at)problems.push('the draft has no reserveInventoryUntil');
    if(!held)problems.push('stock did not change ('+describeStock(before)+' before, '+describeStock(after)+' after)');
    if(retry.store_order_id!==draftA.store_order_id)problems.push('the retry created a second draft ('+retry.store_order_number+'), so the tag search did not find '+draftA.store_order_number);
    if(found.length!==1)problems.push('the tag search found '+found.length+' drafts');
    R.set('shopify-4',problems.length?'FAIL':'PASS',problems.length?'Draft '+draftA.store_order_number+': '+problems.join('; ')+'.':'Draft '+draftA.store_order_number+' holds stock until '+draftA.reservation_expires_at+' ('+describeStock(before)+' before, '+describeStock(after)+' after); the retry returned the same draft.');
    R.set('shopify-6',/^https:\/\//.test(String(draftA.checkout_url||''))?'PASS':'FAIL',draftA.checkout_url?'invoiceUrl is present on '+new URL(draftA.checkout_url).hostname+'. Opening it as a shopper is a manual step.':'The draft has no invoiceUrl.');
   }catch(error){if(fatal(error))throw error;R.set('shopify-4','FAIL','Draft order check failed: '+detail(error));R.set('shopify-6','SKIP','No draft order was created.');}
  }

  // 8. Deleting the draft releases the hold.
  if(draftA&&R.pending('shopify-8')){
   try{
    const before=await inventory(gql,line.variant_id);
    await ctx.guard(connector.cancelPendingOrder({key:'engage:'+engageId+':cancel-store',storeOrderId:draftA.store_order_id}));
    const gone=!(await gql('query($id:ID!){ draftOrder(id:$id){ id } }',{id:draftA.store_order_id})).draftOrder;
    if(gone)drafts.delete(draftA.store_order_id);
    let after=before;
    for(let i=0;i<5;i++){after=await inventory(gql,line.variant_id);if(after.available>before.available||after.reserved<before.reserved)break;await ctx.sleep(2000);}
    const released=after.available>before.available||after.reserved<before.reserved;
    R.set('shopify-8',gone&&released?'PASS':'FAIL',gone?(released?'Draft deleted; stock released ('+describeStock(before)+' before, '+describeStock(after)+' after).':'Draft deleted but stock did not change ('+describeStock(before)+' before, '+describeStock(after)+' after).'):'The draft still exists after draftOrderDelete.');
   }catch(error){if(fatal(error))throw error;R.set('shopify-8','FAIL','draftOrderDelete failed: '+detail(error));}
  }

  // 5. Completing a draft as paid gives a real order number. Needs write_orders so the order can be cleaned up.
  let order=null;
  if(line&&writes&&R.pending('shopify-5')){
   if(!scopes.has(SHOPIFY_CLEANUP_SCOPE)){R.set('shopify-5','SKIP','The live-check app needs the write_orders scope so the test order can be cancelled and archived afterwards.');R.set('shopify-9','SKIP','No test order (shopify-5 was skipped).');}
   else try{
    const draft=await ctx.guard(connector.createPendingOrder({key:'engage:'+paidId+':pending',engageOrderId:paidId,lines:[line],customer:uk,reserveUntil:iso(ctx.now()+20*60000),totals:quoted}));
    drafts.add(draft.store_order_id);await tagObject(draft.store_order_id);
    order=await ctx.guard(connector.markPaid({key:'engage:'+paidId+':markpaid',storeOrderId:draft.store_order_id,transactionId:'live-check',amountMinor:quoted.total_minor,currency:quoted.currency}));
    drafts.delete(draft.store_order_id);orders.add(order.store_order_id);
    await tagObject(order.store_order_id).catch(()=>{});
    const problems=[];
    if(!order.order_number||/^#?D\d/.test(order.order_number))problems.push('no real order number ('+(order.order_number||'none')+')');
    if(!order.paid)problems.push('financial status is '+(order.financial_status||'unknown'));
    if(order.engage_order_id!==paidId)problems.push('the engage_order_id attribute did not carry over to the order');
    R.set('shopify-5',problems.length?'FAIL':'PASS',problems.length?'Order '+order.order_number+': '+problems.join('; ')+'.':'Order '+order.order_number+', '+order.financial_status+', engage_order_id carried over. The confirmation email is a manual check.');
   }catch(error){if(fatal(error))throw error;R.set('shopify-5','FAIL','draftOrderComplete failed: '+detail(error));}
  }

  // 9. The reconciliation query (tag:engage created_at:>=...) finds the test order. Shopify's search can lag.
  if(order&&R.pending('shopify-9')){
   try{
    let hit=null;
    for(let i=0;i<6&&!hit;i++){if(i)await ctx.sleep(5000);hit=(await ctx.guard(connector.listOrders(iso(started-10*60000)))).find(o=>o.store_order_id===order.store_order_id)||null;}
    R.set('shopify-9',hit?'PASS':'FAIL',hit?'listOrders found '+hit.order_number+' with engage_order_id '+hit.engage_order_id+'.':'listOrders did not return '+order.order_number+' within 25 seconds. Check that draft order tags carry over to the order.');
   }catch(error){if(fatal(error))throw error;R.set('shopify-9','FAIL','listOrders failed: '+detail(error));}
  }

  // 7a. HMAC: Engage's own verifier, with the secret the retailer would enter, on a sample signed here.
  const webhookSecret=env.SHOPIFY_WEBHOOK_SECRET||env.SHOPIFY_API_SECRET||'';
  if(webhookSecret){
   const body=JSON.stringify({id:1,name:'#LIVE-CHECK',total_price:'1.00',currency:'GBP',note_attributes:[{name:'engage_order_id',value:engageId}]});
   const hmac=signShopify(webhookSecret,body);
   const ok=verifyShopify(webhookSecret,body,hmac),tampered=verifyShopify(webhookSecret,body+' ',hmac),wrong=verifyShopify(webhookSecret+'x',body,hmac);
   R.set('shopify-7a',ok&&!tampered&&!wrong?'PASS':'FAIL',ok&&!tampered&&!wrong?'A sample signed with the webhook secret verifies; an altered body and a wrong secret are refused. Send a real test notification from Shopify to confirm end to end.':'Verification did not behave as expected.');
  }else R.set('shopify-7a','SKIP','SHOPIFY_WEBHOOK_SECRET (or SHOPIFY_API_SECRET) is not set.');

  // 7b. Topics registered by the app. Webhooks added under Settings > Notifications are not visible to the app.
  try{
   const nodes=(await gql('query($topics:[WebhookSubscriptionTopic!]){ webhookSubscriptions(first:50, topics:$topics){ nodes{ id topic endpoint{ __typename ... on WebhookHttpEndpoint{ callbackUrl } } } } }',{topics:SHOPIFY_TOPICS.map(t=>t[1])})).webhookSubscriptions.nodes;
   const prefix=String(env.ENGAGE_SHOPIFY_WEBHOOK_URL||'');
   const missing=SHOPIFY_TOPICS.filter(([,enumName])=>!nodes.some(n=>n.topic===enumName&&(!prefix||String(n.endpoint?.callbackUrl||'').startsWith(prefix)))).map(t=>t[0]);
   R.set('shopify-7b',missing.length?'FAIL':'PASS',missing.length?'Missing: '+missing.join(', ')+(prefix?' (to '+prefix+')':'')+'. Webhooks added in Shopify admin under Settings > Notifications are not visible to the app; register them through the app, or check them by hand.':'orders/paid and orders/cancelled are registered'+(prefix?' to '+prefix:'')+'.');
  }catch(error){if(fatal(error))throw error;R.set('shopify-7b','FAIL','webhookSubscriptions could not be read: '+detail(error));}
  R.skipRest('Not run: a step it depends on did not complete.');
  if(writes)followUp.push(
   'Set SHOPIFY_TEST_EMAIL to an inbox you can read before the run; check that Shopify sent it the order confirmation for '+(order?.order_number||'the test order')+'.',
   'Store checkout handover (invoiceUrl): on Dev, with the payment mode "Hand over to the store\'s own checkout", buy one item in Try assistant, follow the checkout link and check Shopify\'s checkout shows the same basket.',
   'Pay there with Shopify\'s test gateway (Bogus Gateway, card number 1) and check the chat shows the store\'s order number: this proves the orders/paid webhook arrives, verifies, and carries engage_order_id in note_attributes.',
   'Cancel that order in Shopify admin before it is fulfilled and check Engage shows it as cancelled in store (orders/cancelled).');
 }catch(error){
  if(error instanceof Refusal){refusals.push(error.message);R.skipRest(error.message);}
  else{stopped.push('Stopped: '+detail(error));R.skipRest('Stopped: '+detail(error));}
 }finally{
  if(writes)await cleanupShopify({gql,runTag,engageId,paidId,drafts,orders,cleanup,sleep:ctx.sleep});
 }
 return {results:R.list(),target,cleanup,refusals,stopped,followUp};
}

// Deletes every open draft and cancels and archives every order the run created, found both from what the run
// recorded and by searching for the run's tags (in case a call created something and then failed).
export async function cleanupShopify({gql,runTag,engageId,paidId,drafts,orders,cleanup,sleep}){
 const note=(object,id,action,ok,why='')=>cleanup.push({provider:'shopify',object,id,action,ok,detail:why});
 for(const q of ['tag:'+runTag,'tag:engage-order-'+engageId,'tag:engage-order-'+paidId]){
  try{for(const n of (await gql('query($q:String!){ draftOrders(first:50, query:$q){ nodes{ id status } } }',{q})).draftOrders.nodes)if(n.status!=='COMPLETED')drafts.add(n.id);}catch{}
 }
 try{for(const n of (await gql('query($q:String!){ orders(first:50, query:$q){ nodes{ id } } }',{q:'tag:'+runTag})).orders.nodes)orders.add(n.id);}catch{}
 for(const id of drafts){
  try{const data=await gql('mutation($input:DraftOrderDeleteInput!){ draftOrderDelete(input:$input){ deletedId userErrors{ field message } } }',{input:{id}});const errors=userErrorText(data.draftOrderDelete);
   if(errors&&!/not exist|not found/i.test(errors))note('draft order',id,'delete',false,errors);else note('draft order',id,'delete',true);}
  catch(error){note('draft order',id,'delete',false,detail(error));}
 }
 for(const id of orders){
  try{
   const current=(await gql('query($id:ID!){ order(id:$id){ id cancelledAt closed } }',{id})).order;
   if(!current){note('order',id,'cancel and archive',true,'already gone');continue;}
   if(!current.cancelledAt){
    const data=await gql('mutation($id:ID!){ orderCancel(orderId:$id, reason:OTHER, refund:false, restock:true, notifyCustomer:false, staffNote:"Detent Engage live check cleanup"){ job{ id } orderCancelUserErrors{ field message code } userErrors{ field message } } }',{id});
    const errors=userErrorText(data.orderCancel);if(errors)throw new Error(errors);
    for(let i=0;i<6;i++){if((await gql('query($id:ID!){ order(id:$id){ cancelledAt } }',{id})).order?.cancelledAt)break;await sleep(2000);}
   }
   if(!current.closed){const data=await gql('mutation($input:OrderCloseInput!){ orderClose(input:$input){ order{ id closed } userErrors{ field message } } }',{input:{id}});const errors=userErrorText(data.orderClose);if(errors)throw new Error(errors);}
   note('order',id,'cancel and archive',true);
  }catch(error){note('order',id,'cancel and archive',false,detail(error));}
 }
}

// ---------------------------------------------------------------------------------------------------------------
// Stripe
// ---------------------------------------------------------------------------------------------------------------
const hasLiveMode=(json)=>!!json&&(json.livemode===true||(Array.isArray(json.data)&&json.data.some(item=>item?.livemode===true))||json?.data?.object?.livemode===true);

export async function runStripeChecks(ctx){
 const {env}=ctx;
 const R=checkList(STRIPE_CHECKS);
 const key=String(env.STRIPE_SECRET_KEY||'');
 const target={mode:null,account:null,api_version:STRIPE_API_VERSION,key_source:key?'environment variable':'network secret (placeholder sent)'};
 const cleanup=[],refusals=[],manual=[],stopped=[];
 const refuse=(message)=>{refusals.push(message);R.skipRest(message);return {results:R.list(),target,cleanup,refusals,manual};};
 if(key&&/_live_/.test(key))return refuse('Refused: STRIPE_SECRET_KEY is a live-mode key. The Stripe checks run only with a test-mode key.');
 if(key&&!validStripeSecret(key)){R.set('stripe-1','FAIL','STRIPE_SECRET_KEY is not a Stripe secret or restricted key.');R.skipRest('No usable key.');return {results:R.list(),target,cleanup,refusals,manual};}
 const secretKey=key||STRIPE_PLACEHOLDER;
 const seen=[],live={seen:false};
 const doFetch=observe(ctx.fetch,seen,(json)=>{if(hasLiveMode(json))live.seen=true;});
 const raw=async(method,path,body,idempotencyKey)=>{
  const headers={Authorization:'Bearer '+secretKey,'Stripe-Version':STRIPE_API_VERSION};
  if(body)headers['Content-Type']='application/x-www-form-urlencoded';
  if(idempotencyKey)headers['Idempotency-Key']=idempotencyKey;
  const response=await doFetch('https://api.stripe.com/v1/'+path,{method,headers,body:body?formEncode(body).join('&'):undefined,signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error('Stripe '+response.status+': '+String(data?.error?.message||'request refused').slice(0,200));error.status=response.status;throw error;}
  return data;
 };
 const connector=stripeConnector({secretKey,fetch:doFetch});
 const liveStop=()=>{if(live.seen)throw new Refusal('Refused: Stripe returned an object with livemode:true, so this key belongs to live mode. Nothing further was run.');};
 const engageId='live-check-'+ctx.runId;
 const sessions=[];
 try{
  // 1. Key accepted (the same read Engage's Check and connect Stripe makes).
  try{await raw('GET','checkout/sessions?limit=1');R.set('stripe-1','PASS','GET /v1/checkout/sessions accepted the key.');}
  catch(error){R.set('stripe-1','FAIL',error.status===401||error.status===403?'Stripe refused the key ('+error.status+'). Check that the key, or the network secret for api.stripe.com, is set and has Checkout Sessions access.':'GET /v1/checkout/sessions failed: '+detail(error));R.skipRest('The key was not accepted.');return {results:R.list(),target,cleanup,refusals,manual};}
  // Test mode. A live key in the environment was refused above, but a _test_ prefix is never taken as proof (the
  // proxy may inject a different key from the one in the environment). Before any POST, GET /v1/balance must answer
  // with livemode:false, whatever the key looks like.
  let balance=null;
  try{balance=await raw('GET','balance');}catch{}
  const mode=live.seen||balance?.livemode===true?'live':balance?.livemode===false?'test':null;
  target.mode=mode;
  if(mode==='live')return refuse('Refused: Stripe reports this key is in live mode (livemode:true). The Stripe checks run only in test mode.');
  if(mode!=='test')return refuse('Refused: test mode could not be confirmed. GET /v1/balance must answer with livemode:false before anything is created, so give the key Balance read access.');
  try{const account=await raw('GET','account');if(account?.id)target.account=account.id;}catch{}

  // 2. A Checkout Session as Engage creates it, then the same call again with the same Idempotency-Key.
  const createdAt=ctx.now();
  const input={key:'engage:'+engageId+':pay:1',engageOrderId:engageId,amountMinor:1495,currency:'GBP',
   lines:[{variant_id:'live-check',product_id:'live-check',sku:'LIVE-CHECK',title:'Engage live check item',variant_title:'',quantity:1,unit_price_minor:1000}],
   successUrl:'https://example.com/api/commerce/return?r=success',cancelUrl:'https://example.com/api/commerce/return?r=cancel',expiresAt:paymentAttemptExpiry({createdMs:createdAt,reservationExpiresAt:iso(createdAt+DEFAULT_SETTINGS.reservation_minutes*60000),timeoutMinutes:DEFAULT_SETTINGS.payment_timeout_minutes,minSeconds:connector.manifest.hostedMinExpirySeconds}),email:'',mode:'hosted'};
  // The product defaults (15 minute hold, 30 minute payment timeout), with the expiry fixed once as orders.ts fixes it
  // for an attempt, so the check sends what a customer's checkout sends. The repeat comes a second later.
  let first=null;
  try{
   first=await connector.createSession(input);sessions.push(first.session_id);liveStop();
   await ctx.sleep(1000);const again=await connector.createSession(input);liveStop();
   const s=await raw('GET','checkout/sessions/'+encodeURIComponent(first.session_id)+'?expand[]=line_items');liveStop();
   const lines=s.line_items?.data||[];
   const problems=[];
   if(again.session_id!==first.session_id)problems.push('the retry returned a different session ('+again.session_id+')');
   if(s.livemode!==false)problems.push('livemode is not false');
   if(s.client_reference_id!==engageId)problems.push('client_reference_id is '+s.client_reference_id);
   if(s.metadata?.engage_order_id!==engageId)problems.push('metadata.engage_order_id is missing');
   if(!(Number(s.expires_at)-Number(s.created)>=1800))problems.push('expires_at is less than 30 minutes after creation');
   if(Number(s.amount_total)!==input.amountMinor)problems.push('amount_total '+s.amount_total+' is not the order total '+input.amountMinor);
   if(!lines.some(l=>Number(l.amount_total)===495&&/delivery/i.test(String(l.description||''))))problems.push('no delivery line of 4.95');
   R.set('stripe-2',problems.length?'FAIL':'PASS',problems.length?problems.join('; ')+'.':'Session '+s.id+': amount_total '+s.amount_total+' equals the order total, delivery line present, expires '+Math.round((s.expires_at-s.created)/60)+' minutes after creation, client_reference_id and metadata set, livemode false; the retry returned the same session.');
  }catch(error){if(fatal(error))throw error;R.set('stripe-2','FAIL','Checkout Session creation failed: '+detail(error));}

  // 3a. The webhook endpoint and its events.
  try{
   const endpoints=(await raw('GET','webhook_endpoints?limit=100')).data||[];liveStop();
   const prefix=String(env.ENGAGE_STRIPE_WEBHOOK_URL||'');
   const candidates=endpoints.filter(e=>e.status!=='disabled'&&(!prefix||String(e.url||'').startsWith(prefix)));
   const best=candidates.map(e=>({e,missing:STRIPE_EVENTS.filter(ev=>!(e.enabled_events||[]).includes(ev)&&!(e.enabled_events||[]).includes('*'))})).sort((a,b)=>a.missing.length-b.missing.length)[0];
   if(!best)R.set('stripe-3a','FAIL','No enabled webhook endpoint'+(prefix?' at '+prefix:'')+'. Add one for: '+STRIPE_EVENTS.join(', ')+'.');
   else R.set('stripe-3a',best.missing.length?'FAIL':'PASS',best.missing.length?'Endpoint '+best.e.url+' is missing: '+best.missing.join(', ')+'.':'Endpoint '+best.e.url+' receives all six events.');
  }catch(error){if(fatal(error))throw error;R.set('stripe-3a','FAIL',error.status===403?'The key cannot read webhook endpoints. Add Webhook Endpoints read to the live-check key.':'Webhook endpoints could not be read: '+detail(error));}
  // 3b. Engage's own verifier with the endpoint's signing secret, on a sample signed here.
  const signingSecret=String(env.STRIPE_WEBHOOK_SECRET||'');
  if(signingSecret){
   const body=JSON.stringify({id:'evt_live_check',object:'event',type:'checkout.session.completed',livemode:false,data:{object:{id:'cs_test_live_check',client_reference_id:engageId}}});
   const t=Math.floor(ctx.now()/1000);
   const ok=verifyStripeStyle(signingSecret,body,signStripeStyle(signingSecret,body,t),ctx.now());
   const tampered=verifyStripeStyle(signingSecret,body+' ',signStripeStyle(signingSecret,body,t),ctx.now());
   const stale=verifyStripeStyle(signingSecret,body,signStripeStyle(signingSecret,body,t-3600),ctx.now());
   R.set('stripe-3b',ok&&!tampered&&!stale?'PASS':'FAIL',ok&&!tampered&&!stale?'A sample signed with the signing secret verifies; an altered body and a stale timestamp are refused. Use Send test webhook in Stripe to confirm end to end.':'Verification did not behave as expected.');
  }else R.set('stripe-3b','SKIP','STRIPE_WEBHOOK_SECRET is not set.');

  // 4. 3D Secure needs a person. A separate session is left open for them; it expires on its own.
  const origin=String(env.ENGAGE_PUBLIC_ORIGIN||'').replace(/\/$/,'');
  let manualUrl='';
  try{
   const s=await connector.createSession({...input,key:'engage:'+engageId+':pay:3ds',engageOrderId:engageId+'-3ds',expiresAt:iso(ctx.now()+60*60000),
    successUrl:(/^https:\/\//.test(origin)?origin:'https://example.com')+'/api/commerce/return?r=success',cancelUrl:(/^https:\/\//.test(origin)?origin:'https://example.com')+'/api/commerce/return?r=cancel'});liveStop();
   manualUrl=s.url||'';sessions.push(s.session_id);
   cleanup.push({provider:'stripe',object:'checkout session',id:s.session_id,action:'left open for the manual 3D Secure step; expires by itself at '+s.expires_at,ok:true,detail:'test mode, no money moves'});
  }catch(error){if(fatal(error))throw error;}
  const steps3ds=[
   manualUrl?'Open this test Checkout page in a browser within the hour: '+manualUrl:'A test Checkout page could not be created; use the Engage steps below.',
   'Pay with Stripe\'s public test card '+STRIPE_3DS_CARD+', any future expiry date, any CVC and any postcode.',
   'Stripe shows a 3D Secure test challenge. Choose Complete. The page should finish and return to the success address.',
   'Then the Engage journey: on Dev with this Stripe test account connected, open Try assistant, buy one item, choose Pay, use the same card and complete the challenge.',
   'Check that the browser returns to /api/commerce/return, the chat refreshes on its own and shows the store\'s confirmed order number.',
   'Repeat in the Stripe Payment Element (payment form inside the chat) if the customer will use it, choosing Fail on the challenge once to see the decline message.'];
  R.set('stripe-4','MANUAL','3D Secure cannot be completed without a person.',{steps:steps3ds});manual.push({id:'stripe-4',steps:steps3ds});
  // 5. Wallets need a real device and browser.
  const stepsWallets=[
   'In the Stripe Dashboard, in test mode, open Settings > Payment methods and switch on Apple Pay and Google Pay.',
   'For the Payment Element, add the address the chat widget runs on under Settings > Payment method domains and complete the domain check.',
   'Apple Pay: open a test Checkout page'+(manualUrl?' (the one above)':'')+' in Safari on an iPhone or Mac with a card in Wallet. The Apple Pay button should appear. In test mode no money moves.',
   'Google Pay: open the same page in Chrome signed in to a Google account with a saved card. The Google Pay button should appear.',
   'Repeat both in the Payment Element in Try assistant if the customer will use it.'];
  R.set('stripe-5','MANUAL','Apple Pay and Google Pay need a real device and browser.',{steps:stepsWallets});manual.push({id:'stripe-5',steps:stepsWallets});

  // 6. Expire the first session through the connector and read its status back.
  if(first){
   try{await connector.expire(first.session_id);liveStop();const status=await connector.getStatus(first.session_id);liveStop();
    R.set('stripe-6',status.status==='expired'?'PASS':'FAIL',status.status==='expired'?'Session '+first.session_id+' expired; the connector reads it as expired.':'After /expire the connector reads the session as '+status.status+'.');}
   catch(error){if(fatal(error))throw error;R.set('stripe-6','FAIL','Expiring the session failed: '+detail(error));}
   // 7. The connector's reconciliation listing (checkout/sessions?created[gte]=...) includes the session.
   try{
    const before=seen.length;
    await connector.listTransactions(iso(createdAt-10*60000));liveStop();
    const listed=seen.slice(before).filter(e=>/checkout\/sessions\?limit=100&created\[gte\]=/.test(decodeURIComponent(e.url))).some(e=>(e.json?.data||[]).some(s=>s.id===first.session_id));
    R.set('stripe-7',listed?'PASS':'FAIL',listed?'The reconciliation listing returned '+first.session_id+'. (Reconciliation keeps only paid sessions; this one is expired, so it is listed but not counted.)':'The reconciliation listing did not include '+first.session_id+'.');
   }catch(error){if(fatal(error))throw error;R.set('stripe-7','FAIL','The reconciliation listing failed: '+detail(error));}
  }else{R.set('stripe-6','SKIP','No session was created (stripe-2 failed).');R.set('stripe-7','SKIP','No session was created (stripe-2 failed).');}
 }catch(error){
  if(error instanceof Refusal){refusals.push(error.message);R.skipRest(error.message);
   // A session created before live mode showed is closed straight away.
   for(const id of sessions)try{await connector.expire(id);cleanup.push({provider:'stripe',object:'checkout session',id,action:'expired after live mode was detected',ok:true,detail:''});}catch(e){cleanup.push({provider:'stripe',object:'checkout session',id,action:'expire',ok:false,detail:detail(e)});}
  }else{stopped.push('Stopped: '+detail(error));R.skipRest('Stopped: '+detail(error));}
 }
 return {results:R.list(),target,cleanup,refusals,manual,stopped};
}

// ---------------------------------------------------------------------------------------------------------------
// Running and reporting
// ---------------------------------------------------------------------------------------------------------------
export function parseArgs(argv){
 const options={shopify:false,stripe:false,json:'',allowProductionStore:false,runId:'',help:false};
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];
  if(arg==='--shopify')options.shopify=true;else if(arg==='--stripe')options.stripe=true;
  else if(arg==='--json')options.json=String(argv[++i]||'');else if(arg.startsWith('--json='))options.json=arg.slice(7);
  else if(arg==='--allow-production-store')options.allowProductionStore=true;
  else if(arg==='--run-id')options.runId=String(argv[++i]||'');else if(arg.startsWith('--run-id='))options.runId=arg.slice(9);
  else if(arg==='--help'||arg==='-h')options.help=true;
  else throw new Error('Unknown option: '+arg);
 }
 if(!options.shopify&&!options.stripe){options.shopify=true;options.stripe=true;}
 if(options.runId&&!/^[a-z0-9-]{4,40}$/.test(options.runId))throw new Error('--run-id takes 4 to 40 lowercase letters, digits and hyphens.');
 return options;
}
export const newRunId=(now=Date.now())=>new Date(now).toISOString().replace(/\D/g,'').slice(0,14)+'-'+randomBytes(2).toString('hex');

const automated=(r)=>r.status!=='MANUAL';
function verdict(parts){
 return parts.every(p=>p.results.every(r=>r.status!=='FAIL')&&!p.refusals.length&&!(p.stopped||[]).length&&p.cleanup.every(c=>c.ok));
}
// The record Detent staff copy into deploy/commerce-live-checks.json after a passing run. No secrets.
function recordFor(provider,part,date,runId){
 if(!part||part.refusals.length||(part.stopped||[]).length||!part.results.every(r=>!automated(r)||r.status==='PASS')||!part.cleanup.every(c=>c.ok))return null;
 return provider==='shopify'?{passed:true,date,store:part.target.shop,development_store:part.target.development_store===true,api_version:part.target.api_version,run_id:runId,recorded_by:'',notes:''}
  :{passed:true,date,account:part.target.account||'',mode:'test',api_version:part.target.api_version,run_id:runId,recorded_by:'',notes:'Manual checks 4 and 5 done by:'};
}

export function formatSummary(summary){
 const lines=['Detent Engage commerce live checks, run '+summary.run_id+' ('+summary.started_at+')',''];
 const block=(label,part,heading)=>{
  if(!part)return;
  lines.push(label+': '+heading);
  for(const r of part.results)lines.push('  '+r.status.padEnd(7)+r.id.padEnd(12)+r.title+(r.reason?'\n'+' '.repeat(21)+r.reason:''));
  for(const message of part.refusals)lines.push('  REFUSED '+message);
  for(const message of part.stopped||[])lines.push('  STOPPED '+message);
  lines.push('');
 };
 const s=summary.shopify,p=summary.stripe;
 block('Shopify',s,s?(s.target.shop||'no store set')+(s.target.development_store===true?' (development store'+(s.target.plan?', '+s.target.plan:'')+')':s.target.development_store===false?' (not a development store)':'')+', token from '+s.target.token_source:'');
 block('Stripe',p,p?(p.target.mode?p.target.mode+' mode':'mode unknown')+(p.target.account?', account '+p.target.account:'')+', key from '+p.target.key_source:'');
 const manual=[...(s?.results||[]),...(p?.results||[])].filter(r=>r.status==='MANUAL');
 const followUp=s?.followUp||[];
 if(manual.length||followUp.length){lines.push('Manual steps for a person:');
  if(followUp.length){lines.push('  Shopify follow-up');followUp.forEach((step,i)=>lines.push('    '+(i+1)+'. '+step));}
  for(const r of manual){lines.push('  '+r.id+' '+r.title);r.steps.forEach((step,i)=>lines.push('    '+(i+1)+'. '+step));}lines.push('');}
 const cleanup=[...(s?.cleanup||[]),...(p?.cleanup||[])];
 if(cleanup.length){lines.push('Cleanup:');for(const c of cleanup)lines.push('  '+(c.ok?'done   ':'FAILED ')+c.object+' '+c.id+': '+c.action+(c.detail?' ('+c.detail+')':''));lines.push('');}
 const all=[...(s?.results||[]),...(p?.results||[])];
 const count=(status)=>all.filter(r=>r.status===status).length;
 lines.push('Summary: '+count('PASS')+' passed, '+count('FAIL')+' failed, '+count('SKIP')+' skipped, '+count('MANUAL')+' manual'+(summary.refusals.length?', '+summary.refusals.length+' refused':'')+'. Result: '+(!summary.passed?'FAILED':count('PASS')===0?'NOTHING RUN':count('SKIP')?'PASSED WITH SKIPS':'PASSED')+'.');
 for(const [name,record] of Object.entries(summary.records||{}))if(record)lines.push('','All automated '+(name==='shopify'?'Shopify':'Stripe')+' checks passed. After the manual steps, Detent staff record this in deploy/commerce-live-checks.json under connectors.'+name+' (add recorded_by):','  '+JSON.stringify(record));
 return lines.join('\n')+'\n';
}

export async function runLiveChecks({argv=[],env=process.env,fetch:doFetch=globalThis.fetch,write=(text)=>process.stdout.write(text),writeFile=writeFileSync,now=()=>Date.now(),sleep=(ms)=>new Promise(r=>setTimeout(r,ms)),signal}={}){
 const scrub=makeScrub(env);
 const out=(text)=>write(scrub(text));
 let options;
 try{options=parseArgs(argv);}catch(error){out(String(error.message)+'\n');return {exitCode:2,summary:null};}
 if(options.help){out('Usage: node --import tsx scripts/commerce-live-check.mjs [--shopify] [--stripe] [--json out.json] [--allow-production-store] [--run-id id]\nSee docs/COMMERCE.md, "Running the live checks".\n');return {exitCode:0,summary:null};}
 const runId=options.runId||newRunId(now());
 // A stop request (Ctrl+C) ends the checks at the next step; cleanup still runs.
 const guard=async(promise)=>{const value=await promise;if(signal?.aborted)throw new Stop('Stopped by request.');return value;};
 const ctx={env,options,runId,fetch:doFetch,now,sleep,guard};
 const started=iso(now());
 const summary={run_id:runId,tag:'engage-live-check-'+runId,started_at:started,finished_at:'',shopify:null,stripe:null,refusals:[],passed:false,records:{}};
 if(options.shopify)summary.shopify=await runShopifyChecks(ctx);
 if(options.stripe)summary.stripe=await runStripeChecks(ctx);
 summary.finished_at=iso(now());
 const parts=[summary.shopify,summary.stripe].filter(Boolean);
 summary.refusals=parts.flatMap(p=>p.refusals);
 summary.passed=verdict(parts);
 const date=started.slice(0,10);
 summary.records={shopify:recordFor('shopify',summary.shopify,date,runId),stripe:recordFor('stripe',summary.stripe,date,runId)};
 // Provider error text can echo a key back; the summary itself is scrubbed, not only what is printed.
 const clean=JSON.parse(scrub(JSON.stringify(summary)));
 out(formatSummary(clean));
 if(options.json){writeFile(options.json,scrub(JSON.stringify(clean,null,1))+'\n');out('JSON written to '+options.json+'\n');}
 return {exitCode:clean.passed?0:1,summary:clean};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if((process.env.HTTPS_PROXY||process.env.https_proxy)&&process.env.NODE_USE_ENV_PROXY!=='1'){
  // Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY=1 is set at start-up. Where a proxy supplies the keys,
  // the requests must go through it, so the script runs itself again with that set.
  const child=spawn(process.execPath,[...process.execArgv,process.argv[1],...process.argv.slice(2)],{stdio:'inherit',env:{...process.env,NODE_USE_ENV_PROXY:'1'}});
  process.on('SIGINT',()=>{});
  child.on('exit',(code)=>{process.exitCode=code??1;});
 }else{
  const controller=new AbortController();
  process.once('SIGINT',()=>{process.stderr.write('Stopping after the current step; cleanup will run.\n');controller.abort();});
  const {exitCode}=await runLiveChecks({argv:process.argv.slice(2),signal:controller.signal});
  process.exitCode=exitCode;
 }
}
