import {useState} from 'react';
import {base44} from '@/api/base44Client';
import {useAuth} from '@/lib/AuthContext';
import {Button} from '@/components/ui/button';
import {formatDateTime} from '@/lib/format';
// RC2.1 (auditor #44): one person's subject access or erasure request inside this customer. Platform owners only (the
// server checks; this page only hides what an administrator cannot use). Find by email, phone or both, check the counts,
// download the export, then erase after a second person has checked. docs/PRIVACY-REQUESTS.md describes each step.
const FOUND={lead:'their lead',booking:'their booking',callback:'their callback request',browser:'same browser as a linked conversation',mention:'mentions their details'};
const input='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
// The export needs the staff session headers, so it is fetched and saved rather than opened as a plain link.
export const downloadSubjectExport=async body=>{
 const headers=new Headers({'Content-Type':'application/json'});const admin=sessionStorage.getItem('detent_admin_session');if(admin)headers.set('X-Detent-Admin',admin);
 const response=await fetch('/api/functions/manageSubjectRequest',{method:'POST',credentials:'include',headers,body:JSON.stringify({...body,action:'export'})});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw Object.assign(new Error(data.error||'The export could not be downloaded.'),{response:{data}});}
 const name=/filename="([^"]+)"/.exec(response.headers.get('content-disposition')||'')?.[1]||'engage-subject-access.json';
 const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
