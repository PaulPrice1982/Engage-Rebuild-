import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
// v0.7 staff2 (items 14, 15, 22): owner-tunable health weights, support SLA defaults and operations alert thresholds.
const field='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
export default function AdminCareSettings(){
 const [state,setState]=useState(null),[form,setForm]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{base44.functions.invoke('manageCustomerCare',{action:'settings'}).then(({data})=>{setState(data);setForm({...data.settings,alert_emails:(data.settings.alert_emails||[]).join(', ')});}).catch(err=>setError(err?.response?.data?.error||'Settings could not be loaded.'));},[]);
 const set=(path,value)=>{setNotice('');setForm(current=>{const next=structuredClone(current);let target=next;for(const key of path.slice(0,-1))target=target[key]??={};target[path.at(-1)]=value;return next;});};
 const save=async event=>{event.preventDefault();setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageCustomerCare',{action:'saveSettings',settings:form});setForm({...data.settings,alert_emails:data.settings.alert_emails.join(', ')});setNotice(data.notice);}catch(err){setError(err?.response?.data?.error||'Settings could not be saved.');}finally{setBusy(false);}};
 if(error&&!form)return <p role="alert" className="text-sm text-destructive">{error}</p>;
 if(!form)return <p className="text-sm text-muted-foreground">Loading settings…</p>;
 const disabled=!state.canEdit||busy,num=(path,value,props={})=><input type="number" className={field} value={value} disabled={disabled} onChange={e=>set(path,e.target.value===''?'':Number(e.target.value))} {...props}/>;
 return <form onSubmit={save} className="max-w-4xl space-y-8">
  <div className="border-b pb-6"><h1 className="mt-2 font-display text-4xl">Health and alerts</h1><p className="mt-2 text-sm text-muted-foreground">How customer health is scored, the support response targets and when staff are alerted about errors and slow replies. Every change is recorded in the staff audit log.</p></div>
  <fieldset className="space-y-3"><legend className="text-lg font-semibold">Customer health</legend>
   <p className="text-sm text-muted-foreground">Weights decide how much each signal counts. A weight of 0 leaves the signal out. Scores are worked out once a day.</p>
   <div className="grid gap-3 sm:grid-cols-3">{state.signals.map(s=><label key={s.key} className="text-sm">{s.label}{num(['health','weights',s.key],form.health.weights[s.key]??0,{min:0,max:100})}</label>)}</div>
   <div className="grid gap-3 sm:grid-cols-3"><label className="text-sm">Amber below{num(['health','amber_below'],form.health.amber_below,{min:1,max:100})}</label><label className="text-sm">Red (suggest At risk) below{num(['health','red_below'],form.health.red_below,{min:0,max:99})}</label><label className="text-sm">Days without staff contact before it counts against health{num(['health','contact_days'],form.health.contact_days,{min:1,max:365})}</label></div>
  </fieldset>
  <fieldset className="space-y-3"><legend className="text-lg font-semibold">Support response targets</legend>
   <p className="text-sm text-muted-foreground">Business hours are 09:00 to 17:00 UK time, Monday to Friday. New targets apply to new requests and to severity changes.</p>
   <table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th className="font-medium">Severity</th><th className="font-medium">First response (hours)</th><th className="font-medium">Resolution (hours)</th><th className="font-medium">Clock</th></tr></thead>
    <tbody>{state.severities.map(s=><tr key={s.id}><td className="py-1 pr-2">{s.id} {s.name}</td><td className="py-1 pr-2">{num(['support','severities',s.id,'first_response_hours'],form.support.severities[s.id].first_response_hours,{min:0.25,step:0.25,'aria-label':s.id+' first response hours'})}</td><td className="py-1 pr-2">{num(['support','severities',s.id,'resolution_hours'],form.support.severities[s.id].resolution_hours,{min:0.25,step:0.25,'aria-label':s.id+' resolution hours'})}</td><td className="py-1"><select aria-label={s.id+' clock'} className={field} value={form.support.severities[s.id].clock} disabled={disabled} onChange={e=>set(['support','severities',s.id,'clock'],e.target.value)}><option value="business">Business hours</option><option value="24x7">Around the clock</option></select></td></tr>)}</tbody></table>
   <label className="block max-w-xs text-sm">Warn staff when this much of the first-response time is used (%){num(['support','warn_at'],form.support.warn_at,{min:10,max:99})}</label>
  </fieldset>
  <fieldset className="space-y-3"><legend className="text-lg font-semibold">Operations alerts</legend>
   <div className="grid gap-3 sm:grid-cols-3">
    <label className="text-sm">Window (hours){num(['operations','window_hours'],form.operations.window_hours,{min:1,max:168})}</label>
    <label className="text-sm">Fewest events before an alert{num(['operations','min_sample'],form.operations.min_sample,{min:1})}</label>
    <label className="text-sm">Error rate alert (%){num(['operations','error_rate_percent'],form.operations.error_rate_percent,{min:0.1,step:0.1})}</label>
    <label className="text-sm">Voice failure alert (%){num(['operations','voice_failure_percent'],form.operations.voice_failure_percent,{min:0.1,step:0.1})}</label>
    <label className="text-sm">Slow reply alert (% of replies){num(['operations','slow_reply_percent'],form.operations.slow_reply_percent,{min:0.1,step:0.1})}</label>
    <label className="text-sm">A typed reply is slow after (ms){num(['operations','slow_reply_ms'],form.operations.slow_reply_ms,{min:500})}</label>
    <label className="text-sm">A spoken reply is slow after (ms){num(['operations','slow_voice_ms'],form.operations.slow_voice_ms,{min:300})}</label>
   </div>
   <label className="block text-sm">Staff alert email addresses (comma separated). Used for operations alerts, new support requests and missed SLAs.<input className={field} value={form.alert_emails} disabled={disabled} onChange={e=>set(['alert_emails'],e.target.value)}/></label>
  </fieldset>
  {!state.canEdit&&<p className="text-sm text-muted-foreground">Only the account owner can change these settings.</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
  <Button type="submit" disabled={disabled}>{busy?'Saving…':'Save settings'}</Button>
 </form>;
}
