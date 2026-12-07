// Commerce v0.7: the retailer's own Stripe account. The retailer gives Engage a restricted key (or secret key) and the
// signing secret of a webhook endpoint pointing at Engage. Funds settle to the retailer; Engage never holds a card number,
// only Stripe's session and payment IDs. Card details are entered only on Stripe's hosted Checkout page or in Stripe's
// Payment Element (Stripe's own secure fields), which offer cards, Apple Pay and Google Pay where the retailer's Stripe
// account, the browser and the device allow, and run 3D Secure when the bank asks for it.
// Every create call carries an Idempotency-Key, so a retry never starts a second payment for the same attempt.
// Restricted key permissions needed: Checkout Sessions write, Payment Intents write, Events read.
// Built from Stripe's documented request and response shapes; not yet run against a Stripe test account.
import {PaymentConnector,PaymentStatus,OrderLine} from './types.ts';
import {ConnectorError,CALL_TIMEOUT_MS} from './types.ts';

export const STRIPE_API_VERSION='2024-06-20';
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
 const sessionStatus=(s:any):PaymentStatus=>({session_id:s.id,
  status:s.payment_status==='paid'||s.payment_status==='no_payment_required'?'paid':s.status==='expired'?'expired':s.status==='complete'?'unpaid':'open',
  transaction_id:typeof s.payment_intent==='string'?s.payment_intent:s.payment_intent?.id||'',amount_minor:Number(s.amount_total)||0,currency:String(s.currency||'').toUpperCase(),engage_order_id:s.metadata?.engage_order_id||s.client_reference_id||''});
 const intentStatus=(p:any):PaymentStatus=>({session_id:p.id,status:p.status==='succeeded'?'paid':p.status==='canceled'?'expired':p.last_payment_error?'failed':'open',transaction_id:p.id,amount_minor:Number(p.amount)||0,currency:String(p.currency||'').toUpperCase(),engage_order_id:p.metadata?.engage_order_id||''});
 const lineItems=(lines:OrderLine[],currency:string)=>lines.map(l=>({quantity:l.quantity,price_data:{currency:currency.toLowerCase(),unit_amount:l.unit_price_minor,product_data:{name:(l.title+(l.variant_title?' ('+l.variant_title+')':'')).slice(0,200)}}}));
 // Delivery (and any tax the store adds on top) as one line, so Stripe's total is exactly the consented order total.
 const extra=(lines:OrderLine[],amountMinor:number,currency:string)=>{const rest=amountMinor-lines.reduce((sum,l)=>sum+l.unit_price_minor*l.quantity,0);
  return rest>0?[{quantity:1,price_data:{currency:currency.toLowerCase(),unit_amount:rest,product_data:{name:'Delivery and charges'}}}]:[];};
 return {
  manifest:{provider:'stripe',label:'Stripe (retailer account)',kind:'payment',paymentMethods:['card','apple_pay','google_pay'],hostedPayment:true,paymentElement:!!publishableKey,threeDSecure:true,webhooks:['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','payment_intent.succeeded','payment_intent.payment_failed'],idempotentCalls:true,sandbox:false,notes:['Funds settle to the retailer’s Stripe account.','Apple Pay and Google Pay appear only where the retailer has enabled them in Stripe and the visitor’s browser and device support them.']},
  async createSession({key,engageOrderId,amountMinor,currency,lines,successUrl,cancelUrl,expiresAt,email,mode}){
   if(mode==='element'){
    const p=await call('POST','payment_intents',{amount:amountMinor,currency:currency.toLowerCase(),automatic_payment_methods:{enabled:true},receipt_email:email||undefined,metadata:{engage_order_id:engageOrderId},description:'Order '+engageOrderId},key);
    return {session_id:p.id,client_secret:p.client_secret,publishable_key:publishableKey,expires_at:expiresAt};}
   // Stripe Checkout sessions must stay open at least 30 minutes; Engage still releases stock at its own reservation time.
   const expires=Math.max(Math.floor(Date.parse(expiresAt)/1000),Math.floor(Date.now()/1000)+1830);
   const s=await call('POST','checkout/sessions',{mode:'payment',line_items:[...lineItems(lines,currency),...extra(lines,amountMinor,currency)],client_reference_id:engageOrderId,metadata:{engage_order_id:engageOrderId},payment_intent_data:{metadata:{engage_order_id:engageOrderId}},customer_email:email||undefined,success_url:successUrl,cancel_url:cancelUrl,expires_at:expires},key);
   if(Number(s.amount_total)!==amountMinor)throw new ConnectorError('Stripe calculated a different total.',false,'amount_mismatch');
   return {session_id:s.id,url:s.url,expires_at:new Date(expires*1000).toISOString()};},
  async getStatus(id){return id.startsWith('pi_')?intentStatus(await call('GET','payment_intents/'+encodeURIComponent(id))):sessionStatus(await call('GET','checkout/sessions/'+encodeURIComponent(id)));},
  async expire(id){
   if(id.startsWith('pi_')){await call('POST','payment_intents/'+encodeURIComponent(id)+'/cancel',{},'expire:'+id).catch((e:any)=>{if(e.retryable)throw e;});return;}
   await call('POST','checkout/sessions/'+encodeURIComponent(id)+'/expire',{},'expire:'+id).catch((e:any)=>{if(e.retryable)throw e;});},
  async listTransactions(since){const created=Math.floor(Date.parse(since)/1000);const out:PaymentStatus[]=[];let after='';
   for(let page=0;page<10;page++){const data=await call('GET','checkout/sessions?limit=100&created[gte]='+created+(after?'&starting_after='+after:''));
    out.push(...data.data.map(sessionStatus).filter((s:PaymentStatus)=>s.status==='paid'));if(!data.has_more)break;after=data.data[data.data.length-1].id;}
   return out;},
 };
}