export default function SubjectRequestPanel({workspace,download=downloadSubjectExport}){
 const {user}=useAuth();const owner=user?.role==='admin'&&user?.staff_role!=='administrator';
 const [email,setEmail]=useState(''),[phone,setPhone]=useState(''),[preview,setPreview]=useState(null),[include,setInclude]=useState([]),[exclude,setExclude]=useState([]);
 const [reason,setReason]=useState(''),[received,setReceived]=useState(''),[checkedBy,setCheckedBy]=useState(''),[confirming,setConfirming]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const subject={workspaceId:workspace.id,email:email.trim(),phone:phone.trim()};
 const fail=(err,fallback)=>setError(err?.response?.data?.error||err?.message||fallback);
 async function find(next={include,exclude}){setBusy(true);setError('');setNotice('');setConfirming(false);
  try{const {data}=await base44.functions.invoke('manageSubjectRequest',{...subject,...next,action:'preview'});setPreview(data);}catch(err){setPreview(null);fail(err,'The search could not be completed.');}finally{setBusy(false);}}
 function toggle(conversation){
  const on=!conversation.selected,mentionOnly=conversation.found_by.length===1&&conversation.found_by[0]==='mention';
  const nextInclude=mentionOnly?(on?[...include,conversation.id]:include.filter(id=>id!==conversation.id)):include;
  const nextExclude=mentionOnly?exclude:(on?exclude.filter(id=>id!==conversation.id):[...exclude,conversation.id]);
  setInclude(nextInclude);setExclude(nextExclude);find({include:nextInclude,exclude:nextExclude});
 }
 async function exportData(){setBusy(true);setError('');setNotice('');try{await download({...subject,include,exclude,reason});setNotice('Export downloaded. Keep it in the private data folder and send it to the customer by an encrypted route.');}catch(err){fail(err,'The export could not be downloaded.');}finally{setBusy(false);}}
 async function erase(){setBusy(true);setError('');setNotice('');
  try{const {data}=await base44.functions.invoke('manageSubjectRequest',{...subject,include,exclude,reason,requestReceived:received.trim(),checkedBy:checkedBy.trim(),confirm:true,expectedTotal:preview?.total,action:'erase'});
   setNotice(data.notice);setConfirming(false);setPreview(null);setEmail('');setPhone('');setInclude([]);setExclude([]);setReason('');setReceived('');setCheckedBy('');}
  catch(err){const data=err?.response?.data;if(data?.preview)setPreview(data.preview);setConfirming(false);fail(err,'The erasure could not be completed.');}finally{setBusy(false);}}
 const ready=reason.trim().length>=5;
 return <section className="ep-card mt-8 max-w-3xl space-y-4" aria-label="One person’s data">
  <div><h2 className="text-xl font-semibold">One person’s data</h2><p className="mt-1 text-sm text-muted-foreground">For a subject access or erasure request from one person, usually a visitor, received through this customer. Find their records by email address, phone number or both, check the counts, download the export, then erase. Erasure removes their conversations, messages, leads, contacts, bookings, callbacks, emails sent to them and the records linked to them, in one step. Reply within one calendar month of the request.</p></div>
  {!owner?<p className="text-sm">Only a platform owner can export or erase one person’s data.</p>:<>
   <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={event=>{event.preventDefault();setInclude([]);setExclude([]);find({include:[],exclude:[]});}}>
    <label className="text-sm">Email address<input className={input} type="email" autoComplete="off" value={email} maxLength={254} onChange={e=>{setEmail(e.target.value);setPreview(null);}}/></label>
    <label className="text-sm">Phone number<input className={input} type="tel" autoComplete="off" value={phone} maxLength={64} onChange={e=>{setPhone(e.target.value);setPreview(null);}}/></label>
    <Button disabled={busy||(!email.trim()&&!phone.trim())}>Find records</Button>
   </form>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
   {preview&&<div className="space-y-4">
    {preview.total===0?<p className="text-sm">No records were found for these details in this customer. Try the other identifier, or the phone number in another form.</p>:<>
     <div><h3 className="font-semibold">Found {Number(preview.total).toLocaleString('en-GB')} records</h3>
      <table className="mt-2 w-full text-sm"><tbody>{preview.tables.filter(t=>t.count>0).map(t=><tr key={t.entity} className="border-b"><td className="py-1">{t.label}</td><td className="py-1 text-right">{Number(t.count).toLocaleString('en-GB')}</td><td className="py-1 pl-3 text-xs text-muted-foreground">{t.action==='anonymise'?'Kept, personal details removed':'Erased'}</td></tr>)}</tbody></table></div>
    </>}
    {preview.conversations.length>0&&<fieldset><legend className="font-semibold">Conversations</legend><p className="text-xs text-muted-foreground">Untick a conversation that belongs to someone else (for example a shared device). A conversation that only mentions their details is left out unless you tick it.</p>
     <ul className="mt-2 space-y-1 text-sm">{preview.conversations.map(c=><li key={c.id}><label className="flex items-start gap-2"><input type="checkbox" checked={c.selected} disabled={busy} onChange={()=>toggle(c)} aria-label={'Include conversation '+c.id}/><span>Conversation {c.id} started {formatDateTime(c.created_date)}<span className="block text-xs text-muted-foreground">Found by {c.found_by.map(how=>FOUND[how]||how).join(', ')}</span></span></label></li>)}</ul></fieldset>}
    {preview.total>0&&<>
     <label className="block text-sm">Reason (recorded in the audit log; leave out the person’s details)<input className={input} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="Subject access request, reference 1234"/></label>
     <div className="flex flex-wrap gap-3"><Button type="button" variant="outline" disabled={busy||!ready} onClick={exportData}>Download export (JSON)</Button></div>
     <div className="space-y-3 rounded-md border p-3"><h3 className="font-semibold">Erase</h3>
      <ul className="list-disc pl-5 text-xs text-muted-foreground">{preview.manual.map(line=><li key={line}>{line}</li>)}</ul>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Date the request arrived (DD/MM/YYYY)<input className={input} value={received} maxLength={10} inputMode="numeric" placeholder="DD/MM/YYYY" onChange={e=>setReceived(e.target.value)}/></label>
       <label className="text-sm">Checked by (a second Detent person)<input className={input} value={checkedBy} maxLength={254} onChange={e=>setCheckedBy(e.target.value)}/></label></div>
      {!confirming?<Button type="button" variant="destructive" disabled={busy||!ready||!/^\d{2}\/\d{2}\/\d{4}$/.test(received.trim())||checkedBy.trim().length<3} onClick={()=>setConfirming(true)}>Erase {Number(preview.total).toLocaleString('en-GB')} records</Button>
       :<div role="alertdialog" aria-label="Confirm erasure" className="space-y-2"><p className="text-sm font-medium">Erase this person’s records? This cannot be undone.</p><p className="text-xs text-muted-foreground">{preview.kept.join(' ')}</p>
        <div className="flex gap-3"><Button type="button" variant="destructive" disabled={busy} onClick={erase}>Confirm erasure</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>setConfirming(false)}>Cancel</Button></div></div>}
     </div>
    </>}
   </div>}
  </>}
 </section>;
}
