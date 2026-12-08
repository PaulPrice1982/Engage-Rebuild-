import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {AllowanceBar} from '@/components/billing/UsageAllowance';

// v0.7 limits: today's visitor messages against the daily allowance in the customer's plan, on the Command Centre
// dashboard. The allowance is an alert, never a stop: the assistant keeps answering every visitor. RC2.1: spoken turns
// in a Live voice call count too (one turn, one message); call minutes are shown with the plan's monthly allowance.
export default function MessageUsageCard({workspace}){
 const [data,setData]=useState(null),[error,setError]=useState('');
 useEffect(()=>{if(!workspace?.id)return;let live=true;base44.functions.invoke('manageUsageLimits',{action:'status',workspaceId:workspace.id}).then(({data})=>{if(live)setData(data);}).catch(()=>{if(live)setError('Today’s usage could not be loaded. Refresh to retry.');});return()=>{live=false;};},[workspace?.id]);
 if(error)return <p role="alert" className="ep-error">{error}</p>;
 if(!data?.usage)return null;
 const usage=data.usage;
 return <article className="ep-card" aria-label="Visitor messages today">
  <h3 className="font-semibold">Visitor messages today</h3>
  <div className="mt-3"><AllowanceBar label="Visitor messages" unit="today" item={{used:usage.used,included:usage.allowance,percent:usage.percent}}/></div>
  {usage.notice&&<p role="status" className="mt-2 text-sm">{usage.notice}</p>}
  <p className="mt-2 text-xs text-muted-foreground">Your daily allowance is {Number(usage.allowance).toLocaleString('en-GB')} visitor messages, typed or spoken: each thing a visitor says in a voice call counts as one message, however long the call. It is an alert, not a stop: we email you at 80% and 100% and your assistant keeps answering every visitor. Voice calls can last up to {data.voice?.callMinutes} minutes, with a reminder two minutes before the end. Days run midnight to midnight UTC.</p>
 </article>;
}
