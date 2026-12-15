import {useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import DateWords from '@/components/ui/date-words';

// Responsiveness dashboard: how quickly the assistant responds, by channel and stage, with the ChatGPT reference.
// Figures come from real (non-test) conversations in the selected period. Medians need 5 replies and the 95th
// percentile needs 20, otherwise "Not enough data" is shown rather than a misleading number.
const seconds=ms=>ms===null||ms===undefined?'':(ms/1000).toLocaleString('en-GB',{minimumFractionDigits:1,maximumFractionDigits:1})+' s';
const CHANNELS={text:'Typed chat',voice:'Voice',all:'All channels',stage:'Where the time goes'};
const METHOD_LABELS={stopwatch:'stopwatch test of ChatGPT',openai_api_baseline:'OpenAI API baseline (no knowledge lookup)',other:'other measurement'};

function Comparison({row}){
 if(!row.reference_label)return <span className="text-muted-foreground">No data</span>;
 if(!row.comparison)return <span className="text-muted-foreground">{row.median_ms===null?'Not enough data yet':'No ChatGPT reference entered'}</span>;
 const {reference_ms,difference_ms,speed_index}=row.comparison;
 const tone=speed_index>=90?'text-emerald-700':speed_index>=60?'text-amber-700':'text-destructive';
 return <span><span className={'font-semibold '+tone}>{speed_index}%</span> <span className="text-muted-foreground">of ChatGPT speed · ChatGPT {seconds(reference_ms)} · {difference_ms>0?seconds(difference_ms)+' slower':seconds(-difference_ms)+' faster'}</span></span>;
}

export function ReferenceForm({reference,onSaved}){
 const [values,setValues]=useState({text_first_words_ms:reference?.text_first_words_ms||'',text_full_reply_ms:reference?.text_full_reply_ms||'',voice_first_audio_ms:reference?.voice_first_audio_ms||'',voice_interrupt_ms:reference?.voice_interrupt_ms||'',
  measured_on:reference?.measured_on||'',method:reference?.method||'stopwatch',notes:reference?.notes||''});
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const field=(key,label)=><label className="grid gap-1 text-sm">{label}<input type="number" min="0" step="10" inputMode="numeric" aria-label={label} className="rounded-md border bg-background px-3 py-2" value={values[key]} onChange={e=>setValues({...values,[key]:e.target.value})}/></label>;
 const save=async()=>{setBusy(true);setError('');setMessage('');try{const {data}=await base44.functions.invoke('manageStaffControls',{action:'saveSpeedReference',reference:values});setMessage(data.speedReference?'ChatGPT reference saved. Every dashboard now compares against it.':'Reference cleared.');onSaved?.(data.speedReference);}catch(err){setError(err?.response?.data?.error||'The reference could not be saved.');}finally{setBusy(false);}};
 return <details className="mt-4 rounded-lg border p-4"><summary className="cursor-pointer text-sm font-medium">Detent only: ChatGPT reference times</summary>
  <p className="mt-2 text-xs text-muted-foreground">ChatGPT cannot be timed from inside Engage. Enter the median times, in milliseconds, from your own measured tests: the same questions, device and network, timed with a stopwatch, or from scripts/measure-openai-baseline.mjs. Every customer's dashboard compares against these values and shows the date and method.</p>
  <div className="mt-3 grid gap-3 sm:grid-cols-2">{field('text_first_words_ms','Typed: first words on screen (ms)')}{field('text_full_reply_ms','Typed: full reply on screen (ms)')}{field('voice_first_audio_ms','Voice: first words spoken (ms)')}{field('voice_interrupt_ms','Voice: stops when interrupted (ms)')}
   <label className="grid gap-1 text-sm">Measured on<DateWords><input type="date" aria-label="Measured on" className="rounded-md border bg-background px-3 py-2" value={values.measured_on} onChange={e=>setValues({...values,measured_on:e.target.value})}/></DateWords></label>
   <label className="grid gap-1 text-sm">Method<select aria-label="Method" className="rounded-md border bg-background px-3 py-2" value={values.method} onChange={e=>setValues({...values,method:e.target.value})}>{Object.entries(METHOD_LABELS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  </div>
  <label className="mt-3 grid gap-1 text-sm">Notes<input aria-label="Notes" maxLength={300} className="rounded-md border bg-background px-3 py-2" value={values.notes} onChange={e=>setValues({...values,notes:e.target.value})} placeholder="For example: 20 questions, iPhone 15, home broadband, ChatGPT app voice mode"/></label>
  <Button className="mt-3" size="sm" disabled={busy} onClick={save}>{busy?'Saving…':'Save reference'}</Button>
  {message&&<p role="status" className="mt-2 text-sm text-muted-foreground">{message}</p>}{error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
 </details>;
}

// TECH-03 (Master Requirements v1.0): p95 against the proposed latency budgets, with each miss listed. Measurement only.
const PARTS={network_p95_ms:'network',model_p95_ms:'model',tool_p95_ms:'tools',server_p95_ms:'server (model and tools)'};
export function LatencyBudgets({budgets}){
 if(!budgets?.rows?.length)return null;
 return <section className="mt-6" aria-label="Latency budgets">
  <h4 className="text-sm font-semibold">Latency budgets (95% within)</h4>
  <p className="mt-1 text-xs text-muted-foreground">Proposed targets: acknowledgement 1.0 s, simple answer 1.5 s, grounded answer 3.0 s, stopping when interrupted 0.3 s. A figure needs at least {budgets.minimum} measured replies.</p>
  <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
   <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Budget</th><th className="py-2 pr-3 font-medium">Target</th><th className="py-2 pr-3 font-medium">95% within</th><th className="py-2 pr-3 font-medium">Missed</th><th className="py-2 font-medium">Where the time goes (95%)</th></tr></thead>
   <tbody>{budgets.rows.map(row=><tr key={row.key} data-status={row.status} className="border-b last:border-0 align-top">
    <td className="py-2 pr-3"><span className="font-medium">{row.label}</span><span className="block text-xs text-muted-foreground">{row.detail}</span></td>
    <td className="py-2 pr-3 tabular-nums">{seconds(row.budget_ms)}</td>
    <td className="py-2 pr-3 tabular-nums">{row.p95_ms===null?<span className="text-muted-foreground">Not enough data</span>:<span className={row.status==='missed'?'font-semibold text-destructive':'text-emerald-700'}>{seconds(row.p95_ms)}</span>}</td>
    <td className="py-2 pr-3 tabular-nums">{row.samples?row.misses.toLocaleString('en-GB')+' of '+row.samples.toLocaleString('en-GB'):'None'}</td>
    <td className="py-2 text-xs">{Object.keys(row.breakdown||{}).length?Object.entries(row.breakdown).filter(([,v])=>v!==null).map(([k,v])=>PARTS[k]+' '+seconds(v)).join(' · ')||'Not enough data':<span className="text-muted-foreground">Not recorded for this area</span>}</td>
   </tr>)}</tbody>
  </table></div>
  {budgets.missed.length>0?<div role="status" className="mt-2 text-sm"><p className="font-medium">Budgets missed in this period</p><ul className="list-disc pl-5">{budgets.missed.map(miss=><li key={miss.key}>{miss.label}: {seconds(miss.p95_ms)} against {seconds(miss.budget_ms)} ({miss.misses} of {miss.samples} replies over)</li>)}</ul></div>:<p className="mt-2 text-xs text-muted-foreground">No budget with enough data was missed in this period.</p>}
 </section>;
}

// Instant first (2026.12.09): answer time by source. Approved instant replies aim for under 1 second in typed chat (no
// aim is set for voice yet: responsiveness.ts VOICE_SOURCE_TARGETS); answers that need a knowledge check, and other
// answers, aim for under 2 seconds. Typed chat is server time to the answer; voice is from
// the visitor stopping talking to the first words of the answer.
export function AnswerSources({sources}){
 if(!Array.isArray(sources)||!sources.length)return null;
 return <section className="mt-6" aria-label="Speed by answer source">
  <h4 className="text-sm font-semibold">Speed by answer source</h4>
  <p className="mt-1 text-xs text-muted-foreground">Approved instant replies are used first, aiming for under 1 second in typed chat. No aim is set yet for instant replies in voice, because their time also includes writing down what the visitor said. When the assistant needs to check something it uses your knowledge, aiming for under 2 seconds.</p>
  <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
   <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Source</th><th className="py-2 pr-3 font-medium">Aim</th><th className="py-2 pr-3 font-medium">Typical (median)</th><th className="py-2 pr-3 font-medium">95% within</th><th className="py-2 pr-3 font-medium">Within the aim</th><th className="py-2 font-medium">Measured</th></tr></thead>
   <tbody>{sources.map(row=><tr key={row.key} className="border-b last:border-0 align-top">
    <td className="py-2 pr-3"><span className="font-medium">{row.label}</span><span className="block text-xs text-muted-foreground">{CHANNELS[row.channel]}</span></td>
    <td className="py-2 pr-3 tabular-nums">{row.target_ms===null?<span className="text-muted-foreground">No aim set</span>:seconds(row.target_ms)}</td>
    <td className="py-2 pr-3 tabular-nums">{row.median_ms===null?<span className="text-muted-foreground">Not enough data</span>:seconds(row.median_ms)}</td>
    <td className="py-2 pr-3 tabular-nums">{row.p95_ms===null?<span className="text-muted-foreground">No data</span>:seconds(row.p95_ms)}</td>
    <td className="py-2 pr-3 tabular-nums">{row.target_ms===null?<span className="text-muted-foreground">No aim set</span>:row.within_rate===null?<span className="text-muted-foreground">No data</span>:row.within_rate+'%'}</td>
    <td className="py-2 tabular-nums">{row.samples.toLocaleString('en-GB')}</td>
   </tr>)}</tbody>
  </table></div>
 </section>;
}

export default function ResponsivenessPanel({data,staff=false,onReferenceSaved}){
 if(!data)return null;
 const groups=Object.keys(CHANNELS).map(channel=>[channel,data.rows.filter(row=>row.channel===channel)]).filter(([,rows])=>rows.length);
 const ref=data.reference;
 return <article className="rounded-lg border p-5" aria-label="Responsiveness">
  <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-semibold">Responsiveness</h3>
   <p className="text-xs text-muted-foreground">{data.turns.toLocaleString('en-GB')} replies and {data.voice_sessions.toLocaleString('en-GB')} voice sessions in this period{data.kept_answer_rate!==null?' · '+data.kept_answer_rate+'% answered from kept answers':''}. Test conversations are excluded.</p></div>
  <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
   <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Area</th><th className="py-2 pr-3 font-medium">Typical (median)</th><th className="py-2 pr-3 font-medium">95% within</th><th className="py-2 pr-3 font-medium">Measured</th><th className="py-2 font-medium">Compared with ChatGPT</th></tr></thead>
   {groups.map(([channel,rows])=><tbody key={channel}><tr><th colSpan={5} className="pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">{CHANNELS[channel]}</th></tr>
    {rows.map(row=><tr key={row.key} className="border-b last:border-0 align-top"><td className="py-2 pr-3"><span className="font-medium">{row.label}</span><span className="block text-xs text-muted-foreground">{row.detail}</span></td>
     <td className="py-2 pr-3 tabular-nums">{row.median_ms===null?<span className="text-muted-foreground">Not enough data</span>:seconds(row.median_ms)}</td>
     <td className="py-2 pr-3 tabular-nums">{row.p95_ms===null?<span className="text-muted-foreground">No data</span>:seconds(row.p95_ms)}</td>
     <td className="py-2 pr-3 tabular-nums">{row.samples.toLocaleString('en-GB')}</td>
     <td className="py-2"><Comparison row={row}/></td></tr>)}</tbody>)}
  </table></div>
  <p className="mt-3 text-xs text-muted-foreground">{ref?<>ChatGPT reference measured {ref.measured_on||'(date not given)'} by {METHOD_LABELS[ref.method]||'other measurement'}{ref.notes?' · '+ref.notes:''}. 100% means as fast as ChatGPT. ChatGPT answers from general knowledge; Engage also checks every answer against your approved knowledge, which takes a little extra time.</>:'No ChatGPT reference has been entered yet, so the comparison column is empty.'} The typical figure needs at least {data.minimums.median} replies, and the 95% figure at least {data.minimums.p95}.</p>
  <AnswerSources sources={data.sources}/>
  <LatencyBudgets budgets={data.budgets}/>
  {staff&&<ReferenceForm reference={ref} onSaved={onReferenceSaved}/>}
 </article>;
}
