import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {RATING_CLASSES,healthLabel,day,when} from '@/lib/customerCare';
import BookingHealthBanner from '@/components/calendar/BookingHealthBanner';
import DateWords from '@/components/ui/date-words';
// v0.7 staff2: the Customer care section of a customer (Detent staff only). Health score with its reasons and the
// "At risk" suggestion (item 14), the onboarding checklist (item 21), this customer's operations figures (item 22)
// and the emails the platform sent them (item 20). Everything shown was worked out in the background.
const TABS=[['health','Health'],['onboarding','Onboarding'],['operations','Operations'],['emails','Emails']];
const errorText=(error,fallback)=>error?.response?.data?.error||error?.data?.error||fallback;
const call=async(action,body)=>(await base44.functions.invoke('manageCustomerCare',{action,...body})).data;
export function HealthTab({workspace}){
 const [state,setState]=useState(null),[error,setError]=useState(''),[reason,setReason]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{call('health',{workspaceId:workspace.id}).then(setState).catch(err=>setError(errorText(err,'Health could not be loaded.')));},[workspace.id]);
 const dismiss=async()=>{setBusy(true);setError('');try{const data=await call('dismissSuggestion',{workspaceId:workspace.id,reason});setState(current=>({...current,health:data.health}));setNotice(data.notice);setReason('');}catch(err){setError(errorText(err,'The suggestion could not be dismissed.'));}finally{setBusy(false);}};
 if(error&&!state)return <p role="alert" className="text-sm text-destructive">{error}</p>;
 if(!state)return <p className="text-sm text-muted-foreground">Loading health…</p>;
 const h=state.health;
 if(!h)return <p className="text-sm text-muted-foreground">This customer has not been scored yet. Health is worked out once a day in the background.</p>;
 return <div className="space-y-4">
  <div className="flex flex-wrap items-center gap-3"><span className={'rounded-full border px-3 py-1 text-sm font-semibold '+RATING_CLASSES[h.rating||'unknown']} data-health={h.rating}>{healthLabel(h)}</span><span className="text-xs text-muted-foreground">Worked out {when(h.computed_at)}</span></div>
  {h.at_risk_suggested&&<div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm" role="status"><p className="font-semibold text-red-900">Suggestion: mark this customer as At risk</p><p className="mt-1">The stage is not changed automatically. Change it on the customer’s company record if you agree, or dismiss the suggestion with a reason.</p>
   <label className="mt-2 block">Reason for dismissing<input className="mt-1 w-full rounded border bg-background px-3 py-2" value={reason} onChange={e=>setReason(e.target.value)}/></label><Button size="sm" variant="outline" className="mt-2" disabled={busy||reason.trim().length<3} onClick={dismiss}>Dismiss suggestion</Button></div>}
  {!h.at_risk_suggested&&h.suggestion_dismissed_at&&<p className="text-xs text-muted-foreground">An At risk suggestion was dismissed by {h.suggestion_dismissed_by} on {day(h.suggestion_dismissed_at)}.</p>}
  <div><h3 className="font-semibold">Why</h3><ul className="mt-1 list-disc pl-5 text-sm">{h.reasons.map(r=><li key={r}>{r}</li>)}</ul></div>
  <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-medium">Signal</th><th className="py-1 pr-2 font-medium">Score</th><th className="py-1 pr-2 font-medium">Weight</th><th className="py-1 font-medium">Detail</th></tr></thead>
   <tbody>{h.signals.map(s=><tr key={s.key} className="border-b last:border-0"><td className="py-1 pr-2">{s.label}</td><td className={'py-1 pr-2 '+(s.score<60?'font-semibold text-red-800':'')}>{s.score}</td><td className="py-1 pr-2">{s.weight}</td><td className="py-1">{s.detail}</td></tr>)}</tbody></table>
  {h.history.length>1&&<p className="text-xs text-muted-foreground">Last {h.history.length} days: {h.history.slice(-14).map(p=>p.score===null||p.score<0?'–':p.score).join(', ')}</p>}
  {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </div>;
}
export function OnboardingTab({workspace}){
 const [state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[label,setLabel]=useState(''),[reasons,setReasons]=useState({});
 useEffect(()=>{call('onboarding',{workspaceId:workspace.id}).then(setState).catch(err=>setError(errorText(err,'The onboarding checklist could not be loaded.')));},[workspace.id]);
 const save=async(body,action='saveOnboarding')=>{setBusy(true);setError('');try{const data=await call(action,{workspaceId:workspace.id,...body});setState(current=>({...current,checklist:data.checklist}));return true;}catch(err){setError(errorText(err,'The checklist could not be saved.'));return false;}finally{setBusy(false);}};
 if(error&&!state)return <p role="alert" className="text-sm text-destructive">{error}</p>;
 if(!state)return <p className="text-sm text-muted-foreground">Loading onboarding checklist…</p>;
 const c=state.checklist,staff=state.staff||[];
 const owners=value=><><option value="">Nobody</option>{staff.map(s=><option key={s.email} value={s.email}>{s.name}</option>)}</>;
 return <div className="space-y-4">
  <div className="flex flex-wrap items-end gap-4 text-sm">
   <p className="font-semibold">{c.progress.done} of {c.progress.total} done ({c.progress.percent}%)</p>
   <p className={c.target_overdue?'font-semibold text-red-800':'text-muted-foreground'}>{c.went_live_at?'Live on '+day(c.went_live_at)+', '+c.days_to_go_live+' days after onboarding started':c.days_in_onboarding+' days in onboarding'+(c.target_overdue?', target go-live date passed':'')}</p>
   <label>Onboarding owner<select aria-label="Onboarding owner" className="ml-2 rounded border bg-background px-2 py-1" value={c.owner} disabled={busy} onChange={e=>save({changes:{owner:e.target.value}})}>{owners()}</select></label>
   <label>Target go-live<DateWords inline><input type="date" aria-label="Target go-live date" className="ml-2 rounded border bg-background px-2 py-1" value={c.target_go_live} disabled={busy} onChange={e=>save({changes:{target_go_live:e.target.value}})}/></DateWords></label>
  </div>
  <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-medium">Step</th><th className="py-1 pr-2 font-medium">Status</th><th className="py-1 pr-2 font-medium">Owner</th><th className="py-1 font-medium">Due</th></tr></thead>
   <tbody>{c.items.map(item=><tr key={item.key} className={'border-b align-top last:border-0 '+(item.overdue?'bg-red-50':'')} data-step={item.key} data-overdue={item.overdue?'true':'false'}>
    <td className="py-2 pr-2">{item.label}{item.auto&&<span className="block text-xs text-muted-foreground">Done in the onboarding wizard</span>}{item.status==='blocked'&&<span className="block text-xs text-red-800">Blocked: {item.blocked_reason}</span>}{item.overdue&&<span className="block text-xs font-semibold text-red-800">Overdue</span>}</td>
    <td className="py-2 pr-2">{item.auto?'Done':<><select aria-label={'Status of '+item.label} className="rounded border bg-background px-2 py-1" value={item.status} disabled={busy} onChange={e=>{const status=e.target.value;if(status==='blocked'){setReasons(r=>({...r,[item.key]:r[item.key]||''}));return;}save({itemKey:item.key,changes:{status}});}}><option value="todo">To do</option><option value="done">Done</option><option value="blocked">Blocked</option></select>
     {item.key in reasons&&<span className="mt-1 flex gap-1"><input aria-label={'Why '+item.label+' is blocked'} className="w-40 rounded border bg-background px-2 py-1 text-xs" value={reasons[item.key]} onChange={e=>setReasons(r=>({...r,[item.key]:e.target.value}))} placeholder="Why is it blocked?"/><Button size="sm" variant="outline" disabled={busy||reasons[item.key].trim().length<3} onClick={async()=>{if(await save({itemKey:item.key,changes:{status:'blocked',blocked_reason:reasons[item.key]}}))setReasons(r=>{const next={...r};delete next[item.key];return next;});}}>Save</Button></span>}</>}</td>
    <td className="py-2 pr-2"><select aria-label={'Owner of '+item.label} className="rounded border bg-background px-2 py-1" value={item.owner} disabled={busy} onChange={e=>save({itemKey:item.key,changes:{owner:e.target.value}})}>{owners()}</select></td>
    <td className="py-2"><DateWords><input type="date" aria-label={'Due date of '+item.label} className="rounded border bg-background px-2 py-1" value={item.due_date} disabled={busy} onChange={e=>save({itemKey:item.key,changes:{due_date:e.target.value}})}/></DateWords></td>
   </tr>)}</tbody></table>
  <div className="flex flex-wrap items-center gap-2"><input aria-label="New step" className="rounded border bg-background px-3 py-2 text-sm" value={label} onChange={e=>setLabel(e.target.value)} placeholder="Add a step"/><Button size="sm" variant="outline" disabled={busy||label.trim().length<3} onClick={async()=>{if(await save({label},'addOnboardingItem'))setLabel('');}}>Add step</Button></div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </div>;
}
export function OperationsTab({workspace}){
 const [state,setState]=useState(null),[error,setError]=useState('');
 useEffect(()=>{call('operations',{workspaceId:workspace.id}).then(setState).catch(err=>setError(errorText(err,'Operations could not be loaded.')));},[workspace.id]);
 if(error)return <p role="alert" className="text-sm text-destructive">{error}</p>;
 if(!state)return <p className="text-sm text-muted-foreground">Loading operations…</p>;
 const s=state.snapshot;if(!s)return <p className="text-sm text-muted-foreground">No operations figures yet. They are worked out every hour in the background.</p>;
 return <OperationsFigures snapshot={s} thresholds={state.thresholds} labels={state.labels}/>;
}
export function OperationsFigures({snapshot,thresholds,labels={}}){
 const m=snapshot.metrics||{};
 const rows=[['Error rate',m.error_rate+'%',m.model_errors+' of '+m.model_calls+' model calls',thresholds?.error_rate_percent+'%','error_rate'],['Voice failures',m.voice_failure_rate+'%',m.voice_failures+' of '+m.voice_attempts+' voice attempts',thresholds?.voice_failure_percent+'%','voice_failures'],['Response-time breaches',m.slow_reply_rate+'%',m.slow_replies+' of '+m.timed_replies+' timed replies',thresholds?.slow_reply_percent+'%','slow_replies']];
 return <div className="space-y-2"><p className="text-xs text-muted-foreground">Last {snapshot.window_hours} hours, worked out {when(snapshot.computed_at)}.</p>
  {(snapshot.alerts||[]).length>0&&<p role="status" className="rounded border border-red-200 bg-red-50 p-2 text-sm font-semibold text-red-900">Over threshold: {snapshot.alerts.map(a=>labels[a]||a).join(', ')}</p>}
  <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-medium">Measure</th><th className="py-1 pr-2 font-medium">Rate</th><th className="py-1 pr-2 font-medium">Count</th><th className="py-1 font-medium">Alert at</th></tr></thead>
   <tbody>{rows.map(([label,rate,count,limit,key])=><tr key={key} className={'border-b last:border-0 '+((snapshot.alerts||[]).includes(key)?'bg-red-50 font-semibold text-red-900':'')}><td className="py-1 pr-2">{label}</td><td className="py-1 pr-2">{rate}</td><td className="py-1 pr-2">{count}</td><td className="py-1">{limit}</td></tr>)}</tbody></table></div>;
}
export function EmailsTab({workspace}){
 const [rows,setRows]=useState(null),[failures,setFailures]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setRows(null);call('communications',{workspaceId:workspace?.id||'',failures}).then(data=>setRows(data.communications||[])).catch(err=>{setError(errorText(err,'The communications log could not be loaded.'));setRows([]);});},[workspace?.id,failures]);
 return <CommunicationsTable rows={rows} failures={failures} onFailures={setFailures} error={error} showCustomer={!workspace}/>;
}
export function CommunicationsTable({rows,failures,onFailures,error,showCustomer=false,names={}}){
 return <div className="space-y-3">
  <div className="flex gap-2" aria-label="Email filter"><Button size="sm" variant={failures?'outline':'default'} onClick={()=>onFailures(false)}>All emails</Button><Button size="sm" variant={failures?'default':'outline'} onClick={()=>onFailures(true)}>Failures only</Button></div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {rows===null?<p className="text-sm text-muted-foreground">Loading emails…</p>:!rows.length?<p className="text-sm text-muted-foreground">{failures?'No failed emails.':'No emails recorded yet.'}</p>:
   <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 pr-2 font-medium">Sent</th>{showCustomer&&<th className="py-1 pr-2 font-medium">Customer</th>}<th className="py-1 pr-2 font-medium">Recipient</th><th className="py-1 pr-2 font-medium">Email</th><th className="py-1 font-medium">Delivery</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.id} className={'border-b last:border-0 '+(row.status==='failed'?'bg-red-50':'')}><td className="py-1 pr-2 whitespace-nowrap">{when(row.sent_at)}</td>{showCustomer&&<td className="py-1 pr-2">{row.workspace_id?<a className="underline" href={'/admin/customers/'+encodeURIComponent(row.workspace_id)+'?section=care'}>{names[row.workspace_id]||'Customer'}</a>:'Platform'}</td>}<td className="py-1 pr-2">{row.recipient}</td><td className="py-1 pr-2">{row.template.replaceAll('_',' ')}<span className="block text-xs text-muted-foreground">{row.subject}</span></td><td className={'py-1 '+(row.status==='failed'?'font-semibold text-red-800':'')}>{row.status==='failed'?'Failed: '+row.error:row.status==='local'?'Written to the local test outbox':'Accepted by the mail server'}</td></tr>)}</tbody></table></div>}
  <p className="text-xs text-muted-foreground">Message bodies are not kept: invitation and sign-in emails carry one-time links and codes.</p>
 </div>;
}
// v0.7 handover: warns staff when the customer has no confirmed handover address (handovers are then not emailed;
// the owner gets a short notice and every handover stays in Leads).
export function HandoverAddressWarning({workspace}){
 const [state,setState]=useState(null);
 useEffect(()=>{let live=true;base44.functions.invoke('manageHandover',{workspaceId:workspace.id,action:'settings'}).then(r=>{if(live)setState(r.data);}).catch(()=>{});return()=>{live=false;};},[workspace.id]);
 if(!state||state.recipients.some(r=>r.state==='confirmed'))return null;
 return <p role="status" data-warning="handover-address" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><strong>No confirmed handover address.</strong> Handovers are not emailed (the owner gets a short notice, every handover stays in Leads) until the customer confirms one in Settings, Connections{state.recipients.length?' ('+state.recipients.length+' waiting for confirmation)':''}.</p>;
}
export default function CustomerCarePanel({workspace}){
 const [tab,setTab]=useState('health');
 return <section aria-label="Customer care" className="space-y-4">
  <HandoverAddressWarning workspace={workspace}/>
  <BookingHealthBanner workspace={workspace} staff/>
  <div className="flex flex-wrap gap-2" role="tablist">{TABS.map(([id,label])=><Button key={id} size="sm" role="tab" aria-selected={tab===id} variant={tab===id?'default':'outline'} onClick={()=>setTab(id)}>{label}</Button>)}</div>
  {tab==='health'&&<HealthTab workspace={workspace}/>}
  {tab==='onboarding'&&<OnboardingTab workspace={workspace}/>}
  {tab==='operations'&&<OperationsTab workspace={workspace}/>}
  {tab==='emails'&&<EmailsTab workspace={workspace}/>}
 </section>;
}
