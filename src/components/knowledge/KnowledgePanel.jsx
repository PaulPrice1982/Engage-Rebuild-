import {useEffect,useState,useCallback} from 'react';
import {Plus,FileText,Globe,AlignLeft,Archive,Eye,Undo2} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Checkbox} from '@/components/ui/checkbox';
import AddKnowledgeDialog from './AddKnowledgeDialog';
const icons={document:FileText,website:Globe,text:AlignLeft};
export default function KnowledgePanel({workspace,onWorkspaceChange=undefined}){
 const [loadFailed,setLoadFailed]=useState(false);
 const [sources,setSources]=useState([]),[loading,setLoading]=useState(true),[add,setAdd]=useState(false),[review,setReview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState([]),[confirmDelete,setConfirmDelete]=useState(false),[notice,setNotice]=useState('');
 const [autoApprove,setAutoApprove]=useState(workspace.auto_approve_sources===true),[savingApproval,setSavingApproval]=useState(false);
 useEffect(()=>setAutoApprove(workspace.auto_approve_sources===true),[workspace.id,workspace.auto_approve_sources]);
 const changeApproval=async enabled=>{
  setSavingApproval(true);setError('');
  try{
   const {data}=await base44.functions.invoke('updateAgentSettings',{workspaceId:workspace.id,settings:{auto_approve_sources:enabled}});
   if(data.error)throw Error(data.error);
   const next=data.workspace||{...workspace,auto_approve_sources:enabled};setAutoApprove(next.auto_approve_sources===true);onWorkspaceChange?.(next);
  }catch(e){setError(e?.response?.data?.error||e?.message||'Auto approve could not be changed. Please try again.');}
  finally{setSavingApproval(false);}
 };
 const load=useCallback(async()=>{try{const r=await base44.functions.invoke('getWorkspaceData',{workspaceId:workspace.id,action:'sources'});const items=r.data?.items||[];setSources(items);setSelected(previous=>previous.filter(id=>items.some(source=>source.id===id)));setLoadFailed(false);}catch{setLoadFailed(true);setError('Knowledge could not be loaded. Your knowledge has not been removed. Please try again.');}finally{setLoading(false);}},[workspace.id]);
 useEffect(()=>{load();},[load]);
 const action=async(source,type)=>{
  setBusy(true);setError('');
  try{
   const r=await base44.functions.invoke('manageKnowledgeSource',{sourceId:source.id,action:type}),data=r.data??r;
   if(type==='review')setReview(data);
   else {setReview(null);await load();}
  }catch(e){setError(e?.response?.data?.error||'The source could not be updated.');}
  finally{setBusy(false);}
 };
 const selection=new Set(selected);
 const selectedSources=sources.filter(source=>selection.has(source.id));
 const allSelected=sources.length>0&&selectedSources.length===sources.length;
 const toggle=id=>setSelected(previous=>previous.includes(id)?previous.filter(value=>value!==id):[...previous,id]);
 const bulkActions=[
  {action:'approveMany',label:'Approve selected',verb:'approved',eligible:source=>!source.archived&&source.status==='ready'&&!source.approved},
  {action:'archiveMany',label:'Archive selected',verb:'archived',eligible:source=>!source.archived},
  {action:'restoreMany',label:'Restore selected',verb:'restored',eligible:source=>source.archived===true},
  {action:'deleteMany',label:'Delete selected',verb:'deleted',eligible:()=>true},
 ];
 const bulkUpdate=async(operation)=>{
  if(busy||!selectedSources.some(operation.eligible))return;
  setBusy(true);setError('');setNotice('');
  try{
   const {data}=await base44.functions.invoke('manageKnowledgeSource',{workspaceId:workspace.id,action:operation.action,sourceIds:selectedSources.map(source=>source.id),...(operation.action==='deleteMany'?{confirmed:true}:{})});
   const count=data.updated??data.approved??0;
   setNotice(count+' '+(count===1?'source':'sources')+' '+operation.verb+(data.skipped?'. '+data.skipped+' skipped.':'.'));
   if(data.failed)setError(data.failed+' failed. Failed sources remain available to retry.');
   else setSelected([]);
   setConfirmDelete(false);
   await load();
  }catch(e){setError(e?.response?.data?.error||'The selected sources could not be updated.');}
  finally{setBusy(false);}
 };
 return <div>
  <div className="flex flex-wrap items-start justify-between gap-4">
   <div><h2 className="text-xl font-semibold">Knowledge</h2><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Add the information your assistant uses to answer customers.</p></div>
   <div className="flex flex-wrap items-center gap-4"><label className="flex items-center gap-2 text-sm font-medium">Auto approve<select aria-label="Auto approve" disabled={savingApproval} className="rounded-md border border-input bg-background px-3 py-2 text-sm" value={autoApprove?'on':'off'} onChange={event=>changeApproval(event.target.value==='on')}><option value="on">On</option><option value="off">Off</option></select></label><Button disabled={savingApproval} onClick={()=>setAdd(true)}><Plus className="mr-2 h-4 w-4"/>Add knowledge</Button></div>
  </div>
  {sources.length>0&&<div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-border px-4 py-3 text-sm">
   <Checkbox id="knowledge-select-all" aria-label="Select all knowledge" disabled={busy} checked={allSelected?true:selectedSources.length?'indeterminate':false} onCheckedChange={value=>setSelected(value===true?sources.map(source=>source.id):[])}/>
   <label htmlFor="knowledge-select-all">Select all knowledge</label>
   <span className="text-muted-foreground">{selectedSources.length} selected</span>
   <div className="flex flex-wrap gap-2 lg:ml-auto">{bulkActions.map(operation=><Button key={operation.action} size="sm" variant={operation.action==='approveMany'?'default':'outline'} disabled={busy||!selectedSources.some(operation.eligible)} onClick={()=>operation.action==='deleteMany'?(setError(''),setConfirmDelete(true)):bulkUpdate(operation)}>{operation.label}</Button>)}</div>
  </div>}
  {notice&&<p role="status" className="mt-4 text-sm text-muted-foreground">{notice}</p>}
  {error&&!confirmDelete&&<p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
  {loading?<p className="py-10 text-muted-foreground">Loading knowledge…</p>:loadFailed?<div className="mt-6 rounded-lg border p-6 text-sm"><p role="alert">Knowledge could not be loaded. Nothing has been removed.</p><Button className="mt-3" size="sm" variant="outline" onClick={()=>{setLoading(true);load();}}>Try again</Button></div>:!sources.length?<div className="mt-6 rounded-lg border border-dashed p-10 text-center"><h3 className="text-xl font-semibold">Start with what your customers ask most</h3><p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">Your services, prices, opening hours and FAQs are a good place to begin.</p><Button className="mt-6" onClick={()=>setAdd(true)}>Add your first source</Button></div>:
  <ul className="mt-6 divide-y rounded-lg border bg-card px-5">{sources.map(s=>{const Icon=icons[s.type]||FileText;const state=s.archived?'Archived':s.status==='failed'?'Processing failed':s.approved?'Approved':'Awaiting approval';return <li key={s.id} className="flex flex-wrap items-center gap-4 py-5">
   <Checkbox disabled={busy} checked={selection.has(s.id)} onCheckedChange={()=>toggle(s.id)} aria-label={'Select '+s.title}/>
   <Icon className="h-5 w-5 text-muted-foreground"/><div className="min-w-0 flex-1"><p className="font-medium">{s.title}</p><p className="mt-1 truncate text-xs text-muted-foreground">{s.last_checked_at?'Checked '+new Date(s.last_checked_at).toLocaleString()+' · ':''}{s.refresh_error?'Refresh failed: '+s.refresh_error+' · ':''}{s.replaces_source_id?'Replacement · ':''}{s.type} · {s.chunk_count||0} passages{s.source_url?' · '+s.source_url:''}</p></div>
   <span className={'rounded-full px-3 py-1 text-xs '+(s.approved&&!s.archived?'bg-emerald-50 text-emerald-800':'bg-muted text-muted-foreground')}>{state}</span>
   <Button variant="outline" size="sm" disabled={busy} onClick={()=>action(s,'review')}><Eye className="mr-2 h-4 w-4"/>Review</Button>
   {s.archived?<Button size="sm" variant="ghost" disabled={busy} onClick={()=>action(s,'restore')}><Undo2 className="mr-2 h-4 w-4"/>Restore</Button>:<Button size="sm" variant="ghost" disabled={busy} onClick={()=>action(s,'archive')}><Archive className="mr-2 h-4 w-4"/>Archive</Button>}
  </li>;})}</ul>}
  <Dialog open={confirmDelete} onOpenChange={open=>{if(!busy)setConfirmDelete(open);}}><DialogContent>
   <DialogHeader><DialogTitle>Delete selected knowledge?</DialogTitle><DialogDescription>Permanently delete {selectedSources.length} {selectedSources.length===1?'source':'sources'} and their indexed text. This cannot be restored from Knowledge.</DialogDescription></DialogHeader>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setConfirmDelete(false)}>Cancel</Button><Button variant="destructive" disabled={busy||!selectedSources.length} onClick={()=>bulkUpdate(bulkActions[3])}>{busy?'Deleting…':'Delete permanently'}</Button></div>
  </DialogContent></Dialog>
  <AddKnowledgeDialog workspace={{...workspace,auto_approve_sources:autoApprove}} sources={sources} open={add} onOpenChange={setAdd} onSaved={load}/>
  <Dialog open={!!review} onOpenChange={v=>!v&&setReview(null)}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{review?.source?.title}</DialogTitle><DialogDescription>Read the extracted content and check its accuracy. Approved text may be quoted to website visitors.</DialogDescription></DialogHeader>
   {review?.previousContent&&<details className="rounded border p-3"><summary className="cursor-pointer text-sm">Currently approved version — compare with replacement below</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap p-3 text-sm">{review.previousContent}</pre></details>}
   <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-5 font-body text-sm leading-relaxed">{review?.content||'No readable text.'}</pre>
   {review?.speakability?.length>0&&<section aria-label="Hard to read aloud" className="max-h-48 overflow-y-auto rounded border p-3"><p className="text-sm font-medium">Hard to read aloud</p><p className="text-xs text-muted-foreground">The assistant may say this text out loud. Rewriting these parts helps it sound natural. They do not stop approval.</p><ul className="mt-2 space-y-2 text-sm">{review.speakability.map((issue,index)=><li key={issue.code+index}><span className="italic">“{issue.excerpt}”</span> <span className="text-muted-foreground">{issue.advice}</span></li>)}</ul></section>}
   <div className="flex flex-wrap justify-end gap-3">{review?.source?.approved?<Button disabled={busy} variant="outline" onClick={()=>action(review.source,'withdraw')}>Withdraw approval</Button>:<Button disabled={busy||review?.source?.archived||!review?.content} onClick={()=>action(review.source,'approve')}>Approve for agent</Button>}<Button variant="ghost" onClick={()=>setReview(null)}>Close</Button></div>
  </DialogContent></Dialog>
 </div>;
}
