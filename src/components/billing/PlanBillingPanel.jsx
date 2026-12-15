import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {StatementTable} from '@/components/billing/ChargesPage';
import {CURRENCIES,money,ukDay,cycleLabel,errorText} from '@/lib/billingFormat';
import DateWords from '@/components/ui/date-words';

// v0.7 billing (spec v3.2 B1 plan editor): the staff "Plan and billing" page for one customer. Staff assign a plan from
// the catalogue, override its prices, set a discount, cycle, currency and dates, and see the customer's statement. A
// change dated in the future waits until that day. Every save is audited with the reason given here.
const PRICE_FIELDS=[['monthly_fee','Monthly fee'],['annual_upfront_fee','Annual upfront fee'],['included_voice_minutes','Included voice minutes'],['included_replies','Included replies'],['overage_per_voice_minute','Overage per voice minute'],['overage_per_reply','Overage per reply']];
export function formFrom(subscription,today){
 const terms=subscription?.terms||{};
 return {tier_key:subscription?.tier_key||'tier-1',billing_cycle:subscription?.billing_cycle||'monthly',currency:subscription?.currency||'GBP',
  overrides:Object.fromEntries(PRICE_FIELDS.map(([key])=>[key,terms.overrides?.[key]??''])),discount_pct:String(subscription?.discount_pct||0),discount_end_date:subscription?.discount_end_date||'',
  start_date:subscription?.start_date||today||'',renewal_date:subscription?.renewal_date||'',effective_date:today||'',restate:false,status:subscription?.status||'active',notes:subscription?.notes||''};
}
export default function PlanBillingPanel({workspace}){
 const [data,setData]=useState(null),[form,setForm]=useState(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 useEffect(()=>{if(!workspace?.id)return;let live=true;setError('');base44.functions.invoke('manageBilling',{action:'subscription',workspaceId:workspace.id}).then(({data})=>{if(!live)return;setData(data);setForm(formFrom(data.subscription,data.today));}).catch(err=>{if(live)setError(errorText(err,'Plan and billing could not be loaded.'));});return()=>{live=false;};},[workspace?.id,reload]);
 if(error&&!data)return <section aria-label="Plan and billing"><p role="alert" className="ep-error">{error}</p><Button variant="outline" onClick={()=>setReload(value=>value+1)}>Retry</Button></section>;
 if(!data||!form)return <p role="status">Loading plan and billing…</p>;
 const fixedPrices=data.canPrice===false,tiers=(data.tiers||[]).filter(tier=>tier.kind!=='add_on'&&tier.active!==false),tier=tiers.find(item=>item.key===form.tier_key),subscription=data.subscription;
 const set=(key,value)=>setForm(current=>({...current,[key]:value}));
 const setOverride=(key,value)=>setForm(current=>({...current,overrides:{...current.overrides,[key]:value}}));
 const save=async()=>{
  if(!reason.trim()){setError('Give a reason for the audit trail.');return;}
  setBusy(true);setError('');setNotice('');
  try{
   const overrides=Object.fromEntries(Object.entries(form.overrides).filter(([,value])=>value!==''&&value!==null).map(([key,value])=>[key,Number(value)]));
   const {data:saved}=await base44.functions.invoke('manageBilling',{action:'saveSubscription',workspaceId:workspace.id,reason,subscription:{...form,overrides,discount_pct:Number(form.discount_pct)||0}});
   setNotice(saved.subscription?.pending_change?'Saved. The change takes effect on '+ukDay(saved.subscription.pending_change.effective_date)+'.':'Plan saved.');setReason('');setReload(value=>value+1);
  }catch(err){setError(errorText(err,'The plan could not be saved.'));}finally{setBusy(false);}
 };
 const field='mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm';
 return <section className="space-y-4" aria-label="Plan and billing">
  <article className="ep-card" aria-label="Current plan">
   <h3 className="font-semibold">Current plan</h3>
   {subscription?<p className="mt-2 text-sm">{subscription.tier_name} · {cycleLabel(subscription.billing_cycle)} · {subscription.currency} · from {ukDay(subscription.start_date)}{subscription.renewal_date?' · renews '+ukDay(subscription.renewal_date):''}{subscription.status==='cancelled'?' · ends '+ukDay(subscription.end_date):''}</p>:<p className="mt-2 text-sm">No plan assigned yet.</p>}
   {subscription?.pending_change&&<p role="note" className="mt-2 text-sm">Changes to {subscription.pending_change.terms?.tier_name} on {ukDay(subscription.pending_change.effective_date)}.</p>}
   {subscription?.notes&&<p className="mt-2 text-xs text-muted-foreground">Staff notes: {subscription.notes}</p>}
   {subscription?.history?.length>0&&<details className="mt-2 text-xs"><summary>Earlier terms ({subscription.history.length})</summary><ul className="mt-1 space-y-1">{subscription.history.slice().reverse().map((entry,index)=><li key={index}>{entry.terms?.tier_name||'Plan'} from {ukDay(entry.from)}{entry.replaced_on?' · replaced on '+ukDay(entry.replaced_on):''}{entry.superseded?' · restated':''}</li>)}</ul></details>}
  </article>
  <article className="ep-card" aria-label="Assign or change plan">
   <h3 className="font-semibold">{subscription?'Change plan':'Assign a plan'}</h3>
   <div className="mt-3 grid gap-3 md:grid-cols-3">
    <label className="text-sm">Plan<select aria-label="Plan" className={field} value={form.tier_key} onChange={e=>set('tier_key',e.target.value)}>{tiers.map(item=><option key={item.key} value={item.key}>{item.name} ({money(item.monthly_fee,item.currency)} a month)</option>)}</select></label>
    <label className="text-sm">Billing<select aria-label="Billing cycle" className={field} value={form.billing_cycle} onChange={e=>set('billing_cycle',e.target.value)}><option value="monthly">Monthly</option><option value="annual_upfront">Annual, paid upfront</option></select></label>
    <label className="text-sm">Currency<select aria-label="Currency" className={field} value={form.currency} onChange={e=>set('currency',e.target.value)}>{CURRENCIES.map(code=><option key={code} value={code}>{code}</option>)}</select></label>
    {PRICE_FIELDS.map(([key,label])=><label key={key} className="text-sm">{label}<input aria-label={label} type="number" min="0" step={key.startsWith('included')?'1':'0.01'} className={field} disabled={fixedPrices} placeholder={tier?String(tier[key]??''):''} value={form.overrides[key]} onChange={e=>setOverride(key,e.target.value)}/></label>)}
    <label className="text-sm">Discount (%)<input aria-label="Discount" type="number" min="0" max="100" disabled={fixedPrices} className={field} value={form.discount_pct} onChange={e=>set('discount_pct',e.target.value)}/></label>
    <label className="text-sm">Discount ends<DateWords><input aria-label="Discount ends" type="date" disabled={fixedPrices} className={field} value={form.discount_end_date} onChange={e=>set('discount_end_date',e.target.value)}/></DateWords></label>
    <label className="text-sm">Start date<DateWords><input aria-label="Start date" type="date" className={field} value={form.start_date} onChange={e=>set('start_date',e.target.value)}/></DateWords></label>
    <label className="text-sm">Renewal date<DateWords><input aria-label="Renewal date" type="date" className={field} value={form.renewal_date} onChange={e=>set('renewal_date',e.target.value)}/></DateWords></label>
    {subscription&&<label className="text-sm">Change takes effect<DateWords><input aria-label="Change takes effect" type="date" className={field} value={form.effective_date} onChange={e=>set('effective_date',e.target.value)}/></DateWords></label>}
    {subscription&&data.closedBefore&&form.effective_date&&form.effective_date<data.closedBefore&&<label className="flex items-start gap-2 text-sm md:col-span-3"><input aria-label="Restate closed months" type="checkbox" disabled={fixedPrices} checked={form.restate} onChange={e=>set('restate',e.target.checked)}/><span>Restate closed months. Months before {ukDay(data.closedBefore)} are closed and their statements change. Platform owners only; the reason is recorded and the earlier terms are kept in history.</span></label>}
    <label className="text-sm">Status<select aria-label="Status" className={field} value={form.status} onChange={e=>set('status',e.target.value)}><option value="active">Active</option><option value="cancelled">Cancelled</option></select></label>
   </div>
   <p className="mt-2 text-xs text-muted-foreground">Leave a price empty to use the catalogue price shown. A plan in another currency needs its fee and both overage prices in that currency; charges are never converted. A currency change takes effect from the first day of a month.{fixedPrices?' Only a platform owner can approve a discount or a customer-specific price.':''}</p>
   <label className="mt-3 block text-sm">Staff notes (never shown to the customer)<textarea aria-label="Staff notes" className={field} rows={2} value={form.notes} onChange={e=>set('notes',e.target.value)}/></label>
   <label className="mt-3 block text-sm">Reason for this change<input aria-label="Reason" className={field} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <Button className="mt-3" disabled={busy} onClick={save}>Save plan</Button>
   {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
   {error&&<p role="alert" className="ep-error mt-2">{error}</p>}
  </article>
  <h3 className="pt-2 text-lg font-semibold">Statement ({data.timeZone})</h3>
  <StatementTable months={data.statement?.months}/>
 </section>;
}
