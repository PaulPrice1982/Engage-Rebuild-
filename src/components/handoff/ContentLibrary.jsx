import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// v0.7 handoff stream: Content page. Only items listed here can be emailed to a visitor, and only with their consent.
const errorText=e=>e?.response?.data?.error||e?.message||'Please try again.';
const EMPTY={title:'',description:'',url:'',tags:[],active:true};
const pad=n=>String(n).padStart(2,'0');
const when=iso=>{const d=new Date(iso);return Number.isNaN(d.getTime())?'':pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()+' '+pad(d.getHours())+':'+pad(d.getMinutes());};
const toBase64=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(new Error('The file could not be read.'));reader.readAsDataURL(file);});

export default function ContentLibrary({workspace}){
 const [items,setItems]=useState(null),[sends,setSends]=useState([]),[item,setItem]=useState(null),[file,setFile]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const call=useCallback((action,extra={})=>base44.functions.invoke('manageContent',{workspaceId:workspace.id,action,...extra}).then(r=>r?.data??r),[workspace.id]);
 useEffect(()=>{call('list').then(r=>setItems(r.items)).catch(e=>setError(errorText(e)));call('sends').then(r=>setSends(r.sends||[])).catch(()=>{});},[call]);
 const save=async event=>{event.preventDefault();setBusy(true);setError('');setMessage('');
  try{if(file&&file.size>10*1024*1024)throw new Error('Upload a PDF of up to 10 MB.');
   const payload=file?{name:file.name,base64:await toBase64(file)}:undefined;
   const r=await call('save',{item,file:payload});setItems(r.items);setItem(null);setFile(null);setMessage('Content saved.');}
  catch(e){setError(errorText(e));}finally{setBusy(false);}};
 const remove=async id=>{setBusy(true);try{const r=await call('remove',{id});setItems(r.items);setMessage('Content removed.');}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 return <div className="space-y-6">
  <div><h2 className="font-display text-3xl">Content</h2><p className="mt-1 text-sm text-muted-foreground">Brochures, guides and case studies the assistant can email to a visitor who asks for them. The assistant only sends items listed here, always asks first, and never treats a send as marketing permission.</p></div>
  {message&&<p role="status" className="text-sm">{message}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex justify-end"><Button size="sm" onClick={()=>{setItem({...EMPTY});setFile(null);}}>Add content</Button></div>
  {item&&<form onSubmit={save} aria-label="Content item" className="space-y-3 rounded-md border p-4 text-sm">
   <label className="block">Title<input required className="mt-1 block w-full rounded-md border px-2 py-1" value={item.title} onChange={e=>setItem({...item,title:e.target.value})}/></label>
   <label className="block">Description (helps the assistant know when to offer it)<textarea rows={2} className="mt-1 block w-full rounded-md border px-2 py-1" value={item.description} onChange={e=>setItem({...item,description:e.target.value})}/></label>
   <label className="block">Web address<input type="url" placeholder="https://" className="mt-1 block w-full rounded-md border px-2 py-1" value={item.url} onChange={e=>setItem({...item,url:e.target.value})}/></label>
   <label className="block">Or upload a PDF (up to 10 MB){item.file_name?', currently '+item.file_name:''}<input type="file" accept="application/pdf" className="mt-1 block" onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
   <label className="block">Tags (comma separated)<input className="mt-1 block w-full rounded-md border px-2 py-1" value={(item.tags||[]).join(', ')} onChange={e=>setItem({...item,tags:e.target.value.split(',').map(t=>t.trim()).filter(Boolean)})}/></label>
   <label className="flex items-center gap-2"><input type="checkbox" checked={item.active!==false} onChange={e=>setItem({...item,active:e.target.checked})}/> The assistant may offer this</label>
   <div className="flex gap-2"><Button type="submit" disabled={busy}>Save content</Button><Button type="button" variant="ghost" onClick={()=>setItem(null)}>Cancel</Button></div>
  </form>}
  {!items?<p role="status" className="text-sm text-muted-foreground">Loading content…</p>:items.length?<ul aria-label="Content items" className="space-y-2">{items.map(i=><li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
   <span><strong className="block">{i.title}{i.active?'':' (not offered)'}</strong><span className="text-muted-foreground">{i.file_name?'PDF: '+i.file_name:i.url}{i.tags.length?' · '+i.tags.join(', '):''}</span></span>
   <span className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>{setItem({...i});setFile(null);}}>Edit</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>remove(i.id)}>Remove</Button></span>
  </li>)}</ul>:<p className="text-sm text-muted-foreground">No content yet. Add the items you are happy for the assistant to send.</p>}
  <section aria-label="Recent sends" className="space-y-2"><h3 className="text-sm font-semibold">Recent sends</h3>
   {sends.length?<ul className="space-y-1 text-sm">{sends.map(s=><li key={s.id}>{when(s.sent_at)} · {s.kind==='summary'?'Conversation summary':s.title} to {s.recipient} · {s.status==='sent'?'Sent':'Not sent'}</li>)}</ul>:<p className="text-sm text-muted-foreground">Nothing sent yet.</p>}
  </section>
 </div>;
}
