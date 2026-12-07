import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {CURRENCIES,money,count,ukDay,errorText} from '@/lib/billingFormat';

// v0.7 billing (spec v3.2 P3): Command Centre > Platform settings > Plans and prices. The staff-editable plan catalogue,
// seeded from the Engage price list, and the conversation cap. Edits change the catalogue for plans assigned from now
// on; customers already on a plan keep the prices they were given. Every save is audited with the reason given here.
/** @type {[string,string,number][]} */
const FIELDS=[['monthly_fee','Monthly fee',0.01],['annual_upfront_fee','Annual upfront fee',0.01],['included_voice_minutes','Included voice minutes',1],['included_replies','Included replies',1],['overage_per_voice_minute','Per voice minute over',0.01],['overage_per_reply','Per reply over',0.01]];
export function TierEditor({tier,onSaved,onCancel}){
 const [form,setForm]=useState(()=>({key:tier?.key||'',name:tier?.name||'',currency:tier?.currency||'GBP',active:tier?.active!==false,price_note:tier?.price_note||'',sort_order:tier?.sort_order??99,annual_discount_pct:tier?.annual_discount_pct??5,...Object.fromEntries(FIELDS.map(([key])=>[key,tier?.[key]??'']))}));
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const set=(key,value)=>setForm(current=>({...current,[key]:value}));
 const save=async()=>{if(!reason.trim()){setError('Give a reason for the audit trail.');return;}setBusy(true);setError('');try{const payload={...form,sort_order:Number(form.sort_order),annual_discount_pct:Number(form.annual_discount_pct),...Object.fromEntries(FIELDS.map(([key])=>[key,Number(form[key])]))};const {data}=await base44.functions.invoke('manageBilling',{action:'saveTier',id:tier?.id,tier:payload,reason});onSaved?.(data.tier);}catch(err){setError(errorText(err,'The plan could not be saved.'));}finally{setBusy(false);}};
 const field='mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm';
 return <div className="ep-card mt-3" aria-label={tier?'Edit '+tier.name:'New plan'}>
  <div className="grid gap-3 md:grid-cols-3">
   <label className="text-sm">Name<input aria-label="Name" className={field} value={form.name} onChange={e=>set('name',e.target.value)}/></label>
   <label className="text-sm">Key<input aria-label="Key" className={field} value={form.key} disabled={!!tier} onChange={e=>set('key',e.target.value)}/></label>
   <label className="text-sm">Currency<select aria-label="Currency" className={field} value={form.currency} onChange={e=>set('currency',e.target.value)}>{CURRENCIES.map(code=><option key={code}>{code}</option>)}</select></label>
   {FIELDS.map(([key,label,step])=><label key={key} className="text-sm">{label}<input aria-label={label} type="number" min="0" step={step} className={field} value={form[key]} onChange={e=>set(key,e.target.value)}/></label>)}
   <label className="text-sm">Annual saving (%)<input aria-label="Annual saving" type="number" min="0" max="100" className={field} value={form.annual_discount_pct} onChange={e=>set('annual_discount_pct',e.target.value)}/></label>
   <label className="text-sm">Order<input aria-label="Order" type="number" className={field} value={form.sort_order} onChange={e=>set('sort_order',e.target.value)}/></label>
   <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={e=>set('active',e.target.checked)}/>Offered to new customers</label>
  </div>
  <label className="mt-3 block text-sm">Reason for this change<input aria-label="Reason" className={field} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  <div className="mt-3 flex gap-2"><Button disabled={busy} onClick={save}>Save plan</Button><Button variant="outline" onClick={onCancel}>Cancel</Button></div>
  {error&&<p role="alert" className="ep-error mt-2">{error}</p>}
 </div>;
}
export function CapEditor({cap,onSaved}){
 const [amounts,setAmounts]=useState(()=>Object.fromEntries(CURRENCIES.map(code=>[code,String(cap?.cap_amounts?.[code]??'')]))),[gap,setGap]=useState(String(cap?.resume_gap_minutes??30)),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const save=async()=>{if(!reason.trim()){setError('Give a reason for the audit trail.');return;}setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageBilling',{action:'saveCap',cap:{cap_amounts:Object.fromEntries(CURRENCIES.map(code=>[code,Number(amounts[code])])),resume_gap_minutes:Number(gap)},reason});setNotice('Saved. The new cap applies from '+ukDay(data.cap.from)+'.');setReason('');onSaved?.(data.cap);}catch(err){setError(errorText(err,'The cap could not be saved.'));}finally{setBusy(false);}};
 const field='mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm';
 return <section className="ep-card mt-6" aria-label="Conversation cap">
  <h2 className="font-semibold">Conversation cap</h2>
  <p className="mt-2 text-sm">The cap protects a customer's monthly allowance: once a conversation reaches it, the rest of that conversation is not counted. The assistant keeps going; there is no hard stop. Replies and voice minutes in one conversation are valued together at the plan’s overage prices. A conversation that resumes after the pause below starts a new cap.</p>
  <div className="mt-3 grid gap-3 md:grid-cols-5">
   {CURRENCIES.map(code=><label key={code} className="text-sm">Cap in {code}<input aria-label={'Cap in '+code} type="number" min="0.01" step="0.01" className={field} value={amounts[code]} onChange={e=>setAmounts(current=>({...current,[code]:e.target.value}))}/></label>)}
   <label className="text-sm">New conversation after (minutes)<input aria-label="Resume gap in minutes" type="number" min="1" max="1440" className={field} value={gap} onChange={e=>setGap(e.target.value)}/></label>
  </div>
  <label className="mt-3 block text-sm">Reason for this change<input aria-label="Reason" className={field} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  <Button className="mt-3" disabled={busy} onClick={save}>Save cap</Button>
  <p className="mt-2 text-xs text-muted-foreground">Changes apply from today. Earlier days keep the cap that applied then.</p>
  {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
  {error&&<p role="alert" className="ep-error mt-2">{error}</p>}
 </section>;
}
export default function AdminPlans(){
 const [data,setData]=useState(null),[error,setError]=useState(''),[editing,setEditing]=useState(null),[reload,setReload]=useState(0);
 useEffect(()=>{let live=true;setError('');base44.functions.invoke('manageBilling',{action:'catalogue'}).then(({data})=>{if(live)setData(data);}).catch(err=>{if(live)setError(errorText(err,'Plans and prices could not be loaded.'));});return()=>{live=false;};},[reload]);
 const done=()=>{setEditing(null);setReload(value=>value+1);};
 return <div>
  <div className="border-b pb-6"><h1 className="mt-2 font-display text-4xl">Plans and prices</h1><p className="mt-2 text-sm text-muted-foreground">The plan catalogue, ex VAT. Changes apply to plans assigned from now on; existing customers keep their prices until staff change their plan.</p></div>
  {error&&<p role="alert" className="mt-6 text-sm">{error} <button className="underline" onClick={()=>setReload(value=>value+1)}>Retry</button></p>}
  {!data?(!error&&<p role="status" className="py-12 text-sm text-muted-foreground">Loading plans…</p>):<>
   <div className="mt-6 overflow-x-auto"><table className="ep-usage-table w-full text-sm">
    <thead><tr>{['Plan','Monthly','Annual upfront','Included','Over the allowance','Status',''].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{data.tiers.map(tier=><tr key={tier.id||tier.key}>
     <th scope="row">{tier.name}</th>
     {tier.kind==='add_on'?<td colSpan={4}>{tier.price_note||'Price quoted per customer'}</td>:<>
      <td>{money(tier.monthly_fee,tier.currency)}</td><td>{money(tier.annual_upfront_fee,tier.currency)}</td>
      <td>{count(tier.included_voice_minutes)} minutes · {count(tier.included_replies)} replies</td>
      <td>{money(tier.overage_per_voice_minute,tier.currency)} a minute · {money(tier.overage_per_reply,tier.currency)} a reply</td>
     </>}
     <td>{tier.active===false?'Not offered':'Offered'}</td>
     <td>{tier.kind!=='add_on'&&data.canEdit!==false&&<Button size="sm" variant="outline" onClick={()=>setEditing(tier)}>Edit</Button>}</td>
    </tr>)}</tbody>
   </table></div>
   {data.canEdit===false?<p role="note" className="mt-4 text-sm text-muted-foreground">Only a platform owner can change plans, prices and the conversation cap. Ask a platform owner.</p>:<>
   <div className="mt-3"><Button variant="outline" onClick={()=>setEditing({})}>Add a plan</Button></div>
   {editing&&<TierEditor key={editing.id||'new'} tier={editing.id?editing:null} onSaved={done} onCancel={()=>setEditing(null)}/>}
   <CapEditor key={JSON.stringify(data.cap)} cap={data.cap} onSaved={()=>setReload(value=>value+1)}/></>}
  </>}
 </div>;
}
