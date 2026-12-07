import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {formatDateTime} from '@/lib/format';
// v0.7 staff console: staff-only notes for a customer (add, edit your own, pin) and the customer timeline, which
// merges notes, staff audit events and lifecycle events, newest first. Customers never see this page.
const KIND_LABELS={note:'Note',audit:'Staff action',lifecycle:'Lifecycle'};
export default function CustomerTimeline({workspace}){
 const [notes,setNotes]=useState([]),[items,setItems]=useState([]),[me,setMe]=useState(''),[draft,setDraft]=useState(''),[pin,setPin]=useState(false),[editing,setEditing]=useState(null),[editText,setEditText]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[kind,setKind]=useState('all');
 const call=(action,values={})=>base44.functions.invoke('manageCustomerRecord',{workspaceId:workspace.id,action,...values});
 const load=useCallback(async()=>{setLoading(true);setError('');try{const invoke=action=>base44.functions.invoke('manageCustomerRecord',{workspaceId:workspace.id,action});const [n,t]=await Promise.all([invoke('notes'),invoke('timeline')]);setNotes(n.data.notes||[]);setMe(n.data.me||'');setItems(t.data.items||[]);}catch(err){setError(err?.response?.data?.error||'Notes and timeline could not be loaded.');}finally{setLoading(false);}},[workspace.id]);
 useEffect(()=>{load();},[load]);
 async function act(action,values,done){setBusy(true);setError('');try{await call(action,values);done?.();await load();}catch(err){setError(err?.response?.data?.error||'The note could not be saved.');}finally{setBusy(false);}}
 const pinned=notes.filter(note=>note.pinned);
 const shown=items.filter(item=>kind==='all'||item.kind===kind);
 return <div className="max-w-4xl space-y-5">
  <div><h2 className="text-2xl font-semibold">Notes & timeline</h2><p className="mt-1 text-sm text-muted-foreground">Notes are for Detent staff only. You can edit your own notes; anyone on the team can pin one.</p></div>
  {error&&<p role="alert" className="rounded-sm border border-destructive p-3 text-sm text-destructive">{error}</p>}
  <form className="ep-card space-y-3" aria-label="Add a note" onSubmit={e=>{e.preventDefault();act('addNote',{body:draft,pinned:pin},()=>{setDraft('');setPin(false);});}}>
   <label className="block text-sm font-medium" htmlFor="staff-note">Add a note</label>
   <textarea id="staff-note" className="min-h-24 w-full rounded-md border bg-background p-3 text-sm" maxLength={5000} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="What should the team know about this customer?"/>
   <div className="flex flex-wrap items-center gap-4"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pin} onChange={e=>setPin(e.target.checked)}/>Pin this note</label><Button disabled={busy||!draft.trim()}>Add note</Button></div>
  </form>
  {pinned.length>0&&<section className="ep-card" aria-label="Pinned notes"><h3 className="text-sm font-semibold">Pinned</h3><ul className="mt-2 divide-y">{pinned.map(note=><li key={note.id} className="py-2 text-sm"><p className="whitespace-pre-wrap">{note.body}</p><p className="mt-1 text-xs text-muted-foreground">{note.author} · {formatDateTime(note.created_date)}{note.edited_at?' · edited':''}</p></li>)}</ul></section>}
  <section aria-label="Staff notes" className="ep-card"><h3 className="text-sm font-semibold">All notes</h3>
   {loading?<p className="mt-2 text-sm text-muted-foreground">Loading notes…</p>:!notes.length?<p className="mt-2 text-sm text-muted-foreground">No notes yet.</p>:<ul className="mt-2 divide-y">{notes.map(note=><li key={note.id} className="py-3 text-sm">
    {editing===note.id?<form className="space-y-2" onSubmit={e=>{e.preventDefault();act('editNote',{noteId:note.id,body:editText},()=>setEditing(null));}}><textarea aria-label="Edit note" className="min-h-20 w-full rounded-md border bg-background p-2 text-sm" maxLength={5000} value={editText} onChange={e=>setEditText(e.target.value)}/><div className="flex gap-2"><Button size="sm" disabled={busy||!editText.trim()}>Save note</Button><Button size="sm" type="button" variant="outline" onClick={()=>setEditing(null)}>Cancel</Button></div></form>
    :<><p className="whitespace-pre-wrap">{note.body}</p><p className="mt-1 text-xs text-muted-foreground">{note.pinned?'Pinned · ':''}{note.author} · {formatDateTime(note.created_date)}{note.edited_at?' · edited '+formatDateTime(note.edited_at):''}</p>
     <div className="mt-2 flex gap-2">{String(note.author).toLowerCase()===me&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>{setEditing(note.id);setEditText(note.body);}}>Edit</Button>}<Button size="sm" variant="ghost" disabled={busy} onClick={()=>act('pinNote',{noteId:note.id,pinned:!note.pinned})}>{note.pinned?'Unpin':'Pin'}</Button></div></>}
   </li>)}</ul>}
  </section>
  <section aria-label="Timeline" className="ep-card"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-semibold">Timeline</h3><label className="text-sm">Show <select aria-label="Timeline filter" className="ml-1 rounded-md border bg-background px-2 py-1 text-sm" value={kind} onChange={e=>setKind(e.target.value)}><option value="all">Everything</option><option value="note">Notes</option><option value="audit">Staff actions</option><option value="lifecycle">Lifecycle</option></select></label></div>
   {loading?<p className="mt-2 text-sm text-muted-foreground">Loading the timeline…</p>:!shown.length?<p className="mt-2 text-sm text-muted-foreground">Nothing to show yet.</p>:<ol className="mt-3 space-y-3 border-l pl-4">{shown.map(item=><li key={item.id} className="text-sm"><p className="text-xs text-muted-foreground">{formatDateTime(item.at)} · {KIND_LABELS[item.kind]}{item.actor?' · '+item.actor:''}</p><p className="font-medium">{item.title}</p>{item.body&&<p className="whitespace-pre-wrap text-muted-foreground">{item.body}</p>}</li>)}</ol>}
  </section>
 </div>;
}
