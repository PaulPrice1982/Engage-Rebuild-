// Commerce v0.7: the built-in test store and test payment provider. They behave like real connectors (stock, prices,
// pending orders with numbers, reservations with expiry, paid orders, signed webhooks) so a retailer can try the whole
// purchase in Try assistant, and so every failure path can be tested without a live store or payment account. State is
// kept per workspace in CommerceTestRecord, so it survives restarts and is shared by every serving process.
// Faults can be injected for tests (a CommerceTestRecord of kind 'faults'): fail order creation, reservation, marking
// paid or payment start; change a price or a stock level; slow every call.
import {randomBytes} from 'node:crypto';
import {StoreConnector,PaymentConnector,Product,Variant,OrderLine,Totals,StoreOrderStatus,PaymentStatus} from './types.ts';
import {ConnectorError} from './types.ts';

type Item={product_id:string;title:string;description:string;related?:string[];variants:Array<{variant_id:string;variant_title:string;sku:string;price:number;stock:number}>};
export const TEST_CATALOGUE:Item[]=[
 {product_id:'test-mug',title:'Stoneware mug',description:'Hand-glazed stoneware mug, 350 ml, dishwasher safe.',related:['test-coasters'],variants:[
  {variant_id:'test-mug-blue',variant_title:'Blue',sku:'MUG-BLU',price:1250,stock:12},
  {variant_id:'test-mug-green',variant_title:'Green',sku:'MUG-GRN',price:1250,stock:0}]},
 {product_id:'test-teapot',title:'Glazed teapot',description:'Glazed teapot for four cups, with infuser.',related:['test-coasters'],variants:[{variant_id:'test-teapot-white',variant_title:'White',sku:'TEA-WHT',price:3800,stock:3}]},
 {product_id:'test-coasters',title:'Cork coasters (set of 4)',description:'Natural cork coasters, 10 cm, set of four.',variants:[{variant_id:'test-coasters-natural',variant_title:'Natural',sku:'CST-004',price:900,stock:40}]},
 {product_id:'test-tray',title:'Oak serving tray',description:'Solid oak serving tray, 45 by 30 cm.',variants:[{variant_id:'test-tray-oak',variant_title:'Oak',sku:'TRY-001',price:4500,stock:1}]},
];
// The test store's own (reserved, example) web address: product links are deterministic and never leave it.
export const TEST_STORE_ORIGIN='https://test-store.example';
export const testProductUrl=(productId:string)=>TEST_STORE_ORIGIN+'/products/'+encodeURIComponent(String(productId).replace(/^test-/,''));
export const TEST_DELIVERY_MINOR=395,TEST_FREE_DELIVERY_FROM=5000,TEST_EXPRESS_MINOR=795;
// The test store's own delivery lines. Standard is the default and is free from £50. Their names carry no delivery
// time: how long each takes is the business's own setting (Shop and payments > Delivery estimates).
export const TEST_DELIVERY_OPTIONS=['Standard delivery','Express delivery'] as const;
const NO_DELIVERY=/^(?:BT|GY|JE|IM)\d/i;

