// Commerce v0.7: conversation tools (TECH-05). The model only proposes a tool call; the server validates it against a
// strict schema, the tools the caller may use, the workspace's settings and the conversation's own basket, and runs it
// with the workspace's credentials, which never leave the server. Product, variant, price and stock facts always come
// from a live store read in the same call, never from the model or the browser. Malformed calls, tools the caller may
// not use, ids that are not in this store or this basket, and stale basket versions all fail closed.
import {z} from 'zod';
import {CommerceEnv} from './orders.ts';
import {startCheckout,retryPayment,cancelOrder,nextStep,emailDigest,clock} from './orders.ts';
import {getBasket,changeBasket,addLine,setQuantity,buildQuote,giveConsent,validCustomer,basketView,BasketError} from './basket.ts';
import {ConnectorError} from './connectors/types.ts';
import {Product,Variant} from './connectors/types.ts';
import {formatMoney} from './money.ts';
import {nowOf,STATE_LABELS} from './state-machine.ts';
import {optionKey,formatDeliveryWindow,deliveryEstimateText} from './delivery-date.ts';

const id=z.string().min(1).max(200).regex(/^[A-Za-z0-9_:/.#-]+$/);
const qty=z.number().int().min(0).max(20);
export const TOOL_SCHEMAS={
 search_products:z.object({query:z.string().trim().min(1).max(80),limit:z.number().int().min(1).max(6).optional()}).strict(),
 get_product:z.object({product_id:id}).strict(),
 basket_add:z.object({variant_id:id,quantity:qty.min(1),upsell:z.boolean().optional(),expected_version:z.number().int().min(0).optional()}).strict(),
 basket_update:z.object({line_id:id,quantity:qty,expected_version:z.number().int().min(0).optional()}).strict(),
 basket_remove:z.object({line_id:id,expected_version:z.number().int().min(0).optional()}).strict(),
 get_basket:z.object({}).strict(),
 get_quote:z.object({expected_version:z.number().int().min(0).optional()}).strict(),
 choose_delivery:z.object({option:z.string().trim().min(1).max(120),expected_version:z.number().int().min(0).optional()}).strict(),
 decline_offer:z.object({}).strict(),
 order_status:z.object({order_number:z.string().trim().min(2).max(20).regex(/^#?[A-Za-z0-9-]+$/),email:z.string().trim().email().max(254)}).strict(),
 set_details:z.object({customer:z.object({name:z.string(),email:z.string(),phone:z.string().optional(),address1:z.string(),address2:z.string().optional(),city:z.string(),postcode:z.string(),country:z.string().optional()}).strict(),expected_version:z.number().int().min(0).optional()}).strict(),
 give_consent:z.object({quote_hash:z.string().regex(/^[a-f0-9]{32}$/),confirm:z.literal(true)}).strict(),
 start_checkout:z.object({quote_hash:z.string().regex(/^[a-f0-9]{32}$/)}).strict(),
 order:z.object({order_id:id}).strict(),
 retry_payment:z.object({order_id:id}).strict(),
 cancel_order:z.object({order_id:id}).strict(),
} as const;
export type ToolName=keyof typeof TOOL_SCHEMAS;
// What the model may propose. Consent, details, checkout, retry and cancel come only from the visitor's own action or
// words, checked by the server, never from the model.
export const MODEL_TOOLS:ToolName[]=['search_products','get_product','basket_add','basket_update','basket_remove','get_basket','get_quote','choose_delivery','decline_offer','order_status'];
export const WIDGET_TOOLS:ToolName[]=Object.keys(TOOL_SCHEMAS) as ToolName[];
export const READ_ONLY:ToolName[]=['search_products','get_product','get_basket','order_status','order'];
const PURCHASE_TOOLS:ToolName[]=['basket_add','basket_update','basket_remove','get_quote','choose_delivery','set_details','give_consent','start_checkout','retry_payment'];

export type ToolSession={env:CommerceEnv;workspaceId:string;conversationId:string;channel:'text'|'voice';origin:'model'|'widget'};
export type ToolResult={ok:boolean;tool:ToolName|string;code?:string;message?:string;data?:any;basket?:any;order?:any;next?:any;offered?:string[]};

export function validateCall(name:string,args:unknown,origin:'model'|'widget'):{ok:true;name:ToolName;args:any}|{ok:false;code:string;message:string}{
 if(!(name in TOOL_SCHEMAS))return {ok:false,code:'unknown_tool',message:'That action is not available.'};
 const allowed=origin==='model'?MODEL_TOOLS:WIDGET_TOOLS;
 if(!allowed.includes(name as ToolName))return {ok:false,code:'not_allowed',message:'That action needs the visitor’s own confirmation.'};
 const parsed=TOOL_SCHEMAS[name as ToolName].safeParse(args);
 if(!parsed.success)return {ok:false,code:'invalid_arguments',message:'That request was not understood.'};
 return {ok:true,name:name as ToolName,args:parsed.data};
}
const productCard=(p:Product)=>({product_id:p.product_id,title:p.title,description:p.description.slice(0,300),image_url:p.image_url,url:p.url||'',variants:p.variants.map(v=>({variant_id:v.variant_id,variant_title:v.variant_title,sku:v.sku,price:formatMoney(v.price_minor,v.currency),price_minor:v.price_minor,available:v.available,purchasable:v.purchasable,checked_at:v.checked_at}))});
const remember=(p:Product)=>({product_id:p.product_id,title:p.title,url:p.url||'',variants:p.variants.map(v=>({variant_id:v.variant_id,variant_title:v.variant_title,purchasable:v.purchasable}))});

export async function runTool(session:ToolSession,name:string,args:unknown):Promise<ToolResult>{
 const checked=validateCall(name,args,session.origin);
 if(checked.ok===false)return {ok:false,tool:name,code:(checked as any).code,message:(checked as any).message};
 const {env}=session,{store}=env.connectors,tool=checked.name,a=checked.args;
 if(PURCHASE_TOOLS.includes(tool)&&!env.settings.purchases_enabled)return {ok:false,tool,code:'purchases_off',message:'Buying through the assistant is switched off at the moment. I can still help with products, stock and existing orders.'};
 try{
  const basketFor=(create=false)=>getBasket(env,session.workspaceId,session.conversationId,create);
  switch(tool){
   case 'search_products':{
    const products=await store.searchProducts(a.query,a.limit||(session.channel==='voice'?3:4));
    if(products.length){const basket=await basketFor(true);await changeBasket(env,basket.id,undefined,()=>({products_shown:products.map(remember).slice(0,6)}),{clearsConsent:false});}
    return {ok:true,tool,data:{query:a.query,products:products.map(productCard)}};}
   case 'get_product':{
    const basket=await basketFor(false);const known=(basket?.products_shown||[]).find((p:any)=>p.product_id===a.product_id);
    const variants=await store.getVariants(known?known.variants.map((v:any)=>v.variant_id):[]);
    if(!known||!variants.length)return {ok:false,tool,code:'not_found',message:'I could not find that product in the store.'};
    return {ok:true,tool,data:{products:[productCard({product_id:known.product_id,title:known.title,description:'',image_url:'',url:known.url||'',variants})]}};}
   case 'get_basket':return {ok:true,tool,basket:basketView(await basketFor(false))};
   case 'basket_add':{
    const [variant]=await store.getVariants([a.variant_id]);
    if(!variant)return {ok:false,tool,code:'not_found',message:'That item is not in this store.'};
    const basket=await basketFor(true);
    const updated=await changeBasket(env,basket.id,a.expected_version,b=>addLine(b,variant,a.quantity,{upsell:a.upsell===true}));
    const offers=await offersFor(session,updated,variant);
    const withOffers=offers.length?await changeBasket(env,updated.id,undefined,b=>({offers,offered_variants:[...new Set([...(b.offered_variants||[]),...offers.map(o=>o.variant_id)])].slice(-40)}),{clearsConsent:false}):updated;
    return {ok:true,tool,data:{added:{title:variant.title,variant_title:variant.variant_title,quantity:a.quantity,unit_price:formatMoney(variant.price_minor,variant.currency)}},basket:basketView(withOffers),offered:offers.map(o=>o.variant_id)};}
   case 'basket_update':case 'basket_remove':{
    const basket=await basketFor(false);if(!basket)return {ok:false,tool,code:'not_found',message:'Your basket is empty.'};
    const line=(basket.lines||[]).find((l:any)=>l.line_id===a.line_id);if(!line)return {ok:false,tool,code:'not_found',message:'That item is not in your basket.'};
    const quantity=tool==='basket_remove'?0:a.quantity;
    const variant=quantity>line.quantity?(await store.getVariants([line.variant_id]))[0]:undefined;
    if(quantity>line.quantity&&!variant)return {ok:false,tool,code:'not_found',message:'That item is no longer in the store.'};
    const updated=await changeBasket(env,basket.id,a.expected_version,b=>setQuantity(b,a.line_id,quantity,variant));
    return {ok:true,tool,data:{changed:{title:line.title,variant_title:line.variant_title,quantity}},basket:basketView(updated)};}
   case 'decline_offer':{const basket=await basketFor(false);if(basket)await changeBasket(env,basket.id,undefined,()=>({offers:[],offers_declined:true}),{clearsConsent:false});return {ok:true,tool,basket:basketView(basket?await env.service.entities.CommerceBasket.get(basket.id):null)};}
   case 'set_details':{
    const basket=await basketFor(true);const customer=validCustomer(a.customer);
    const updated=await changeBasket(env,basket.id,a.expected_version,()=>({customer}));
    return {ok:true,tool,basket:basketView(updated)};}
   case 'get_quote':{
    const basket=await basketFor(false);if(!basket?.lines?.length)return {ok:false,tool,code:'empty',message:'Your basket is empty.'};
    const quoted=await buildQuote(env,basket.id,store,env.settings,a.expected_version);
    return {ok:true,tool,basket:basketView(quoted)};}
   // The visitor picks one of the delivery options the store offered for this basket and address (never one the store
   // did not offer). The summary is rebuilt from live prices with that option, so any earlier consent no longer counts.
   case 'choose_delivery':{
    const basket=await basketFor(false);if(!basket?.lines?.length)return {ok:false,tool,code:'empty',message:'Your basket is empty.'};
    const offered=basket.quote?.totals?.delivery_options||[];
    if(!offered.length)return {ok:false,tool,code:'no_options',message:'Check the total first to see the delivery options for your address.',basket:basketView(basket)};
    const match=offered.find((o:any)=>optionKey(o.title)===optionKey(a.option));
    if(!match)return {ok:false,tool,code:'not_offered',message:'That delivery option is not offered for this basket. Choose one of: '+offered.map((o:any)=>o.title).join(', ')+'.',basket:basketView(basket)};
    await changeBasket(env,basket.id,a.expected_version,()=>({delivery_option:match.title}));
    const quoted=await buildQuote(env,basket.id,store,env.settings);
    return {ok:true,tool,data:{chosen:match.title},basket:basketView(quoted)};}
   case 'give_consent':case 'start_checkout':{
    const basket=await basketFor(false);if(!basket)return {ok:false,tool,code:'empty',message:'Your basket is empty.'};
    if(tool==='give_consent')await giveConsent(env,basket.id,a.quote_hash,{channel:session.channel,how:'button',store,settings:env.settings});
    else if(basket.consent?.quote_hash!==a.quote_hash)return {ok:false,tool,code:'consent_required',message:'Please confirm the order summary first.',basket:basketView(basket)};
    const result=await startCheckout(env,basket.id,{channel:session.channel});
    return {ok:true,tool,order:orderView(result.order),next:result.next,basket:basketView(await env.service.entities.CommerceBasket.get(basket.id))};}
   case 'order':{const order=await ownOrder(session,a.order_id);return order?{ok:true,tool,order:orderView(order),next:nextStep(env,order)}:{ok:false,tool,code:'not_found',message:'Order not found.'};}
   case 'retry_payment':{const order=await ownOrder(session,a.order_id);if(!order)return {ok:false,tool,code:'not_found',message:'Order not found.'};const result=await retryPayment(env,order.id);return {ok:true,tool,order:orderView(result.order),next:result.next};}
   case 'cancel_order':{const order=await ownOrder(session,a.order_id);if(!order)return {ok:false,tool,code:'not_found',message:'Order not found.'};const done=await cancelOrder(env,order.id,'visitor_cancelled','visitor');return {ok:true,tool,order:orderView(done),next:nextStep(env,done),basket:basketView(await env.service.entities.CommerceBasket.get(order.basket_id).catch(()=>null))};}
   case 'order_status':return orderStatus(session,a.order_number,a.email);
  }
  return {ok:false,tool,code:'unknown_tool',message:'That action is not available.'};
 }catch(error){
  if(error instanceof BasketError){const basket=await getBasket(env,session.workspaceId,session.conversationId).catch(()=>null);return {ok:false,tool,code:error.code,message:error.message,basket:basketView(basket)};}
  if(error instanceof ConnectorError)return {ok:false,tool,code:'store_unavailable',message:'I cannot check that with the store right now, so I will not guess a price or stock level. Please try again in a moment, or I can pass you to the team.'};
  console.error(JSON.stringify({event:'commerce_tool_failed',tool,workspace_id:session.workspaceId}));
  return {ok:false,tool,code:'failed',message:'That could not be completed just now. Please try again.'};
 }
}
// Tenant and conversation binding: an order id from the browser only resolves to this conversation's own orders.
async function ownOrder(session:ToolSession,orderId:string){
 const order=await session.env.service.entities.CommerceOrder.get(orderId).catch(()=>null);
 if(!order||order.workspace_id!==session.workspaceId||order.conversation_id!==session.conversationId)return null;
 return order;
}
// COM-03: related items with their real price, offered once, never added without the visitor asking. Once the visitor
// says no (decline_offer, from the chat or the shop panel) nothing more is suggested in this conversation, and an item
// already suggested is not suggested again (2026-12-09, cards in the conversation).
async function offersFor(session:ToolSession,basket:any,variant:Variant){
 const {env}=session;if(!env.settings.upsell_enabled||!env.connectors.store.manifest.upsell||basket.offers_declined)return [];
 try{const related=await env.connectors.store.related(variant.product_id);const inBasket=new Set([...(basket.lines||[]).map((l:any)=>l.variant_id),...(basket.offered_variants||[])]);
  return related.flatMap(p=>p.variants.filter(v=>v.purchasable&&!inBasket.has(v.variant_id)).slice(0,1).map(v=>({variant_id:v.variant_id,product_id:p.product_id,title:p.title,variant_title:v.variant_title,price_minor:v.price_minor,currency:v.currency,reason:'Often bought with '+variant.title.toLowerCase()}))).slice(0,2);}
 catch{return [];}
}
// POST-01: order details only for the matching email, the same answer for a wrong number or a wrong email, and at
// most five attempts per conversation, so an order cannot be found by guessing.
async function orderStatus(session:ToolSession,orderNumber:string,email:string):Promise<ToolResult>{
 const {env}=session,basket=await getBasket(env,session.workspaceId,session.conversationId,true);
 // Counted under the basket lock before looking, so parallel guesses cannot get past the limit.
 const counted=await changeBasket(env,basket.id,undefined,b=>({status_checks:(b.status_checks||0)+1}),{clearsConsent:false});
 if(counted.status_checks>5)return {ok:false,tool:'order_status',code:'limited',message:'For security I cannot check more orders in this conversation. Please contact the store directly.'};
 const number='#'+String(orderNumber).replace(/^#/,'');const digest=emailDigest(email);
 const notFound={ok:false,tool:'order_status',code:'not_found',message:'I could not find an order matching that order number and email address. Please check both and try again.'};
 const own=(await env.service.entities.CommerceOrder.filter({workspace_id:session.workspaceId,confirmed_order_number:number},'-created_date',1))[0];
 if(own){if(own.customer_email_digest!==digest)return notFound;}
 let store=null;try{store=await env.connectors.store.lookupOrder(number);}catch{if(!own)return {ok:false,tool:'order_status',code:'store_unavailable',message:'I cannot reach the store’s order system right now. Please try again shortly.'};}
 if(!own&&(!store||emailDigest(store.email||'')!==digest))return notFound;
 return {ok:true,tool:'order_status',data:{order_number:number,state:own?STATE_LABELS[own.state as keyof typeof STATE_LABELS]:store?.paid?'Paid':'Pending',financial_status:store?.financial_status||'',fulfilment_status:store?.fulfilment_status||'',tracking:store?.tracking||[],checked_at:new Date(nowOf(env)).toISOString()}};
}
export function orderView(order:any){
 if(!order)return null;
 return {id:order.id,state:order.state,state_label:STATE_LABELS[order.state as keyof typeof STATE_LABELS],total:formatMoney(order.amount_minor,order.currency),pending_number:order.store_order_number||'',order_number:order.state==='complete'?order.confirmed_order_number:'',payment_status:order.payment_status,reserved_until:clock(order.reservation_expires_at),
  delivery_option:order.totals?.delivery_option||'',delivery_estimate:order.delivery_estimate?{earliest:order.delivery_estimate.earliest,latest:order.delivery_estimate.latest,window:formatDeliveryWindow(order.delivery_estimate),text:deliveryEstimateText(order.delivery_estimate)}:null,lines:(order.lines||[]).map((l:any)=>({title:l.title,variant_title:l.variant_title,quantity:l.quantity,unit_price:formatMoney(l.unit_price_minor,order.currency)}))};
}
