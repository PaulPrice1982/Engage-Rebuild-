// Commerce v0.7: Settings > Shop and payments (customer admins and Detent staff) and, for Detent staff, the customer's
// orders and reconciliation exceptions.
// Actions:
//  get              settings (never a credential: only whether each is set and its last four characters), readiness,
//                   connector capability manifests and the webhook addresses to give Shopify and Stripe
//  save             purchases on or off, store, payment mode, reservation and payment timeouts, upsell, terms links,
//                   delivery estimate rules (dispatch days, cut-off, processing days, transit days per option, close-downs)
//  connectShopify   shop address, Admin API access token and API secret (checked with a live read before saving)
//  connectStripe    secret or restricted key, webhook signing secret and optional publishable key (checked live)
//  disconnect       remove a provider's credentials (purchases switch off if they can no longer complete)
//  orders           this customer's orders, newest first
//  order            one order with its audit trail (staff)
//  exceptions       reconciliation exceptions (staff)
//  resolveException mark one resolved with a note (staff)
//  reconcile        run reconciliation now (staff)
// Every change is written to the staff audit log with the before and after values (credentials never included).
import {randomBytes} from 'node:crypto';
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {sealCredential,credentialHint} from '../../shared/commerce/credentials.ts';
import {readSettings,publicSettings,readiness,commerceAvailable,PAYMENT_MODES,PAYMENT_MODE_LABELS,TIMEOUT_LIMITS,connectorsFor} from '../../shared/commerce/settings.ts';
import {shopifyConnector,validShopDomain} from '../../shared/commerce/connectors/shopify.ts';
import {stripeConnector,validStripeSecret,validStripePublishable,validWebhookSecret,stripeLiveMode} from '../../shared/commerce/connectors/stripe.ts';
import {commerceEnv} from '../../shared/commerce/env.ts';
import {reconcileWorkspace} from '../../shared/commerce/reconcile.ts';
import {orderView} from '../../shared/commerce/tools.ts';
import {verifyOrderEvents} from '../../shared/commerce/state-machine.ts';
import {ConnectorError} from '../../shared/commerce/connectors/types.ts';
import {formatMoney} from '../../shared/commerce/money.ts';
import {validDeliveryRules,DeliveryRulesError,DELIVERY_LIMITS,DELIVERY_TIME_ZONE,optionKey} from '../../shared/commerce/delivery-date.ts';
import {BANK_HOLIDAY_YEARS} from '../../shared/commerce/bank-holidays.ts';

