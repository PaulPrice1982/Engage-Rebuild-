import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// Commerce v0.7, Detent staff only: this customer's assistant orders, each order's audit trail, and the reconciliation
// exceptions (payments without orders, paid orders the store has not confirmed, amounts that differ, payments after a
// cancellation). Engage never refunds or charges from here: each exception says what to check in the provider or store,
// and resolving one records who resolved it and how.
const when=iso=>{if(!iso)return '';try{return new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso)).replace(',','');}catch{return '';}};
export const EXCEPTION_LABELS={provider_only:'Payment with no Engage order',store_only:'Store order with no Engage order',amount_mismatch:'Amounts differ',paid_after_cancel:'Paid after cancellation',paid_not_confirmed:'Paid, store has not confirmed',missing_payment:'Order paid in Engage, not at the provider',duplicate_payment:'Second payment for one order',paid_unexpected_state:'Payment at an unexpected step',store_total_mismatch:'Store total did not match',store_order_not_released:'Store order not released'};

// Payment attempt statuses as staff read them. A planned attempt that was replaced before its payment address reached
// the visitor is abandoned, never left looking as if it were still starting.
const ATTEMPT_LABELS={starting:'being started',not_started:'could not be started',abandoned:'abandoned before it was shown to the visitor'};

export default function CommerceOrdersPanel({workspace}){
 const [orders,setOrders]=useState(null),[exceptions,setExceptions]=useState([]),[open,setOpen]=useState(null),[notes,setNotes]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[off,setOff]=useState(false);
 const call=async body=>{setBusy(true);setError('');try{return (await base44.functions.invoke('manageCommerce',{workspaceId:workspace.id,...body})).data;}catch(err){if(err?.response?.data?.featureOff){setOff(true);return null;}setError(err?.response?.data?.error||'That could not be loaded.');return null;}finally{setBusy(false);}};
 const load=async()=>{const o=await call({action:'orders',limit:100});if(!o)return;setOrders(o.orders||[]);const x=await call({action:'exceptions'});if(x)setExceptions(x.exceptions||[]);};
 useEffect(()=>{setOrders(null);setOpen(null);setOff(false);load();},[workspace.id]);
 // e2e-staff: with Shop and payments off for this customer there are no orders; say so plainly rather than as an error.
 if(off)return <section className="rounded-lg border p-4" aria-label="Orders and reconciliation"><p role="status" className="text-sm text-muted-foreground">Shop and payments is not switched on for this customer, so there are no orders to show.</p></section>;
 if(error&&!orders)return <section className="rounded-lg border p-4"><p role="alert" className="text-sm text-destructive">{error}</p></section>;
 if(!orders)return <section className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Loading orders…</p></section>;
 return <section className="grid gap-4" aria-label="Orders and reconciliation">
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {message&&<p role="status" className="text-sm text-emerald-800">{message}</p>}
  <div className="rounded-lg border p-4" aria-label="Reconciliation exceptions">
   <div className="flex items-center justify-between gap-2"><h2 className="font-medium">Reconciliation exceptions ({exceptions.length} open)</h2>
    <Button variant="outline" disabled={busy} onClick={async()=>{const r=await call({action:'reconcile'});if(r){setMessage('Reconciliation checked '+r.result.checked_orders+' orders, completed '+r.result.healed+' and flagged '+r.result.flagged+'.'+(r.result.errors?.length?' '+r.result.errors.join(' '):''));load();}}}>Run reconciliation now</Button></div>
   {!exceptions.length?<p className="mt-2 text-sm text-muted-foreground">Nothing to check. Reconciliation runs once a day.</p>:<ul className="mt-2 grid gap-2">{exceptions.map(x=><li key={x.id} className="rounded-sm border p-2 text-sm" data-exception={x.kind}>
    <p className="font-medium">{EXCEPTION_LABELS[x.kind]||x.kind}{x.amount?', '+x.amount:''}</p>
    <p>{x.detail}</p>
    <p className="text-xs text-muted-foreground">Found {when(x.detected_at)}.{x.order_id?' Order '+x.order_id+'.':''}{x.provider_ref?' Payment '+x.provider_ref+'.':''}{x.store_ref?' Store '+x.store_ref+'.':''}</p>
    <label className="mt-1 grid gap-1 text-xs">What was done<input className="rounded-sm border px-2 py-1 text-sm" value={notes[x.id]||''} onChange={e=>setNotes(n=>({...n,[x.id]:e.target.value}))}/></label>
    <Button className="mt-1" size="sm" disabled={busy||(notes[x.id]||'').trim().length<5} onClick={async()=>{const r=await call({action:'resolveException',id:x.id,note:notes[x.id]});if(r){setMessage('Marked resolved.');load();}}}>Mark resolved</Button>
   </li>)}</ul>}
  </div>
  <div className="rounded-lg border p-4" aria-label="Orders">
   <h2 className="font-medium">Recent orders</h2>
   {!orders.length?<p className="mt-2 text-sm text-muted-foreground">No orders yet.</p>:<table className="mt-2 w-full text-left text-sm"><thead><tr><th>Date</th><th>Order</th><th>Status</th><th>Total</th><th>Estimated delivery</th><th>Paid by</th><th/></tr></thead><tbody>
    {orders.map(o=><tr key={o.id}><td>{when(o.created_date)}</td><td>{o.order_number||o.pending_number||'Not created'}</td><td>{o.state_label}{o.cancel_reason?' ('+o.cancel_reason.replace(/_/g,' ')+')':''}{o.store_status==='pending_confirmation'?' (store not confirmed)':''}</td><td>{o.total}</td><td>{o.delivery_estimate?.window||(o.delivery_option&&['paid','complete'].includes(o.state)?'None set for '+o.delivery_option:'')}</td><td>{o.payment_mode.replace(/_/g,' ')}</td>
     <td><Button size="sm" variant="outline" disabled={busy} onClick={async()=>{const r=await call({action:'order',orderId:o.id});if(r)setOpen(r);}}>Trail</Button></td></tr>)}
   </tbody></table>}
  </div>
  {open&&<div className="rounded-lg border p-4" aria-label="Order trail">
   <div className="flex items-center justify-between"><h2 className="font-medium">Order {open.order.order_number||open.order.pending_number||open.order.id}</h2><Button size="sm" variant="outline" onClick={()=>setOpen(null)}>Close</Button></div>
   <p className="text-sm">{open.trailIntact?'Audit trail intact.':'Warning: the audit trail does not verify. Investigate before acting on this order.'}</p>
   <p className="text-sm">Delivery: {open.order.delivery_option||'not recorded'}. {open.order.delivery_estimate?open.order.delivery_estimate.text+' (worked out from the delivery estimate settings when the order was paid).':'No delivery estimate (none is given unless transit days are set for the option).'}</p>
   <p className="text-xs text-muted-foreground">Store order {open.order.store_order_id||'none'}. Payment {open.order.transaction_id||'none'}. Attempts: {open.order.payment_sessions.map(s=>s.attempt+' '+(ATTEMPT_LABELS[s.status]||s.status)).join(', ')||'none'}.</p>
   <ol className="mt-2 grid gap-1 text-xs">{open.events.map((e,i)=><li key={i}>{when(e.at)}: {e.from===e.to?e.event.replace(/_/g,' '):(e.from||'start')+' to '+e.to+' ('+e.event.replace(/_/g,' ')+')'}, by {e.source}{e.detail&&e.detail!=='null'?': '+e.detail:''}</li>)}</ol>
  </div>}
 </section>;
}
