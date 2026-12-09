// Commerce v0.7: Shopify connector (Admin GraphQL API, version pinned below). The retailer creates a custom app in
// their Shopify admin and gives Engage its Admin API access token and API secret (used only to verify webhooks).
// Scopes needed: read_products, read_inventory, write_draft_orders, read_orders.
// How the purchase maps onto Shopify:
//  - pending order (step 7): draftOrderCreate, tagged engage-order-<id>, with reserveInventoryUntil so Shopify itself
//    holds the stock (step 8). The draft's name (for example #D12) is the pending number.
//  - Stripe payment mode: on payment, draftOrderComplete(paymentPending:false) marks it paid and Shopify issues the real
//    order (for example #1001), its accounting sync and its confirmation email (steps 11 to 16).
//  - Store checkout mode: the draft's invoiceUrl is Shopify's own checkout for the built basket; Shopify reports the
//    paid order by webhook (orders/paid).
// Shopify has no idempotency key on draftOrderCreate, so a retry first looks for a draft already tagged with the Engage
// order id and returns it instead of creating a second one.
// Built from Shopify's documented request and response shapes; not yet run against a live development store.
import {StoreConnector,Product,Variant,OrderLine,StoreOrderStatus,Totals} from './types.ts';
import {ConnectorError,CALL_TIMEOUT_MS} from './types.ts';
import {toMinor,fromMinor} from '../money.ts';

export const SHOPIFY_API_VERSION='2025-01';
export const validShopDomain=(domain:string)=>/^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/.test(String(domain||''));
// Shops whose token or API version rejected the product link fields, with when to try them again. Kept for the process,
// so a connector rebuilt for the next tool call or the next visitor does not repeat the failed query.
export const LINK_FIELDS_RETRY_MS=6*60*60*1000;
const linkFieldsRejected=new Map<string,number>();
export const resetShopifyLinkFields=()=>linkFieldsRejected.clear();
const gid=(type:string,id:string)=>String(id).startsWith('gid://')?String(id):'gid://shopify/'+type+'/'+String(id).replace(/\D/g,'');

