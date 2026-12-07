// Commerce v0.7: the durable order state machine (ecom spec slide 5, TECH-06).
//   draft -> pending -> reserved -> paid -> complete
//   off-ramps: cancelled (abandoned, failed step, reservation expired) and payment_failed (retry allowed until the
//   reservation expires).
// Every change is made under a per-order lock on the freshly read record, checked against the allowed transitions,
// numbered (state_version) and written to the order's audit trail (CommerceOrderEvent, hash-chained per order) with the
// idempotency key of the call that caused it. A repeated call with the same key is a no-op, and an event that would
// move an order backwards (a late or reordered webhook) is refused, so retries and out-of-order events cannot repeat
// a charge, an order or a posting.
import {createHash} from 'node:crypto';
import {redactSecrets} from './credentials.ts';

export const ORDER_STATES=['draft','pending','reserved','paid','complete','cancelled','payment_failed'] as const;
export type OrderState=typeof ORDER_STATES[number];
export const STATE_LABELS:Record<OrderState,string>={draft:'Draft',pending:'Pending',reserved:'Reserved',paid:'Paid',complete:'Complete',cancelled:'Cancelled',payment_failed:'Payment failed'};
export const TRANSITIONS:Record<OrderState,OrderState[]>={
 draft:['pending','cancelled'],
 pending:['reserved','cancelled'],
 reserved:['paid','payment_failed','cancelled'],
 // A retry returns to reserved (a new payment attempt); a late success for an earlier attempt still pays the order.
 payment_failed:['reserved','paid','cancelled'],
 paid:['complete'],
 complete:[],
 cancelled:[],
};
export const TERMINAL:OrderState[]=['complete','cancelled'];
export const canTransition=(from:OrderState,to:OrderState)=>TRANSITIONS[from]?.includes(to)===true;
export class TransitionError extends Error{constructor(public from:string,public to:string){super('Order cannot move from '+from+' to '+to+'.');}}

export type CommerceContext={service:any;lock:<T>(key:string,work:()=>Promise<T>)=>Promise<T>;now?:()=>number};
export const nowOf=(ctx:CommerceContext)=>ctx.now?ctx.now():Date.now();
const eventHash=(prev:string,event:Record<string,unknown>)=>createHash('sha256').update(prev+'|'+JSON.stringify(event)).digest('hex');

// Appends to the order's audit trail. Detail is redacted and never holds a credential or card detail.
export async function recordOrderEvent(ctx:CommerceContext,order:any,input:{from:string,to:string,event:string,source:string,key?:string,detail?:unknown}){
 // Ordered by seq, not by time: two events in the same millisecond must still chain in the order they were written.
 const previous=(await ctx.service.entities.CommerceOrderEvent.filter({order_id:order.id},'-seq',1).catch(()=>[]))[0];
 const row={seq:(Number(previous?.seq)||0)+1,workspace_id:order.workspace_id,order_id:order.id,from_state:input.from,to_state:input.to,event:input.event,source:input.source,idempotency_key:String(input.key||''),detail:redactSecrets(typeof input.detail==='string'?input.detail:JSON.stringify(input.detail??null)),at:new Date(nowOf(ctx)).toISOString(),prev_hash:String(previous?.hash||'')};
 return ctx.service.entities.CommerceOrderEvent.create({...row,hash:eventHash(row.prev_hash,row)});
}

// Moves an order to `to`. Returns {order, changed}. An identical repeat (same key, already in `to`) returns changed:false.
export async function transition(ctx:CommerceContext,orderId:string,to:OrderState,input:{event:string,source:string,key?:string,detail?:unknown,patch?:Record<string,unknown>,expect?:OrderState[]}){
 return ctx.lock('commerce-order:'+orderId,async()=>{
  const order=await ctx.service.entities.CommerceOrder.get(orderId);
  const from=order.state as OrderState;
  if(from===to&&(!input.key||(order.applied_keys||[]).includes(input.key)))return {order,changed:false};
  if(input.expect&&!input.expect.includes(from))throw new TransitionError(from,to);
  if(!canTransition(from,to))throw new TransitionError(from,to);
  const at=new Date(nowOf(ctx)).toISOString();
  const applied=[...(order.applied_keys||[]),...(input.key?[input.key]:[])].slice(-40);
  const next=await ctx.service.entities.CommerceOrder.update(order.id,{...(input.patch||{}),state:to,state_version:(Number(order.state_version)||0)+1,state_changed_at:at,applied_keys:applied});
  await recordOrderEvent(ctx,order,{from,to,event:input.event,source:input.source,key:input.key,detail:input.detail});
  return {order:next,changed:true};
 });
}
// A change to an order that is not a state change (payment status, store confirmation) is audited the same way.
export async function annotate(ctx:CommerceContext,orderId:string,input:{event:string,source:string,key?:string,detail?:unknown,patch:Record<string,unknown>}){
 return ctx.lock('commerce-order:'+orderId,async()=>{
  const order=await ctx.service.entities.CommerceOrder.get(orderId);
  if(input.key&&(order.applied_keys||[]).includes(input.key))return {order,changed:false};
  const next=await ctx.service.entities.CommerceOrder.update(order.id,{...input.patch,...(input.key?{applied_keys:[...(order.applied_keys||[]),input.key].slice(-40)}:{})});
  await recordOrderEvent(ctx,order,{from:order.state,to:order.state,event:input.event,source:input.source,key:input.key,detail:input.detail});
  return {order:next,changed:true};
 });
}
export function verifyOrderEvents(events:any[]){
 let prev='';
 for(const row of [...events].sort((x,y)=>Number(x.seq)-Number(y.seq))){const {seq,workspace_id,order_id,from_state,to_state,event,source,idempotency_key,detail,at,prev_hash}=row;
  if(prev_hash!==prev||eventHash(prev,{seq,workspace_id,order_id,from_state,to_state,event,source,idempotency_key,detail,at,prev_hash})!==row.hash)return false;prev=row.hash;}
 return true;
}
