import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {OperationsFigures} from '@/components/care/CustomerCarePanel';
import {when} from '@/lib/customerCare';
// v0.7 staff2 (item 22): platform operations. Error rate, voice failures, response-time breaches and provider
// outages, platform-wide and per customer, worked out every hour in the background with email alerts to staff.
const PROVIDER_NAMES={openai:'OpenAI',anthropic:'Claude',elevenlabs:'ElevenLabs'};
const PROVIDER_STATUS={ok:'Working',not_configured:'No key configured',outage:'Possible outage: most recent calls failed'};
export default function AdminOperations(){
 const [state,setState]=useState(null),[error,setError]=useState(''),[alertsOnly,setAlertsOnly]=useState(false);
 useEffect(()=>{base44.functions.invoke('manageCustomerCare',{action:'operations'}).then(({data})=>setState(data)).catch(err=>setError(err?.response?.data?.error||'Operations could not be loaded.'));},[]);
 const customers=(state?.customers||[]).filter(row=>!alertsOnly||(row.alerts||[]).length).sort((a,b)=>(b.alerts?.length||0)-(a.alerts?.length||0)||(b.metrics?.error_rate||0)-(a.metrics?.error_rate||0));
 return <div>
  <div className="border-b pb-6"><h1 className="mt-2 font-display text-4xl">Operations</h1><p className="mt-2 text-sm text-muted-foreground">Errors, voice failures, slow replies and provider problems, worked out every hour. Staff are emailed when a threshold is first crossed{state&&!state.alertEmails?'; no alert address is set yet, so open Platform settings, Health and alerts to add one':''}.</p></div>
  {error&&<p role="alert" className="mt-4 text-sm">{error}</p>}
  {!state&&!error?<p className="mt-6 text-sm text-muted-foreground">Loading operations…</p>:state&&<div className="mt-6 space-y-6">
   <section className="grid gap-4 lg:grid-cols-2">
    <article className="rounded-lg border p-4"><h2 className="font-semibold">Platform</h2>{state.platform?<OperationsFigures snapshot={state.platform} thresholds={state.thresholds} labels={state.labels}/>:<p className="mt-2 text-sm text-muted-foreground">No figures yet. The first run happens shortly after the server starts.</p>}</article>
    <article className="rounded-lg border p-4"><h2 className="font-semibold">Providers</h2><ul className="mt-2 space-y-2 text-sm">{Object.keys(PROVIDER_NAMES).map(key=>{const p=state.platform?.providers?.[key]||{configured:state.providersNow?.[key],status:state.providersNow?.[key]?'ok':'not_configured',calls:0,failures:0,failure_rate:0};
     return <li key={key} className={'flex justify-between gap-3 rounded border px-3 py-2 '+(p.status==='outage'?'border-red-300 bg-red-50 font-semibold text-red-900':'')} data-provider={key}><span>{PROVIDER_NAMES[key]}</span><span>{PROVIDER_STATUS[p.status]||p.status}{p.calls?' · '+p.failure_rate+'% of '+p.calls+' calls failed':''}</span></li>;})}</ul>
     {state.platform&&<p className="mt-2 text-xs text-muted-foreground">Checked {when(state.platform.computed_at)}.</p>}</article>
   </section>
   <section><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Customers</h2><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={alertsOnly} onChange={e=>setAlertsOnly(e.target.checked)}/>Only customers over a threshold</label></div>
    {!customers.length?<p className="mt-2 text-sm text-muted-foreground">{alertsOnly?'No customer is over a threshold.':'No customer figures yet.'}</p>:
    <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-medium">Customer</th><th className="py-1 pr-2 font-medium">Error rate</th><th className="py-1 pr-2 font-medium">Voice failures</th><th className="py-1 pr-2 font-medium">Response-time breaches</th><th className="py-1 font-medium">Alerts</th></tr></thead>
     <tbody>{customers.map(row=><tr key={row.scope} className={'border-b last:border-0 '+((row.alerts||[]).length?'bg-red-50':'')}><td className="py-1 pr-2"><a className="underline" href={'/admin/customers/'+encodeURIComponent(row.workspace_id)+'?section=care'}>{row.business_name}</a></td><td className="py-1 pr-2">{row.metrics.error_rate}% <span className="text-xs text-muted-foreground">of {row.metrics.model_calls}</span></td><td className="py-1 pr-2">{row.metrics.voice_failure_rate}% <span className="text-xs text-muted-foreground">of {row.metrics.voice_attempts}</span></td><td className="py-1 pr-2">{row.metrics.slow_reply_rate}% <span className="text-xs text-muted-foreground">of {row.metrics.timed_replies}</span></td><td className="py-1 font-semibold text-red-900">{(row.alerts||[]).map(a=>state.labels?.[a]||a).join(', ')}</td></tr>)}</tbody></table></div>}
   </section>
  </div>}
 </div>;
}
