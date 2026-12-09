// Commerce v0.7: the purchase itself (ecom spec steps 6 to 14 and the five failure paths).
// Each step runs from the order's durable state, carries its own idempotency key and is recorded before the next starts,
// so a crash, a retry or a duplicate click resumes or repeats a step without creating a second order, reservation,
// charge or posting. A claim (working_until) stops two processes running the same order's steps at once.
//   6  final stock and price re-check          -> a change cancels the draft and reopens the basket for fresh consent
//      and the store's own total for the chosen delivery option -> a different total does the same, with a new summary
//   7  pending order in the store (retry once)  -> failure: no payment started, human handover offered
//   8  reservation with expiry                  -> failure: pending order cancelled, back to the basket
//   9  payment session or store checkout link   -> provider down: reservation released, visitor told
//   10 provider result by signed webhook, or a status check before any retry (never a second charge)
//   11 order marked paid in the store           -> failure: order stays Paid (pending), reconciliation flags it
//   14 only the store's own order number is ever shown as confirmed
import {randomBytes,createHash,createHmac} from 'node:crypto';
import {CommerceContext,OrderState} from './state-machine.ts';
import {transition,annotate,recordOrderEvent,nowOf,TERMINAL,STATE_LABELS,TransitionError} from './state-machine.ts';
import {ConnectorSet} from './settings.ts';
import {ConnectorError} from './connectors/types.ts';
import {OrderLine} from './connectors/types.ts';
import {BasketError,buildQuote,sameTotals} from './basket.ts';
import {formatMoney} from './money.ts';
import {redactSecrets} from './credentials.ts';
import {orderDeliveryEstimate,deliveryEstimateText} from './delivery-date.ts';

export type CommerceEnv=CommerceContext&{connectors:ConnectorSet;settings:any;baseUrl:string};
const CLAIM_MS=90_000;
const iso=(ms:number)=>new Date(ms).toISOString();
export const emailDigest=(email:string)=>createHash('sha256').update('engage-order-email|'+String(email||'').trim().toLowerCase()).digest('hex');
export function clock(value:string){
 if(!value)return '';
 try{return new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)).replace(',','');}catch{return '';}
}
async function flagException(env:CommerceEnv,input:{kind:string;order?:any;provider_ref?:string;store_ref?:string;detail:string;amount_minor?:number}){
 const workspaceId=input.order?.workspace_id||env.settings.workspace_id;
 const ref=input.order?.id||input.provider_ref||input.store_ref||'';
 return env.lock('commerce-exception:'+workspaceId+':'+input.kind+':'+ref,async()=>{
  const existing=(await env.service.entities.CommerceException.filter({workspace_id:workspaceId,kind:input.kind,ref},'-created_date',1))[0];
  if(existing&&existing.status==='open')return existing;
  const row=await env.service.entities.CommerceException.create({workspace_id:workspaceId,kind:input.kind,ref,order_id:input.order?.id||'',provider_ref:input.provider_ref||'',store_ref:input.store_ref||input.order?.store_order_id||'',detail:redactSecrets(input.detail),amount_minor:input.amount_minor??input.order?.amount_minor??0,currency:input.order?.currency||'',status:'open',detected_at:iso(nowOf(env))});
  console.error(JSON.stringify({event:'commerce_exception',workspace_id:workspaceId,kind:input.kind,order_id:input.order?.id||''}));
  return row;
 });
}
export {flagException};

