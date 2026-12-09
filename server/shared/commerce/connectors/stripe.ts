// Commerce v0.7: the retailer's own Stripe account. The retailer gives Engage a restricted key (or secret key) and the
// signing secret of a webhook endpoint pointing at Engage. Funds settle to the retailer; Engage never holds a card number,
// only Stripe's session and payment IDs. Card details are entered only on Stripe's hosted Checkout page or in Stripe's
// Payment Element (Stripe's own secure fields), which offer cards, Apple Pay and Google Pay where the retailer's Stripe
// account, the browser and the device allow, and run 3D Secure when the bank asks for it.
// Every create call carries an Idempotency-Key, so a retry never starts a second payment for the same attempt.
// Restricted key permissions needed: Checkout Sessions write, Payment Intents write, Events read.
// Built from Stripe's documented request and response shapes; not yet run against a Stripe test account.
import {PaymentConnector,PaymentStatus,OrderLine,Totals} from './types.ts';
import {ConnectorError,CALL_TIMEOUT_MS} from './types.ts';

export const STRIPE_API_VERSION='2024-06-20';
// Stripe Checkout: expires_at must be at least 30 minutes after the session is created. orders.ts adds a margin
// (PAYMENT_EXPIRY_MARGIN_S) when it plans an attempt, and does not reuse a planned attempt with less than this left.
export const STRIPE_CHECKOUT_MIN_EXPIRY_SECONDS=1800;
export const validStripeSecret=(key:string)=>/^(?:sk|rk)_(?:test|live)_[A-Za-z0-9]{10,}$/.test(String(key||''));
export const validStripePublishable=(key:string)=>/^pk_(?:test|live)_[A-Za-z0-9]{10,}$/.test(String(key||''));
export const validWebhookSecret=(key:string)=>/^whsec_[A-Za-z0-9+/=]{10,}$/.test(String(key||''));
export const stripeLiveMode=(key:string)=>/_live_/.test(String(key||''));

