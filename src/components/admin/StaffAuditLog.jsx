import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {formatDateTime} from '@/lib/format';
import DateWords from '@/components/ui/date-words';
// v0.7 staff console: the staff audit log. On Command Centre, Governance, Audit log it lists every customer; inside a
// customer (workspaceId) it lists only that customer. Filters: customer, actor, action and dates. Verify chain checks
// that no event has been changed or removed since it was written.
const PAGE=50;
// e2e-staff: dates inside a change (expiry, renewal, deletion) read as DD/MM/YYYY like the rest of the page.
const ISO=/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/;
const shown=item=>typeof item==='string'&&ISO.test(item)?(item.length===10?item.split('-').reverse().join('/'):formatDateTime(item)):item&&typeof item==='object'?JSON.stringify(item).replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?/g,match=>shown(match)):String(item);
const describe=value=>value===null||value===undefined?'':typeof value==='object'?Object.entries(value).map(([key,item])=>key.replaceAll('_',' ')+': '+shown(item)).join('; '):shown(value);
export default function StaffAuditLog({workspaceId=undefined,customers=[]}){
 const [filters,setFilters]=useState({workspaceId:workspaceId||'',actor:'',actionName:'',from:'',to:''}),[applied,setApplied]=useState(filters);
 const [items,setItems]=useState([]),[actions,setActions]=useState([]),[more,setMore]=useState(false),[skip,setSkip]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState(''),[verify,setVerify]=useState(null),[verifying,setVerifying]=useState(false);
 const load=useCallback(async(from=0)=>{setLoading(true);setError('');try{const {data}=await base44.functions.invoke('manageStaffAudit',{action:'list',...applied,workspaceId:workspaceId||applied.workspaceId||undefined,limit:PAGE,skip:from});setItems(data.items||[]);setActions(data.actions||[]);setMore(!!data.more);setSkip(from);}catch(err){setError(err?.response?.data?.error||'The audit log could not be loaded.');}finally{setLoading(false);}},[applied,workspaceId]);
 useEffect(()=>{load(0);},[load]);
 const set=(key,value)=>setFilters(current=>({...current,[key]:value}));
 async function runVerify(){setVerifying(true);setVerify(null);try{const {data}=await base44.functions.invoke('manageStaffAudit',{action:'verify'});setVerify(data);}catch(err){setVerify({error:err?.response?.data?.error||'The chain could not be checked.'});}finally{setVerifying(false);}}
 const input='mt-1 w-full rounded-md border bg-background px-2 py-2 text-sm';
 return <div className="space-y-5">
  {workspaceId&&<div><p className="mt-1 text-sm text-muted-foreground">Every change Detent staff have made to this customer, newest first. Customers do not see this page.</p></div>}
  <form className="ep-card grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end" aria-label="Audit log filters" onSubmit={e=>{e.preventDefault();setApplied(filters);}}>
   {!workspaceId&&<label className="text-sm">Customer<select aria-label="Customer" className={input} value={filters.workspaceId} onChange={e=>set('workspaceId',e.target.value)}><option value="">All customers</option>{customers.map(ws=><option key={ws.id} value={ws.id}>{ws.business_name}</option>)}</select></label>}
   <label className="text-sm">Actor<input aria-label="Actor" className={input} value={filters.actor} onChange={e=>set('actor',e.target.value)} placeholder="name@detent.example"/></label>
   <label className="text-sm">Action<select aria-label="Action" className={input} value={filters.actionName} onChange={e=>set('actionName',e.target.value)}><option value="">All actions</option>{actions.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
   <label className="text-sm">From<DateWords><input aria-label="From date" type="date" className={input} value={filters.from} onChange={e=>set('from',e.target.value)}/></DateWords></label>
   <label className="text-sm">To<DateWords><input aria-label="To date" type="date" className={input} value={filters.to} onChange={e=>set('to',e.target.value)}/></DateWords></label>
   <div className="flex gap-2"><Button>Apply</Button><Button type="button" variant="outline" onClick={()=>{const clear={workspaceId:workspaceId||'',actor:'',actionName:'',from:'',to:''};setFilters(clear);setApplied(clear);}}>Clear</Button></div>
  </form>
  {!workspaceId&&<section className="ep-card flex flex-wrap items-center gap-4" aria-label="Verify chain"><Button type="button" variant="outline" disabled={verifying} onClick={runVerify}>{verifying?'Checking…':'Verify chain'}</Button>
   {verify&&(verify.error?<p role="alert" className="text-sm text-destructive">{verify.error}</p>:verify.ok?<p role="status" className="text-sm">Chain intact: {verify.checked} {verify.checked===1?'event':'events'} checked at {formatDateTime(verify.verified_at)}. No event has been changed or removed.{verify.anchors?.configured?' '+verify.anchors.checked+' saved '+(verify.anchors.checked===1?'checkpoint matches':'checkpoints match')+'.':' No checkpoints are saved outside the database on this server.'}</p>
    :verify.chain_ok===true?<p role="alert" className="text-sm text-destructive">{verify.anchors?.unreadable?'The saved checkpoints could not be read on this server. Tell the platform owner.':'The log no longer matches a saved checkpoint'+(verify.anchors?.failed?' from '+formatDateTime(verify.anchors.failed.at)+' ('+verify.anchors.failed.count+' events)':'')+'. Events have been removed or rewritten. Tell the platform owner.'}</p>
    :verify.reason==='key_missing'?<p role="alert" className="text-sm text-destructive">Keyed events cannot be checked: the audit key is not set on this server. Tell the platform owner.</p>
    :<p role="alert" className="text-sm text-destructive">Chain broken at event {verify.checked+1}{verify.brokenEvent?' ('+(verify.brokenEvent.action||'')+', '+formatDateTime(verify.brokenEvent.at)+')':''}. An event has been changed or removed. Tell the platform owner.</p>)}
   <span className="text-xs text-muted-foreground">Each event carries a hash of the one before it, so a changed or removed event breaks the chain. The newest hash is also saved outside the database every 15 minutes and emailed daily, so removing the newest events is caught too.</span></section>}
  {error&&<p role="alert" className="text-sm text-destructive">{error} <button type="button" className="underline" onClick={()=>load(skip)}>Retry</button></p>}
  {loading?<p className="text-sm text-muted-foreground">Loading the audit log…</p>:!items.length?<p className="text-sm text-muted-foreground">No staff actions match these filters.</p>:<div className="overflow-x-auto rounded-sm border bg-card"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr><th className="p-3">When</th>{!workspaceId&&<th className="p-3">Customer</th>}<th className="p-3">Who</th><th className="p-3">Action</th><th className="p-3">Reason</th><th className="p-3">Change</th></tr></thead>
   <tbody>{items.map(item=><tr key={item.id} className="border-t align-top"><td className="whitespace-nowrap p-3">{formatDateTime(item.at)}</td>{!workspaceId&&<td className="p-3">{item.customer||(item.workspace_id?'Removed customer':'Platform')}</td>}<td className="p-3">{item.actor}{item.detail?.by==='customer_admin'?' (customer admin)':''}</td><td className="p-3">{item.label}</td><td className="p-3">{item.reason}</td>
    <td className="max-w-md p-3 text-xs text-muted-foreground">{item.detail?.before&&<p>Before: {describe(item.detail.before)}</p>}{item.detail?.after&&<p>After: {describe(item.detail.after)}</p>}</td></tr>)}</tbody></table></div>}
  {(skip>0||more)&&<div className="flex gap-3"><Button type="button" variant="outline" disabled={loading||skip===0} onClick={()=>load(Math.max(0,skip-PAGE))}>Newer</Button><Button type="button" variant="outline" disabled={loading||!more} onClick={()=>load(skip+PAGE)}>Older</Button></div>}
 </div>;
}
