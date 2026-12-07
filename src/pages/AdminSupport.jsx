import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {RequestCard} from '@/components/care/SupportPanel';
import {breached,hours,percent} from '@/lib/customerCare';
// v0.7 staff2 (item 15): the support queue across customers, with SLA timers and the 90-day performance summary.
const FILTERS=[['active','Open and answered'],['open','Waiting for Detent'],['answered','Answered'],['closed','Closed'],['all','All']];
export default function AdminSupport(){
 const [state,setState]=useState(null),[status,setStatus]=useState('active'),[staff,setStaff]=useState([]),[error,setError]=useState(''),[breachedOnly,setBreachedOnly]=useState(false);
 const load=async()=>{setError('');try{const {data}=await base44.functions.invoke('manageSupportRequests',{action:'queue',status});setState(data);}catch(err){setError(err?.response?.data?.error||'The support queue could not be loaded. Please retry.');}};
 useEffect(()=>{load();},[status]);
 useEffect(()=>{base44.functions.invoke('manageSupportRequests',{action:'staff'}).then(({data})=>setStaff(data.staff||[])).catch(()=>{});},[]);
 const replace=next=>setState(current=>({...current,requests:current.requests.map(row=>row.id===next.id?{...row,...next,business_name:row.business_name}:row)}));
 const rows=(state?.requests||[]).filter(row=>!breachedOnly||breached(row));
 const perf=state?.performance;
 return <div>
  <div className="border-b pb-6"><h1 className="mt-2 font-display text-4xl">Support</h1><p className="mt-2 text-sm text-muted-foreground">Requests customers raise from their portal, with first-response and resolution deadlines. Business-hours targets count 09:00 to 17:00 UK time, Monday to Friday.</p></div>
  <div className="mt-6 flex flex-wrap items-center gap-2" aria-label="Support filters">{FILTERS.map(([value,label])=><Button key={value} size="sm" variant={status===value?'default':'outline'} onClick={()=>setStatus(value)}>{label}</Button>)}<Button size="sm" variant={breachedOnly?'default':'outline'} aria-pressed={breachedOnly} onClick={()=>setBreachedOnly(v=>!v)}>Past SLA</Button></div>
  {error&&<p role="alert" className="mt-4 text-sm">{error} <button className="underline" onClick={load}>Retry</button></p>}
  <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
   <section className="space-y-3" aria-label="Support queue">{!state?<p className="text-sm text-muted-foreground">Loading the support queue…</p>:!rows.length?<p className="text-sm text-muted-foreground">No requests in this view.</p>:rows.map(row=><RequestCard key={row.id} request={row} adminMode showCustomer staff={staff} severities={state.meta?.severities||[]} onChange={replace}/>)}</section>
   <aside className="space-y-4">
    {perf&&<article className="rounded-lg border p-4" aria-label="Last 90 days"><h2 className="font-semibold">Last 90 days</h2>
     <dl className="mt-2 grid grid-cols-2 gap-1 text-sm"><dt>Raised</dt><dd className="text-right">{perf.totals.raised}</dd><dt>First responses on time</dt><dd className="text-right">{percent(perf.totals.first_on_time_percent)}</dd><dt>Resolved on time</dt><dd className="text-right">{percent(perf.totals.resolution_on_time_percent)}</dd><dt>Open and past SLA</dt><dd className={'text-right '+(perf.totals.open_breached?'font-semibold text-red-800':'')}>{perf.totals.open_breached}</dd></dl>
     <table className="mt-3 w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th className="font-medium">Severity</th><th className="font-medium">Raised</th><th className="font-medium">First reply (median / target)</th><th className="font-medium">Resolution (median / target)</th></tr></thead>
      <tbody>{perf.bySeverity.map(s=><tr key={s.severity} className="border-t"><td className="py-1">{s.severity} {s.name}</td><td>{s.raised}</td><td>{hours(s.median_first_hours)} / {hours(s.target_first_hours)} · {percent(s.first_on_time_percent)} on time</td><td>{hours(s.median_resolution_hours)} / {hours(s.target_resolution_hours)} · {percent(s.resolution_on_time_percent)} on time</td></tr>)}</tbody></table></article>}
    {state?.meta?.severities&&<article className="rounded-lg border p-4"><h2 className="font-semibold">Severities and targets</h2><dl className="mt-2 space-y-2 text-xs">{state.meta.severities.map(s=><div key={s.id}><dt className="font-semibold">{s.id} {s.name}: first reply {hours(s.first_response_hours)}, resolution {hours(s.resolution_hours)} {s.clock==='24x7'?'(around the clock)':'(business hours)'}</dt><dd className="text-muted-foreground">{s.meaning}</dd></div>)}</dl><p className="mt-2 text-xs text-muted-foreground">Change the targets under Platform settings, Health and alerts.</p></article>}
   </aside>
  </div>
 </div>;
}
