// Commerce v0.7: signed webhook endpoints. POST /api/commerce/webhooks/<provider>/<workspaceId>
// The raw body is verified against the workspace's own signing secret before anything is parsed: Stripe's
// Stripe-Signature (HMAC-SHA256 over "<t>.<body>", five minute tolerance), Shopify's X-Shopify-Hmac-Sha256 (base64
// HMAC-SHA256 of the body with the app's API secret) and the test provider's X-Engage-Test-Signature (same scheme as
// Stripe). A missing or wrong signature is refused with 401 and changes nothing. Each provider event id is processed
// once (CommerceWebhookEvent); the order state machine then ignores events that arrive late or out of order.
import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {CommerceEvent} from './connectors/types.ts';
import {CommerceEnv} from './orders.ts';
import {paymentSucceeded,paymentFailed,completeOrder,flagException} from './orders.ts';
import {credential} from './settings.ts';
import {toMinor} from './money.ts';
import {nowOf,annotate,transition} from './state-machine.ts';

const safeEqual=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
export function signStripeStyle(secret:string,body:string,timestamp:number){return 't='+timestamp+',v1='+createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');}
export function verifyStripeStyle(secret:string,body:string,header:string,nowMs:number,toleranceS=300){
 if(!secret||!header)return false;
 const fields=String(header).split(',').map(p=>p.split('=')).filter(p=>p.length===2);
 const t=Number(fields.find(([k])=>k==='t')?.[1]);
 if(!Number.isFinite(t)||Math.abs(nowMs/1000-t)>toleranceS)return false;
 const expected=createHmac('sha256',secret).update(t+'.'+body).digest('hex');
 return fields.filter(([k])=>k==='v1').some(([,v])=>safeEqual(v,expected));
}
export const signShopify=(secret:string,body:string)=>createHmac('sha256',secret).update(body,'utf8').digest('base64');
export function verifyShopify(secret:string,body:string,header:string){return !!secret&&!!header&&safeEqual(String(header),signShopify(secret,body));}

// Normalises a verified payload. Anything not relevant to an order becomes 'ignored'.
export function normalise(provider:string,payload:any,headers:Headers):CommerceEvent{
 const at=new Date().toISOString();
 if(provider==='stripe'){
  const o=payload?.data?.object||{},orderId=o.metadata?.engage_order_id||o.client_reference_id||'';
  const base={provider,event_id:String(payload.id||''),engage_order_id:String(orderId),occurred_at:payload.created?new Date(payload.created*1000).toISOString():at,currency:String(o.currency||'').toUpperCase()};
  switch(payload.type){
   case 'checkout.session.completed':case 'checkout.session.async_payment_succeeded':
    return o.payment_status==='paid'?{...base,type:'payment.succeeded',session_id:o.id,transaction_id:typeof o.payment_intent==='string'?o.payment_intent:o.payment_intent?.id||'',amount_minor:Number(o.amount_total),...(payload.created?{paid_at:base.occurred_at}:{})}:{...base,type:'ignored',reason:'awaiting asynchronous payment'};
   case 'checkout.session.async_payment_failed':return {...base,type:'payment.failed',session_id:o.id,reason:'The payment was declined.'};
   case 'checkout.session.expired':return {...base,type:'payment.expired',session_id:o.id};
   case 'payment_intent.succeeded':return o.metadata?.engage_order_id&&!o.invoice?{...base,type:'payment.succeeded',session_id:o.id,transaction_id:o.id,amount_minor:Number(o.amount_received??o.amount),...(payload.created?{paid_at:base.occurred_at}:{})}:{...base,type:'ignored'};
   case 'payment_intent.payment_failed':return {...base,type:'payment.failed',session_id:o.id,reason:String(o.last_payment_error?.message||'The payment was declined.').slice(0,200)};
   default:return {...base,type:'ignored'};
  }
 }
 if(provider==='shopify'){
  const topic=String(headers.get('x-shopify-topic')||'');
  const attrs=payload?.note_attributes||[];const orderId=String(attrs.find((a:any)=>a.name==='engage_order_id')?.value||'');
  const base={provider,event_id:String(headers.get('x-shopify-webhook-id')||headers.get('x-shopify-event-id')||''),engage_order_id:orderId,occurred_at:String(headers.get('x-shopify-triggered-at')||at),store_order_id:payload?.admin_graphql_api_id||String(payload?.id||''),order_number:String(payload?.name||''),currency:String(payload?.currency||'').toUpperCase()};
  if(topic==='orders/paid'&&orderId)return {...base,type:'order.paid',transaction_id:'shopify:'+String(payload.id),amount_minor:toMinor(payload.total_price??'0'),...(payload.processed_at||headers.get('x-shopify-triggered-at')?{paid_at:String(payload.processed_at||headers.get('x-shopify-triggered-at'))}:{})};
  if(topic==='orders/cancelled'&&orderId)return {...base,type:'order.cancelled'};
  return {...base,type:'ignored'};
 }
 if(provider==='test'){
  const o=payload?.data||{};
  return {provider,event_id:String(payload.id||''),type:['payment.succeeded','payment.failed','payment.expired','order.paid'].includes(payload.type)?payload.type:'ignored',engage_order_id:String(o.engage_order_id||''),session_id:o.session_id,transaction_id:o.transaction_id,store_order_id:o.store_order_id,order_number:o.order_number,amount_minor:Number(o.amount_minor),currency:String(o.currency||'GBP'),occurred_at:at,reason:o.reason,...(o.paid_at?{paid_at:String(o.paid_at)}:{})};
 }
 return {provider,event_id:'',type:'ignored',engage_order_id:'',occurred_at:at};
}
const SECRET_FOR:Record<string,'stripe_webhook_secret'|'shopify_webhook_secret'|'test_webhook_secret'>={stripe:'stripe_webhook_secret',shopify:'shopify_webhook_secret',test:'test_webhook_secret'};

// Returns {status, body}. `env` is built for the workspace named in the URL; the order must belong to it.
export async function handleWebhook(env:CommerceEnv,provider:string,rawBody:string,headers:Headers){
 const name=SECRET_FOR[provider];if(!name)return {status:404,body:{error:'Unknown provider.'}};
 let secret='';try{secret=credential(env.settings,name);}catch{secret='';}
 const ok=provider==='shopify'?verifyShopify(secret,rawBody,headers.get('x-shopify-hmac-sha256')||''):verifyStripeStyle(secret,rawBody,headers.get(provider==='stripe'?'stripe-signature':'x-engage-test-signature')||'',nowOf(env));
 const workspaceId=env.settings.workspace_id;
 if(!ok){console.error(JSON.stringify({event:'commerce_webhook_rejected',provider,workspace_id:workspaceId}));return {status:401,body:{error:'Signature verification failed.'}};}
 let payload:any;try{payload=JSON.parse(rawBody);}catch{return {status:400,body:{error:'Invalid JSON.'}};}
 const event=normalise(provider,payload,headers);
 const eventId=event.event_id||'body:'+createHash('sha256').update(rawBody).digest('hex').slice(0,40);
 // Events for one order are applied one at a time under that order's lock (the same lock every order change takes);
 // the event log makes each provider event id count once.
 const lockKey=event.engage_order_id?'commerce-order:'+event.engage_order_id:'commerce-webhook:'+workspaceId+':'+provider+':'+eventId;
 return env.lock(lockKey,async()=>{
  const seen=(await env.service.entities.CommerceWebhookEvent.filter({workspace_id:workspaceId,provider,event_id:eventId},'-created_date',1))[0];
  if(seen&&seen.status==='processed')return {status:200,body:{received:true,duplicate:true}};
  const log=seen||await env.service.entities.CommerceWebhookEvent.create({workspace_id:workspaceId,provider,event_id:eventId,type:event.type,order_id:event.engage_order_id,status:'received',received_at:new Date(nowOf(env)).toISOString(),payload_digest:createHash('sha256').update(rawBody).digest('hex')});
  try{
   const outcome=await apply(env,event,eventId);
   await env.service.entities.CommerceWebhookEvent.update(log.id,{status:'processed',outcome});
   return {status:200,body:{received:true,outcome}};
  }catch(error){
   await env.service.entities.CommerceWebhookEvent.update(log.id,{status:'failed',outcome:String((error as Error)?.message||'failed').slice(0,200)});
   return {status:500,body:{error:'Event could not be processed; it will be retried.'}};
  }
 });
}
async function apply(env:CommerceEnv,event:CommerceEvent,eventId:string){
 if(event.type==='ignored')return 'ignored';
 const order=event.engage_order_id?await env.service.entities.CommerceOrder.get(event.engage_order_id).catch(()=>null):null;
 // Tenant binding: an event can only touch an order of the workspace whose secret signed it.
 if(!order||order.workspace_id!==env.settings.workspace_id){
  if(event.type==='payment.succeeded'||event.type==='order.paid')await flagException(env,{kind:'provider_only',provider_ref:event.transaction_id||event.session_id||eventId,detail:'A payment or paid order was reported for an order Engage does not hold.',amount_minor:event.amount_minor});
  return 'unknown_order';
 }
 const key=event.provider+':'+eventId;
 switch(event.type){
  case 'payment.succeeded':await paymentSucceeded(env,order.id,{session_id:event.session_id,transaction_id:event.transaction_id||'',amount_minor:Number(event.amount_minor),currency:event.currency||'',source:'webhook:'+event.provider,key,paid_at:event.paid_at});return 'payment_succeeded';
  case 'order.paid':
   if(order.state==='paid'){await completeOrder(env,order.id,{order_number:event.order_number});return 'store_confirmed';}
   await paymentSucceeded(env,order.id,{session_id:event.session_id,transaction_id:event.transaction_id||'',amount_minor:Number(event.amount_minor),currency:event.currency||order.currency,source:'webhook:'+event.provider,key,order_number:event.order_number,paid_at:event.paid_at});return 'order_paid';
  case 'payment.failed':await paymentFailed(env,order.id,{session_id:event.session_id,reason:event.reason||'The payment was declined.',source:'webhook:'+event.provider,key});return 'payment_failed';
  case 'payment.expired':
   // An expired payment page: check the provider before treating it as unpaid.
   if(order.state==='reserved'&&event.session_id===order.payment_session_id&&env.connectors.payments){
    const status=await env.connectors.payments.getStatus(event.session_id);
    if(status.status==='paid'){await paymentSucceeded(env,order.id,{session_id:status.session_id,transaction_id:status.transaction_id,amount_minor:status.amount_minor,currency:status.currency,source:'status-check',key:key+':paid',paid_at:status.paid_at});return 'paid_on_check';}
    await paymentFailed(env,order.id,{session_id:event.session_id,reason:'The payment page expired.',source:'webhook:'+event.provider,key});
   }
   return 'expired';
  case 'order.cancelled':
   if(order.state==='complete'){await annotate(env,order.id,{event:'store_cancelled',source:'webhook:'+event.provider,key,patch:{store_status:'cancelled_in_store'}});return 'noted';}
   if(['reserved','payment_failed','pending'].includes(order.state)){await transition(env,order.id,'cancelled',{event:'store_cancelled',source:'webhook:'+event.provider,key,patch:{cancel_reason:'store_cancelled'}});}
   return 'cancelled';
 }
 return 'ignored';
}
