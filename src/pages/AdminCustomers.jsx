import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {base44,consoleEntities} from '@/api/base44Client';
import {money,cycleLabel} from '@/lib/billingFormat';
import {Button} from '@/components/ui/button';
import CreateCustomerDialog from '@/components/admin/CreateCustomerDialog';
import CustomerActions from '@/components/admin/CustomerActions';
import {DetentSwitchButton} from '@/components/AssistantSwitch';
import {formatDate} from '@/lib/format';
// v0.7 staff2 START: health, onboarding and support columns
import CareColumns from '@/components/care/CareColumns';
import {atRisk,sortCustomers} from '@/lib/customerCare';
// v0.7 staff2 END
// v0.7 staff console: lifecycle stage, account manager and tags from each customer's company record, with search and
// filters on them. A customer whose record has not been saved shows the values prefilled from its workspace.
export const STAGES={onboarding:'Onboarding',live:'Live',at_risk:'At risk',churned:'Churned'};
export const REGION_NAMES={UK:'UK',EU:'EU',US_CA:'US/CA',APAC:'APAC'};
export function matchesRecord(ws,record,{search='',stage='',manager='',tag='',region=''}){
 const r=record||{};
 if(stage&&r.lifecycle_stage!==stage)return false;
 if(manager&&(manager==='none'?!!r.account_manager:r.account_manager!==manager))return false;
 if(tag&&!(r.tags||[]).some(item=>item.toLowerCase()===tag.toLowerCase()))return false;
 if(region&&r.region!==region)return false;
 return [ws.business_name,ws.owner_email,r.trading_name,r.legal_name,r.account_manager,...(r.tags||[])].join(' ').toLowerCase().includes(search.trim().toLowerCase());
}
export default function AdminCustomers(){
 const [params,setParams]=useSearchParams();const [onboardingId,setOnboardingId]=useState(params.get('onboarding'));

 const [records,setRecords]=useState({}),[staff,setStaff]=useState([]),[stage,setStage]=useState(''),[manager,setManager]=useState(''),[tag,setTag]=useState(''),[region,setRegion]=useState('');
 const [workspaces,setWorkspaces]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[createOpen,setCreateOpen]=useState(!!params.get('onboarding')),[filter,setFilter]=useState('current'),[search,setSearch]=useState('');
 // v0.7 scale START: the list is searched, filtered, sorted and paged on the server (listCustomers), so every customer
 // can be found however many there are. An API without listCustomers gets the earlier newest-100 list.
 const [paging,setPaging]=useState(null),[page,setPage]=useState(1),[allTags,setAllTags]=useState(null);
 // RC2 F4: only the newest request may change the list. A filter or sort change while an earlier request is still
 // running (or two loads for one change, when the page resets to 1) must not let the older answer land last.
 const latestLoad=useRef(0);
 async function load(){const ticket=++latestLoad.current,stale=()=>ticket!==latestLoad.current;setLoading(true);setError('');
  try{const {data}=await base44.functions.invoke('listCustomers',{search,state:filter,stage,manager,tag,region,riskOnly,sort:careSort==='health'?'health':'newest',page,pageSize:50});
   if(stale())return;
   if(Array.isArray(data?.items)){setWorkspaces(data.items);setRecords(Object.fromEntries((data.records||[]).map(item=>[item.workspace_id,item])));setStaff(data.staff||[]);setAllTags(data.tags||[]);setPaging({page:data.page,pages:data.pages,total:data.total});if(data.page&&data.page!==page)setPage(data.page);setLoading(false);return;}
  }catch{/* the earlier list below */}
  if(stale())return;
  setPaging(null);setAllTags(null);
 // v0.7 scale END
 try{const result=await consoleEntities.Workspace.list({sort:'-created_date',limit:100});if(stale())return;setWorkspaces(Array.isArray(result)?result:result.items||[]);}catch{if(stale())return;setError('Customers could not be loaded. Please retry.');}finally{if(!stale())setLoading(false);}
  try{const {data}=await base44.functions.invoke('manageCustomerRecord',{action:'summaries'});setRecords(Object.fromEntries((data.items||[]).map(item=>[item.workspace_id,item])));setStaff(data.staff||[]);}catch{setRecords({});}}
 // v0.7 staff2 START: care figures for the list (worked out in the background), the At risk filter and sorting
 const [care,setCare]=useState([]),[careSort,setCareSort]=useState('newest'),[riskOnly,setRiskOnly]=useState(false);
 useEffect(()=>{let live=true;base44.functions.invoke('manageCustomerCare',{action:'customers',...(paging?{workspaceIds:workspaces.map(ws=>ws.id)}:{})}).then(({data})=>{if(live)setCare(data.customers||[]);}).catch(()=>{});return()=>{live=false;};},[workspaces.map(ws=>ws.id).join(',')]);// v0.7 scale: the page's customers only
 const careFor=id=>care.find(row=>row.workspace_id===id);
 // v0.7 staff2 END
 // v0.7 scale START: reload when a filter, the sort or the page changes (search waits for typing to pause).
 useEffect(()=>{setPage(1);},[search,filter,stage,manager,tag,region,riskOnly,careSort]);
 useEffect(()=>{if(!search){load();return undefined;}const timer=setTimeout(load,300);return()=>clearTimeout(timer);},[search,filter,stage,manager,tag,region,riskOnly,careSort,page]);
 // v0.7 scale END
 const visible=workspaces.filter(ws=>{const state=ws.customer_state||'active';return (filter==='archived'?['archived','deleted'].includes(state):filter==='suspended'?state==='suspended':!['archived','deleted'].includes(state))&&matchesRecord(ws,records[ws.id],{search,stage,manager,tag,region});});
 const tags=allTags||[...new Set(Object.values(records).flatMap(record=>record.tags||[]))].sort((a,b)=>a.localeCompare(b));// v0.7 scale: every customer's tags
 const shown=sortCustomers(visible.filter(ws=>!riskOnly||atRisk(careFor(ws.id))),care,careSort);// v0.7 staff2
 // v0.7 billing: each customer's plan, plan status and monthly value (annual upfront shown as its monthly equivalent).
 const [plans,setPlans]=useState({}),[plansError,setPlansError]=useState('');
 useEffect(()=>{let live=true;base44.functions.invoke('manageBilling',{action:'platform'}).then(({data})=>{if(live)setPlans(Object.fromEntries((data?.customers||[]).map(item=>[item.id,item])));}).catch(()=>{if(live)setPlansError('Plans could not be loaded, so plan details are hidden.');});return()=>{live=false;};},[]);
 const planLine=ws=>{const plan=plans[ws.id];if(!plan)return '';return plan.status==='no plan'?'No plan':plan.plan+' · '+plan.status+' · '+money(plan.monthly_value,plan.currency||'GBP')+' a month'+(plan.billing_cycle?' ('+cycleLabel(plan.billing_cycle).toLowerCase()+')':'');};
 const update=next=>setWorkspaces(prev=>prev.map(ws=>ws.id===next.id?next:ws));
 return <div><div className="flex flex-wrap items-start justify-between gap-4 border-b pb-6"><div><h1 className="mt-2 font-display text-4xl">Customers</h1><p className="mt-2 text-sm text-muted-foreground">Choose a customer to manage their assistant and access.</p></div><Button onClick={()=>{setOnboardingId(null);setParams({});setCreateOpen(true);}}><Plus className="mr-2 h-4 w-4"/>New customer</Button></div>
 <div className="mt-6 flex flex-wrap items-center gap-3"><div className="flex gap-2" aria-label="Customer filters">{[['current','Current'],['suspended','Suspended'],['archived','Archived']].map(([value,label])=><Button key={value} size="sm" variant={filter===value?'default':'outline'} onClick={()=>setFilter(value)}>{label}</Button>)}</div><input aria-label="Search customers" className="min-w-52 rounded-sm border bg-background px-3 py-2 text-sm" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search name, email, tag or account manager"/>
 <select aria-label="Lifecycle stage" className="rounded-sm border bg-background px-3 py-2 text-sm" value={stage} onChange={event=>setStage(event.target.value)}><option value="">All stages</option>{Object.entries(STAGES).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
 <select aria-label="Account manager" className="rounded-sm border bg-background px-3 py-2 text-sm" value={manager} onChange={event=>setManager(event.target.value)}><option value="">All account managers</option><option value="none">No account manager</option>{staff.map(item=><option key={item.email} value={item.email}>{item.email}</option>)}</select>
 <select aria-label="Tag" className="rounded-sm border bg-background px-3 py-2 text-sm" value={tag} onChange={event=>setTag(event.target.value)}><option value="">All tags</option>{tags.map(item=><option key={item} value={item}>{item}</option>)}</select>
 <select aria-label="Region" className="rounded-sm border bg-background px-3 py-2 text-sm" value={region} onChange={event=>setRegion(event.target.value)}><option value="">All regions</option>{Object.entries(REGION_NAMES).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
 {/* v0.7 staff2 START */}<Button size="sm" variant={riskOnly?'default':'outline'} aria-pressed={riskOnly} onClick={()=>setRiskOnly(value=>!value)}>At risk</Button><label className="text-sm text-muted-foreground">Sort <select aria-label="Sort customers" className="ml-1 rounded-sm border bg-background px-2 py-1.5 text-sm" value={careSort} onChange={event=>setCareSort(event.target.value)}><option value="newest">Newest first</option><option value="health">Health, worst first</option><option value="onboarding">Onboarding, least done first</option></select></label>{/* v0.7 staff2 END */}
 </div>
 {filter==='archived'&&<p className="mt-4 text-sm text-muted-foreground">Archived customers have no portal or agent access. At contract end, customer data is scheduled for deletion after 30 days. Restore before the deletion date to cancel it.</p>}
 {error&&<p role="alert" className="mt-6 text-sm">{error} <button className="underline" onClick={load}>Retry</button></p>}
 {plansError&&<p role="status" className="mt-4 text-sm text-muted-foreground">{plansError}</p>}
 {loading?<p className="py-12 text-sm text-muted-foreground">Loading customers…</p>:!shown.length?<p className="py-12 text-sm text-muted-foreground">No customers match this view.</p>:<ul className="mt-6 space-y-3">{shown.map(ws=>{const state=ws.customer_state||'active';return <li key={ws.id} className="flex flex-wrap items-center gap-5 rounded-sm border bg-card p-5"><Link className="min-w-0 flex-1" to={'/admin/customers/'+ws.id}><p className="font-heading text-base font-medium">{ws.business_name}</p><p className="mt-1 truncate text-xs text-muted-foreground">{ws.owner_email}{ws.website_url?' · '+ws.website_url:''} · added {formatDate(ws.created_date)}</p>{planLine(ws)&&<p className="mt-1 text-xs" aria-label="Plan">{planLine(ws)}</p>}<dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs" aria-label="Customer record"><div className="flex gap-1"><dt className="text-muted-foreground">Lifecycle</dt><dd>{STAGES[records[ws.id]?.lifecycle_stage]||'Not set'}</dd></div><div className="flex gap-1"><dt className="text-muted-foreground">Account manager</dt><dd>{records[ws.id]?.account_manager||'Not assigned'}</dd></div><div className="flex gap-1"><dt className="text-muted-foreground">Tags</dt><dd>{records[ws.id]?.tags?.length?records[ws.id].tags.join(', '):'None'}</dd></div>{records[ws.id]?.region&&<div className="flex gap-1"><dt className="text-muted-foreground">Region</dt><dd>{REGION_NAMES[records[ws.id].region]}</dd></div>}</dl><span className="mt-2 inline-block text-xs underline">Open workspace →</span></Link>{/* v0.7 staff2 START */}<CareColumns care={careFor(ws.id)}/>{/* v0.7 staff2 END */}<span className={'rounded-full px-3 py-1 text-xs '+(state==='active'&&ws.status==='active'&&ws.assistant_on_website!==false?'bg-emerald-50 text-emerald-800':'bg-muted text-muted-foreground')}>{['archived','deleted'].includes(state)?'Archived':state==='suspended'?'Suspended':ws.onboarding?.status==='draft'?'Onboarding':ws.status!=='active'?'Switched off by Detent':ws.assistant_on_website===false?'Switched off by customer':'Live'}</span>{ws.onboarding&&<Button size="sm" variant="outline" onClick={()=>{setOnboardingId(ws.id);setParams({onboarding:ws.id});setCreateOpen(true);}}>{ws.onboarding.status==='complete'?'Setup summary':'Resume onboarding'}</Button>}{state==='active'&&ws.onboarding?.status!=='draft'&&<DetentSwitchButton workspace={ws} onChange={update}/>}<CustomerActions workspace={ws} onChange={update}/></li>;})}</ul>}
 {/* v0.7 scale */}{paging&&<nav aria-label="Customer pages" className="mt-6 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span>{paging.total===1?'1 customer':paging.total+' customers'}{paging.pages>1?', page '+paging.page+' of '+paging.pages:''}</span>{paging.pages>1&&<><Button size="sm" variant="outline" disabled={paging.page<=1} onClick={()=>setPage(paging.page-1)}>Previous</Button><Button size="sm" variant="outline" disabled={paging.page>=paging.pages} onClick={()=>setPage(paging.page+1)}>Next</Button></>}</nav>}
 <CreateCustomerDialog open={createOpen} workspaceId={onboardingId} onOpenChange={next=>{setCreateOpen(next);if(!next){setParams({});setOnboardingId(null);load();}}} onCreated={load} onSaved={ws=>{update(ws);if(!onboardingId){setOnboardingId(ws.id);setParams({onboarding:ws.id});load();}}}/></div>;
}
