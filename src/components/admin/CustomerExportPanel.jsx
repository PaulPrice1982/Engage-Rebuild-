import {randomId} from '@/lib/randomId';
import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {useAuth} from '@/lib/AuthContext';
import {Button} from '@/components/ui/button';
import {formatDateTime} from '@/lib/format';
// v0.7 staff console: export all of this customer's data (GDPR). Platform owners only. The archive is prepared in the
// background and the download link expires after a set number of hours.
const STATUS={queued:'Waiting to start',processing:'Preparing',completed:'Ready',failed:'Failed',cancelled:'Cancelled',cancel_requested:'Cancelling',partially_failed:'Failed'};
const size=bytes=>bytes>=1048576?(bytes/1048576).toFixed(2)+' MB':bytes>=1024?(bytes/1024).toFixed(2)+' KB':bytes+' bytes';
// The download needs the staff session headers, so it is fetched and saved rather than opened as a plain link.
export const downloadExport=async(workspaceId,jobId)=>{
 const headers=new Headers({'Content-Type':'application/json'});const admin=sessionStorage.getItem('detent_admin_session');if(admin)headers.set('X-Detent-Admin',admin);
 const response=await fetch('/api/functions/manageCustomerExport',{method:'POST',credentials:'include',headers,body:JSON.stringify({workspaceId,action:'download',jobId})});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw Object.assign(new Error(data.error||'The export could not be downloaded.'),{response:{data}});}
 const name=/filename="([^"]+)"/.exec(response.headers.get('content-disposition')||'')?.[1]||'engage-export.zip';
 const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
export default function CustomerExportPanel({workspace}){
 const {user}=useAuth();const owner=user?.role==='admin'&&user?.staff_role!=='administrator';
 const [items,setItems]=useState([]),[hours,setHours]=useState(24),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=useCallback(async()=>{if(!owner)return;try{const {data}=await base44.functions.invoke('manageCustomerExport',{workspaceId:workspace.id,action:'list'});setItems(data.items||[]);setHours(data.hours||24);}catch(err){setError(err?.response?.data?.error||'Exports could not be loaded.');}},[workspace.id,owner]);
 useEffect(()=>{load();},[load]);
 async function start(event){event.preventDefault();setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageCustomerExport',{workspaceId:workspace.id,action:'start',reason,requestId:randomId()});setNotice(data.notice);setReason('');await load();}catch(err){setError(err?.response?.data?.error||'The export could not be started.');}finally{setBusy(false);}}
 async function download(id){setBusy(true);setError('');try{await downloadExport(workspace.id,id);await load();}catch(err){setError(err?.response?.data?.error||err.message);}finally{setBusy(false);}}
 return <section className="ep-card mt-8 max-w-3xl space-y-4" aria-label="Data export">
  <div><h2 className="text-xl font-semibold">Data export</h2><p className="mt-1 text-sm text-muted-foreground">Export everything this customer holds about their visitors and users as a zip of JSON files: conversations, leads, callbacks, bookings, live handovers, uploads, settings, users and every other customer record. Use it for a subject access request or when a customer leaves. Passwords, keys and tokens are never included; encrypted archives and Detent’s own staff notes and audit log are left out. The download link works for {hours} hours.</p></div>
  {!owner?<p className="text-sm">Only a platform owner can export customer data.</p>:<>
   <form className="flex flex-wrap items-end gap-3" onSubmit={start}><label className="min-w-64 flex-1 text-sm">Reason (recorded in the audit log)<input className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm" value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="Subject access request, reference 1234"/></label><Button disabled={busy||reason.trim().length<5}>Start export</Button><Button type="button" variant="outline" disabled={busy} onClick={load}>Refresh</Button></form>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
   {items.length>0&&<ul className="divide-y text-sm">{items.map(item=><li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{item.expired?'Expired':STATUS[item.status]||item.status}{item.status==='processing'&&item.stage?': '+item.stage:''}</p><p className="text-xs text-muted-foreground">Requested {formatDateTime(item.queued_at)} by {item.requested_by}{item.size?' · '+size(item.size):''}{item.expires_at&&!item.expired?' · link expires '+formatDateTime(item.expires_at):''}</p>{item.error&&<p className="text-xs text-destructive">{item.error}</p>}</div>{item.downloadable&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>download(item.id)}>Download</Button>}</li>)}</ul>}
  </>}
 </section>;
}