async function reopenBasket(env:CommerceEnv,order:any,note:any={}){
 await env.lock('commerce-basket:'+order.basket_id,async()=>{
  const basket=await env.service.entities.CommerceBasket.get(order.basket_id).catch(()=>null);
  if(!basket||basket.current_order_id!==order.id)return;
  await env.service.entities.CommerceBasket.update(basket.id,{status:'open',current_order_id:'',consent:null,quote:null,version:(Number(basket.version)||0)+1,...note});
 });
}
async function release(env:CommerceEnv,orderId:string){await env.lock('commerce-order:'+orderId,()=>env.service.entities.CommerceOrder.update(orderId,{working_until:''})).catch(()=>{});}
async function claim(env:CommerceEnv,orderId:string){
 return env.lock('commerce-order:'+orderId,async()=>{
  const order=await env.service.entities.CommerceOrder.get(orderId);
  if(order.working_until&&Date.parse(order.working_until)>nowOf(env))return null;
  return env.service.entities.CommerceOrder.update(order.id,{working_until:iso(nowOf(env)+CLAIM_MS)});
 });
}
// The provider's paid time, used only when it is believable: not in the future and not before the order was placed.
function paidMoment(env:CommerceEnv,order:any,paidAt?:string){
 const now=nowOf(env),t=Date.parse(String(paidAt||'')),placed=Date.parse(String(order.consent?.given_at||order.created_date||''));
 if(!Number.isFinite(t)||t>now)return now;
 if(Number.isFinite(placed)&&t<placed-60000)return now;
 return t;
}
const failureNote=(error:any)=>error instanceof ConnectorError?error.message:'Unexpected error';
async function cancelWith(env:CommerceEnv,order:any,reason:string,detail:string,{reopen=true,note={},patch={}}:{reopen?:boolean;note?:any;patch?:Record<string,unknown>}={}){
 const {order:next}=await transition(env,order.id,'cancelled',{event:reason,source:'system',key:'engage:'+order.id+':cancel',detail,patch:{...patch,cancel_reason:reason,payment_status:order.payment_status==='awaiting'?'cancelled':order.payment_status||'none',working_until:''}});
 if(reopen)await reopenBasket(env,order,note);
 return next;
}
// The store's total no longer matches the total the visitor agreed. Nothing is ordered or charged: the order is
// cancelled, the basket reopened, and a new summary is built from the store's own answer, so the visitor sees the new
// total and has to confirm it again before anything is charged.
//
// storeOrder: the store's order (not its quote) came back with another total. If the store's quote still agrees with the
// summary the visitor confirmed, asking again would only repeat the same mismatch, so that is allowed once: the second
// time, the visitor is not asked to confirm again. The order is handed to the team (flagged for staff, and the visitor
// told a member of the team will help), and the basket refuses consent (checkout_blocked) until its lines, address or
// delivery option change: changeBasket then clears checkout_blocked and store_total_mismatches with the consent.
const MAX_STORE_TOTAL_MISMATCHES=2;
async function totalChanged(env:CommerceEnv,order:any,detail:string,{storeOrder=false}:{storeOrder?:boolean}={}){
 let note:any={};
 if(storeOrder){
  const again=await env.connectors.store.quote(order.lines,order.customer,order.totals?.delivery_option||undefined).catch(()=>null);
  const basket=await env.service.entities.CommerceBasket.get(order.basket_id).catch(()=>null);
  const repeats=again&&sameTotals(again,order.totals)?(Number(basket?.store_total_mismatches)||0)+1:0;
  note={store_total_mismatches:repeats};
  if(repeats>=MAX_STORE_TOTAL_MISMATCHES){
   await flagException(env,{kind:'store_total_mismatch',order,detail:'The store quoted '+totalsNote(order.totals)+' again, but its order total differed '+repeats+' times in a row ('+detail+'). Nothing was charged. Contact the customer ('+String(order.customer?.email||'no email')+') to finish the order, and check the store\'s delivery and tax settings.'});
   const next=await cancelWith(env,order,'store_total_mismatch',detail,{note:{...note,checkout_blocked:true,store_problem:'The store could not match its checkout total to this summary.'}});
   return next;
  }
 }
 const next=await cancelWith(env,order,'total_changed',detail,{note});
 await buildQuote(env,order.basket_id,env.connectors.store,env.settings).catch(()=>null);
 return next;
}
// A store order (a Shopify draft) that must not be left holding stock: cancelled, once more if that fails, and if it
// still cannot be removed it is flagged for staff rather than left behind silently.
async function releaseStoreOrder(env:CommerceEnv,order:any,storeOrderId:string,why:string){
 if(!storeOrderId)return;
 for(let attempt=0;attempt<2;attempt++){try{await env.connectors.store.cancelPendingOrder({key:'engage:'+order.id+':cancel-store',storeOrderId});return;}catch{/* tried again below */}}
 await flagException(env,{kind:'store_order_not_released',order,store_ref:storeOrderId,detail:'The store order '+storeOrderId+' could not be cancelled after '+why+'. Check it in the store: if it is still a draft, delete it so its stock is not held; if a late payment has already completed it, it is a paid order, so refund or fulfil it.'});
}
const totalsNote=(t:any)=>t?[t.subtotal_minor,t.delivery_minor,t.tax_minor,t.total_minor,t.currency,t.delivery_option||''].join('/'):'none';

// Duplicate clicks and repeated "place the order" return the order already started for the same consented quote.
// Runs under the basket's own lock, the same one every basket change and consent takes, so none can overwrite another.
export async function startCheckout(env:CommerceEnv,basketId:string,{channel='text'}:{channel?:string}={}){
 if(!env.settings.purchases_enabled)throw new BasketError('Buying through the assistant is switched off at the moment. You can still ask about products and orders.','purchases_off',403);
 const started=await env.lock('commerce-basket:'+basketId,async()=>{
  const basket=await env.service.entities.CommerceBasket.get(basketId);
  if(basket.current_order_id){const existing=await env.service.entities.CommerceOrder.get(basket.current_order_id).catch(()=>null);
   if(existing&&!TERMINAL.includes(existing.state)&&existing.quote_hash===basket.consent?.quote_hash)return {order:existing,existing:true};}
  const quote=basket.quote;
  if(!quote||!basket.consent||basket.consent.quote_hash!==quote.hash||Number(quote.version)!==Number(basket.version))throw new BasketError('Please confirm the order summary first.','consent_required',409);
  if(Date.parse(quote.valid_until)<=nowOf(env))throw new BasketError('This summary has expired. Here is an updated one to confirm.','quote_expired',409);
  if(!basket.customer?.email)throw new BasketError('Add your delivery details first.','needs_details');
  const lines:OrderLine[]=basket.lines.map((l:any)=>({variant_id:l.variant_id,product_id:l.product_id,sku:l.sku,title:l.title,variant_title:l.variant_title,quantity:l.quantity,unit_price_minor:l.unit_price_minor}));
  const order=await env.service.entities.CommerceOrder.create({workspace_id:basket.workspace_id,conversation_id:basket.conversation_id,basket_id:basket.id,state:'draft',state_version:1,state_changed_at:iso(nowOf(env)),
   idempotency_key:'engage:'+basket.id+':'+quote.hash,quote_hash:quote.hash,lines,amount_minor:quote.totals.total_minor,currency:quote.totals.currency,totals:quote.totals,
   customer:basket.customer,customer_email_digest:emailDigest(basket.customer.email),store_provider:env.settings.store_provider,payment_mode:env.settings.payment_mode,
   consent:{...basket.consent},channel,payment_status:'none',payment_attempts:0,payment_sessions:[],store_status:'none',confirmed_order_number:'',applied_keys:[],working_until:iso(nowOf(env)+CLAIM_MS)});
  await recordOrderEvent(env,order,{from:'',to:'draft',event:'consent_given',source:'visitor',key:order.idempotency_key,detail:{channel,quote_hash:quote.hash,total:quote.totals.total_minor}});
  await env.service.entities.CommerceBasket.update(basket.id,{status:'checkout',current_order_id:order.id});
  return {order,existing:false};
 });
 if(started.existing)return {order:started.order,next:nextStep(env,started.order),duplicate:true};
 return advance(env,started.order.id,{claimed:true});
}

