import {useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {STATUS_LABELS,breached,slaLine,when} from '@/lib/customerCare';
import {SECTION_COPY} from '@/lib/workspaceNavigation';
// v0.7 staff2 (item 15): support requests for one customer. Customers raise a request (subject, what it is about,
// description and an optional screenshot) and follow Detent's replies here; they are also emailed each reply. Staff
// opening the customer see the same requests with SLA timers and can reply, assign, change severity, close and reopen.
const SCREENSHOT_LIMIT=3*1024*1024;
const errorText=(error,fallback)=>error?.response?.data?.error||error?.data?.error||fallback;
const input='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
export function RequestCard({request,workspaceId=undefined,adminMode=false,staff=[],severities=[],onChange=undefined,showCustomer=false}){
 const [reply,setReply]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[image,setImage]=useState('');
 const run=async(action,extra={})=>{setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageSupportRequests',{action,workspaceId:workspaceId||request.workspace_id,requestId:request.id,...extra});if(action==='reply')setReply('');if(data.request)onChange?.(data.request);setNotice(data.notice||'');}catch(err){setError(errorText(err,'The request could not be updated. Please retry.'));}finally{setBusy(false);}};
 const screenshot=async()=>{setError('');try{const {data}=await base44.functions.invoke('manageSupportRequests',{action:'screenshot',workspaceId:workspaceId||request.workspace_id,requestId:request.id});setImage(data.image);}catch(err){setError(errorText(err,'The screenshot could not be opened.'));}};
 const late=adminMode?breached(request):request.response_breached&&request.status!=='closed';
 return <article className={'rounded-lg border p-4 '+(late?'border-red-300 bg-red-50/40':'bg-card')} data-request={request.reference} data-breached={late?'true':'false'}>
  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
   {adminMode&&<span className="rounded-full border px-2 py-0.5 font-semibold text-foreground">{request.severity}</span>}
   <span className="font-medium text-foreground">{request.reference}</span>
   {showCustomer&&request.business_name&&<span>· {request.business_name}</span>}
   <span>· raised {when(request.created_date)}{request.raised_by?' by '+request.raised_by:''}</span>
   <span className="rounded-full bg-muted px-2 py-0.5">{STATUS_LABELS[request.status]||request.status}</span>
   {request.source==='ask_detent'&&<span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-900">From Ask Detent{request.help_screen?' · '+(SECTION_COPY[request.help_screen]?.[0]||request.help_screen)+' screen':''}</span>}
   {adminMode&&request.assigned_to&&<span>· assigned to {request.assigned_to}</span>}
  </div>
  <h3 className="mt-2 font-semibold">{request.subject}</h3>
  {adminMode&&request.sla&&<p className={'mt-1 text-xs '+(late?'font-semibold text-red-800':'text-muted-foreground')}>{slaLine(request.sla.first_response,'First response')} · {slaLine(request.sla.resolution,'Resolution')}</p>}
  {!adminMode&&late&&<p className="mt-1 text-xs font-semibold text-red-800">Our first reply is later than promised. We are on it.</p>}
  <p className="mt-2 whitespace-pre-wrap text-sm">{request.description}</p>
  {request.has_screenshot&&(image?<img src={image} alt={'Screenshot for '+request.reference} className="mt-3 max-h-80 rounded border"/>:<button type="button" className="mt-2 text-xs underline" onClick={screenshot}>View screenshot</button>)}
  {(request.messages||[]).length>0&&<ol className="mt-3 space-y-2" aria-label="Replies">{request.messages.map(m=><li key={m.id} className={'rounded-md p-3 text-sm '+(m.role==='staff'?'bg-emerald-50':'bg-muted')}><p className="text-xs text-muted-foreground">{m.role==='staff'?(adminMode?m.author+' (Detent)':'Detent support'):m.author} · {when(m.at)}</p><p className="mt-1 whitespace-pre-wrap">{m.body}</p></li>)}</ol>}
  {request.status!=='closed'&&<div className="mt-3"><label className="text-sm">{adminMode?'Reply to the customer':'Add a reply'}<textarea className={input+' min-h-20'} value={reply} onChange={e=>setReply(e.target.value)} placeholder={adminMode?'The customer sees this in their portal and by email.':'Add more detail or answer Detent’s question.'}/></label></div>}
  <div className="mt-2 flex flex-wrap items-center gap-2">
   {request.status!=='closed'&&<Button size="sm" disabled={busy||reply.trim().length<2} onClick={()=>run('reply',{message:reply})}>Send reply</Button>}
   {adminMode&&<label className="text-xs text-muted-foreground">Severity <select aria-label={'Severity for '+request.reference} className="ml-1 rounded border bg-background px-2 py-1 text-xs" value={request.severity} disabled={busy} onChange={e=>run('severity',{severity:e.target.value})}>{(severities.length?severities.map(s=>s.id):['P1','P2','P3','P4']).map(id=><option key={id} value={id}>{id}</option>)}</select></label>}
   {adminMode&&<label className="text-xs text-muted-foreground">Assigned to <select aria-label={'Assign '+request.reference} className="ml-1 rounded border bg-background px-2 py-1 text-xs" value={request.assigned_to||''} disabled={busy} onChange={e=>run('assign',{assignee:e.target.value})}><option value="">Nobody</option>{staff.map(s=><option key={s.email} value={s.email}>{s.name}</option>)}</select></label>}
   {adminMode&&request.status!=='closed'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>run('close')}>Close request</Button>}
   {request.status==='closed'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>run('reopen')}>Reopen</Button>}
  </div>
  {notice&&<p role="status" className="mt-2 text-xs text-muted-foreground">{notice}</p>}
  {error&&<p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
 </article>;
}
export default function SupportPanel({workspace,adminMode=false}){
 const [requests,setRequests]=useState(null),[meta,setMeta]=useState({categories:[],severities:[]}),[staff,setStaff]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [form,setForm]=useState({subject:'',category:'',description:'',screenshot:''}),[busy,setBusy]=useState(false),[view,setView]=useState('open');
 // First-look review: Open and Closed requests are two tabs with counts (the old Show closed tickbox was unclear), and
 // Raise a new request takes the person straight to the form.
 const subjectRef=useRef(null);
 const load=async()=>{setError('');try{const {data}=await base44.functions.invoke('manageSupportRequests',{action:'list',workspaceId:workspace.id});setRequests(data.requests||[]);setMeta(data.meta||{categories:[],severities:[]});}catch(err){setError(errorText(err,'Support requests could not be loaded. Please retry.'));setRequests([]);}};
 useEffect(()=>{load();if(adminMode)base44.functions.invoke('manageSupportRequests',{action:'staff'}).then(({data})=>setStaff(data.staff||[])).catch(()=>{});},[workspace.id]);
 const set=(key,value)=>setForm(current=>({...current,[key]:value}));
 const pick=file=>{setError('');if(!file){set('screenshot','');return;}if(!/^image\/(png|jpeg|webp)$/.test(file.type)){setError('Attach a PNG, JPEG or WebP screenshot.');return;}if(file.size>SCREENSHOT_LIMIT){setError('The screenshot must be 3 MB or smaller.');return;}const reader=new FileReader();reader.onload=()=>set('screenshot',String(reader.result||''));reader.readAsDataURL(file);};
 const raise=async event=>{event.preventDefault();setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageSupportRequests',{action:'raise',workspaceId:workspace.id,...form});setRequests(current=>[data.request,...(current||[])]);setForm({subject:'',category:'',description:'',screenshot:''});setNotice(data.notice||'Request sent.');setView('open');}catch(err){setError(errorText(err,'The request could not be sent. Please retry.'));}finally{setBusy(false);}};
 const replace=next=>setRequests(current=>(current||[]).map(row=>row.id===next.id?{...row,...next}:row));
 const open=(requests||[]).filter(row=>row.status!=='closed'),closed=(requests||[]).filter(row=>row.status==='closed');
 const visible=view==='closed'?closed:open;
 const startRequest=()=>{const field=subjectRef.current;if(!field)return;field.scrollIntoView?.({behavior:'smooth',block:'center'});field.focus({preventScroll:true});};
 const tabs=[['open','Open requests',open.length],['closed','Closed requests',closed.length]];
 const tabKey=event=>{if(event.key!=='ArrowRight'&&event.key!=='ArrowLeft')return;event.preventDefault();const next=view==='open'?'closed':'open';setView(next);document.getElementById('support-tab-'+next)?.focus();};
 const empty=view==='closed'?'No closed requests yet. A request moves here when Detent closes it, and you can reopen it if the problem comes back.':adminMode?'This customer has no open requests. Use Raise a new request to log one for them.':'You have no open requests. To ask Detent for help, use Raise a new request: give it a subject, say what it is about and what happened. Detent replies here and by email.';
 return <div className="ep-support grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
  <section aria-label="Support requests" className="space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{adminMode?'Support requests from this customer':'Your support requests'}</h2><Button type="button" onClick={startRequest}>Raise a new request</Button></div>
   <div role="tablist" aria-label="Which requests to show" className="ep-support-tabs">{tabs.map(([id,label,count])=><button key={id} type="button" role="tab" id={'support-tab-'+id} aria-selected={view===id} aria-controls="support-requests-list" tabIndex={view===id?0:-1} onClick={()=>setView(id)} onKeyDown={tabKey}>{label}<span className="ep-support-count">{requests===null?'…':count}</span></button>)}</div>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <div id="support-requests-list" role="tabpanel" aria-labelledby={'support-tab-'+view} className="space-y-3">
    {requests===null?<p className="text-sm text-muted-foreground">Loading support requests…</p>:!visible.length?<div className="ep-support-empty"><p>{empty}</p>{view==='open'&&<Button type="button" variant="outline" size="sm" onClick={startRequest}>Raise a new request</Button>}</div>:visible.map(row=><RequestCard key={row.id} request={row} workspaceId={workspace.id} adminMode={adminMode} staff={staff} severities={meta.severities} onChange={replace}/>)}
   </div>
  </section>
  <form onSubmit={raise} id="raise-support-request" className="ep-support-form h-fit space-y-3 rounded-lg border p-4" aria-label="Raise a support request">
   <h2 className="font-semibold">{adminMode?'Raise a new request for this customer':'Raise a new request'}</h2>
   <p className="text-xs text-muted-foreground">{adminMode?'The customer sees it in their portal.':'Tell Detent what you need. You can follow the request under Open requests.'}</p>
   <label className="block text-sm">Subject<input ref={subjectRef} className={input} maxLength={160} value={form.subject} onChange={e=>set('subject',e.target.value)} required/></label>
   <label className="block text-sm">What is it about?<select className={input} value={form.category} onChange={e=>set('category',e.target.value)} required><option value="">Choose…</option>{meta.categories.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
   <label className="block text-sm">What happened?<textarea className={input+' min-h-28'} maxLength={5000} value={form.description} onChange={e=>set('description',e.target.value)} required/></label>
   <label className="block text-sm">Screenshot (optional, PNG, JPEG or WebP up to 3 MB)<input type="file" accept="image/png,image/jpeg,image/webp" className="mt-1 block w-full text-sm" onChange={e=>pick(e.target.files?.[0])}/></label>
   <Button type="submit" disabled={busy||form.subject.trim().length<4||form.description.trim().length<10||!form.category}>{busy?'Sending…':'Send request'}</Button>
   {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
   <p className="text-xs text-muted-foreground">Detent replies here and by email. Urgent problems (the assistant is down for every visitor, or visitors see wrong prices) get the fastest response.</p>
  </form>
 </div>;
}
