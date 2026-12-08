import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {money,count,ukDay,monthName,cycleLabel,errorText,capProtected} from '@/lib/billingFormat';

// v0.7 billing (spec v3.2 A3): the customer's Charges page under Settings. This month so far and the last 12 months,
// in the plan currency. A statement of what Engage has counted, not an invoice. Also the allowance alerts.
export function StatementTable({months}){
 if(!months?.length)return <p className="text-sm text-muted-foreground">No charges yet. Charges start once Detent has set up your plan.</p>;
 return <div className="space-y-4">{months.map(item=>{const currency=item.currency||'GBP';return <article key={item.month} className="ep-card" aria-label={'Charges for '+monthName(item.month)}>
  <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-semibold">{monthName(item.month)}{item.current?' (so far)':''}</h3><strong className="tabular-nums">{money(item.total,currency)}</strong></div>
  <dl className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
   <div><dt className="text-muted-foreground">Plan fee</dt><dd className="tabular-nums">{money(item.plan_fee,currency)}</dd></div>
   <div><dt className="text-muted-foreground">Voice minutes</dt><dd className="tabular-nums">{count(item.used_minutes,1)} of {count(item.included_minutes)} included</dd></div>
   <div><dt className="text-muted-foreground">Replies</dt><dd className="tabular-nums">{count(item.used_replies,2)} of {count(item.included_replies)} included</dd></div>
   <div><dt className="text-muted-foreground">Overage</dt><dd className="tabular-nums">{item.overage_charge>0?money(item.overage_charge,currency):'No overage'}</dd></div>
  </dl>
  {item.overage_charge>0&&<p className="mt-2 text-xs text-muted-foreground">{count(item.overage_minutes,1)} voice minutes over: {money(item.overage_minutes_charge,currency)}. {count(item.overage_replies,2)} replies over: {money(item.overage_replies_charge,currency)}.</p>}
  <p className="mt-2 text-sm">Conversations capped at {money(item.cap_amount,currency)}: {count(item.capped_conversations)} · Allowance protected by the conversation cap: {capProtected(item,currency)}</p>
  {(item.notes||[]).map(note=><p key={note} role="note" className="mt-2 text-sm">{note}</p>)}
 </article>;})}</div>;
}
export function AlertSettings({workspace,alerts,currency,onSaved=undefined}){
 const [enabled,setEnabled]=useState(alerts?.enabled!==false),[amount,setAmount]=useState(String(alerts?.overage_spend_amount||0)),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 if(!alerts)return <p className="text-sm text-muted-foreground">Usage alerts start once Detent has set up your plan.</p>;
 const save=async()=>{setBusy(true);setError('');setMessage('');try{const {data}=await base44.functions.invoke('manageBilling',{action:'saveAlerts',workspaceId:workspace.id,enabled,overage_spend_amount:Number(amount)||0});setMessage('Alert settings saved.');onSaved?.(data.alerts);}catch(err){setError(errorText(err,'Alert settings could not be saved. Try again.'));}finally{setBusy(false);}};
 return <section className="ep-card" aria-label="Usage alerts">
  <h3 className="font-semibold">Usage alerts</h3>
  <p className="mt-2 text-sm">We email the workspace owner when you reach 80%, 95% and 100% of your included voice minutes and replies, once each a month.</p>
  <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Send usage alerts</label>
  <label className="mt-3 block text-sm">Also alert me when overage this month passes ({currency})<input aria-label="Overage alert amount" type="number" min="0" step="0.01" className="mt-1 block w-40 rounded-md border bg-background px-3 py-2" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
  <p className="mt-1 text-xs text-muted-foreground">Use 0 for no overage alert. Alerts are not bills and never stop your assistant.</p>
  <Button className="mt-3" disabled={busy} onClick={save}>Save alerts</Button>
  {message&&<p role="status" className="mt-2 text-sm">{message}</p>}
  {error&&<p role="alert" className="ep-error mt-2">{error}</p>}
 </section>;
}
export default function ChargesPage({workspace}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{if(!workspace?.id)return;let live=true;setError('');base44.functions.invoke('manageBilling',{action:'charges',workspaceId:workspace.id}).then(({data})=>{if(live)setData(data);}).catch(err=>{if(live)setError(errorText(err,'Your charges could not be loaded.'));});return()=>{live=false;};},[workspace?.id,reload]);
 if(error)return <section aria-label="Charges"><p role="alert" className="ep-error">{error}</p><Button variant="outline" onClick={()=>setReload(value=>value+1)}>Retry</Button></section>;
 if(!data)return <p role="status">Loading your charges…</p>;
 const plan=data.plan,currency=plan?.currency||data.months?.[0]?.currency||'GBP';
 return <section className="space-y-4" aria-label="Charges">
  <article className="ep-card" aria-label="Your plan">
   <h3 className="font-semibold">Your plan</h3>
   {plan?<dl className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-3">
    <div><dt className="text-muted-foreground">Plan</dt><dd>{plan.tier_name}</dd></div>
    <div><dt className="text-muted-foreground">Billing</dt><dd>{cycleLabel(plan.billing_cycle)}</dd></div>
    <div><dt className="text-muted-foreground">Monthly fee</dt><dd>{money(plan.monthly_fee,currency)}{plan.billing_cycle==='annual_upfront'?' a month ('+money(plan.annual_upfront_fee,currency)+' a year)':''}{plan.discount_pct>0?' less '+plan.discount_pct+'%'+(plan.discount_end_date?' until '+ukDay(plan.discount_end_date):''):''}</dd></div>
    <div><dt className="text-muted-foreground">Included in a full month</dt><dd>{count(plan.included_voice_minutes)} voice minutes and {count(plan.included_replies)} replies</dd></div>
    <div><dt className="text-muted-foreground">Over your allowance</dt><dd>{money(plan.overage_per_voice_minute,currency)} a voice minute, {money(plan.overage_per_reply,currency)} a reply</dd></div>
    <div><dt className="text-muted-foreground">Renews</dt><dd>{ukDay(plan.renewal_date)||'Not set'}</dd></div>
   </dl>:<p className="mt-2 text-sm">Detent has not set up your plan yet.</p>}
   {plan?.pending_change&&<p role="note" className="mt-2 text-sm">Your plan changes to {plan.pending_change.tier_name} from {ukDay(plan.pending_change.effective_date)}.</p>}
  </article>
  <p className="text-sm">A reply is one message from your assistant to a visitor in a text conversation. A voice minute is connected call time, rounded up to the next whole minute for each call. Months are calendar months in your time zone ({data.timeZone}). The conversation cap protects your allowance: no single conversation uses more than {money(data.months?.[0]?.cap_amount||3,currency)} of it, worked out at your overage prices. The assistant keeps going after that, and the rest of that conversation is not counted.</p>
  <StatementTable months={data.months}/>
  <p className="text-xs text-muted-foreground">This is a statement of what Engage has counted, not an invoice. Prices exclude VAT. Your invoice comes from Detent.</p>
  <AlertSettings workspace={workspace} alerts={data.alerts} currency={currency}/>
 </section>;
}
