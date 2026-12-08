import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {base44} from '@/api/base44Client';
import {USAGE_ALERT_LABELS} from '@/components/admin/StaffControlsPanel';

// v0.7 limits: Detent staff console flag. Every customer with a visitor message usage alert today (UTC). These are
// alerts only: no customer's visitors are stopped by them. Per-customer thresholds are in each customer's staff controls.
export default function UsageAlertFlags(){
 const [flags,setFlags]=useState(null),[error,setError]=useState('');
 useEffect(()=>{let live=true;base44.functions.invoke('manageStaffControls',{action:'usageFlags'}).then(({data})=>{if(live)setFlags(data?.flags||[]);}).catch(()=>{if(live)setError('Usage alerts could not be loaded.');});return()=>{live=false;};},[]);
 return <section className="rounded-lg border p-4" aria-label="Usage alerts today">
  <h2 className="font-heading text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">Usage alerts today</h2>
  <p className="mt-1 text-xs text-muted-foreground">Alerts only: every customer’s visitors keep being answered. Change a customer’s thresholds in their staff controls.</p>
  {error&&<p role="alert" className="mt-2 text-sm">{error}</p>}
  {!error&&flags===null&&<p role="status" className="mt-2 text-sm text-muted-foreground">Loading…</p>}
  {flags?.length===0&&<p className="mt-2 text-sm">No usage alerts today.</p>}
  {flags?.length>0&&<ul className="mt-2 divide-y divide-border">{flags.map(flag=><li key={flag.workspace_id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
   {flag.workspace_id==='platform'?<span className="font-medium">Whole platform</span>:<Link className="font-medium underline" to={'/admin/customers/'+flag.workspace_id}>{flag.business_name||flag.workspace_id}</Link>}
   {flag.kinds.map(kind=><span key={kind} className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-900">{USAGE_ALERT_LABELS[kind]||kind}{kind==='daily_messages'&&flag.daily?' '+flag.daily+'%':''}</span>)}
  </li>)}</ul>}
 </section>;
}
