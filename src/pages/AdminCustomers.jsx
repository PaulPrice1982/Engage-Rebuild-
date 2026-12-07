import {useEffect,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {base44,consoleEntities} from '@/api/base44Client';
import {money,cycleLabel} from '@/lib/billingFormat';
import {Button} from '@/components/ui/button';
import CreateCustomerDialog from '@/components/admin/CreateCustomerDialog';
import CustomerActions from '@/components/admin/CustomerActions';
import {formatDate} from '@/lib/format';
export default function AdminCustomers(){
 const [params,setParams]=useSearchParams();const [onboardingId,setOnboardingId]=useState(params.get('onboarding'));

 const [workspaces,setWorkspaces]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[createOpen,setCreateOpen]=useState(!!params.get('onboarding')),[filter,setFilter]=useState('current'),[search,setSearch]=useState('');
 async function load(){setLoading(true);setError('');try{const result=await consoleEntities.Workspace.list({sort:'-created_date',limit:100});setWorkspaces(Array.isArray(result)?result:result.items||[]);}catch{setError('Customers could not be loaded. Please retry.');}finally{setLoading(false);}}
 useEffect(()=>{load();},[]);
 // v0.7 billing: each customer's plan, plan status and monthly value (annual upfront shown as its monthly equivalent).
 const [plans,setPlans]=useState({}),[plansError,setPlansError]=useState('');
 useEffect(()=>{let live=true;base44.functions.invoke('manageBilling',{action:'platform'}).then(({data})=>{if(live)setPlans(Object.fromEntries((data?.customers||[]).map(item=>[item.id,item])));}).catch(()=>{if(live)setPlansError('Plans could not be loaded, so plan details are hidden.');});return()=>{live=false;};},[]);
 const planLine=ws=>{const plan=plans[ws.id];if(!plan)return '';return plan.status==='no plan'?'No plan':plan.plan+' · '+plan.status+' · '+money(plan.monthly_value,plan.currency||'GBP')+' a month'+(plan.billing_cycle?' ('+cycleLabel(plan.billing_cycle).toLowerCase()+')':'');};
 const visible=workspaces.filter(ws=>{const state=ws.customer_state||'active';return (filter==='archived'?['archived','deleted'].includes(state):filter==='suspended'?state==='suspended':!['archived','deleted'].includes(state))&&[ws.business_name,ws.owner_email].join(' ').toLowerCase().includes(search.toLowerCase());});
 const update=next=>setWorkspaces(prev=>prev.map(ws=>ws.id===next.id?next:ws));
 return <div><div className="flex flex-wrap items-start justify-between gap-4 border-b pb-6"><div><h1 className="mt-2 font-display text-4xl">Customers</h1><p className="mt-2 text-sm text-muted-foreground">Choose a customer to manage their assistant and access.</p></div><Button onClick={()=>{setOnboardingId(null);setParams({});setCreateOpen(true);}}><Plus className="mr-2 h-4 w-4"/>New customer</Button></div>
 <div className="mt-6 flex flex-wrap items-center gap-3"><div className="flex gap-2" aria-label="Customer filters">{[['current','Current'],['suspended','Suspended'],['archived','Archived']].map(([value,label])=><Button key={value} size="sm" variant={filter===value?'default':'outline'} onClick={()=>setFilter(value)}>{label}</Button>)}</div><input aria-label="Search customers" className="min-w-52 rounded-sm border bg-background px-3 py-2 text-sm" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search name or email"/></div>
 {filter==='archived'&&<p className="mt-4 text-sm text-muted-foreground">Archived customers have no portal or agent access. At contract end, customer data is scheduled for deletion after 30 days. Restore before the deletion date to cancel it.</p>}
 {error&&<p role="alert" className="mt-6 text-sm">{error} <button className="underline" onClick={load}>Retry</button></p>}
 {plansError&&<p role="status" className="mt-4 text-sm text-muted-foreground">{plansError}</p>}
 {loading?<p className="py-12 text-sm text-muted-foreground">Loading customers…</p>:!visible.length?<p className="py-12 text-sm text-muted-foreground">No customers match this view.</p>:<ul className="mt-6 space-y-3">{visible.map(ws=>{const state=ws.customer_state||'active';return <li key={ws.id} className="flex flex-wrap items-center gap-5 rounded-sm border bg-card p-5"><Link className="min-w-0 flex-1" to={'/admin/customers/'+ws.id}><p className="font-heading text-base font-medium">{ws.business_name}</p><p className="mt-1 truncate text-xs text-muted-foreground">{ws.owner_email}{ws.website_url?' · '+ws.website_url:''} · added {formatDate(ws.created_date)}</p>{planLine(ws)&&<p className="mt-1 text-xs" aria-label="Plan">{planLine(ws)}</p>}<span className="mt-2 inline-block text-xs underline">Open workspace →</span></Link><span className={'rounded-full px-3 py-1 text-xs '+(state==='active'&&ws.status==='active'?'bg-emerald-50 text-emerald-800':'bg-muted text-muted-foreground')}>{['archived','deleted'].includes(state)?'Archived':state==='suspended'?'Suspended':ws.onboarding?.status==='draft'?'Onboarding':ws.status==='active'?'Live':'Assistant paused'}</span>{ws.onboarding&&<Button size="sm" variant="outline" onClick={()=>{setOnboardingId(ws.id);setParams({onboarding:ws.id});setCreateOpen(true);}}>{ws.onboarding.status==='complete'?'Setup summary':'Resume onboarding'}</Button>}<CustomerActions workspace={ws} onChange={update}/></li>;})}</ul>}
 <CreateCustomerDialog open={createOpen} workspaceId={onboardingId} onOpenChange={next=>{setCreateOpen(next);if(!next){setParams({});setOnboardingId(null);load();}}} onCreated={load} onSaved={ws=>{update(ws);if(!onboardingId){setOnboardingId(ws.id);setParams({onboarding:ws.id});load();}}}/></div>;
}
