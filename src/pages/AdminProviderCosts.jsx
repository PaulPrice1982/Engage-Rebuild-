import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// v0.7 cost: Command Centre > Platform settings > Provider costs. Actual OpenAI spend (imported daily from the OpenAI
// Costs API) against the estimate from recorded usage, per day and for the month, and each customer's estimate.
const showDate=value=>/^\d{4}-\d{2}-\d{2}/.test(String(value||''))?value.slice(8,10)+'/'+value.slice(5,7)+'/'+value.slice(0,4):'';
const showDateTime=value=>{const time=Date.parse(value);return Number.isFinite(time)?new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}).format(new Date(time)):'';};
const thisMonth=()=>new Date().toISOString().slice(0,7);
const showGap=value=>typeof value==='number'&&Number.isFinite(value)?(value>0?'+':'')+value.toFixed(1)+'%':'Not available';

export default function AdminProviderCosts(){
 const [month,setMonth]=useState(thisMonth()),[currency,setCurrency]=useState('GBP');
 const [data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [projects,setProjects]=useState({}),[busy,setBusy]=useState(false);
 const money=value=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat('en-GB',{style:'currency',currency:data?.currency||currency,minimumFractionDigits:2,maximumFractionDigits:2}).format(value):'Not available';

 function load(nextMonth=month,nextCurrency=currency){
  setLoading(true);setError('');
  return base44.functions.invoke('manageProviderCosts',{action:'costs',month:nextMonth,currency:nextCurrency}).then(({data:next})=>{setData(next);setProjects(Object.fromEntries(next.customers.map(row=>[row.id,row.openaiProjectId||''])));})
   .catch(err=>setError(err?.response?.data?.error||'Provider costs could not be loaded. Refresh to try again.')).finally(()=>setLoading(false));
 }
 useEffect(()=>{load();},[]);

 async function runImport(){
  setBusy(true);setError('');setNotice('');
  try{const {data:result}=await base44.functions.invoke('manageProviderCosts',{action:'import'});setNotice(result.run.status==='ok'?'OpenAI costs imported for '+showDate(result.run.from_date)+' to '+showDate(result.run.to_date)+'.':result.run.error||'The import failed.');await load();}
  catch(err){setError(err?.response?.data?.error||'The OpenAI costs could not be imported.');}
  finally{setBusy(false);}
 }
 async function saveProject(row){
  setBusy(true);setError('');setNotice('');
  try{await base44.functions.invoke('manageProviderCosts',{action:'saveProject',workspaceId:row.id,openaiProjectId:projects[row.id]||''});setNotice('OpenAI project saved for '+row.name+'.');await load();}
  catch(err){setError(err?.response?.data?.error||'The OpenAI project could not be saved.');}
  finally{setBusy(false);}
 }

 const status=data?.importStatus;
 const days=(data?.days||[]).filter(day=>day.imported||day.estimatedUsd>0||day.unpriced>0);
 return <div className="max-w-6xl space-y-5">
  <header><h1 className="font-display text-3xl">Provider costs</h1><p className="mt-2 text-sm text-muted-foreground">What OpenAI actually charged the platform, against Engage’s estimate from recorded usage and the provider rates. The gap shows how far the estimate is from the actual cost. Fixed costs such as hosting and staff are not included.</p></header>
  <form className="flex flex-wrap items-end gap-3" onSubmit={event=>{event.preventDefault();load(month,currency);}}>
   <label className="block space-y-1 text-sm">Month<input type="month" className="block rounded-md border bg-background px-3 py-2" value={month} onChange={event=>setMonth(event.target.value)}/></label>
   <label className="block space-y-1 text-sm">Currency<select className="block rounded-md border bg-background px-3 py-2" value={currency} onChange={event=>setCurrency(event.target.value)}><option value="GBP">GBP</option><option value="EUR">EUR</option><option value="AUD">AUD</option><option value="USD">USD</option></select></label>
   <Button type="submit" disabled={loading}>Show</Button>
  </form>
  {loading&&<p role="status">Loading provider costs…</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
  {data&&<>
   <section className="rounded-lg border bg-card p-5 text-sm" aria-label="OpenAI cost import">
    <h2 className="font-semibold">OpenAI cost import</h2>
    {status.keyConfigured?<p className="mt-1">The import runs once a day and reads the last seven days from the OpenAI Costs API.{status.lastSuccessAt&&' Last successful import '+showDateTime(status.lastSuccessAt)+'.'}</p>
     :<p className="mt-1">Live check pending: the OpenAI admin key (OPENAI_ADMIN_KEY) is not set on the server, so actual costs are not imported yet. Estimates below still work.</p>}
    {status.last?.status==='failed'&&<p className="mt-1 text-destructive">The last import failed: {status.last.error}</p>}
    {status.keyConfigured&&<Button type="button" className="mt-3" variant="outline" disabled={busy} onClick={runImport}>{busy?'Importing…':'Import now'}</Button>}
   </section>
   {!data.currencyAvailable&&<p role="alert" className="text-sm text-destructive">There is no ECB reference rate for {data.currency} yet, so amounts are shown as Not available. Choose another currency.</p>}
   <section className="grid gap-3 sm:grid-cols-4" aria-label="Month totals">
    <div className="rounded-lg border bg-card p-4"><p className="text-xs text-muted-foreground">OpenAI actual</p><p className="text-xl font-semibold tabular-nums">{data.totals.importedDays?money(data.totals.actual):'Not imported'}</p><p className="text-xs text-muted-foreground">{data.totals.importedDays} days imported</p></div>
    <div className="rounded-lg border bg-card p-4"><p className="text-xs text-muted-foreground">OpenAI estimate, same days</p><p className="text-xl font-semibold tabular-nums">{money(data.totals.comparedEstimated)}</p><p className="text-xs text-muted-foreground">Whole month {money(data.totals.estimated)}</p></div>
    <div className="rounded-lg border bg-card p-4"><p className="text-xs text-muted-foreground">Gap</p><p className="text-xl font-semibold tabular-nums">{showGap(data.totals.gapPercent)}</p><p className="text-xs text-muted-foreground">Estimate minus actual, as a share of actual</p></div>
    <div className="rounded-lg border bg-card p-4"><p className="text-xs text-muted-foreground">Unpriced OpenAI usage</p><p className="text-xl font-semibold tabular-nums">{data.totals.unpriced}</p><p className="text-xs text-muted-foreground">Records with no rate, not counted as zero</p></div>
   </section>
   <p className="text-xs text-muted-foreground">{data.currency==='USD'?'Amounts are in US dollars, as charged.':data.rateDate?'Converted from US dollars at the ECB reference rate dated '+showDate(data.rateDate)+'.':''} Days are UTC days, as OpenAI reports them. Today’s figures are partial until the day ends.</p>
   {data.unpricedByModel.length>0&&<p className="text-sm">Unpriced: {data.unpricedByModel.map(row=>row.model+' ('+row.count+')').join(', ')}. Add a rate on the Provider rates page.</p>}
   <div className="overflow-x-auto rounded-lg border bg-card">
    <table className="w-full text-sm"><caption className="p-2 text-left font-semibold">By day</caption>
     <thead><tr className="border-b text-left"><th className="p-2">Date</th><th className="p-2 text-right">Actual</th><th className="p-2 text-right">Estimated</th><th className="p-2 text-right">Gap</th><th className="p-2 text-right">Unpriced</th></tr></thead>
     <tbody>{days.map(day=><tr key={day.date} className="border-b"><td className="p-2">{showDate(day.date)}</td><td className="p-2 text-right tabular-nums">{day.imported?money(day.actual):'Not imported'}</td><td className="p-2 text-right tabular-nums">{money(day.estimated)}</td><td className="p-2 text-right tabular-nums">{day.imported?showGap(day.gapPercent):''}</td><td className="p-2 text-right tabular-nums">{day.unpriced}</td></tr>)}</tbody>
    </table>
    {!days.length&&<p className="p-4 text-sm text-muted-foreground">No OpenAI usage or imported cost for this month.</p>}
   </div>
   <div className="overflow-x-auto rounded-lg border bg-card">
    <table className="w-full text-sm"><caption className="p-2 text-left font-semibold">Estimated cost by customer</caption>
     <thead><tr className="border-b text-left"><th className="p-2">Customer</th><th className="p-2 text-right">Estimated</th><th className="p-2 text-right">Voice</th><th className="p-2 text-right">Text</th><th className="p-2 text-right">Unpriced</th><th className="p-2 text-right">OpenAI actual</th><th className="p-2">OpenAI project for imported cost</th></tr></thead>
     <tbody>{data.customers.map(row=><tr key={row.id} className="border-b align-top">
      <td className="p-2">{row.name}</td><td className="p-2 text-right tabular-nums">{money(row.total)}</td><td className="p-2 text-right tabular-nums">{money(row.voice)}</td><td className="p-2 text-right tabular-nums">{money(row.text)}</td><td className="p-2 text-right tabular-nums">{row.unpricedCount}</td>
      <td className="p-2 text-right tabular-nums">{row.actual===null?'Estimate only':money(row.actual)}</td>
      <td className="p-2"><div className="flex gap-1"><label className="sr-only" htmlFor={'project-'+row.id}>OpenAI project for {row.name}</label><input id={'project-'+row.id} className="w-44 rounded-md border bg-background px-2 py-1" placeholder="proj_…" value={projects[row.id]??''} disabled={busy} onChange={event=>{const value=event.target.value;setProjects(current=>({...current,[row.id]:value}));}}/><Button type="button" size="sm" variant="outline" disabled={busy||(projects[row.id]??'')===(row.openaiProjectId||'')} onClick={()=>saveProject(row)}>Save</Button></div></td>
     </tr>)}</tbody>
    </table>
    <p className="p-2 text-xs text-muted-foreground">Each customer’s month follows its own time zone. OpenAI actual is shown only for a customer given its own OpenAI project here, which attributes imported cost to it; all live traffic still runs on the platform key. Otherwise its cost is the estimate.{data.totals.unattributedActual>0&&' '+money(data.totals.unattributedActual)+' of actual cost had no project.'}</p>
   </div>
  </>}
 </div>;
}