// Runs the remaining steps from the order's current state. Safe to call again after a crash.
export async function advance(env:CommerceEnv,orderId:string,{claimed=false}={}):Promise<any>{
 let order=claimed?await env.service.entities.CommerceOrder.get(orderId):await claim(env,orderId);
 if(!order){const current=await env.service.entities.CommerceOrder.get(orderId);return {order:current,next:nextStep(env,current),inProgress:true};}
 try{
  const {store,payments}=env.connectors;
  if(order.state==='draft'){
   // Step 6: final stock and price re-check.
   let live;try{live=await store.getVariants(order.lines.map((l:any)=>l.variant_id));}
   catch(error){const next=await cancelWith(env,order,'store_unavailable','Stock check failed: '+failureNote(error),{note:{store_problem:'The store could not be checked just now.'}});return {order:next,next:nextStep(env,next),handover:true};}
   const changes=order.lines.filter((l:any)=>{const v=live.find((x:any)=>x.variant_id===l.variant_id);return !v||!v.purchasable||(v.available!==null&&v.available<l.quantity)||v.price_minor!==l.unit_price_minor;});
   if(changes.length){const unavailable=changes.filter((l:any)=>{const v=live.find((x:any)=>x.variant_id===l.variant_id);return !v||!v.purchasable||(v.available!==null&&v.available<l.quantity);}).map((l:any)=>({line_id:'',title:l.title,variant_title:l.variant_title,available:live.find((x:any)=>x.variant_id===l.variant_id)?.available??0}));
    const priceChanges=changes.filter((l:any)=>{const v=live.find((x:any)=>x.variant_id===l.variant_id);return v&&v.price_minor!==l.unit_price_minor;}).map((l:any)=>({title:l.title,from_minor:l.unit_price_minor,to_minor:live.find((x:any)=>x.variant_id===l.variant_id).price_minor}));
    const next=await cancelWith(env,order,unavailable.length?'stock_changed':'price_changed','Changed before checkout: '+changes.map((l:any)=>l.sku).join(', '),{note:{unavailable,price_changes:priceChanges,lines:(await env.service.entities.CommerceBasket.get(order.basket_id)).lines.map((l:any)=>{const v=live.find((x:any)=>x.variant_id===l.variant_id);return v?{...l,unit_price_minor:v.price_minor,price_checked_at:v.checked_at}:l;})}});
    return {order:next,next:nextStep(env,next),basketChanged:true};}
   // The total for the chosen delivery option, worked out again by the store: it must equal the consented total.
   let again;try{again=await store.quote(order.lines,order.customer,order.totals?.delivery_option||undefined);}
   catch(error){const next=await cancelWith(env,order,'store_unavailable','Total check failed: '+failureNote(error),{note:{store_problem:'The store could not be checked just now.'}});return {order:next,next:nextStep(env,next),handover:true};}
   if(!sameTotals(again,order.totals)||again.total_minor!==order.amount_minor){const next=await totalChanged(env,order,'Total changed before checkout: agreed '+totalsNote(order.totals)+', store '+totalsNote(again));return {order:next,next:nextStep(env,next),basketChanged:true};}
   // Step 7: pending order in the store; one retry with the same key, then handover.
   const reserveUntil=iso(nowOf(env)+Number(env.settings.reservation_minutes||15)*60000);
   let pending:any=null,lastError:any=null;
   // The fresh rate handle goes with the agreed amounts, so the store's order uses the same delivery rate.
   const agreed={...order.totals,delivery_handle:again.delivery_handle||order.totals.delivery_handle||'',delivery_rate_minor:again.delivery_rate_minor??order.totals.delivery_rate_minor};
   for(let attempt=0;attempt<2&&!pending;attempt++){try{pending=await store.createPendingOrder({key:'engage:'+order.id+':pending',engageOrderId:order.id,lines:order.lines,customer:order.customer,reserveUntil,totals:agreed});}catch(error){lastError=error;if(!(error instanceof ConnectorError&&error.retryable))break;}}
   if(!pending&&lastError instanceof ConnectorError&&lastError.code==='total_changed'){
    // The connector deletes its own draft; one it could not delete is cancelled again here, or flagged.
    if((lastError as any).release_failed)await releaseStoreOrder(env,order,String((lastError as any).release_failed),'a total mismatch');
    const next=await totalChanged(env,order,'Store order total differed: '+failureNote(lastError),{storeOrder:true});return {order:next,next:nextStep(env,next),...(next.cancel_reason==='store_total_mismatch'?{handover:true}:{basketChanged:true})};}
   if(pending?.totals&&!sameTotals(pending.totals,order.totals)){await releaseStoreOrder(env,order,pending.store_order_id,'a total mismatch');
    const next=await totalChanged(env,order,'Store order total differed: agreed '+totalsNote(order.totals)+', store '+totalsNote(pending.totals),{storeOrder:true});return {order:next,next:nextStep(env,next),...(next.cancel_reason==='store_total_mismatch'?{handover:true}:{basketChanged:true})};}
   if(!pending){const next=await cancelWith(env,order,'store_order_failed','Pending order failed: '+failureNote(lastError),{note:{store_problem:'The store could not create the order just now.'}});return {order:next,next:nextStep(env,next),handover:true};}
   order=(await transition(env,order.id,'pending',{event:'store_pending_order',source:'store:'+store.manifest.provider,key:'engage:'+order.id+':pending',detail:{number:pending.store_order_number},
    patch:{store_order_id:pending.store_order_id,store_order_number:pending.store_order_number,checkout_url:pending.checkout_url||'',reservation_id:pending.reservation_id||'',reservation_expires_at:pending.reservation_expires_at||'',requested_reserve_until:reserveUntil,store_status:'pending'}})).order;
  }
  if(order.state==='pending'){
   // Step 8: reservation with expiry.
   let held;try{held=await store.reserve({key:'engage:'+order.id+':reserve',storeOrderId:order.store_order_id,lines:order.lines,reserveUntil:order.requested_reserve_until||iso(nowOf(env)+Number(env.settings.reservation_minutes||15)*60000)});}
   catch(error){await releaseStoreOrder(env,order,order.store_order_id,'the reservation failed');
    const next=await cancelWith(env,order,'reserve_failed','Reservation failed: '+failureNote(error),{note:{store_problem:error instanceof ConnectorError&&error.code==='out_of_stock'?error.message:'The store could not hold the items.'}});return {order:next,next:nextStep(env,next),basketChanged:true};}
   order=(await transition(env,order.id,'reserved',{event:'stock_reserved',source:'store:'+store.manifest.provider,key:'engage:'+order.id+':reserve',detail:{expires_at:held.expires_at},patch:{reservation_id:held.reservation_id,reservation_expires_at:held.expires_at}})).order;
  }
  if(order.state==='reserved'&&order.payment_status==='none')order=await startPayment(env,order,nextAttempt(order));
  if(order.state==='cancelled')return {order,next:nextStep(env,order),handover:true};
  return {order,next:nextStep(env,order)};
 }finally{await release(env,orderId);}
}
// The payment window for one attempt: the payment timeout, never past the reservation, raised once to the provider's
// minimum for its hosted page plus PAYMENT_EXPIRY_MARGIN_S (Stripe Checkout: expires_at at least 30 minutes ahead). Worked
// out once, when the attempt is created, in whole seconds, so it never depends on when a call is made or repeated.
// The minimum is measured from the real time (wallMs), because the provider checks it against its own clock; the
// order's clock (createdMs) can be frozen at the start of a slow background sweep.
export function paymentAttemptExpiry({createdMs,wallMs=createdMs,reservationExpiresAt,timeoutMinutes,minSeconds=0}:{createdMs:number;wallMs?:number;reservationExpiresAt?:string;timeoutMinutes:number;minSeconds?:number}){
 const window=Math.min(Date.parse(String(reservationExpiresAt||''))||Infinity,createdMs+Number(timeoutMinutes||30)*60000);
 const floor=minSeconds>0?Math.max(createdMs,wallMs)+(minSeconds+PAYMENT_EXPIRY_MARGIN_S)*1000:0;
 return floor>window?iso(Math.ceil(floor/1000)*1000):iso(Math.floor(window/1000)*1000);
}
// Margin over the provider's minimum, for the time between planning an attempt and the provider receiving the call.
// A stored attempt with less than the minimum itself left is not reused.
export const PAYMENT_EXPIRY_MARGIN_S=30;
// Step 9. On failure the reservation is released and the order cancelled; nothing has been charged.
// Each payment attempt's parameters (expiry, success and cancel addresses) are fixed and stored before the provider is
// called, and a repeat of the same attempt reuses them, so every call with the attempt's Idempotency-Key sends the
// same request. A stored attempt whose expiry is now closer than the provider's minimum (a repeat long after it was
// planned) is marked abandoned and the next attempt, with a new key, is planned instead: the visitor never received
// its payment address, so nothing can have been paid on it.
// The attempt to start now, worked out from the attempts stored on the order (payment_attempts only rises when a
// session opens, so after a crash it can lag behind). The highest attempt, when it was planned and never opened, is
// resumed with its own key; otherwise the next number after every attempt the order has, so a key that was used for
// an abandoned or failed attempt is never used again.
export function nextAttempt(order:any){
 const sessions=order.payment_sessions||[];
 const highest=Math.max(Number(order.payment_attempts)||0,...sessions.map((s:any)=>Number(s.attempt)||0));
 return sessions.some((s:any)=>s.status==='starting'&&Number(s.attempt)===highest)&&highest>0?highest:highest+1;
}
async function startPayment(env:CommerceEnv,order:any,attempt:number){
 const {store,payments}=env.connectors;
 if(env.settings.payment_mode==='store_checkout'){
  const expiresAt=paymentAttemptExpiry({createdMs:nowOf(env),reservationExpiresAt:order.reservation_expires_at,timeoutMinutes:Number(env.settings.payment_timeout_minutes||30)});
  if(!order.checkout_url){await releaseStoreOrder(env,order,order.store_order_id,'the store gave no checkout link');return cancelWith(env,order,'handover_unavailable','The store gave no checkout link.');}
  return (await annotate(env,order.id,{event:'checkout_handover',source:'system',key:'engage:'+order.id+':handover',detail:{expires_at:expiresAt},patch:{payment_status:'awaiting',payment_url:order.checkout_url,payment_expires_at:expiresAt,payment_attempts:1}})).order;
 }
 if(!payments)return cancelWith(env,order,'payment_not_configured','No payment provider is configured.');
 // The amount charged is the consented quote's total and nothing else.
 if(!order.totals||order.amount_minor!==order.totals.total_minor||String(order.currency).toUpperCase()!==String(order.totals.currency).toUpperCase()){
  await releaseStoreOrder(env,order,order.store_order_id,'a payment amount mismatch');
  return totalChanged(env,order,'Payment amount differed from the agreed total: '+order.amount_minor+' against '+totalsNote(order.totals));}
 const mode=env.settings.payment_mode==='stripe_payment_element'?'element':'hosted';
 const minSeconds=mode==='hosted'?Number(payments.manifest.hostedMinExpirySeconds||0):0;
 // The provider checks its minimum against its own clock, so that part is timed from the real time now.
 const wallNow=()=>Math.max(nowOf(env),Date.now());
 let sessions=[...(order.payment_sessions||[])];
 let planned=sessions.find((s:any)=>s.attempt===attempt&&s.status==='starting');
 const stale=(p:any)=>minSeconds>0?Date.parse(p.expires_at)-wallNow()<minSeconds*1000:Date.parse(p.expires_at)<=nowOf(env);
 if(planned&&stale(planned)){
  sessions=sessions.map((s:any)=>s===planned?{...s,status:'abandoned'}:s);
  planned=null;attempt=Math.max(attempt,...sessions.map((s:any)=>Number(s.attempt)||0))+1;
 }else if(!planned){
  // No planned attempt with this number: never reuse the key of an attempt the order already has.
  const highest=Math.max(0,...sessions.map((s:any)=>Number(s.attempt)||0));
  if(highest>=attempt)attempt=highest+1;
 }
 const key='engage:'+order.id+':pay:'+attempt;
 if(!planned){
  const createdMs=nowOf(env),wallMs=wallNow();
  // Not an authorisation token: the return page reads nothing from it and shows no order data. Keyed with the
  // server's secret where one is set, so it cannot be worked out from the order id.
  const secret=process.env.TOKEN_ENCRYPTION_KEY||'';
  const returnToken=secret?createHmac('sha256',secret).update('engage-return:'+key).digest('hex').slice(0,32):randomBytes(16).toString('hex');
  const back=(outcome:string)=>env.baseUrl+'/api/commerce/return?o='+encodeURIComponent(order.id)+'&r='+outcome+'&t='+returnToken;
  planned={id:'',attempt,status:'starting',created_at:iso(createdMs),expires_at:paymentAttemptExpiry({createdMs,wallMs,reservationExpiresAt:order.reservation_expires_at,timeoutMinutes:Number(env.settings.payment_timeout_minutes||30),minSeconds}),
   success_url:back('success'),cancel_url:back('cancel'),return_token_digest:createHash('sha256').update(returnToken).digest('hex')};
  sessions=[...sessions,planned];
  order=(await annotate(env,order.id,{event:'payment_attempt_created',source:'system',key:key+':planned',detail:{attempt,expires_at:planned.expires_at},patch:{payment_sessions:sessions}})).order;
 }
 const expiresAt=planned.expires_at;
 const others=sessions.filter((s:any)=>!(s.attempt===attempt&&s.status==='starting'));
 try{
  const session=await payments.createSession({key,engageOrderId:order.id,amountMinor:order.amount_minor,currency:order.currency,lines:order.lines,totals:order.totals,successUrl:planned.success_url,cancelUrl:planned.cancel_url,expiresAt,email:order.customer?.email||'',mode});
  const opened=[...others,{...planned,id:session.session_id,status:'open',expires_at:session.expires_at||expiresAt}];
  const next=(await annotate(env,order.id,{event:'payment_started',source:'payment:'+payments.manifest.provider,key,detail:{attempt,session:session.session_id},patch:{payment_status:'awaiting',payment_session_id:session.session_id,payment_url:session.url||'',payment_expires_at:session.expires_at||expiresAt,payment_attempts:attempt,payment_sessions:opened,return_token_digest:planned.return_token_digest||''}})).order;
  return Object.assign(next,{_client_secret:session.client_secret||'',_publishable_key:session.publishable_key||''});
 }catch(error){
  await releaseStoreOrder(env,order,order.store_order_id,'payment could not be started');
  return cancelWith(env,order,'payment_provider_unavailable','Payment start failed: '+failureNote(error),{note:{store_problem:'Payment could not be started just now.'},patch:{payment_sessions:[...others,{...planned,status:'not_started'}]}});
 }
}
// Step 10 success. Amount and currency must match the order. Duplicate or reordered events change nothing.
export async function paymentSucceeded(env:CommerceEnv,orderId:string,input:{session_id?:string;transaction_id:string;amount_minor:number;currency:string;source:string;key:string;order_number?:string;paid_at?:string}){
 const order=await env.service.entities.CommerceOrder.get(orderId);
 if(input.amount_minor!==order.amount_minor||String(input.currency).toUpperCase()!==String(order.currency).toUpperCase()){await flagException(env,{kind:'amount_mismatch',order,provider_ref:input.transaction_id,detail:'Provider reported '+formatMoney(input.amount_minor,input.currency)+' for an order of '+formatMoney(order.amount_minor,order.currency)+'.'});return order;}
 if(order.state==='paid'||order.state==='complete'){
  if(order.transaction_id&&input.transaction_id&&order.transaction_id!==input.transaction_id)await flagException(env,{kind:'duplicate_payment',order,provider_ref:input.transaction_id,detail:'A second successful payment was reported for an order that is already paid. Refund one of them.'});
  return order;}
 if(order.state==='cancelled'){await flagException(env,{kind:'paid_after_cancel',order,provider_ref:input.transaction_id,detail:'Payment succeeded after the order was cancelled ('+(order.cancel_reason||'cancelled')+'). Refund or fulfil it.'});return order;}
 if(!['reserved','payment_failed'].includes(order.state)){await flagException(env,{kind:'paid_unexpected_state',order,provider_ref:input.transaction_id,detail:'Payment reported while the order was '+order.state+'.'});return order;}
 const sessions=(order.payment_sessions||[]).map((s:any)=>s.id===input.session_id?{...s,status:'paid'}:s);
 // The delivery estimate is worked out for the moment of payment (that is when the order counts against the cut-off),
 // from the business's rules for the chosen option, and kept on the order; null when no transit days are set. The
 // moment is the provider's own paid time when it reports one (a late webhook, a status check or reconciliation can
 // arrive long after), and now otherwise.
 const paidAt=paidMoment(env,order,input.paid_at),estimate=order.totals?.delivery_option?orderDeliveryEstimate(env.settings,order.totals.delivery_option,paidAt):null;
 let paid=(await transition(env,order.id,'paid',{event:'payment_succeeded',source:input.source,key:input.key,detail:{transaction:input.transaction_id,...(estimate?{delivery_estimate:estimate.earliest+'/'+estimate.latest}:{})},patch:{payment_status:'authorised',transaction_id:input.transaction_id,paid_session_id:input.session_id||'',payment_sessions:sessions,paid_at:iso(paidAt),delivery_estimate:estimate}})).order;
 // Any other payment page still open for this order is closed, so a second charge cannot follow.
 for(const s of sessions)if(s.status==='open'&&s.id!==input.session_id&&env.connectors.payments)await env.connectors.payments.expire(s.id).catch(()=>{});
 paid=await completeOrder(env,paid.id,{order_number:input.order_number});
 return paid;
}
// Step 11 to 14: the store's own order number makes the order Complete. Until then it is Paid and shown as pending.
export async function completeOrder(env:CommerceEnv,orderId:string,{order_number=''}:{order_number?:string}={}){
 const order=await env.service.entities.CommerceOrder.get(orderId);
 if(order.state!=='paid')return order;
 try{
  let number=order_number;
  if(!number){const status=await env.connectors.store.markPaid({key:'engage:'+order.id+':markpaid',storeOrderId:order.store_order_id,transactionId:order.transaction_id,amountMinor:order.amount_minor,currency:order.currency});if(!status.confirmed||!status.order_number)throw new ConnectorError('The store has not confirmed the order yet.');number=status.order_number;}
  const {order:done}=await transition(env,order.id,'complete',{event:'store_confirmed',source:'store:'+env.connectors.store.manifest.provider,key:'engage:'+order.id+':complete',detail:{number},patch:{confirmed_order_number:number,store_status:'confirmed',store_error:''}});
  // The basket starts empty again for anything else the visitor buys in this conversation; the order keeps its lines.
  await env.lock('commerce-basket:'+order.basket_id,async()=>{const basket=await env.service.entities.CommerceBasket.get(order.basket_id);
   if(basket.current_order_id===order.id)await env.service.entities.CommerceBasket.update(basket.id,{status:'open',lines:[],offers:[],quote:null,consent:null,current_order_id:'',price_changes:[],unavailable:[],delivery_problem:'',version:(Number(basket.version)||0)+1});}).catch(()=>{});
  return done;
 }catch(error){
  const {order:pending}=await annotate(env,order.id,{event:'store_update_failed',source:'system',detail:failureNote(error),patch:{store_status:'pending_confirmation',store_error:failureNote(error)}});
  await flagException(env,{kind:'paid_not_confirmed',order:pending,provider_ref:order.transaction_id,detail:'Paid, but the store has not confirmed the order: '+failureNote(error)});
  return pending;
 }
}
// Step 10 failure. Only the current attempt can fail the order; a late failure for an older attempt is ignored.
export async function paymentFailed(env:CommerceEnv,orderId:string,input:{session_id?:string;reason:string;source:string;key:string}){
 const order=await env.service.entities.CommerceOrder.get(orderId);
 if(order.state!=='reserved')return order;
 if(input.session_id&&order.payment_session_id&&input.session_id!==order.payment_session_id)return order;
 const sessions=(order.payment_sessions||[]).map((s:any)=>s.id===input.session_id?{...s,status:'failed'}:s);
 return (await transition(env,order.id,'payment_failed',{event:'payment_failed',source:input.source,key:input.key,detail:input.reason,patch:{payment_status:'declined',payment_failure:String(input.reason||'').slice(0,200),payment_sessions:sessions}})).order;
}
// POST-03: before any retry the earlier attempt is checked with the provider. A paid attempt completes the order
// instead; an attempt whose state cannot be read blocks the retry (no second charge on an uncertain one).
export async function retryPayment(env:CommerceEnv,orderId:string){
 if(!env.settings.purchases_enabled)throw new BasketError('Buying through the assistant is switched off at the moment.','purchases_off',403);
 let order=await env.service.entities.CommerceOrder.get(orderId);
 if(!['payment_failed','reserved'].includes(order.state))throw new BasketError('This order cannot take another payment attempt.','not_retryable',409);
 if(Date.parse(order.reservation_expires_at)<=nowOf(env)){await expireOrder(env,order.id);throw new BasketError('The time to pay for this order has ended and the items have been released.','expired',409);}
 if(env.settings.payment_mode==='store_checkout')return {order,next:nextStep(env,order)};
 const payments=env.connectors.payments!;
 if(order.payment_session_id){
  let status;try{status=await payments.getStatus(order.payment_session_id);}
  catch{await annotate(env,order.id,{event:'payment_status_uncertain',source:'system',detail:'Status check failed before retry',patch:{payment_status:'uncertain'}});
   throw new BasketError('We cannot confirm the earlier payment attempt yet, so we will not start another one. Please wait a minute and check again.','uncertain',409);}
  if(status.status==='paid'){const paid=await paymentSucceeded(env,order.id,{session_id:status.session_id,transaction_id:status.transaction_id,amount_minor:status.amount_minor,currency:status.currency,source:'status-check',key:'status:'+status.session_id+':paid',paid_at:status.paid_at});return {order:paid,next:nextStep(env,paid)};}
  if(status.status==='open'){if(order.state==='reserved'){if(order.payment_status!=='awaiting')order=await reopenSession(env,order);return {order,next:nextStep(env,order)};}await payments.expire(order.payment_session_id).catch(()=>{});}
 }
 const claimed=await claim(env,order.id);if(!claimed)return {order,next:nextStep(env,order),inProgress:true};
 try{
  const attempt=Math.max(2,nextAttempt(order));
  if(order.state==='payment_failed')order=(await transition(env,order.id,'reserved',{event:'payment_retry',source:'visitor',key:'engage:'+order.id+':retry:'+attempt,patch:{payment_status:'none'}})).order;
  else order=(await annotate(env,order.id,{event:'payment_retry',source:'visitor',patch:{payment_status:'none'}})).order;
  const next=await startPayment(env,order,attempt);
  return {order:next,next:nextStep(env,next)};
 }finally{await release(env,order.id);}
}
// Cancels an unfinished order. A payment page that may have been used is checked first: if it was paid the order
// completes instead of being cancelled.
export async function cancelOrder(env:CommerceEnv,orderId:string,reason:string,source='visitor'){
 const order=await env.service.entities.CommerceOrder.get(orderId);
 if(TERMINAL.includes(order.state)||order.state==='paid')return order;
 if(order.payment_session_id&&env.connectors.payments){
  let status=null;try{status=await env.connectors.payments.getStatus(order.payment_session_id);}catch{
   await annotate(env,order.id,{event:'payment_status_uncertain',source:'system',detail:'Status check failed before cancel',patch:{payment_status:'uncertain'}});
   throw new BasketError('We cannot confirm the payment attempt yet, so the order stays open for now. Please check again in a minute.','uncertain',409);}
  if(status.status==='paid')return paymentSucceeded(env,order.id,{session_id:status.session_id,transaction_id:status.transaction_id,amount_minor:status.amount_minor,currency:status.currency,source:'status-check',key:'status:'+status.session_id+':paid',paid_at:status.paid_at});
  if(status.status==='open')await env.connectors.payments.expire(order.payment_session_id).catch(()=>{});
 }
 if(order.store_order_id)await releaseStoreOrder(env,order,order.store_order_id,'the order was cancelled');
 try{return await cancelWith(env,order,reason,'Cancelled by '+source);}catch(error){if(error instanceof TransitionError)return env.service.entities.CommerceOrder.get(orderId);throw error;}
}
export const expireOrder=(env:CommerceEnv,orderId:string)=>cancelOrder(env,orderId,'reservation_expired','system');

