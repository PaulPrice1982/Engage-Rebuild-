import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// v0.7 handoff stream: Pipeline section of the customer dashboard. Its own file so the dashboard tiles (billing stream)
// stay untouched; WorkspaceConsole mounts it below the existing dashboard with one line.
const SYMBOLS={GBP:'£',EUR:'€',USD:'$'};
export const money=(value,currency='GBP')=>(SYMBOLS[currency]||currency+' ')+Number(value||0).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
export const percent=value=>value===null||value===undefined?'-':value.toFixed(1)+'%';
const pad=n=>String(n).padStart(2,'0');
export const ddmmyyyy=iso=>{const d=new Date(iso);return Number.isNaN(d.getTime())?'':pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear();};
const errorText=e=>e?.response?.data?.error||e?.message||'Please try again.';
const DIMENSIONS=[['','All'],['channel','Channel'],['page','Entry page'],['person','Assigned person']];

// A plain function rather than a component so the console checks see the rendered funnel. The six steps read in three
// labelled blocks (first-look review): how interest turns into leads, what happens to meetings, and what was won.
/** @type {[string,string,string[]][]} */
const FUNNEL_GROUPS=[['Funnel','From opening the assistant to a qualified lead',['opened','conversations','qualified']],['Meetings','Meetings booked from those leads and whether they took place',['booked','held']],['Outcome','Business won and its value',['won']]];
export function funnelView(result,currency){
 if(!result)return null;
 const grouped=FUNNEL_GROUPS.flatMap(([, ,keys])=>keys);
 const stat=step=><div key={step.key} className="ep-pipe-stat"><dt>{step.label}</dt><dd>{step.count}</dd>{step.conversion!==null&&<small>{percent(step.conversion)} of previous step</small>}</div>;
 const figure=(label,value,hint='')=><div key={label} className="ep-pipe-stat"><dt>{label}</dt><dd>{value}</dd>{hint&&<small>{hint}</small>}</div>;
 const extras={Meetings:[figure('No-shows',result.no_show)],Outcome:[figure('Won value',money(result.won_value,currency)),figure('Pipeline value',money(result.pipeline_value,currency),'Leads still open, at their deal value'),figure('Opened to won',percent(result.overall),'Of everyone who opened the assistant')]};
 const others=result.steps.filter(step=>!grouped.includes(step.key));
 return <div aria-label="Funnel" role="group" className="ep-pipe-groups">
  {FUNNEL_GROUPS.map(([title,intro,keys])=><section key={title} className="ep-pipe-group" aria-label={title}>
   <h4>{title}</h4><p>{intro}</p>
   <dl>{keys.map(key=>result.steps.find(step=>step.key===key)).filter(Boolean).map(stat)}{title==='Outcome'&&others.map(stat)}{extras[title]}</dl>
  </section>)}
 </div>;
}