const iso=(ms:number)=>new Date(ms).toISOString();
export function testConnectors({service,workspaceId,now=()=>Date.now(),baseUrl=''}:{service:any;workspaceId:string;now?:()=>number;baseUrl?:string}){
 const rows=service.entities.CommerceTestRecord;
 const find=async(kind:string,ref:string)=>(await rows.filter({workspace_id:workspaceId,kind,ref},'-created_date',1))[0]||null;
 const all=async(kind:string)=>rows.filter({workspace_id:workspaceId,kind},'-created_date',1000);
 const save=async(kind:string,ref:string,data:any)=>{const row=await find(kind,ref);return row?rows.update(row.id,{payload:data}):rows.create({workspace_id:workspaceId,kind,ref,payload:data});};
 const faults=async()=>{const row=await find('faults','faults');const value=row?.payload||{};if(value.slow_ms)await new Promise(resolve=>setTimeout(resolve,Math.min(15000,Number(value.slow_ms))));return value;};
 const failIf=async(step:string)=>{const f=await faults();const mode=f[step];if(mode==='fail'||mode==='fail_once'){if(mode==='fail_once')await save('faults','faults',{...f,[step]:'done'});throw new ConnectorError('The test store refused '+step+' (injected fault).',true,step+'_failed');}return f;};
 const held=async()=>{const orders=await all('order'),t=now(),counts:Record<string,number>={};
  for(const row of orders){const o=row.payload;if(o.cancelled)continue;if(!o.paid&&!(o.reserved_until&&Date.parse(o.reserved_until)>t))continue;for(const line of o.lines)counts[line.variant_id]=(counts[line.variant_id]||0)+line.quantity;}
  return counts;};
 const variantsOf=async(item:Item):Promise<Variant[]>=>{const f=await faults();const counts=await held();
  return item.variants.map(v=>{const stock=(f.stock?.[v.sku]??v.stock)-(counts[v.variant_id]||0);return {variant_id:v.variant_id,product_id:item.product_id,title:item.title,variant_title:v.variant_title,sku:v.sku,price_minor:f.price?.[v.sku]??v.price,currency:'GBP',available:Math.max(0,stock),purchasable:stock>0,checked_at:iso(now())};});};
 const product=async(item:Item):Promise<Product>=>({product_id:item.product_id,title:item.title,description:item.description,image_url:'',url:testProductUrl(item.product_id),variants:await variantsOf(item),related:item.related||[]});
 const totals=(lines:OrderLine[],choice?:string):Totals=>{const subtotal=lines.reduce((sum,l)=>sum+l.unit_price_minor*l.quantity,0);
  const standard=subtotal>=TEST_FREE_DELIVERY_FROM||!subtotal?0:TEST_DELIVERY_MINOR;
  const options=[{title:TEST_DELIVERY_OPTIONS[0],delivery_minor:standard},{title:TEST_DELIVERY_OPTIONS[1],delivery_minor:subtotal?TEST_EXPRESS_MINOR:0}];
  const chosen=options.find(o=>o.title.toLowerCase()===String(choice||'').trim().toLowerCase())||options[0];
  const delivery=chosen.delivery_minor,total=subtotal+delivery;
  return {subtotal_minor:subtotal,delivery_minor:delivery,tax_minor:Math.round(total-total/1.2),tax_included:true,total_minor:total,currency:'GBP',delivery_label:delivery?chosen.title:'Free '+chosen.title.toLowerCase(),delivery_option:chosen.title,delivery_options:options};};
 const status=(row:any):StoreOrderStatus=>({store_order_id:row.ref,order_number:row.payload.paid?row.payload.order_number:row.payload.pending_number,confirmed:!!row.payload.paid,paid:!!row.payload.paid,cancelled:!!row.payload.cancelled,financial_status:row.payload.paid?'PAID':row.payload.cancelled?'VOIDED':'PENDING',fulfilment_status:row.payload.fulfilment||'UNFULFILLED',tracking:row.payload.tracking||[],email:row.payload.email,total_minor:row.payload.total_minor,currency:'GBP',engage_order_id:row.payload.engage_order_id,created_at:row.created_date});
 const store:StoreConnector={
  manifest:{provider:'test',label:'Test store (built in)',kind:'store',catalogue:true,liveStock:true,reservation:'native',pendingOrder:true,markPaid:true,checkoutHandover:true,orderLookup:true,upsell:true,deliveryQuote:true,webhooks:['order.paid'],idempotentCalls:true,sandbox:true,notes:['No real goods or money. Use it to try the purchase journey.','Delivery to Northern Ireland, the Channel Islands and the Isle of Man is refused, to show the alternative path.']},
  async searchProducts(query,limit){await faults();const terms=String(query||'').toLowerCase().split(/\s+/).filter(Boolean).map(t=>t.replace(/s$/,''));
   const hits=TEST_CATALOGUE.filter(item=>!terms.length||terms.some(t=>(item.title+' '+item.description+' '+item.variants.map(v=>v.variant_title).join(' ')).toLowerCase().includes(t)));
   return Promise.all(hits.slice(0,limit).map(product));},
  async getVariants(ids){const out:Variant[]=[];for(const item of TEST_CATALOGUE){const vs=await variantsOf(item);out.push(...vs.filter(v=>ids.includes(v.variant_id)));}return out;},
  async related(productId){const item=TEST_CATALOGUE.find(i=>i.product_id===productId);return Promise.all(TEST_CATALOGUE.filter(i=>item?.related?.includes(i.product_id)).map(product));},
  async quote(lines,customer,deliveryOption){await faults();if(customer?.postcode&&NO_DELIVERY.test(String(customer.postcode).replace(/\s/g,'')))throw new ConnectorError('The store does not deliver to that postcode.',false,'delivery_unavailable');return totals(lines,deliveryOption);},
  deliveryOptions(){return [...TEST_DELIVERY_OPTIONS];},
  async createPendingOrder({key,engageOrderId,lines,customer,reserveUntil,totals:agreed}){
   const priced=totals(lines,agreed?.delivery_option);
   const existing=(await all('order')).find(row=>row.payload.key===key);if(existing)return {store_order_id:existing.ref,store_order_number:existing.payload.pending_number,checkout_url:existing.payload.checkout_url,totals:priced};
   await failIf('create_order');
   const counter=await find('counter','order-number');const n=(counter?.payload?.next||1001);await save('counter','order-number',{next:n+1});
   const ref='test-order-'+randomBytes(6).toString('hex');
   const checkout=baseUrl+'/api/commerce/test-pay?kind=store&w='+encodeURIComponent(workspaceId)+'&ref='+ref;
   await save('order',ref,{key,engage_order_id:engageOrderId,lines,email:customer.email.toLowerCase(),pending_number:'D'+n,order_number:'#'+n,reserved_until:'',requested_until:reserveUntil,paid:false,cancelled:false,total_minor:priced.total_minor,delivery_option:priced.delivery_option,checkout_url:checkout});
   return {store_order_id:ref,store_order_number:'D'+n,checkout_url:checkout,totals:priced};},
  async reserve({storeOrderId,lines,reserveUntil}){
   const row=await find('order',storeOrderId);if(!row)throw new ConnectorError('Unknown test order.',false,'not_found');
   if(row.payload.reserved_until)return {reservation_id:'res-'+storeOrderId,expires_at:row.payload.reserved_until};
   await failIf('reserve');
   for(const line of lines){const [v]=await store.getVariants([line.variant_id]);if(!v||(v.available??0)<line.quantity)throw new ConnectorError('Not enough stock to reserve '+line.title+'.',false,'out_of_stock');}
   await rows.update(row.id,{payload:{...row.payload,reserved_until:reserveUntil}});
   return {reservation_id:'res-'+storeOrderId,expires_at:reserveUntil};},
  async markPaid({storeOrderId,transactionId}){
   const row=await find('order',storeOrderId);if(!row)throw new ConnectorError('Unknown test order.',false,'not_found');
   if(row.payload.paid)return status(row);
   await failIf('mark_paid');
   const updated=await rows.update(row.id,{payload:{...row.payload,paid:true,transaction_id:transactionId,paid_at:iso(now())}});return status(updated);},
  async cancelPendingOrder({storeOrderId}){await failIf('cancel_order');const row=await find('order',storeOrderId);if(row&&!row.payload.paid&&!row.payload.cancelled)await rows.update(row.id,{payload:{...row.payload,cancelled:true,reserved_until:''}});},
  async getOrder(id){const row=await find('order',id);return row?status(row):null;},
  async lookupOrder(number){const clean=String(number).replace(/^#/,'');const row=(await all('order')).find(r=>r.payload.paid&&r.payload.order_number==='#'+clean);return row?status(row):null;},
  async listOrders(since){return (await all('order')).filter(r=>r.created_date>=since).map(status);},
  async productHosts(){return [new URL(TEST_STORE_ORIGIN).hostname];},
 };
 const paymentStatus=(row:any):PaymentStatus=>({session_id:row.ref,status:row.payload.status,transaction_id:row.payload.transaction_id||'',amount_minor:row.payload.amount_minor,currency:row.payload.currency,engage_order_id:row.payload.engage_order_id,...(row.payload.status==='paid'&&row.payload.settled_at?{paid_at:row.payload.settled_at}:{})});
 const payments:PaymentConnector={
  manifest:{provider:'test_payment',label:'Test payments (built in)',kind:'payment',paymentMethods:['test card'],hostedPayment:true,paymentElement:false,threeDSecure:true,webhooks:['payment.succeeded','payment.failed','payment.expired'],idempotentCalls:true,sandbox:true,notes:['No money moves. The test payment page offers approve, decline and a simulated 3D Secure check.']},
  async createSession({key,engageOrderId,amountMinor,currency,expiresAt}){
   const existing=(await all('payment')).find(row=>row.payload.key===key);
   if(existing)return {session_id:existing.ref,url:existing.payload.url,expires_at:existing.payload.expires_at};
   await failIf('payment_start');
   const ref='test-pay-'+randomBytes(8).toString('hex'),url=baseUrl+'/api/commerce/test-pay?kind=payment&w='+encodeURIComponent(workspaceId)+'&ref='+ref;
   await save('payment',ref,{key,engage_order_id:engageOrderId,amount_minor:amountMinor,currency,status:'open',url,expires_at:expiresAt});
   return {session_id:ref,url,expires_at:expiresAt};},
  async getStatus(sessionId){const f=await faults();if(f.payment_status==='fail')throw new ConnectorError('The test payment provider did not answer (injected fault).');const row=await find('payment',sessionId);if(!row)throw new ConnectorError('Unknown test payment.',false,'not_found');
   if(row.payload.status==='open'&&Date.parse(row.payload.expires_at)<=now())return {...paymentStatus(row),status:'expired'};return paymentStatus(row);},
  async expire(sessionId){const row=await find('payment',sessionId);if(row&&row.payload.status==='open')await rows.update(row.id,{payload:{...row.payload,status:'expired'}});},
  async listTransactions(since){return (await all('payment')).filter(r=>r.created_date>=since&&r.payload.status==='paid').map(paymentStatus);},
 };
 // Used by the test payment page: records the visitor's choice. Returns the record for the webhook that follows.
 const settle=async(sessionId:string,outcome:'paid'|'failed')=>{const row=await find('payment',sessionId);if(!row)throw new ConnectorError('Unknown test payment.',false,'not_found');
  if(row.payload.status!=='open')return paymentStatus(row);
  const updated=await rows.update(row.id,{payload:{...row.payload,status:outcome,transaction_id:outcome==='paid'?'test_txn_'+randomBytes(6).toString('hex'):'',settled_at:iso(now())}});return paymentStatus(updated);};
 const payStoreCheckout=async(ref:string)=>{const row=await find('order',ref);if(!row||row.payload.cancelled)throw new ConnectorError('This test order is no longer open.',false,'not_found');
  if(!row.payload.paid)await rows.update(row.id,{payload:{...row.payload,paid:true,transaction_id:'test_store_txn_'+randomBytes(6).toString('hex'),paid_at:iso(now())}});
  return status(await find('order',ref));};
 const setFaults=(value:any)=>save('faults','faults',value);
 return {store,payments,settle,payStoreCheckout,setFaults,find};
}
