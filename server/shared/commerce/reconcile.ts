// Commerce v0.7: daily reconciliation (ecom spec failure path "paid, but store not updated", PAY-05, OPS-04).
// Compares the payment provider's successful transactions and the store's Engage-tagged orders with Engage's own orders
// for the window, heals what it safely can (a paid order whose store confirmation has since arrived is completed) and
// flags every other mismatch to Detent staff as a CommerceException. It never charges, refunds or cancels anything.
import {CommerceEnv} from './orders.ts';
import {completeOrder,flagException,paymentSucceeded} from './orders.ts';
import {nowOf} from './state-machine.ts';
import {formatMoney} from './money.ts';

export async function reconcileWorkspace(env:CommerceEnv,{days=2}:{days?:number}={}){
 const workspaceId=env.settings.workspace_id,since=new Date(nowOf(env)-days*86400000).toISOString();
 const result={checked_orders:0,provider_transactions:0,store_orders:0,healed:0,flagged:0,errors:[] as string[]};
 const orders=await env.service.entities.CommerceOrder.filter({workspace_id:workspaceId,created_date:{$gte:since}},'-created_date',2000);
 result.checked_orders=orders.length;
 const byId=new Map(orders.map((o:any)=>[o.id,o]));
 const flag=async(input:any)=>{await flagException(env,input);result.flagged++;};
 if(env.connectors.payments&&env.settings.payment_mode!=='store_checkout'){
  let transactions:any[]=[];
  try{transactions=await env.connectors.payments.listTransactions(since);}catch(error){result.errors.push('Payment provider could not be read: '+(error as Error).message);}
  result.provider_transactions=transactions.length;
  const seen=new Set<string>();
  for(const t of transactions){
   const order:any=byId.get(t.engage_order_id)||(t.engage_order_id?await env.service.entities.CommerceOrder.get(t.engage_order_id).catch(()=>null):null);
   if(!order||order.workspace_id!==workspaceId){await flag({kind:'provider_only',provider_ref:t.transaction_id||t.session_id,detail:'The payment provider holds a successful payment of '+formatMoney(t.amount_minor,t.currency)+' with no matching Engage order.',amount_minor:t.amount_minor});continue;}
   seen.add(order.id);
   if(t.amount_minor!==order.amount_minor){await flag({kind:'amount_mismatch',order,provider_ref:t.transaction_id,detail:'Provider amount '+formatMoney(t.amount_minor,t.currency)+' differs from the order total '+formatMoney(order.amount_minor,order.currency)+'.'});continue;}
   if(['reserved','payment_failed'].includes(order.state)){
    // A success whose webhook never arrived: apply it now (the same path as the webhook, so nothing repeats).
    await paymentSucceeded(env,order.id,{session_id:t.session_id,transaction_id:t.transaction_id,amount_minor:t.amount_minor,currency:t.currency,source:'reconciliation',key:'reconcile:'+t.session_id+':paid',paid_at:t.paid_at});result.healed++;continue;}
   if(order.state==='cancelled'){await flag({kind:'paid_after_cancel',order,provider_ref:t.transaction_id,detail:'Paid at the provider but cancelled in Engage ('+(order.cancel_reason||'cancelled')+'). Refund or fulfil it.'});continue;}
   if(order.state==='paid'){const done=await completeOrder(env,order.id);if(done.state==='complete')result.healed++;else result.flagged++;continue;}
  }
  for(const order of orders)if(['paid','complete'].includes(order.state)&&!seen.has(order.id)&&order.payment_mode!=='store_checkout'&&order.created_date>=since)
   await flag({kind:'missing_payment',order,detail:'Engage records this order as paid but the payment provider listed no matching successful payment.'});
 }
 let storeOrders:any[]=[];
 try{storeOrders=await env.connectors.store.listOrders(since);}catch(error){result.errors.push('Store could not be read: '+(error as Error).message);}
 result.store_orders=storeOrders.length;
 for(const s of storeOrders){
  if(!s.paid||!s.engage_order_id)continue;
  const order:any=byId.get(s.engage_order_id);
  if(!order){await flag({kind:'store_only',store_ref:s.store_order_id,detail:'The store has a paid order '+s.order_number+' tagged for Engage that Engage does not hold.'});continue;}
  if(order.state==='paid'){const done=await completeOrder(env,order.id,{order_number:s.order_number});if(done.state==='complete')result.healed++;}
 }
 // Anything still paid but unconfirmed after this pass is flagged (completeOrder flags on failure; this covers the rest).
 for(const order of await env.service.entities.CommerceOrder.filter({workspace_id:workspaceId,state:'paid'},'-created_date',500))
  if(Date.parse(order.paid_at||order.state_changed_at)<nowOf(env)-15*60000)await flag({kind:'paid_not_confirmed',order,detail:'Paid more than 15 minutes ago and the store has still not confirmed the order.'});
 await env.lock('commerce-settings:'+workspaceId,()=>env.service.entities.CommerceSettings.filter({workspace_id:workspaceId},'-created_date',1).then((rows:any[])=>rows[0]&&env.service.entities.CommerceSettings.update(rows[0].id,{last_reconciled_at:new Date(nowOf(env)).toISOString(),last_reconciliation:{...result,errors:result.errors.slice(0,5)}}))).catch(()=>{});
 return result;
}
