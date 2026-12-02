import {useState} from 'react';
import {X} from 'lucide-react';
import {conceptFromLabel,conceptLabel,conceptOptions} from '@/lib/conversationFlow';

// v0.10: choose details by name ("Budget", "Wedding date") instead of typing internal codes. A business can add its
// own detail by name; it is stored under a stable code.
export default function ConceptPicker({label,help='',graph,value,onChange,disabled=false}){
 const [custom,setCustom]=useState('');
 const chosen=Array.isArray(value)?value:[],options=conceptOptions(graph).filter(option=>!chosen.includes(option.value));
 const add=concept=>{if(concept&&!chosen.includes(concept))onChange([...chosen,concept]);};
 return <div className="space-y-1.5" role="group" aria-label={label}>
  <p className="font-medium">{label}</p>{help&&<p className="text-xs text-muted-foreground">{help}</p>}
  <div className="flex flex-wrap gap-1.5">{chosen.map(concept=><span key={concept} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">{conceptLabel(concept)}
   <button type="button" aria-label={'Remove '+conceptLabel(concept)} disabled={disabled} onClick={()=>onChange(chosen.filter(item=>item!==concept))}><X className="h-3 w-3"/></button></span>)}
   {!chosen.length&&<span className="text-xs text-muted-foreground">None</span>}</div>
  <div className="flex flex-wrap gap-2">
   <select aria-label={'Add to '+label} className="rounded border bg-background px-2 py-1 text-xs" value="" disabled={disabled} onChange={e=>add(e.target.value)}>
    <option value="">Add a detail…</option>{options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
   </select>
   <input aria-label={'Your own detail for '+label} placeholder="Or name your own, e.g. Wedding date" className="min-w-[180px] flex-1 rounded border px-2 py-1 text-xs" value={custom} disabled={disabled}
    onChange={e=>setCustom(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();add(conceptFromLabel(custom));setCustom('');}}}/>
  </div>
 </div>;
}
