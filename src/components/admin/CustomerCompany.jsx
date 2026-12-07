import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {formatDateTime} from '@/lib/format';
// v0.7 staff console: the customer's company record. Staff only. Until staff save it, the record is prefilled from
// the workspace (business name, contact email and phone, address, website and sector).
const ADDRESS=[['line1','Address line 1'],['line2','Address line 2'],['city','Town or city'],['postcode','Postcode'],['country','Country']];
export const STAGE_LABELS={onboarding:'Onboarding',live:'Live',at_risk:'At risk',churned:'Churned'};
export default function CustomerCompany({workspace}){
 const [form,setForm]=useState(null),[staff,setStaff]=useState([]),[options,setOptions]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reason,setReason]=useState(''),[savedStage,setSavedStage]=useState('');
 const load=useCallback(async()=>{setLoading(true);setError('');try{const {data}=await base44.functions.invoke('manageCustomerRecord',{workspaceId:workspace.id,action:'get'});setForm({...data.profile,tags:(data.profile.tags||[]).join(', ')});setSavedStage(data.profile.lifecycle_stage);setStaff(data.staff||[]);setOptions(data.options);}catch(err){setError(err?.response?.data?.error||'The company record could not be loaded.');}finally{setLoading(false);}},[workspace.id]);
 useEffect(()=>{load();},[load]);
 const set=(key,value)=>{setNotice('');setForm(current=>({...current,[key]:value}));};
 const setPart=(group,key,value)=>{setNotice('');setForm(current=>({...current,[group]:{...current[group],[key]:value}}));};
 async function save(event){event.preventDefault();setBusy(true);setError('');setNotice('');
  try{const {data}=await base44.functions.invoke('manageCustomerRecord',{workspaceId:workspace.id,action:'save',revision:form.revision,values:form,lifecycleReason:reason});setForm({...data.profile,tags:(data.profile.tags||[]).join(', ')});setSavedStage(data.profile.lifecycle_stage);setReason('');setNotice(data.notice||'Saved.');}
  catch(err){setError(err?.response?.data?.error||'The company record could not be saved.');}finally{setBusy(false);}}
 const input='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
 if(loading)return <p className="text-sm text-muted-foreground">Loading the company record…</p>;
 if(!form)return <p role="alert" className="text-sm text-destructive">{error} <button type="button" className="underline" onClick={load}>Retry</button></p>;
 const field=(key,label,props={})=><label className="text-sm" key={key}>{label}<input className={input} value={form[key]||''} onChange={e=>set(key,e.target.value)} {...props}/></label>;
 const address=(group,title)=><fieldset className="ep-card space-y-3" aria-label={title}><legend className="px-1 text-sm font-semibold">{title}</legend><div className="grid gap-3 sm:grid-cols-2">{ADDRESS.map(([key,label])=><label key={key} className="text-sm">{label}<input aria-label={title+' '+label} className={input} value={form[group]?.[key]||''} onChange={e=>setPart(group,key,e.target.value)}/></label>)}</div></fieldset>;
 const stageChanged=form.lifecycle_stage!==savedStage;
 return <form onSubmit={save} className="max-w-4xl space-y-5" aria-label="Company details">
  <div><h2 className="text-2xl font-semibold">Company</h2><p className="mt-1 text-sm text-muted-foreground">{form.saved?'Last saved '+formatDateTime(form.updated_date)+(form.updated_by?' by '+form.updated_by:'')+'.':'Not saved yet. These details are filled in from the workspace; check them and save.'} Only Detent staff see this page.</p></div>
  {error&&<p role="alert" className="rounded-sm border border-destructive p-3 text-sm text-destructive">{error}</p>}
  {notice&&<p role="status" className="rounded-sm border p-3 text-sm">{notice}</p>}
  <section className="ep-card grid gap-4 sm:grid-cols-2" aria-label="Company">
   {field('legal_name','Legal name')}{field('trading_name','Trading name')}{field('company_number','Company number',{placeholder:'12345678'})}{field('vat_number','VAT number',{placeholder:'GB123456789'})}
   {field('website','Website',{placeholder:'https://example.co.uk'})}{field('sector','Sector')}
   <label className="text-sm">Company size<select className={input} value={form.company_size||''} onChange={e=>set('company_size',e.target.value)}><option value="">Not set</option>{(options?.sizes||[]).map(size=><option key={size} value={size}>{size} people</option>)}</select></label>
   <label className="text-sm">Region<select className={input} value={form.region||''} onChange={e=>set('region',e.target.value)}><option value="">Not set</option>{(options?.regions||[]).map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
  </section>
  {address('registered_address','Registered address')}
  {address('billing_address','Billing address')}
  <fieldset className="ep-card space-y-3" aria-label="Billing contact"><legend className="px-1 text-sm font-semibold">Billing contact</legend><div className="grid gap-3 sm:grid-cols-3">
   {[['name','Name','text'],['email','Email','email'],['phone','Phone','tel']].map(([key,label,type])=><label key={key} className="text-sm">{label}<input type={type} aria-label={'Billing contact '+label} className={input} value={form.billing_contact?.[key]||''} onChange={e=>setPart('billing_contact',key,e.target.value)}/></label>)}
  </div></fieldset>
  <section className="ep-card grid gap-4 sm:grid-cols-2" aria-label="Account">
   <label className="text-sm">Account manager<select className={input} value={form.account_manager||''} onChange={e=>set('account_manager',e.target.value)}><option value="">Not assigned</option>{staff.map(item=><option key={item.email} value={item.email}>{item.name&&item.name!==item.email?item.name+' ('+item.email+')':item.email}</option>)}</select></label>
   <label className="text-sm">Tags<input className={input} value={form.tags||''} onChange={e=>set('tags',e.target.value)} placeholder="priority, bakery"/><span className="mt-1 block text-xs text-muted-foreground">Separate tags with commas. Up to 20.</span></label>
   <label className="text-sm">Lifecycle stage<select className={input} value={form.lifecycle_stage} onChange={e=>set('lifecycle_stage',e.target.value)}>{(options?.lifecycle||[]).map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
   {stageChanged&&<label className="text-sm">Why the stage is changing (optional)<input className={input} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="Usage has dropped for two months"/></label>}
  </section>
  {form.lifecycle_history?.length>0&&<section className="ep-card" aria-label="Lifecycle history"><h3 className="text-sm font-semibold">Lifecycle history</h3><ul className="mt-2 space-y-1 text-sm">{form.lifecycle_history.slice().reverse().map((change,index)=><li key={index}>{formatDateTime(change.at)}: {STAGE_LABELS[change.from]||'Not set'} to {STAGE_LABELS[change.to]||change.to}{change.by?' by '+change.by:''}{change.reason?'. '+change.reason:''}</li>)}</ul></section>}
  <div className="flex gap-3"><Button disabled={busy}>{busy?'Saving…':'Save company details'}</Button><Button type="button" variant="outline" disabled={busy} onClick={load}>Discard changes</Button></div>
 </form>;
}