export default function PipelineSection({workspace}){
 const [period,setPeriod]=useState('week'),[dimension,setDimension]=useState(''),[data,setData]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[dealValue,setDealValue]=useState(''),[currency,setCurrency]=useState('GBP');
 const call=useCallback((action,extra={})=>base44.functions.invoke('managePipeline',{workspaceId:workspace.id,action,...extra}).then(r=>r?.data??r),[workspace.id]);
 const load=useCallback(()=>call('report',{period,dimension}).then(next=>{setData(next);setDealValue(String(next.averageDealValue??''));setCurrency(next.currency||'GBP');setError('');}).catch(e=>setError(errorText(e))),[call,period,dimension]);
 useEffect(()=>{load();},[load]);
 const download=async()=>{try{const {csv,filename}=await call('csv',{period,dimension});const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url);}catch(e){setError(errorText(e));}};
 const outcome=async(id,changes)=>{try{await call('outcome',{kind:'callback',id,...changes});setMessage('Saved. Figures update within a minute.');setData(d=>({...d,meetings:d.meetings.map(m=>m.id===id?{...m,...(changes.meetingOutcome!==undefined?{meeting_outcome:changes.meetingOutcome}:{}),...(changes.pipelineOutcome!==undefined?{pipeline_outcome:changes.pipelineOutcome}:{}),...(changes.dealValue!==undefined?{deal_value:Number(changes.dealValue)||0}:{})}:m)}));}catch(e){setError(errorText(e));}};
 const saveSettings=async event=>{event.preventDefault();try{await call('settings',{averageDealValue:dealValue,currency});setMessage('Average deal value saved.');load();}catch(e){setError(errorText(e));}};
 const cur=data?.currency||'GBP';
 return <section aria-label="Pipeline" className="space-y-4 rounded-md border p-4">
  <div className="flex flex-wrap items-end justify-between gap-3">
   <div><h3 className="text-lg font-semibold">Pipeline</h3><p className="text-sm text-muted-foreground">From opening the assistant to won business, with the conversion rate at each step.{data?.computedAt?' Updated '+ddmmyyyy(data.computedAt)+' '+new Date(data.computedAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})+'.':''}</p></div>
   <div className="flex flex-wrap items-end gap-2 text-sm">
    <label>Period<select className="ml-1 rounded-md border px-1 py-1" value={period} onChange={e=>setPeriod(e.target.value)}><option value="week">By week</option><option value="month">By month</option></select></label>
    <label>Split by<select className="ml-1 rounded-md border px-1 py-1" value={dimension} onChange={e=>setDimension(e.target.value)}>{DIMENSIONS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
    <Button size="sm" variant="outline" onClick={download}>Download CSV</Button>
   </div>
  </div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{message&&<p role="status" className="text-sm">{message}</p>}
  {!data?<p role="status" className="text-sm text-muted-foreground">Loading pipeline…</p>:<>
   {funnelView(data.total,cur)}
   {data.groups?.length?<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="py-1 pr-2">Period</th><th className="pr-2">Group</th>{data.total.steps.map(s=><th key={s.key} className="pr-2">{s.label}</th>)}<th>Pipeline value</th></tr></thead>
    <tbody>{data.groups.map(g=><tr key={g.period+g.group} className="border-t"><td className="py-1 pr-2">{g.label}</td><td className="pr-2">{g.group}</td>{g.steps.map(s=><td key={s.key} className="pr-2">{s.count}{s.conversion!==null?' ('+percent(s.conversion)+')':''}</td>)}<td>{money(g.pipeline_value,cur)}</td></tr>)}</tbody></table></div>
    :<p className="text-sm text-muted-foreground">No activity yet in the last 13 months.</p>}
   <div className="space-y-2"><h4 className="text-sm font-semibold">Recent meetings</h4>
    {data.meetings?.length?<ul className="space-y-2">{data.meetings.map(m=><li key={m.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
     <span className="min-w-[12rem] flex-1"><strong>{m.name||'Visitor'}</strong> · {ddmmyyyy(m.start)}{m.person?' · '+m.person:''}</span>
     <label>Meeting<select aria-label={'Meeting outcome for '+(m.name||'visitor')} className="ml-1 rounded-md border px-1 py-1" value={m.meeting_outcome} onChange={e=>outcome(m.id,{meetingOutcome:e.target.value})}><option value="">Not marked</option><option value="held">Held</option><option value="no_show">No-show</option></select></label>
     <label>Outcome<select aria-label={'Deal outcome for '+(m.name||'visitor')} className="ml-1 rounded-md border px-1 py-1" value={m.pipeline_outcome} onChange={e=>outcome(m.id,{pipelineOutcome:e.target.value})}><option value="">Open</option><option value="won">Won</option><option value="lost">Lost</option></select></label>
     <label>Value<input aria-label={'Deal value for '+(m.name||'visitor')} type="number" min="0" step="0.01" className="ml-1 w-28 rounded-md border px-1 py-1" defaultValue={m.deal_value||''} onBlur={e=>{if(String(e.target.value)!==String(m.deal_value||''))outcome(m.id,{dealValue:e.target.value});}}/></label>
    </li>)}</ul>:<p className="text-sm text-muted-foreground">Meetings appear here once their time has passed, so you can mark them held, no-show or won.</p>}
   </div>
   <form onSubmit={saveSettings} className="flex flex-wrap items-end gap-2 text-sm" aria-label="Pipeline value settings">
    <label>Average deal value<input type="number" min="0" step="0.01" className="ml-1 w-32 rounded-md border px-1 py-1" value={dealValue} onChange={e=>setDealValue(e.target.value)}/></label>
    <label>Currency<select className="ml-1 rounded-md border px-1 py-1" value={currency} onChange={e=>setCurrency(e.target.value)}><option value="GBP">£ GBP</option><option value="EUR">€ EUR</option><option value="USD">$ USD</option></select></label>
    <Button size="sm" type="submit">Save</Button>
    <span className="text-xs text-muted-foreground">Used for pipeline value when a lead or meeting has no value of its own.</span>
   </form>
  </>}
 </section>;
}
