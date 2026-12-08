import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {base44} from '@/api/base44Client';
import {money,count,ukDay,monthName,errorText,capProtected} from '@/lib/billingFormat';
import MessageUsageCard from '@/components/billing/MessageUsageCard';

// v0.7 billing on the customer dashboard (spec v3.2 A1 and A2): allowance bars, the overage card and the expected usage
// for this month. Figures come from manageBilling (overview) and never include tokens, models or provider cost.
export function AllowanceBar({label,unit,item,places=0}){
 if(!item)return null;
 const included=Number(item.included)||0,used=Number(item.used)||0,percent=included>0?Math.min(100,used/included*100):0;
 return <div className="ep-allowance" aria-label={label+' allowance'}>
  <div className="ep-allowance-head"><span>{label}</span><span>{count(used,places)} of {count(included)} {unit}{item.percent!==null&&item.percent!==undefined?' · '+count(item.percent,1)+'%':''}</span></div>
  <div className="ep-allowance-track" role="progressbar" aria-label={label+' used'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><span className={'ep-allowance-fill'+(percent>=100?' ep-allowance-over':percent>=80?' ep-allowance-warn':'')} style={{width:percent+'%'}}/></div>
 </div>;
}
export function OverageCard({overview}){
 const overage=overview?.overage,currency=overview?.currency||'GBP';
 if(!overage)return null;
 const none=!(overage.total>0);
 return <article className="ep-card ep-overage" aria-label="Overage this month">
  <h3 className="font-semibold">Overage this month</h3>
  {none?<p className="mt-2 text-sm">No overage this month</p>:<>
   <p className="mt-2 text-2xl font-semibold tabular-nums">{money(overage.total,currency)}</p>
   <ul className="mt-2 space-y-1 text-sm">
    {overage.minutes>0&&<li>{count(overage.minutes,1)} voice minutes over your allowance: {money(overage.minutes_charge,currency)}</li>}
    {overage.replies>0&&<li>{count(overage.replies,2)} replies over your allowance: {money(overage.replies_charge,currency)}</li>}
   </ul>
  </>}
  {overview.cap?.capped_conversations>0&&<p className="mt-2 text-xs text-muted-foreground">Conversations capped at {money(overview.cap.amount,currency)}: {count(overview.cap.capped_conversations)}. Allowance protected by the conversation cap: {capProtected({...overview.charges,absorbed_value:overview.cap.absorbed_value},currency)}.</p>}
 </article>;
}
export function ExpectedUsage({overview}){
 const rows=overview?.forecast||[],currency=overview?.currency||'GBP',planFee=Number(overview?.charges?.plan_fee)||0,hasPlan=!!overview?.plan;
 return <section className="ep-card ep-expected" aria-label="Expected usage this month">
  <h3 className="font-semibold">Expected usage this month</h3>
  <div className="overflow-x-auto"><table className="ep-usage-table mt-3">
   <thead><tr><th scope="col">Based on</th><th scope="col">Average a day</th><th scope="col">Projected for {monthName(overview?.month)}</th><th scope="col">Projected overage</th><th scope="col">Projected charge</th></tr></thead>
   <tbody>{rows.map(row=><tr key={row.key}>
    <th scope="row">{row.label}</th>
    {row.enough?<>
     <td>{count(row.average_minutes,1)} minutes · {count(row.average_replies,1)} replies</td>
     <td>{count(row.projected_minutes)} minutes · {count(row.projected_replies)} replies</td>
     <td>{hasPlan?(row.projected_overage_minutes||row.projected_overage_replies?count(row.projected_overage_minutes)+' minutes · '+count(row.projected_overage_replies)+' replies':'None'):'No plan yet'}</td>
     <td>{hasPlan?money(planFee+(Number(row.projected_overage_charge)||0),currency)+(row.projected_overage_charge>0?' (overage '+money(row.projected_overage_charge,currency)+')':''):'No plan'}</td>
    </>:<td colSpan={4}>Not enough history yet</td>}
   </tr>)}</tbody>
  </table></div>
  <p className="mt-2 text-xs text-muted-foreground">This is an estimate from your recent usage, not a bill: what you are charged depends on what you actually use by the end of the month.</p>
 </section>;
}
export default function UsageAllowance({workspace}){
 const [overview,setOverview]=useState(null),[error,setError]=useState('');
 useEffect(()=>{if(!workspace?.id)return;let live=true;setError('');base44.functions.invoke('manageBilling',{action:'overview',workspaceId:workspace.id}).then(({data})=>{if(live)setOverview(data);}).catch(err=>{if(live)setError(errorText(err,'Your allowance could not be loaded. Refresh to retry.'));});return()=>{live=false;};},[workspace?.id]);
 if(error)return <p role="alert" className="ep-error">{error}</p>;
 if(!overview)return <p role="status" className="text-sm text-muted-foreground">Loading your allowance…</p>;
 const plan=overview.plan;
 return <section className="space-y-4" aria-label="Plan allowance">
  <article className="ep-card" aria-label="Allowance this month">
   <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-semibold">Allowance this month</h3><span className="text-sm text-muted-foreground">{plan?plan.tier_name+' · '+monthName(overview.month)+' · '+overview.timeZone:'No plan has been set up yet'}</span></div>
   {plan?<div className="mt-3 space-y-3">
    <AllowanceBar label="Voice minutes" unit="minutes" item={overview.allowance.minutes} places={1}/>
    <AllowanceBar label="Replies" unit="replies" item={overview.allowance.replies} places={2}/>
    {overview.allowance.part_month&&<p role="note" className="text-sm">{overview.allowance.part_month.text}</p>}
   </div>:<p className="mt-2 text-sm">Detent will set up your plan. Usage is still counted below.</p>}
   <p className="mt-3 text-xs text-muted-foreground">Up to {ukDay(overview.today)} in your time zone. No single conversation uses more than {money(overview.cap?.amount||3,overview.currency)} of your allowance; the rest of it is not counted. <Link className="underline" to={{search:'?section=charges'}}>See your charges</Link></p>
  </article>
  <MessageUsageCard workspace={workspace}/>
  <OverageCard overview={overview}/>
  <ExpectedUsage overview={overview}/>
 </section>;
}
