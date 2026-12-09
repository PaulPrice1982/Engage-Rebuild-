// Commerce v0.7: per-workspace Shop and payments settings and the connectors they select.
// Purchases are a separate switch from the assistant (OPS-03): with purchases off, the assistant still answers product,
// stock and order-status questions and offers support; it only stops baskets and checkout.
import {tenantCapability} from '../capabilities.ts';
import {openCredential} from './credentials.ts';
import {testConnectors} from './connectors/test-store.ts';
import {shopifyConnector} from './connectors/shopify.ts';
import {stripeConnector} from './connectors/stripe.ts';
import {StoreConnector,PaymentConnector} from './connectors/types.ts';
import {ConnectorError} from './connectors/types.ts';
import {deliveryRules} from './delivery-date.ts';

export const PAYMENT_MODES=['stripe_checkout','stripe_payment_element','store_checkout','test_payment'] as const;
export type PaymentMode=typeof PAYMENT_MODES[number];
export const PAYMENT_MODE_LABELS:Record<PaymentMode,string>={stripe_checkout:'Stripe hosted Checkout (retailer’s Stripe account)',stripe_payment_element:'Stripe Payment Element in the chat window (retailer’s Stripe account)',store_checkout:'Hand over to the store’s own checkout',test_payment:'Test payments (no money moves)'};
// Defaults are deliberately short; the spec asks the retailer for their own numbers. Limits keep a stuck reservation
// from holding stock for long or a payment page from being reused much later.
export const TIMEOUT_LIMITS={reservation_minutes:[5,120,15],payment_timeout_minutes:[5,120,30]} as const;
export const DEFAULT_SETTINGS={purchases_enabled:false,store_provider:'test',payment_mode:'test_payment' as PaymentMode,reservation_minutes:15,payment_timeout_minutes:30,upsell_enabled:true,terms_url:'',returns_url:''};
export const CREDENTIAL_FIELDS=['shopify_token','shopify_webhook_secret','stripe_secret','stripe_webhook_secret','test_webhook_secret'] as const;

export const commerceAvailable=(workspace:any,env:any=process.env)=>tenantCapability(workspace,'commerce_v1',env);
export async function readSettings(service:any,workspaceId:string){
 const row=(await service.entities.CommerceSettings.filter({workspace_id:workspaceId},'-created_date',1))[0];
 return row?{...DEFAULT_SETTINGS,...row}:{...DEFAULT_SETTINGS,workspace_id:workspaceId};
}
// What the console and widget may see: never a credential, only whether each is set and its last four characters.
export function publicSettings(settings:any){
 const out:any={};
 for(const key of ['purchases_enabled','store_provider','payment_mode','reservation_minutes','payment_timeout_minutes','upsell_enabled','terms_url','returns_url','shopify_shop_domain','stripe_publishable_key','stripe_live_mode','last_reconciled_at','updated_at','updated_by'])out[key]=settings[key]??null;
 // Delivery estimate rules (dispatch days, cut-off, processing days, transit days per option, close-downs), with the
 // defaults filled in. Stored in the settings record's JSON as `delivery`; no column of its own.
 out.delivery=deliveryRules(settings);
 for(const name of CREDENTIAL_FIELDS){out[name+'_set']=!!settings[name+'_cipher'];out[name+'_hint']=settings[name+'_hint']||'';}
 return out;
}
export function credential(settings:any,name:typeof CREDENTIAL_FIELDS[number]){
 const sealed=settings[name+'_cipher'];
 if(!sealed)return '';
 return openCredential(settings.workspace_id,name,sealed);
}
// Connectors for a workspace. Tests and the reconciliation job pass `override` to use fixtures.
export type ConnectorSet={store:StoreConnector;payments:PaymentConnector|null;test?:ReturnType<typeof testConnectors>};
export function connectorsFor(service:any,settings:any,{baseUrl=process.env.PUBLIC_ORIGIN||'',fetch,now}:{baseUrl?:string;fetch?:typeof globalThis.fetch;now?:()=>number}={}):ConnectorSet{
 const test=testConnectors({service,workspaceId:settings.workspace_id,baseUrl,now});
 let store:StoreConnector;
 if(settings.store_provider==='shopify'){
  const token=credential(settings,'shopify_token');
  if(!token||!settings.shopify_shop_domain)throw new ConnectorError('Shopify is not connected yet.',false,'not_connected');
  store=shopifyConnector({shop:settings.shopify_shop_domain,token,fetch,now});
 }else store=test.store;
 let payments:PaymentConnector|null=null;
 if(settings.payment_mode==='stripe_checkout'||settings.payment_mode==='stripe_payment_element'){
  const secretKey=credential(settings,'stripe_secret');
  if(!secretKey)throw new ConnectorError('Stripe is not connected yet.',false,'not_connected');
  payments=stripeConnector({secretKey,publishableKey:settings.stripe_publishable_key||'',fetch});
 }else if(settings.payment_mode==='test_payment')payments=test.payments;
 return {store,payments,test};
}
// Settings that cannot take a purchase end to end are reported, so the console can explain them and the assistant
// can say purchases are not available instead of failing half way.
export function readiness(settings:any){
 const problems:string[]=[];
 if(settings.store_provider==='shopify'&&(!settings.shopify_token_cipher||!settings.shopify_shop_domain))problems.push('Connect Shopify.');
 if(settings.store_provider==='shopify'&&!settings.shopify_webhook_secret_cipher)problems.push('Add the Shopify webhook secret so paid orders can be confirmed.');
 if(String(settings.payment_mode).startsWith('stripe_')&&!settings.stripe_secret_cipher)problems.push('Connect Stripe.');
 if(String(settings.payment_mode).startsWith('stripe_')&&!settings.stripe_webhook_secret_cipher)problems.push('Add the Stripe webhook signing secret.');
 if(settings.payment_mode==='stripe_payment_element'&&!settings.stripe_publishable_key)problems.push('Add the Stripe publishable key for the Payment Element.');
 if(settings.payment_mode==='test_payment'&&settings.store_provider!=='test')problems.push('Test payments can only be used with the test store.');
 return {ready:problems.length===0,problems};
}
