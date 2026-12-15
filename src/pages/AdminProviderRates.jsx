import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import DateWords from '@/components/ui/date-words';

// v0.7 cost: Command Centre > Platform settings > Provider rates. The USD rates used to estimate provider cost.
// Every change is recorded in the staff audit log on the server.
const BLANK={id:'',provider:'openai',model:'',unit:'input_token',rate_usd:'',valid_from:'',min_input_tokens:'0',note:''};
const showDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?value.slice(8,10)+'/'+value.slice(5,7)+'/'+value.slice(0,4):'';
const showRate=value=>typeof value==='number'?'$'+(Number.isInteger(Math.round(value*1e9)/1e7)?value.toFixed(2):String(Number(value.toPrecision(6)))):null;

export default function AdminProviderRates(){
 const [data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [draft,setDraft]=useState(BLANK),[reason,setReason]=useState(''),[saving,setSaving]=useState(false),[filter,setFilter]=useState('all');

 function load(){
  setLoading(true);
  return base44.functions.invoke('manageProviderCosts',{action:'rates'}).then(({data:next})=>{setData(next);setError('');}).catch(err=>setError(err?.response?.data?.error||'Provider rates could not be loaded. Refresh to try again.')).finally(()=>setLoading(false));
 }
 useEffect(()=>{load();},[]);

 const edit=(key,value)=>{setDraft(current=>({...current,[key]:value}));setNotice('');};
 function startEdit(row){setDraft({id:row.id,provider:row.provider,model:row.model,unit:row.unit,rate_usd:row.rate_usd===null?'':String(row.rate_usd),valid_from:row.valid_from,min_input_tokens:String(row.min_input_tokens||0),note:row.note||''});setNotice('');setError('');}
 function newRateFrom(row){setDraft({...BLANK,provider:row.provider,model:row.model,unit:row.unit,min_input_tokens:String(row.min_input_tokens||0)});setNotice('');setError('');}

 async function save(event){
  event.preventDefault();setSaving(true);setError('');setNotice('');
  try{
   const rate={...draft,rate_usd:draft.rate_usd===''?null:Number(draft.rate_usd),min_input_tokens:Number(draft.min_input_tokens||0)};if(!rate.id)delete rate.id;
   await base44.functions.invoke('manageProviderCosts',{action:'saveRate',rate,reason});
   setNotice(draft.id?'Rate updated.':'Rate added.');setDraft(BLANK);setReason('');await load();
  }catch(err){setError(err?.response?.data?.error||'The rate could not be saved.');}
  finally{setSaving(false);}
 }
 async function remove(row){
  setSaving(true);setError('');setNotice('');
  try{await base44.functions.invoke('manageProviderCosts',{action:'deleteRate',id:row.id,reason});setNotice('Rate removed.');if(draft.id===row.id)setDraft(BLANK);await load();}
  catch(err){setError(err?.response?.data?.error||'The rate could not be removed.');}
  finally{setSaving(false);}
 }

 const units=data?.units||{};
 const rows=(data?.rates||[]).filter(row=>filter==='all'||(filter==='needs'?row.rate_usd===null:row.provider===filter));
 return <div className="max-w-5xl space-y-5">
  <header><h1 className="font-display text-3xl">Provider rates</h1><p className="mt-2 text-sm text-muted-foreground">The US dollar rates Engage uses to estimate what each customer costs in provider fees. A rate applies to usage from its start date until a later rate replaces it, so earlier months keep the rate that applied then. Usage on a model with no rate is shown as Unpriced, never as zero.</p></header>
  {loading&&<p role="status">Loading provider rates…</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
  {data&&<>
   {data.needsRate>0&&<p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{data.needsRate===1?'1 rate needs':data.needsRate+' rates need'} a figure. Usage priced against them is counted as Unpriced until a rate is entered.</p>}
   <form onSubmit={save} className="grid gap-3 rounded-lg border bg-card p-5 sm:grid-cols-2" aria-label="Rate">
    <h2 className="font-semibold sm:col-span-2">{draft.id?'Change rate':'Add a rate'}</h2>
    <label className="block space-y-1 text-sm">Provider<input className="block w-full rounded-md border bg-background px-3 py-2" value={draft.provider} required disabled={saving} onChange={event=>edit('provider',event.target.value)}/></label>
    <label className="block space-y-1 text-sm">Model<input className="block w-full rounded-md border bg-background px-3 py-2" value={draft.model} required disabled={saving} onChange={event=>edit('model',event.target.value)}/></label>
    <label className="block space-y-1 text-sm">Unit<select className="block w-full rounded-md border bg-background px-3 py-2" value={draft.unit} disabled={saving} onChange={event=>edit('unit',event.target.value)}>{Object.entries(units).map(([key,unit])=><option key={key} value={key}>{unit.label} ({unit.perLabel})</option>)}</select></label>
    <label className="block space-y-1 text-sm">Rate in US dollars<input className="block w-full rounded-md border bg-background px-3 py-2" inputMode="decimal" value={draft.rate_usd} placeholder="Leave blank if the rate is not known" disabled={saving} onChange={event=>edit('rate_usd',event.target.value)}/></label>
    <label className="block space-y-1 text-sm">Applies from<DateWords><input type="date" className="block w-full rounded-md border bg-background px-3 py-2" value={draft.valid_from} required disabled={saving} onChange={event=>edit('valid_from',event.target.value)}/></DateWords></label>
    <label className="block space-y-1 text-sm">Long-context tier: input tokens above<input className="block w-full rounded-md border bg-background px-3 py-2" inputMode="numeric" value={draft.min_input_tokens} disabled={saving} onChange={event=>edit('min_input_tokens',event.target.value)}/></label>
    <label className="block space-y-1 text-sm sm:col-span-2">Note<input className="block w-full rounded-md border bg-background px-3 py-2" maxLength={500} value={draft.note} disabled={saving} onChange={event=>edit('note',event.target.value)}/></label>
    <label className="block space-y-1 text-sm sm:col-span-2">Reason for the change (kept in the audit log)<input className="block w-full rounded-md border bg-background px-3 py-2" maxLength={1000} value={reason} disabled={saving} onChange={event=>setReason(event.target.value)}/></label>
    <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit" disabled={saving}>{saving?'Saving…':draft.id?'Save rate':'Add rate'}</Button>{(draft.id||draft.model)&&<Button type="button" variant="outline" disabled={saving} onClick={()=>setDraft(BLANK)}>Cancel</Button>}</div>
   </form>
   <div className="flex flex-wrap items-center gap-2 text-sm"><label htmlFor="rate-filter">Show</label><select id="rate-filter" className="rounded-md border bg-background px-3 py-2" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All rates</option><option value="needs">Needs a rate</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="elevenlabs">ElevenLabs</option></select></div>
   <div className="overflow-x-auto rounded-lg border bg-card">
    <table className="w-full text-sm"><caption className="sr-only">Provider rates</caption>
     <thead><tr className="border-b text-left"><th className="p-2">Provider</th><th className="p-2">Model</th><th className="p-2">Unit</th><th className="p-2 text-right">Rate (USD)</th><th className="p-2">From</th><th className="p-2">Source</th><th className="p-2"><span className="sr-only">Actions</span></th></tr></thead>
     <tbody>{rows.map(row=><tr key={row.id} className="border-b align-top">
      <td className="p-2">{row.provider}</td>
      <td className="p-2">{row.model}{row.min_input_tokens>0&&<span className="block text-xs text-muted-foreground">Above {row.min_input_tokens.toLocaleString('en-GB')} input tokens</span>}</td>
      <td className="p-2">{units[row.unit]?.label||row.unit}<span className="block text-xs text-muted-foreground">{units[row.unit]?.perLabel}</span></td>
      <td className="p-2 text-right tabular-nums">{row.rate_usd===null?<span className="rounded bg-amber-100 px-2 py-0.5 text-xs">Needs a rate</span>:showRate(row.rate_usd)}</td>
      <td className="p-2">{showDate(row.valid_from)}</td>
      <td className="p-2">{row.source}{row.note&&<span className="block text-xs text-muted-foreground">{row.note}</span>}</td>
      <td className="p-2"><div className="flex flex-wrap gap-1"><Button type="button" variant="outline" size="sm" disabled={saving} onClick={()=>startEdit(row)}>Edit</Button><Button type="button" variant="outline" size="sm" disabled={saving} onClick={()=>newRateFrom(row)}>New rate from a date</Button><Button type="button" variant="outline" size="sm" disabled={saving} onClick={()=>remove(row)}>Remove</Button></div></td>
     </tr>)}</tbody>
    </table>
    {!rows.length&&<p className="p-4 text-sm text-muted-foreground">No rates match.</p>}
   </div>
  </>}
 </div>;
}