const clamp=(value:any,[min,max,fallback]:readonly [number,number,number])=>{const n=Math.round(Number(value));return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;};
const httpsOrEmpty=(value:any)=>{const text=String(value||'').trim();if(!text)return '';try{const url=new URL(text);if(url.protocol!=='https:')throw Error();return url.href.slice(0,500);}catch{throw Object.assign(new Error('Use an HTTPS address for the terms and returns links.'),{status:400});}};
export default async function(req:Request,{fetch:doFetch=globalThis.fetch}:{fetch?:typeof fetch}={}){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const workspace=auth.workspace,service=client.asServiceRole,staff=user.role==='admin';
  // Reading the page while the feature is off is a normal answer (200), so opening Settings > Shop and payments logs no
  // failed request in the browser; every change is still refused with 403.
  if(!commerceAvailable(workspace))return Response.json({error:'Shop and payments is not switched on for this workspace. Detent staff can switch it on.',featureOff:true},{status:body.action==='get'?200:403});
  const settingsRow=async()=>(await service.entities.CommerceSettings.filter({workspace_id:workspace.id},'-created_date',1))[0]||null;
  // One settings row per workspace, written under its own lock (this function takes no workspace lock, so a provider
  // call never runs inside a transaction).
  const upsert=(patch:any)=>atomic('commerce-settings:'+workspace.id,async()=>{const row=await settingsRow();return row?service.entities.CommerceSettings.update(row.id,{...patch,updated_at:new Date().toISOString(),updated_by:user.email}):service.entities.CommerceSettings.create({workspace_id:workspace.id,...patch,updated_at:new Date().toISOString(),updated_by:user.email});});
  // The built-in test provider signs its own webhooks with a per-workspace secret, created once and stored encrypted.
  const ensureTestSecret=()=>atomic('commerce-settings:'+workspace.id,async()=>{const row=await settingsRow();if(!row?.test_webhook_secret_cipher)await upsert({test_webhook_secret_cipher:sealCredential(workspace.id,'test_webhook_secret',randomBytes(32).toString('hex'))});});
  const audit=(action:string,before:any,after:any,reason='')=>recordStaffAudit(service,{workspaceId:workspace.id,actor:user.email,action,before,after,reason});
  const origin=process.env.PUBLIC_ORIGIN||'';
  // Delivery option names the business can set transit days for: the store's own delivery lines (test store), and the
  // option names the store actually offered on recent baskets and orders (Shopify shipping rate titles depend on the
  // basket and address, so they are collected from real quotes), plus any already configured.
  const deliveryOptionNames=async(settings:any,store:any)=>{
   const names=new Map<string,string>();const add=(t:any)=>{const title=String(t||'').replace(/\s+/g,' ').trim();if(title&&!names.has(optionKey(title))&&names.size<DELIVERY_LIMITS.options*2)names.set(optionKey(title),title);};
   (store?.deliveryOptions?.()||[]).forEach(add);
   const baskets=await service.entities.CommerceBasket.filter({workspace_id:workspace.id},'-created_date',200).catch(()=>[]);
   for(const b of baskets)for(const o of b.quote?.totals?.delivery_options||[])add(o.title);
   const recent=await service.entities.CommerceOrder.filter({workspace_id:workspace.id},'-created_date',200).catch(()=>[]);
   for(const o of recent)add(o.totals?.delivery_option);
   for(const o of settings.delivery?.options||[])add(o.title);
   return [...names.values()];
  };
  const view=async()=>{const settings=await readSettings(service,workspace.id);let manifests:any={},store:any=null;try{const c=connectorsFor(service,settings);store=c.store;manifests={store:c.store.manifest,payment:c.payments?.manifest||null};}catch(error){manifests={error:error instanceof ConnectorError?error.message:'Connectors unavailable.'};}
   return {settings:publicSettings(settings),readiness:readiness(settings),manifests,paymentModes:PAYMENT_MODES.map(id=>({id,label:PAYMENT_MODE_LABELS[id]})),limits:TIMEOUT_LIMITS,
    delivery:{option_names:await deliveryOptionNames(settings,store),limits:DELIVERY_LIMITS,time_zone:DELIVERY_TIME_ZONE,bank_holidays:'England and Wales, '+BANK_HOLIDAY_YEARS.first+' to '+BANK_HOLIDAY_YEARS.last},
    webhooks:{stripe:origin+'/api/commerce/webhooks/stripe/'+workspace.id,shopify:origin+'/api/commerce/webhooks/shopify/'+workspace.id},staff};};
  if(body.action==='get'){await ensureTestSecret();return Response.json(await view());}
  if(body.action==='save'){
   const before=publicSettings(await readSettings(service,workspace.id)),raw=body.settings||{};
   if(raw.payment_mode!==undefined&&!PAYMENT_MODES.includes(raw.payment_mode))return Response.json({error:'Choose a payment method.'},{status:400});
   if(raw.store_provider!==undefined&&!['test','shopify'].includes(raw.store_provider))return Response.json({error:'Choose a store.'},{status:400});
   const patch:any={};
   for(const key of ['store_provider','payment_mode'])if(raw[key]!==undefined)patch[key]=raw[key];
   if(raw.reservation_minutes!==undefined)patch.reservation_minutes=clamp(raw.reservation_minutes,TIMEOUT_LIMITS.reservation_minutes);
   if(raw.payment_timeout_minutes!==undefined)patch.payment_timeout_minutes=clamp(raw.payment_timeout_minutes,TIMEOUT_LIMITS.payment_timeout_minutes);
   if(raw.upsell_enabled!==undefined)patch.upsell_enabled=raw.upsell_enabled===true;
   try{if(raw.terms_url!==undefined)patch.terms_url=httpsOrEmpty(raw.terms_url);if(raw.returns_url!==undefined)patch.returns_url=httpsOrEmpty(raw.returns_url);}catch(error:any){return Response.json({error:error.message},{status:400});}
   if(raw.purchases_enabled!==undefined)patch.purchases_enabled=raw.purchases_enabled===true;
   if(raw.delivery!==undefined){try{patch.delivery=validDeliveryRules(raw.delivery);}catch(error){if(error instanceof DeliveryRulesError)return Response.json({error:error.message},{status:400});throw error;}}
   const next={...(await readSettings(service,workspace.id)),...patch};
   if(next.purchases_enabled&&!readiness(next).ready)return Response.json({error:'Purchases cannot be switched on yet: '+readiness(next).problems.join(' ')},{status:400});
   await upsert(patch);await ensureTestSecret();
   const after=await view();await audit('commerce.settings_saved',before,after.settings,raw.purchases_enabled!==undefined&&raw.purchases_enabled!==before.purchases_enabled?(raw.purchases_enabled?'Purchases switched on':'Purchases switched off'):'');
   return Response.json(after);
  }
  if(body.action==='connectShopify'){
   const shop=String(body.shopDomain||'').trim().toLowerCase().replace(/^https?:\/\//,'').replace(/\/.*$/,''),token=String(body.accessToken||'').trim(),secret=String(body.webhookSecret||'').trim();
   if(!validShopDomain(shop))return Response.json({error:'Enter the shop address ending in .myshopify.com.'},{status:400});
   if(!/^shpat_[A-Za-z0-9]{16,}$/.test(token))return Response.json({error:'Enter the Admin API access token from your Shopify custom app (it starts shpat_).'},{status:400});
   if(secret&&secret.length<16)return Response.json({error:'Enter the full API secret key from your Shopify custom app.'},{status:400});
   try{await shopifyConnector({shop,token,fetch:doFetch}).searchProducts('',1);}catch(error){return Response.json({error:error instanceof ConnectorError?error.message:'Shopify could not be reached.'},{status:400});}
   const before=publicSettings(await readSettings(service,workspace.id));
   await upsert({store_provider:'shopify',shopify_shop_domain:shop,shopify_token_cipher:sealCredential(workspace.id,'shopify_token',token),shopify_token_hint:credentialHint(token),...(secret?{shopify_webhook_secret_cipher:sealCredential(workspace.id,'shopify_webhook_secret',secret),shopify_webhook_secret_hint:credentialHint(secret)}:{}),...(before.payment_mode==='test_payment'?{payment_mode:'store_checkout'}:{})});
   const after=await view();await audit('commerce.shopify_connected',before,after.settings);return Response.json(after);
  }
  if(body.action==='connectStripe'){
   const key=String(body.secretKey||'').trim(),hook=String(body.webhookSecret||'').trim(),publishable=String(body.publishableKey||'').trim();
   if(!validStripeSecret(key))return Response.json({error:'Enter a Stripe secret or restricted key (it starts sk_ or rk_).'},{status:400});
   if(!validWebhookSecret(hook))return Response.json({error:'Enter the webhook signing secret for the Engage endpoint (it starts whsec_).'},{status:400});
   if(publishable&&!validStripePublishable(publishable))return Response.json({error:'The publishable key starts pk_.'},{status:400});
   if(publishable&&stripeLiveMode(publishable)!==stripeLiveMode(key))return Response.json({error:'The publishable key and the secret key must both be test keys or both live keys.'},{status:400});
   try{await stripeConnector({secretKey:key,fetch:doFetch}).listTransactions(new Date().toISOString());}catch(error){return Response.json({error:error instanceof ConnectorError?error.message:'Stripe could not be reached.'},{status:400});}
   const before=publicSettings(await readSettings(service,workspace.id));
   await upsert({stripe_secret_cipher:sealCredential(workspace.id,'stripe_secret',key),stripe_secret_hint:credentialHint(key),stripe_webhook_secret_cipher:sealCredential(workspace.id,'stripe_webhook_secret',hook),stripe_webhook_secret_hint:credentialHint(hook),stripe_publishable_key:publishable,stripe_live_mode:stripeLiveMode(key),...(String(before.payment_mode).startsWith('stripe_')?{}:{payment_mode:'stripe_checkout'})});
   const after=await view();await audit('commerce.stripe_connected',before,after.settings);return Response.json(after);
  }
  if(body.action==='disconnect'){
   if(!['shopify','stripe'].includes(body.provider))return Response.json({error:'Choose Shopify or Stripe.'},{status:400});
   const before=publicSettings(await readSettings(service,workspace.id));
   const patch:any=body.provider==='shopify'?{shopify_token_cipher:'',shopify_token_hint:'',shopify_webhook_secret_cipher:'',shopify_webhook_secret_hint:'',shopify_shop_domain:'',store_provider:'test'}:{stripe_secret_cipher:'',stripe_secret_hint:'',stripe_webhook_secret_cipher:'',stripe_webhook_secret_hint:'',stripe_publishable_key:'',stripe_live_mode:false,...(String(before.payment_mode).startsWith('stripe_')?{payment_mode:before.store_provider==='shopify'&&body.provider==='stripe'?'store_checkout':'test_payment'}:{})};
   const next={...(await readSettings(service,workspace.id)),...patch};if(next.purchases_enabled&&!readiness(next).ready)patch.purchases_enabled=false;
   if(body.provider==='shopify'&&next.payment_mode==='store_checkout')patch.payment_mode='test_payment';
   await upsert(patch);const after=await view();await audit('commerce.'+body.provider+'_disconnected',before,after.settings);return Response.json(after);
  }
  if(body.action==='orders'){
   const filter:any={workspace_id:workspace.id};if(body.state&&typeof body.state==='string')filter.state=body.state;
   const rows=await service.entities.CommerceOrder.filter(filter,'-created_date',Math.min(200,Number(body.limit)||100));
   return Response.json({orders:rows.map((o:any)=>({...orderView(o),created_date:o.created_date,payment_mode:o.payment_mode,store_provider:o.store_provider,store_status:o.store_status||'',cancel_reason:o.cancel_reason||'',channel:o.channel||'',conversation_id:o.conversation_id}))});
  }
  if(!staff)return Response.json({error:'Detent staff only.'},{status:403});
  if(body.action==='order'){
   const order=await service.entities.CommerceOrder.get(String(body.orderId||'')).catch(()=>null);
   if(!order||order.workspace_id!==workspace.id)return Response.json({error:'Order not found.'},{status:404});
   const events=(await service.entities.CommerceOrderEvent.filter({order_id:order.id},'seq',500)).filter((e:any)=>e.workspace_id===workspace.id);
   return Response.json({order:{...orderView(order),created_date:order.created_date,store_order_id:order.store_order_id||'',transaction_id:order.transaction_id||'',payment_sessions:(order.payment_sessions||[]).map((s:any)=>({id:s.id,attempt:s.attempt,status:s.status})),cancel_reason:order.cancel_reason||'',store_status:order.store_status||'',store_error:order.store_error||''},events:events.map((e:any)=>({at:e.at,from:e.from_state,to:e.to_state,event:e.event,source:e.source,detail:e.detail})),trailIntact:verifyOrderEvents(events)});
  }
  if(body.action==='exceptions'){
   const rows=await service.entities.CommerceException.filter({workspace_id:workspace.id,...(body.status==='all'?{}:{status:'open'})},'-created_date',200);
   return Response.json({exceptions:rows.map((x:any)=>({id:x.id,kind:x.kind,order_id:x.order_id,provider_ref:x.provider_ref,store_ref:x.store_ref,detail:x.detail,amount:x.amount_minor?formatMoney(x.amount_minor,x.currency||'GBP'):'',status:x.status,detected_at:x.detected_at,resolved_by:x.resolved_by||'',resolution_note:x.resolution_note||''}))});
  }
  if(body.action==='resolveException'){
   const row=await service.entities.CommerceException.get(String(body.id||'')).catch(()=>null);
   if(!row||row.workspace_id!==workspace.id)return Response.json({error:'Exception not found.'},{status:404});
   const note=String(body.note||'').trim().slice(0,1000);if(note.length<5)return Response.json({error:'Say what was done to resolve it.'},{status:400});
   const updated=await service.entities.CommerceException.update(row.id,{status:'resolved',resolved_by:user.email,resolved_at:new Date().toISOString(),resolution_note:note});
   await audit('commerce.exception_resolved',{id:row.id,kind:row.kind,status:row.status},{status:'resolved'},note);
   return Response.json({exception:{id:updated.id,status:updated.status}});
  }
  if(body.action==='reconcile'){
   let env;try{env=await commerceEnv(service,workspace.id);}catch(error){return Response.json({error:error instanceof ConnectorError?error.message:'Connectors unavailable.'},{status:400});}
   const result=await reconcileWorkspace(env);await audit('commerce.reconciliation_run',null,{checked:result.checked_orders,flagged:result.flagged,healed:result.healed});
   return Response.json({result});
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch(error){
  console.error(JSON.stringify({event:'manage_commerce_failed',message:error instanceof Error?error.message.slice(0,120):'unknown'}));
  return Response.json({error:'Shop and payments could not be updated.'},{status:500});
 }
}