const VARIANT_FIELDS='id title sku price availableForSale inventoryQuantity inventoryPolicy product{ id title }';
export function shopifyConnector({shop,token,fetch:doFetch=globalThis.fetch,now=()=>Date.now()}:{shop:string;token:string;fetch?:typeof fetch;now?:()=>number}):StoreConnector{
 if(!validShopDomain(shop))throw new ConnectorError('The Shopify shop address must end in .myshopify.com.',false,'config');
 let currency='',storeUrl='';
 // Product links need handle, onlineStoreUrl and primaryDomain. If this token or API version rejects any of them, the
 // shop stops asking for six hours, in every connection (products then have no link, as before), instead of failing.
 const linkFieldsOk=()=>{const until=linkFieldsRejected.get(shop);if(until===undefined)return true;if(until<=now()){linkFieldsRejected.delete(shop);return true;}return false;};
 let linkFields=linkFieldsOk();
 const LINK_FIELDS=/\b(?:handle|onlineStoreUrl|primaryDomain)\b/;
 async function gql(query:string,variables:Record<string,unknown>={}){
  let response:Response;
  try{response=await doFetch('https://'+shop+'/admin/api/'+SHOPIFY_API_VERSION+'/graphql.json',{method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':token},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(CALL_TIMEOUT_MS)});}
  catch{throw new ConnectorError('Shopify did not answer in time.');}
  if(response.status===401||response.status===403)throw new ConnectorError('Shopify refused the connection. Check the access token and its scopes.',false,'auth');
  if(response.status===429||response.status>=500)throw new ConnectorError('Shopify is busy or unavailable ('+response.status+').');
  const data:any=await response.json().catch(()=>({}));
  if(!response.ok||data.errors){const error:any=new ConnectorError('Shopify could not complete the request.',response.status>=500);
   // Shopify's own error text, kept off the visitor-facing message; used only to recognise a rejected field.
   error.detail=(Array.isArray(data.errors)?data.errors:[]).map((e:any)=>String(e?.message||'')).join(' ').slice(0,500);throw error;}
  return data.data;
 }
 const userErrors=(result:any)=>{const errors=result?.userErrors||[];if(errors.length)throw new ConnectorError('Shopify: '+errors.map((e:any)=>e.message).join('; '),false,'rejected');};
 const variant=(node:any,cur:string):Variant=>{const tracked=typeof node.inventoryQuantity==='number';const available=tracked?Math.max(0,node.inventoryQuantity):null;
  const purchasable=node.availableForSale===true&&(available===null||available>0||node.inventoryPolicy==='CONTINUE');
  return {variant_id:node.id,product_id:node.product?.id||'',title:node.product?.title||'',variant_title:node.title==='Default Title'?'':node.title,sku:node.sku||'',price_minor:toMinor(node.price),currency:cur,available,purchasable,checked_at:new Date(now()).toISOString()};};
 // The shop's currency and its public address: the primary domain (a custom domain, or the .myshopify.com one).
 // Runs a query with the link fields, and once more without them if Shopify names one of them in its error.
 const withLinks=async(make:(links:boolean)=>[string,Record<string,unknown>?])=>{
  if(linkFields&&!linkFieldsOk())linkFields=false;
  if(linkFields){try{return await gql(...make(true));}catch(error:any){if(!LINK_FIELDS.test(String(error?.detail||'')))throw error;linkFields=false;
   linkFieldsRejected.set(shop,now()+LINK_FIELDS_RETRY_MS);if(linkFieldsRejected.size>500)linkFieldsRejected.delete(linkFieldsRejected.keys().next().value as string);}}
  return gql(...make(false));};
 const shopCurrency=async()=>{if(!currency){const s=(await withLinks(links=>['{ shop { currencyCode'+(links?' primaryDomain{ url }':'')+' } }'])).shop;currency=s.currencyCode;
  try{const u=new URL(String(s.primaryDomain?.url||''));storeUrl=u.protocol==='https:'?u.origin:'';}catch{storeUrl='';}if(!storeUrl)storeUrl='https://'+shop;}return currency;};
 // A product's page: Shopify's own online store address when it gives one, otherwise the shop's address plus /products/<handle>.
 const productUrl=(p:any)=>{if(typeof p.onlineStoreUrl==='string'&&/^https:\/\//.test(p.onlineStoreUrl))return p.onlineStoreUrl;
  const handle=linkFields?String(p.handle||''):'';return handle&&storeUrl?storeUrl+'/products/'+encodeURIComponent(handle):'';};
 const lineItems=(lines:OrderLine[])=>lines.map(l=>({variantId:l.variant_id,quantity:l.quantity}));
 const address=(c:any)=>c?{firstName:String(c.name||'').split(' ')[0]||'',lastName:String(c.name||'').split(' ').slice(1).join(' ')||String(c.name||''),address1:c.address1,address2:c.address2||'',city:c.city,zip:c.postcode,countryCode:String(c.country||'GB').toUpperCase(),phone:c.phone||undefined}:undefined;
 const orderStatus=(node:any):StoreOrderStatus=>({store_order_id:node.id,order_number:node.name,confirmed:true,paid:['PAID','PARTIALLY_REFUNDED','REFUNDED'].includes(node.displayFinancialStatus),cancelled:!!node.cancelledAt,financial_status:node.displayFinancialStatus||'',fulfilment_status:node.displayFulfillmentStatus||'',tracking:(node.fulfillments||[]).flatMap((f:any)=>(f.trackingInfo||[]).map((t:any)=>({number:t.number||'',url:t.url||'',company:t.company||''}))),email:String(node.email||'').toLowerCase(),total_minor:node.totalPriceSet?toMinor(node.totalPriceSet.shopMoney.amount):undefined,currency:node.totalPriceSet?.shopMoney?.currencyCode,engage_order_id:(node.customAttributes||[]).find((a:any)=>a.key==='engage_order_id')?.value||'',created_at:node.createdAt});
 const ORDER_FIELDS='id name email createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus customAttributes{ key value } totalPriceSet{ shopMoney{ amount currencyCode } } fulfillments(first:5){ trackingInfo{ number url company } }';
 const findDraft=async(engageOrderId:string)=>(await gql('query($q:String!){ draftOrders(first:1, query:$q){ nodes{ id name invoiceUrl status reserveInventoryUntil order{ id name } } } }',{q:'tag:engage-order-'+engageOrderId})).draftOrders.nodes[0]||null;
 return {
  manifest:{provider:'shopify',label:'Shopify',kind:'store',catalogue:true,liveStock:true,reservation:'native',pendingOrder:true,markPaid:true,checkoutHandover:true,orderLookup:true,upsell:false,deliveryQuote:true,webhooks:['orders/paid','orders/cancelled','draft_orders/update'],idempotentCalls:false,sandbox:false,notes:['Stock is held by a Shopify draft order until the reservation time ends.','Shopify sends the order confirmation email and syncs the sale to accounting.','Retries look up the existing draft first, because Shopify draft orders take no idempotency key.']},
  async searchProducts(query,limit){
   const cur=await shopCurrency();
   const q=String(query||'').replace(/["\\:()]/g,' ').trim().slice(0,80);
   const vars={q:(q?'title:*'+q+'* OR '+q+' ':'')+'status:active',n:Math.min(Math.max(limit,1),10)};
   const data=await withLinks(links=>['query($q:String!,$n:Int!){ products(first:$n, query:$q){ nodes{ id title'+(links?' handle onlineStoreUrl':'')+' description(truncateAt:300) status featuredImage{ url } variants(first:20){ nodes{ '+VARIANT_FIELDS+' } } } } }',vars]);
   return data.products.nodes.filter((p:any)=>p.status==='ACTIVE').map((p:any):Product=>({product_id:p.id,title:p.title,description:p.description||'',image_url:p.featuredImage?.url||'',url:productUrl(p),variants:p.variants.nodes.map((v:any)=>variant({...v,product:{id:p.id,title:p.title}},cur))}));},
  async getVariants(ids){if(!ids.length)return [];const cur=await shopCurrency();const data=await gql('query($ids:[ID!]!){ nodes(ids:$ids){ ... on ProductVariant { '+VARIANT_FIELDS+' } } }',{ids:ids.map(id=>gid('ProductVariant',id))});return data.nodes.filter(Boolean).map((v:any)=>variant(v,cur));},
  async related(){return [];},
  async quote(lines,customer):Promise<Totals>{
   const data=await gql('mutation($input:DraftOrderInput!){ draftOrderCalculate(input:$input){ calculatedDraftOrder{ subtotalPriceSet{ shopMoney{ amount currencyCode } } totalTaxSet{ shopMoney{ amount } } totalShippingPriceSet{ shopMoney{ amount } } totalPriceSet{ shopMoney{ amount currencyCode } } taxesIncluded availableShippingRates{ handle title price{ amount } } } userErrors{ field message } } }',{input:{lineItems:lineItems(lines),...(customer?.postcode?{shippingAddress:address(customer)}:{})}});
   userErrors(data.draftOrderCalculate);const c=data.draftOrderCalculate.calculatedDraftOrder;
   if(customer?.postcode&&Array.isArray(c.availableShippingRates)&&!c.availableShippingRates.length)throw new ConnectorError('The store does not deliver to that address.',false,'delivery_unavailable');
   const rate=(c.availableShippingRates||[])[0];const delivery=rate?toMinor(rate.price.amount):toMinor(c.totalShippingPriceSet?.shopMoney?.amount||'0');
   const subtotal=toMinor(c.subtotalPriceSet.shopMoney.amount),tax=toMinor(c.totalTaxSet?.shopMoney?.amount||'0');
   return {subtotal_minor:subtotal,delivery_minor:delivery,tax_minor:tax,tax_included:c.taxesIncluded===true,total_minor:subtotal+delivery+(c.taxesIncluded?0:tax),currency:c.totalPriceSet.shopMoney.currencyCode,delivery_label:rate?.title||'Delivery'};},
  async createPendingOrder({engageOrderId,lines,customer,reserveUntil,totals}){
   const existing=await findDraft(engageOrderId);
   if(existing)return {store_order_id:existing.id,store_order_number:existing.name,checkout_url:existing.invoiceUrl,reservation_id:existing.id,reservation_expires_at:existing.reserveInventoryUntil||reserveUntil};
   const data=await gql('mutation($input:DraftOrderInput!){ draftOrderCreate(input:$input){ draftOrder{ id name invoiceUrl reserveInventoryUntil } userErrors{ field message } } }',{input:{lineItems:lineItems(lines),email:customer.email,shippingAddress:address(customer),reserveInventoryUntil:reserveUntil,tags:['engage','engage-order-'+engageOrderId],note:'Created by Detent Engage (order '+engageOrderId+').',customAttributes:[{key:'engage_order_id',value:engageOrderId}],...(totals.delivery_minor?{shippingLine:{title:totals.delivery_label,price:fromMinor(totals.delivery_minor)}}:{})}});
   userErrors(data.draftOrderCreate);const d=data.draftOrderCreate.draftOrder;
   return {store_order_id:d.id,store_order_number:d.name,checkout_url:d.invoiceUrl,reservation_id:d.id,reservation_expires_at:d.reserveInventoryUntil||reserveUntil};},
  // Shopify reserves as part of the draft order; this confirms the hold is still there.
  async reserve({storeOrderId,reserveUntil}){const data=await gql('query($id:ID!){ draftOrder(id:$id){ id status reserveInventoryUntil } }',{id:storeOrderId});
   if(!data.draftOrder||data.draftOrder.status!=='OPEN')throw new ConnectorError('The Shopify draft order is no longer open.',false,'not_found');
   return {reservation_id:storeOrderId,expires_at:data.draftOrder.reserveInventoryUntil||reserveUntil};},
  async markPaid({storeOrderId}){
   const current=await gql('query($id:ID!){ draftOrder(id:$id){ id status order{ '+ORDER_FIELDS+' } } }',{id:storeOrderId});
   if(current.draftOrder?.order)return orderStatus(current.draftOrder.order);
   const data=await gql('mutation($id:ID!){ draftOrderComplete(id:$id, paymentPending:false){ draftOrder{ id status order{ '+ORDER_FIELDS+' } } userErrors{ field message } } }',{id:storeOrderId});
   userErrors(data.draftOrderComplete);const order=data.draftOrderComplete.draftOrder?.order;
   if(!order)throw new ConnectorError('Shopify did not return the paid order.');return orderStatus(order);},
  async cancelPendingOrder({storeOrderId}){const data=await gql('mutation($input:DraftOrderDeleteInput!){ draftOrderDelete(input:$input){ deletedId userErrors{ field message } } }',{input:{id:storeOrderId}});
   const errors=data.draftOrderDelete?.userErrors||[];if(errors.length&&!errors.some((e:any)=>/not exist|not found/i.test(e.message)))userErrors(data.draftOrderDelete);},
  async getOrder(id){
   if(String(id).includes('/DraftOrder/')){const data=await gql('query($id:ID!){ draftOrder(id:$id){ id name status order{ '+ORDER_FIELDS+' } } }',{id});const d=data.draftOrder;if(!d)return null;
    if(d.order)return orderStatus(d.order);return {store_order_id:d.id,order_number:d.name,confirmed:false,paid:false,cancelled:false,financial_status:'PENDING',fulfilment_status:'',tracking:[]};}
   const data=await gql('query($id:ID!){ order(id:$id){ '+ORDER_FIELDS+' } }',{id:gid('Order',id)});return data.order?orderStatus(data.order):null;},
  async lookupOrder(number){const clean=String(number).replace(/[^0-9A-Za-z]/g,'');if(!clean)return null;const data=await gql('query($q:String!){ orders(first:1, query:$q){ nodes{ '+ORDER_FIELDS+' } } }',{q:'name:#'+clean});const node=data.orders.nodes[0];return node?orderStatus(node):null;},
  async productHosts(){await shopCurrency();return [...new Set([shop,new URL(storeUrl).hostname])];},
  async listOrders(since){const data=await gql('query($q:String!){ orders(first:250, query:$q){ nodes{ '+ORDER_FIELDS+' } } }',{q:'tag:engage created_at:>='+since});return data.orders.nodes.map(orderStatus);},
 };
}