// The order's last payment page is still open with the provider, but the order was left between attempts (a crash
// after a retry began): the visitor is pointed back at that page, and an attempt planned since, which the visitor
// never saw, is abandoned rather than started, so there are never two pages to pay on.
async function reopenSession(env:CommerceEnv,order:any){
 const sessions=(order.payment_sessions||[]).map((s:any)=>s.status==='starting'?{...s,status:'abandoned'}:s);
 return (await annotate(env,order.id,{event:'payment_resumed',source:'system',detail:{session:order.payment_session_id},patch:{payment_status:'awaiting',payment_sessions:sessions}})).order;
}
// A reserved order left with no payment under way. The last session's real status is checked with the provider
// first: paid completes the order, open points the visitor back at it; otherwise the payment starts (or a planned
// attempt resumes). A status that cannot be read leaves the order for the next sweep.
async function resumePayment(env:CommerceEnv,orderId:string){
 if(!await claim(env,orderId))return null;
 try{
  const order=await env.service.entities.CommerceOrder.get(orderId);
  if(order.state!=='reserved'||order.payment_status!=='none')return order;
  const payments=env.connectors.payments;
  if(env.settings.payment_mode!=='store_checkout'&&payments&&order.payment_session_id){
   const status=await payments.getStatus(order.payment_session_id);
   if(status.status==='paid')return paymentSucceeded(env,order.id,{session_id:status.session_id,transaction_id:status.transaction_id,amount_minor:status.amount_minor,currency:status.currency,source:'status-check',key:'status:'+status.session_id+':paid',paid_at:status.paid_at});
   if(status.status==='open')return reopenSession(env,order);
  }
  return startPayment(env,order,nextAttempt(order));
 }finally{await release(env,orderId);}
}

