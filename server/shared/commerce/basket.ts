// Commerce v0.7: one authoritative basket per conversation, shared by text, voice and the on-screen basket (COM-04).
// Every change is made under the basket's lock against the version the caller last saw, so two channels changing the
// basket at once cannot overwrite each other: the second is told the basket changed and shown the current one.
// Any change clears the quote and any consent given for it (PAY-03). A quote is built only from prices and stock read
// live from the store at that moment, and its hash covers every line, price, delivery charge, tax and the total, so a
// changed price or quantity can never ride on consent given for an earlier total (COM-05).
import {createHash,randomBytes} from 'node:crypto';
import {CommerceContext} from './state-machine.ts';
import {nowOf} from './state-machine.ts';
import {StoreConnector,Variant,Totals,Customer} from './connectors/types.ts';
import {ConnectorError} from './connectors/types.ts';
import {formatMoney} from './money.ts';
import {estimatedDelivery,deliveryEstimateText} from './delivery-date.ts';

export const MAX_LINES=20,MAX_QUANTITY=20,QUOTE_VALID_MINUTES=10;
export class BasketError extends Error{constructor(message:string,public code='invalid',public status=400){super(message);}}

export async function getBasket(ctx:CommerceContext,workspaceId:string,conversationId:string,create=false){
 const rows=await ctx.service.entities.CommerceBasket.filter({workspace_id:workspaceId,conversation_id:conversationId},'-created_date',1);
 if(rows[0]||!create)return rows[0]||null;
 return ctx.lock('commerce-basket-create:'+conversationId,async()=>{
  const again=(await ctx.service.entities.CommerceBasket.filter({workspace_id:workspaceId,conversation_id:conversationId},'-created_date',1))[0];
  return again||ctx.service.entities.CommerceBasket.create({workspace_id:workspaceId,conversation_id:conversationId,status:'open',version:0,lines:[],products_shown:[],offers:[],quote:null,consent:null,current_order_id:'',status_checks:0});
 });
}
// Applies `change` to the freshly read basket. `expectedVersion` (when given) must match, else BasketError 409.
const lineKey=(lines:any)=>JSON.stringify((Array.isArray(lines)?lines:[]).map((l:any)=>[l.variant_id,Number(l.quantity)]).sort());
const addressKey=(c:any)=>JSON.stringify(c?[c.address1||'',c.address2||'',c.city||'',String(c.postcode||'').toUpperCase().replace(/\s/g,''),String(c.country||'').toUpperCase()]:null);
// Compared with keys taken before the change runs, since a change may edit the basket's own line objects in place.
const basketKeys=(b:any)=>({lines:lineKey(b.lines),customer:addressKey(b.customer),option:String(b.delivery_option||'')});
const basketChanged=(before:any,patch:any)=>('lines' in patch&&lineKey(patch.lines)!==before.lines)||('customer' in patch&&addressKey(patch.customer)!==before.customer)||('delivery_option' in patch&&String(patch.delivery_option||'')!==before.option);
export async function changeBasket(ctx:CommerceContext,basketId:string,expectedVersion:number|undefined,change:(basket:any)=>any,{clearsConsent=true}={}){
 return ctx.lock('commerce-basket:'+basketId,async()=>{
  const basket=await ctx.service.entities.CommerceBasket.get(basketId);
  if(expectedVersion!==undefined&&expectedVersion!==null&&Number(expectedVersion)!==Number(basket.version))throw new BasketError('Your basket was changed in another part of the conversation. Here is the current basket.','stale',409);
  if(basket.status==='checkout'&&clearsConsent)throw new BasketError('Checkout has started for this basket. Cancel the payment first to change it.','locked',409);
  const before=basketKeys(basket);
  const patch=change(basket)||{};
  // A different basket (lines, address or delivery option) is a fresh start after a store total handover: the block and
  // the mismatch count are cleared along with the consent. A re-quote of the same lines (new prices) is not a change.
  const changed=clearsConsent&&(basket.checkout_blocked||basket.store_total_mismatches)&&basketChanged(before,patch);
  return ctx.service.entities.CommerceBasket.update(basket.id,{...(clearsConsent?{version:(Number(basket.version)||0)+1,quote:null,consent:null}:{}),...(changed?{checkout_blocked:false,store_total_mismatches:0}:{}),...patch});
 });
}
const lineFrom=(v:Variant,quantity:number,upsell:boolean)=>({line_id:'l_'+randomBytes(5).toString('hex'),variant_id:v.variant_id,product_id:v.product_id,sku:v.sku,title:v.title,variant_title:v.variant_title,quantity,unit_price_minor:v.price_minor,currency:v.currency,price_checked_at:v.checked_at,upsell});
// The variant must have been read from the store in this call; it is never taken from the model or the browser.
export function addLine(basket:any,variant:Variant,quantity:number,{upsell=false}={}){
 if(!Number.isInteger(quantity)||quantity<1||quantity>MAX_QUANTITY)throw new BasketError('Choose a quantity from 1 to '+MAX_QUANTITY+'.');
 if(!variant.purchasable)throw new BasketError(variant.title+(variant.variant_title?' ('+variant.variant_title+')':'')+' is out of stock at the moment.','out_of_stock');
 const lines=[...(basket.lines||[])];const existing=lines.find(l=>l.variant_id===variant.variant_id);
 const wanted=(existing?.quantity||0)+quantity;
 if(variant.available!==null&&wanted>variant.available)throw new BasketError('Only '+variant.available+' of '+variant.title+(variant.variant_title?' ('+variant.variant_title+')':'')+' are available right now.','insufficient_stock');
 if(existing)Object.assign(existing,{quantity:wanted,unit_price_minor:variant.price_minor,price_checked_at:variant.checked_at});
 else{if(lines.length>=MAX_LINES)throw new BasketError('A basket can hold up to '+MAX_LINES+' different items.');lines.push(lineFrom(variant,quantity,upsell));}
 if(basket.lines?.length&&basket.lines[0].currency&&variant.currency!==basket.lines[0].currency)throw new BasketError('Items in one basket must use the same currency.');
 return {lines,offers:(basket.offers||[]).filter((o:any)=>o.variant_id!==variant.variant_id)};
}
export function setQuantity(basket:any,lineId:string,quantity:number,variant?:Variant){
 const lines=[...(basket.lines||[])];const line=lines.find(l=>l.line_id===lineId);
 if(!line)throw new BasketError('That item is not in your basket.','not_found',404);
 if(!Number.isInteger(quantity)||quantity<0||quantity>MAX_QUANTITY)throw new BasketError('Choose a quantity from 0 to '+MAX_QUANTITY+'.');
 if(quantity===0)return {lines:lines.filter(l=>l.line_id!==lineId)};
 if(variant&&variant.available!==null&&quantity>variant.available)throw new BasketError('Only '+variant.available+' are available right now.','insufficient_stock');
 Object.assign(line,{quantity,...(variant?{unit_price_minor:variant.price_minor,price_checked_at:variant.checked_at}:{})});
 return {lines};
}
export const quoteHash=(lines:any[],totals:Totals,customer:any)=>createHash('sha256').update(JSON.stringify([lines.map(l=>[l.variant_id,l.quantity,l.unit_price_minor]),totals.subtotal_minor,totals.delivery_minor,totals.tax_minor,totals.total_minor,totals.currency,String(customer?.postcode||'').toUpperCase().replace(/\s/g,''),String(customer?.country||'').toUpperCase(),...(totals.delivery_option?[totals.delivery_option]:[])])).digest('hex').slice(0,32);