export function formEncode(value:any,prefix='',out:string[]=[]){
 if(value===undefined||value===null)return out;
 if(Array.isArray(value))value.forEach((item,i)=>formEncode(item,prefix+'['+i+']',out));
 else if(typeof value==='object')for(const [k,v] of Object.entries(value))formEncode(v,prefix?prefix+'['+k+']':k,out);
 else out.push(encodeURIComponent(prefix)+'='+encodeURIComponent(String(value)));
 return out;
}
export function stripeConnector({secretKey,publishableKey='',fetch:doFetch=globalThis.fetch}:{secretKey:string;publishableKey?:string;fetch?:typeof fetch}):PaymentConnector{
 if(!validStripeSecret(secretKey))throw new ConnectorError('The Stripe key must be a secret or restricted key.',false,'config');
 async function call(method:'GET'|'POST',path:string,body?:any,key?:string){
  let response:Response;
  const headers:Record<string,string>={Authorization:'Bearer '+secretKey,'Stripe-Version':STRIPE_API_VERSION};
  if(body)headers['Content-Type']='application/x-www-form-urlencoded';
  if(key)headers['Idempotency-Key']=key;
  try{response=await doFetch('https://api.stripe.com/v1/'+path,{method,headers,body:body?formEncode(body).join('&'):undefined,signal:AbortSignal.timeout(CALL_TIMEOUT_MS)});}
  catch{throw new ConnectorError('Stripe did not answer in time.');}
  const data:any=await response.json().catch(()=>({}));
  if(response.status===401||response.status===403)throw new ConnectorError('Stripe refused the key. Check it in Shop and payments.',false,'auth');
  if(response.status===429||response.status>=500)throw new ConnectorError('Stripe is busy or unavailable ('+response.status+').');
  if(!response.ok)throw new ConnectorError('Stripe: '+String(data?.error?.message||'request refused').slice(0,200),false,data?.error?.code||'rejected');
  return data;
 }
 // When the payment succeeded: the charge's created time, read from an expanded payment intent's latest_charge.
 const chargedAt=(p:any)=>{const c=p&&typeof p==='object'?p.latest_charge:null;return c&&typeof c==='object'&&Number(c.created)>0&&c.paid!==false?{paid_at:new Date(Number(c.created)*1000).toISOString()}:{};};
 const sessionStatus=(s:any):PaymentStatus=>({session_id:s.id,
  status:s.payment_status==='paid'||s.payment_status==='no_payment_required'?'paid':s.status==='expired'?'expired':s.status==='complete'?'unpaid':'open',
  transaction_id:typeof s.payment_intent==='string'?s.payment_intent:s.payment_intent?.id||'',amount_minor:Number(s.amount_total)||0,currency:String(s.currency||'').toUpperCase(),engage_order_id:s.metadata?.engage_order_id||s.client_reference_id||'',...chargedAt(s.payment_intent)});
 const intentStatus=(p:any):PaymentStatus=>({session_id:p.id,status:p.status==='succeeded'?'paid':p.status==='canceled'?'expired':p.last_payment_error?'failed':'open',transaction_id:p.id,amount_minor:Number(p.amount)||0,currency:String(p.currency||'').toUpperCase(),engage_order_id:p.metadata?.engage_order_id||'',...chargedAt(p)});
 const lineItems=(lines:OrderLine[],currency:string)=>lines.map(l=>({quantity:l.quantity,price_data:{currency:currency.toLowerCase(),unit_amount:l.unit_price_minor,product_data:{name:(l.title+(l.variant_title?' ('+l.variant_title+')':'')).slice(0,200)}}}));
 // Delivery (and any tax the store adds on top) as one line, so Stripe's total is exactly the consented order total.
 // With the consented quote, that line is the quote's own delivery option and tax, and nothing else: the quote's total
 // must equal the amount, and the lines plus delivery plus tax must add up to it, or no session is created.
 const extra=(lines:OrderLine[],amountMinor:number,currency:string,totals?:Totals)=>{const goods=lines.reduce((sum,l)=>sum+l.unit_price_minor*l.quantity,0);
  if(totals){const added=totals.delivery_minor+(totals.tax_included?0:totals.tax_minor);
   if(totals.total_minor!==amountMinor||String(totals.currency).toUpperCase()!==String(currency).toUpperCase()||goods+added!==amountMinor)throw new ConnectorError('The payment does not match the agreed total.',false,'amount_mismatch');
   return added>0?[{quantity:1,price_data:{currency:currency.toLowerCase(),unit_amount:added,product_data:{name:totals.delivery_minor?(totals.delivery_label||'Delivery').slice(0,180)+(totals.tax_included||!totals.tax_minor?'':' and tax'):'Tax'}}}]:[];}
  const rest=amountMinor-goods;
  return rest>0?[{quantity:1,price_data:{currency:currency.toLowerCase(),unit_amount:rest,product_data:{name:'Delivery and charges'}}}]:[];};
 return {
  manifest:{provider:'stripe',label:'Stripe (retailer account)',kind:'payment',paymentMethods:['card','apple_pay','google_pay'],hostedPayment:true,hostedMinExpirySeconds:STRIPE_CHECKOUT_MIN_EXPIRY_SECONDS,paymentElement:!!publishableKey,threeDSecure:true,webhooks:['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','payment_intent.succeeded','payment_intent.payment_failed'],idempotentCalls:true,sandbox:false,notes:['Funds settle to the retailer’s Stripe account.','Apple Pay and Google Pay appear only where the retailer has enabled them in Stripe and the visitor’s browser and device support them.']},
  async createSession({key,engageOrderId,amountMinor,currency,lines,totals,successUrl,cancelUrl,expiresAt,email,mode}){
   if(totals&&(totals.total_minor!==amountMinor||String(totals.currency).toUpperCase()!==String(currency).toUpperCase()))throw new ConnectorError('The payment does not match the agreed total.',false,'amount_mismatch');
   if(mode==='element'){
    const p=await call('POST','payment_intents',{amount:amountMinor,currency:currency.toLowerCase(),automatic_payment_methods:{enabled:true},receipt_email:email||undefined,metadata:{engage_order_id:engageOrderId},description:'Order '+engageOrderId},key);
    return {session_id:p.id,client_secret:p.client_secret,publishable_key:publishableKey,expires_at:expiresAt};}
   // expires_at is sent exactly as the caller fixed it for this attempt (orders.ts raises it once to Stripe's 30 minute
   // minimum, manifest.hostedMinExpirySeconds, plus a margin), never worked out from the clock here: a retry with the same
   // Idempotency-Key must send identical parameters or Stripe refuses it. Engage still releases stock at its own
   // reservation time.
   const expires=Math.floor(Date.parse(expiresAt)/1000);
   if(!Number.isFinite(expires))throw new ConnectorError('The payment page needs an expiry time.',false,'config');
   const s=await call('POST','checkout/sessions',{mode:'payment',line_items:[...lineItems(lines,currency),...extra(lines,amountMinor,currency,totals)],client_reference_id:engageOrderId,metadata:{engage_order_id:engageOrderId},payment_intent_data:{metadata:{engage_order_id:engageOrderId}},customer_email:email||undefined,success_url:successUrl,cancel_url:cancelUrl,expires_at:expires},key);
   if(Number(s.amount_total)!==amountMinor)throw new ConnectorError('Stripe calculated a different total.',false,'amount_mismatch');
   return {session_id:s.id,url:s.url,expires_at:new Date(expires*1000).toISOString()};},
  async getStatus(id){return id.startsWith('pi_')?intentStatus(await call('GET','payment_intents/'+encodeURIComponent(id)+'?expand[]=latest_charge')):sessionStatus(await call('GET','checkout/sessions/'+encodeURIComponent(id)+'?expand[]=payment_intent.latest_charge'));},
  async expire(id){
   if(id.startsWith('pi_')){await call('POST','payment_intents/'+encodeURIComponent(id)+'/cancel',{},'expire:'+id).catch((e:any)=>{if(e.retryable)throw e;});return;}
   await call('POST','checkout/sessions/'+encodeURIComponent(id)+'/expire',{},'expire:'+id).catch((e:any)=>{if(e.retryable)throw e;});},
  async listTransactions(since){const created=Math.floor(Date.parse(since)/1000);const out:PaymentStatus[]=[];let after='';
   for(let page=0;page<10;page++){const data=await call('GET','checkout/sessions?limit=100&created[gte]='+created+'&expand[]=data.payment_intent.latest_charge'+(after?'&starting_after='+after:''));
    out.push(...data.data.map(sessionStatus).filter((s:PaymentStatus)=>s.status==='paid'));if(!data.has_more)break;after=data.data[data.data.length-1].id;}
   return out;},
 };
}