// Background sweep (and on every read): expired reservations are released; orders left half way by a crash resume or,
// once their reservation time has passed, are cancelled.
export async function sweepWorkspace(env:CommerceEnv,workspaceId:string){
 const t=nowOf(env),out={expired:0,resumed:0,errors:0};
 const rows=await env.service.entities.CommerceOrder.filter({workspace_id:workspaceId,state:{$in:['draft','pending','reserved','payment_failed']}},'-created_date',500);
 for(const order of rows){
  try{
   if(['reserved','payment_failed'].includes(order.state)&&order.reservation_expires_at&&Date.parse(order.reservation_expires_at)<=t){await expireOrder(env,order.id);out.expired++;continue;}
   if(['draft','pending'].includes(order.state)&&(!order.working_until||Date.parse(order.working_until)<=t)){
    const age=t-Date.parse(order.created_date||order.state_changed_at);
    if(age>Number(env.settings.reservation_minutes||15)*60000){await cancelOrder(env,order.id,'interrupted','system');out.expired++;}
    else{await advance(env,order.id);out.resumed++;}
   }
   else if(order.state==='reserved'&&order.payment_status==='none'&&(!order.working_until||Date.parse(order.working_until)<=t)){if(await resumePayment(env,order.id))out.resumed++;}
  }catch{out.errors++;}
 }
 return out;
}
// What the visitor sees next. Wording never claims more than the authoritative state.
export function nextStep(env:CommerceEnv|{settings:any},order:any){
 const until=clock(order.reservation_expires_at);
 const state=order.state as OrderState;
 // Only an estimate stored on the paid order is ever shown; it is never worked out here or guessed.
 const estimate=['paid','complete'].includes(state)?deliveryEstimateText(order.delivery_estimate):'';
 const base={order_id:order.id,state,state_label:STATE_LABELS[state],total:formatMoney(order.amount_minor,order.currency),pending_number:order.store_order_number||'',order_number:state==='complete'?order.confirmed_order_number:'',reserved_until:until,delivery_estimate:estimate};
 if(state==='draft'||state==='pending')return {...base,type:'working',message:'Creating your order with the store…'};
 if(state==='reserved'&&order.payment_status==='awaiting'){
  const element=env.settings.payment_mode==='stripe_payment_element';
  return {...base,type:element?'payment_element':'redirect',url:order.payment_url||'',client_secret:order._client_secret||'',publishable_key:order._publishable_key||'',provider:env.settings.payment_mode==='store_checkout'?'store':env.settings.payment_mode==='test_payment'?'test':'stripe',
   message:(env.settings.payment_mode==='store_checkout'?'Your items are held until '+until+'. Finish on the store’s own checkout page, which opens in a new tab.':element?'Your items are held until '+until+'. Enter your payment details in the secure Stripe form below.':'Your items are held until '+until+'. Pay on the secure payment page, which opens in a new tab.')+' Come back to this chat afterwards.'};}
 if(state==='reserved')return {...base,type:'working',message:'Starting your payment…'};
 if(state==='payment_failed')return {...base,type:'payment_failed',can_retry:Date.parse(order.reservation_expires_at)>Date.now(),message:'The payment did not go through. Your items are still held until '+until+', so you can try again or use another payment method.'};
 if(state==='paid')return {...base,type:'pending_confirmation',message:'Payment received. Your order is waiting for confirmation from the store. The order number will appear here as soon as the store confirms it, and the store will email you.'+(estimate?' '+estimate+'.':'')};
 if(state==='complete')return {...base,type:'confirmed',message:'Your order is confirmed. Order number '+order.confirmed_order_number+'.'+(estimate?' '+estimate+'.':'')+' The store will send your confirmation email.'};
 const reasons:Record<string,string>={reservation_expired:'The time to pay ended, so the items were released. Nothing was charged.',stock_changed:'Some items changed just before checkout, so nothing was ordered or charged. Please check your basket.',price_changed:'A price changed just before checkout, so nothing was ordered or charged. Please check the new total.',total_changed:'The store worked out a different total just before checkout, so nothing was ordered or charged. Please check the new summary and confirm it again.',store_total_mismatch:'The store’s checkout total did not match the summary, so nothing was ordered or charged. A member of the team will help you finish this order.',reserve_failed:'The store could not hold the items, so nothing was ordered or charged. Please check your basket.',store_order_failed:'The store could not create the order just now. Nothing was charged. A member of the team can help you finish it.',store_unavailable:'The store could not be checked just now. Nothing was charged. A member of the team can help you finish it.',payment_provider_unavailable:'Payment could not be started just now, so the items were released. Nothing was charged. A member of the team can help you.',visitor_cancelled:'You cancelled this order. Nothing was charged.'};
 return {...base,type:'cancelled',message:reasons[order.cancel_reason]||'This order was cancelled. Nothing was charged.'};
}