// Re-reads every line's price and stock from the store and builds a quote. Lines whose price changed are updated and
// reported; lines no longer available are reported and the quote is refused, so no consent can be given for them.
export async function buildQuote(ctx:CommerceContext,basketId:string,store:StoreConnector,settings:any,expectedVersion?:number){
 const basket=await ctx.service.entities.CommerceBasket.get(basketId);
 if(expectedVersion!==undefined&&expectedVersion!==null&&Number(expectedVersion)!==Number(basket.version))throw new BasketError('Your basket was changed in another part of the conversation. Here is the current basket.','stale',409);
 if(!basket.lines?.length)throw new BasketError('Your basket is empty.','empty');
 const live=await store.getVariants(basket.lines.map((l:any)=>l.variant_id));
 const priceChanges:any[]=[],unavailable:any[]=[];
 const lines=basket.lines.map((line:any)=>{const v=live.find(x=>x.variant_id===line.variant_id);
  if(!v||!v.purchasable||(v.available!==null&&v.available<line.quantity)){unavailable.push({line_id:line.line_id,title:line.title,variant_title:line.variant_title,available:v?.available??0});return line;}
  if(v.price_minor!==line.unit_price_minor)priceChanges.push({line_id:line.line_id,title:line.title,from_minor:line.unit_price_minor,to_minor:v.price_minor});
  return {...line,unit_price_minor:v.price_minor,price_checked_at:v.checked_at};});
 let totals:Totals|null=null,deliveryProblem='';
 if(!unavailable.length){try{totals=await store.quote(lines,basket.customer||null,basket.delivery_option||undefined);}catch(error){if(error instanceof ConnectorError&&error.code==='delivery_unavailable')deliveryProblem=error.message;else throw error;}}
 const at=nowOf(ctx);
 // The delivery estimate for the option this quote uses, from the business's own rules; null (and nothing said) when the
 // option has no transit days set. Worked out again, and stored on the order, when the visitor pays.
 const estimate=totals?.delivery_option?estimatedDelivery(settings,totals.delivery_option,at):null;
 return changeBasket(ctx,basketId,basket.version,()=>({lines,price_changes:priceChanges,unavailable,delivery_problem:deliveryProblem,
  ...(totals?{quote:{hash:quoteHash(lines,totals,basket.customer),version:(Number(basket.version)||0)+1,totals,lines:lines.map((l:any)=>({line_id:l.line_id,title:l.title,variant_title:l.variant_title,quantity:l.quantity,unit_price_minor:l.unit_price_minor})),valid_until:new Date(at+QUOTE_VALID_MINUTES*60000).toISOString(),created_at:new Date(at).toISOString(),terms_url:settings.terms_url||'',returns_url:settings.returns_url||'',needs_details:!basket.customer?.email,delivery_estimate:estimate}}:{})}));
}
// Two totals agree when every amount, the currency and the delivery option are the same (the rate handle may differ).
export const sameTotals=(a:Totals|null|undefined,b:Totals|null|undefined)=>!!a&&!!b&&a.subtotal_minor===b.subtotal_minor&&a.delivery_minor===b.delivery_minor&&a.tax_minor===b.tax_minor&&a.total_minor===b.total_minor&&String(a.currency).toUpperCase()===String(b.currency).toUpperCase()&&String(a.delivery_option||'')===String(b.delivery_option||'');
// Explicit consent for one exact quote (PAY-03). Refused when the quote changed, expired or is missing. With the store
// given, the store works out the total again first, for the same lines, address and delivery option; if its answer
// differs from the summary the visitor saw, the summary is rebuilt from the store's answer and consent is asked again.
export async function giveConsent(ctx:CommerceContext,basketId:string,quoteHashValue:string,{channel,how,store,settings}:{channel:string;how:string;store?:StoreConnector;settings?:any}){
 if(store){const basket=await ctx.service.entities.CommerceBasket.get(basketId);const quote=basket.quote;
  // After repeated store order totals that did not match its own quote, the visitor is not asked to confirm again.
  if(basket.checkout_blocked)throw new BasketError('The store’s checkout could not match this summary, so I will not ask you to confirm it again. A member of the team will help you finish this order.','handover',409);
  if(quote&&quote.hash===quoteHashValue&&Number(quote.version)===Number(basket.version)){
   const again=await store.quote(basket.lines,basket.customer||null,quote.totals.delivery_option||undefined);
   if(!sameTotals(again,quote.totals)){await buildQuote(ctx,basketId,store,settings||{});
    throw new BasketError('The store worked out a different total just now. Here is the new summary to confirm.','total_changed',409);}}}
 return ctx.lock('commerce-basket:'+basketId,async()=>{
  const basket=await ctx.service.entities.CommerceBasket.get(basketId);
  const quote=basket.quote;
  if(basket.checkout_blocked)throw new BasketError('The store’s checkout could not match this summary, so I will not ask you to confirm it again. A member of the team will help you finish this order.','handover',409);
  if(!quote||quote.hash!==quoteHashValue||Number(quote.version)!==Number(basket.version))throw new BasketError('The basket or its total changed. Please check the new summary and confirm again.','consent_stale',409);
  if(Date.parse(quote.valid_until)<=nowOf(ctx))throw new BasketError('This summary has expired. Here is an updated one to confirm.','quote_expired',409);
  if(quote.needs_details&&!basket.customer?.email)throw new BasketError('Add your delivery details first.','needs_details');
  return ctx.service.entities.CommerceBasket.update(basket.id,{consent:{quote_hash:quote.hash,given_at:new Date(nowOf(ctx)).toISOString(),channel,how}});
 });
}
export function validCustomer(input:any):Customer{
 const clean=(value:any,max=120)=>String(value??'').replace(/[\u0000-\u001f]/g,'').trim().slice(0,max);
 const c={name:clean(input?.name),email:clean(input?.email,254).toLowerCase(),phone:clean(input?.phone,30),address1:clean(input?.address1),address2:clean(input?.address2),city:clean(input?.city,80),postcode:clean(input?.postcode,12).toUpperCase(),country:clean(input?.country||'GB',2).toUpperCase()};
 if(!c.name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)||!c.address1||!c.city||!c.postcode||!/^[A-Z]{2}$/.test(c.country))throw new BasketError('Enter your name, email address, address, town and postcode.','details');
 if(c.country==='GB'&&!/^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/.test(c.postcode))throw new BasketError('Enter a full UK postcode.','details');
 return c;
}
export function basketView(basket:any){
 if(!basket)return null;
 const cur=basket.lines?.[0]?.currency||basket.quote?.totals?.currency||'GBP';
 const money=(m:number)=>formatMoney(m,cur);
 return {id:basket.id,version:basket.version,status:basket.status,
  lines:(basket.lines||[]).map((l:any)=>({line_id:l.line_id,variant_id:l.variant_id,title:l.title,variant_title:l.variant_title,quantity:l.quantity,unit_price:money(l.unit_price_minor),line_total:money(l.unit_price_minor*l.quantity),price_checked_at:l.price_checked_at,upsell:!!l.upsell})),
  item_count:(basket.lines||[]).reduce((s:number,l:any)=>s+l.quantity,0),
  quote:basket.quote?{hash:basket.quote.hash,subtotal:money(basket.quote.totals.subtotal_minor),delivery:money(basket.quote.totals.delivery_minor),delivery_label:basket.quote.totals.delivery_label,tax:money(basket.quote.totals.tax_minor),tax_included:basket.quote.totals.tax_included,total:money(basket.quote.totals.total_minor),currency:basket.quote.totals.currency,valid_until:basket.quote.valid_until,terms_url:basket.quote.terms_url,returns_url:basket.quote.returns_url,needs_details:!basket.customer?.email,
   delivery_option:basket.quote.totals.delivery_option||'',delivery_options:(basket.quote.totals.delivery_options||[]).map((o:any)=>({title:o.title,price:money(o.delivery_minor)})),
   delivery_estimate:basket.quote.delivery_estimate||null,delivery_estimate_text:deliveryEstimateText(basket.quote.delivery_estimate)}:null,
  consent:basket.consent?{given_at:basket.consent.given_at}:null,
  customer:basket.customer?{name:basket.customer.name,email:basket.customer.email,postcode:basket.customer.postcode,city:basket.customer.city,address1:basket.customer.address1,country:basket.customer.country}:null,
  price_changes:(basket.price_changes||[]).map((p:any)=>({title:p.title,from:money(p.from_minor),to:money(p.to_minor)})),
  unavailable:basket.unavailable||[],delivery_problem:basket.delivery_problem||'',
  offers:(basket.offers||[]).map((o:any)=>({variant_id:o.variant_id,title:o.title,variant_title:o.variant_title,price:money(o.price_minor),reason:o.reason})),
  current_order_id:basket.current_order_id||''};
}
