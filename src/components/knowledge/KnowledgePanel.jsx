import {useEffect,useState,useCallback} from 'react';
import {Plus,FileText,Globe,AlignLeft,Archive,Eye,Undo2,Info,Search,Sparkles} from 'lucide-react';
import {UsageFilters,HitsLine,byActivity,QuickActions,currentMonth} from '@/components/portal/ListParts';
import useUsageHits from '@/lib/useUsageHits';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Checkbox} from '@/components/ui/checkbox';
import {useRangeSelection} from '@/hooks/useRangeSelection';
import AddKnowledgeDialog from './AddKnowledgeDialog';
import UploadJobs from './UploadJobs';
import RowMenu from '@/components/portal/RowMenu';
import SuggestionsDrawer from '@/components/SuggestionsDrawer';
import {formatDateTime} from '@/lib/format';
const icons={document:FileText,website:Globe,text:AlignLeft};
// v0.7 uploads: a source the server is still reading is "Uploaded, processing", never "Awaiting approval"; "In use" means
// what the reply path uses (approved, ready and not archived), and a source still processing is never in use.
const stateOf=s=>s.archived?'Archived':s.status==='failed'?'Processing failed':s.status==='processing'?'Uploaded, processing':s.approved&&s.status==='ready'?'In use':'Awaiting approval';
const badgeOf=state=>state==='In use'?'ep-badge ep-live':state==='Archived'?'ep-badge ep-disabled':state==='Processing failed'?'ep-badge ep-disabled':'ep-badge ep-review';
export default function KnowledgePanel({workspace,onWorkspaceChange=undefined,suggestionsOpen=false,onSuggestions=undefined}){
 const [loadFailed,setLoadFailed]=useState(false),[uploadsKey,setUploadsKey]=useState(0);
 const [sources,setSources]=useState([]),[loading,setLoading]=useState(true),[add,setAdd]=useState(false),[review,setReview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState([]),[confirmDelete,setConfirmDelete]=useState(false),[notice,setNotice]=useState('');
 // v1.3 layout: search and status filter; select all applies to the filtered rows; a row menu can delete one source.
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[deleteOne,setDeleteOne]=useState(null),[showInfo,setShowInfo]=useState(true);
 // UI prototype list page (07/12/2026): usage month and activity filter, hits per source, Quick actions.
 const [month,setMonth]=useState(currentMonth()),[activity,setActivity]=useState('all');
 const {hits}=useUsageHits(workspace.id,'knowledge',month);
 // Build five: Shift-click selects a range of the sources shown; changing search or filters forgets the anchor.
 const range=useRangeSelection({selected,setSelected,resetKey:[query,filter,activity,month].join('|')});
 // v0.7 knowledge stream: Find suggestions opens a docked panel of questions (from conversations and uploaded
 // transcripts and spreadsheets) that approved knowledge does not answer yet. Used when the console passes no
 // onSuggestions (the old behaviour updates panel is retired).
 const [findOpen,setFindOpen]=useState(false);
 const ownSuggestions=!onSuggestions;
 const openSuggestions=onSuggestions||(()=>setFindOpen(open=>!open));
 const suggestCall=useCallback(async(name,payload={})=>{const r=await base44.functions.invoke('manageInstantReplies',{workspaceId:workspace.id,action:name,...payload});const data=r?.data??r;if(data?.error)throw Error(data.error);return data;},[workspace.id]);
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
   else {setReview(null);await load();if(type==='restore')setNotice('Restored. It needs approving again before the assistant uses it.');}
  }catch(e){setError(e?.response?.data?.error||'The source could not be updated.');}
  finally{setBusy(false);}
 };
 const selection=new Set(selected);
 const selectedSources=sources.filter(source=>selection.has(source.id));
 const needle=query.trim().toLowerCase();
 const visible=byActivity(sources.filter(s=>(filter==='all'||stateOf(s)===filter)&&(!needle||(s.title+' '+(s.source_url||'')).toLowerCase().includes(needle))),activity,hits,s=>s.id);
 const showArchived=()=>{setFilter('Archived');setActivity('all');setQuery('');};
 const allSelected=visible.length>0&&visible.every(source=>selection.has(source.id));
 const deleting=deleteOne?[deleteOne]:selectedSources;
 const visibleIds=visible.map(source=>source.id);
 const bulkActions=[
  {action:'approveMany',label:'Approve selected',verb:'approved',eligible:source=>!source.archived&&source.status==='ready'&&!source.approved},
  {action:'archiveMany',label:'Archive selected',verb:'archived',eligible:source=>!source.archived},
  {action:'restoreMany',label:'Restore selected',verb:'restored',eligible:source=>source.archived===true},
  {action:'deleteMany',label:'Delete selected',verb:'deleted',eligible:()=>true},
 ];
 const bulkUpdate=async(operation,targets=selectedSources)=>{
  if(busy||!targets.some(operation.eligible))return;
  setBusy(true);setError('');setNotice('');
  try{
   const {data}=await base44.functions.invoke('manageKnowledgeSource',{workspaceId:workspace.id,action:operation.action,sourceIds:targets.map(source=>source.id),...(operation.action==='deleteMany'?{confirmed:true}:{})});
   const count=data.updated??data.approved??0;
   setNotice(count+' '+(count===1?'source':'sources')+' '+operation.verb+(data.skipped?'. '+data.skipped+' skipped.':'.')+(operation.action==='restoreMany'?' Restored sources need approving again before the assistant uses them.':''));
   if(data.failed)setError(data.failed+' failed. Failed sources remain available to retry.');
   else if(targets===selectedSources)setSelected([]);else setSelected(previous=>previous.filter(id=>!targets.some(source=>source.id===id)));
   setConfirmDelete(false);setDeleteOne(null);
   await load();
  }catch(e){setError(e?.response?.data?.error||'The selected sources could not be updated.');}
  finally{setBusy(false);}
 };
 return <div className={ownSuggestions?'ep-screen'+(findOpen?' ep-has-panel':''):undefined}><div className="min-w-0">
  <div className="ep-toolbar">
   {onSuggestions&&<Button aria-expanded={suggestionsOpen} onClick={onSuggestions}><Sparkles className="mr-2 h-4 w-4"/>Suggested improvements</Button>}
   <Button variant={onSuggestions?'outline':'default'} className={onSuggestions?undefined:'bg-[#f4a23b] text-[#0e1b2a] hover:bg-[#e8952c]'} disabled={savingApproval} onClick={()=>setAdd(true)}><Plus className="mr-2 h-4 w-4"/>Add knowledge</Button>
   {ownSuggestions&&<Button variant="outline" aria-expanded={findOpen} onClick={openSuggestions}><Sparkles className="mr-2 h-4 w-4"/>Find suggestions</Button>}
   <label className="ep-search"><span className="sr-only">Search knowledge</span><Search aria-hidden="true"/><input className="ep-field" type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search knowledge…"/></label>
   <label><span className="sr-only">Status</span><select className="ep-field" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All statuses</option>{['In use','Awaiting approval','Uploaded, processing','Processing failed','Archived'].map(value=><option key={value} value={value}>{value}</option>)}</select></label>
   <label className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold">Auto approve<select aria-label="Auto approve" disabled={savingApproval} className="ep-field" value={autoApprove?'on':'off'} onChange={event=>changeApproval(event.target.value==='on')}><option value="on">On</option><option value="off">Off</option></select></label>
  </div>
  <UsageFilters month={month} onMonth={setMonth} activity={activity} onActivity={setActivity}/>
  {showInfo&&<div className="ep-info"><Info aria-hidden="true"/><div><strong>Approved knowledge</strong><p>Add the information your assistant uses to answer customers. Review each source before the assistant uses it in customer answers.</p></div><button type="button" className="ep-dismiss" aria-label="Hide approved knowledge note" onClick={()=>setShowInfo(false)}>×</button></div>}
  {sources.length>0&&<div className="ep-bulk">
   <Checkbox id="knowledge-select-all" aria-label="Select all knowledge" disabled={busy||!visible.length} checked={allSelected?true:visible.some(source=>selection.has(source.id))?'indeterminate':false} onCheckedChange={value=>setSelected(previous=>value===true?[...new Set([...previous,...visible.map(source=>source.id)])]:previous.filter(id=>!visible.some(source=>source.id===id)))}/>
   <label htmlFor="knowledge-select-all">Select all</label>
   {selectedSources.length>0&&<span className="ep-count" role="status">{selectedSources.length} selected</span>}
   {selectedSources.length>0&&bulkActions.map(operation=><Button key={operation.action} size="sm" variant="outline" disabled={busy||!selectedSources.some(operation.eligible)} onClick={()=>operation.action==='deleteMany'?(setError(''),setDeleteOne(null),setConfirmDelete(true)):bulkUpdate(operation)}>{operation.label}</Button>)}
   {selectedSources.length>0&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>setSelected([])}>Clear selection</Button>}
   <span className="sr-only" aria-live="polite" data-range-announcer="">{range.announcement}</span>
  </div>}
  <UploadJobs workspace={{...workspace,auto_approve_sources:autoApprove}} onFinished={load} refreshKey={uploadsKey}/>
  {notice&&<p role="status" className="ep-notice">{notice}</p>}
  {error&&!confirmDelete&&<p role="alert" className="ep-error">{error}</p>}
  {loading?<p className="py-10 text-muted-foreground">Loading knowledge…</p>:loadFailed?<div className="ep-card"><p role="alert">Knowledge could not be loaded. Nothing has been removed.</p><Button className="mt-3" size="sm" variant="outline" onClick={()=>{setLoading(true);load();}}>Try again</Button></div>:!sources.length?<div className="ep-empty"><h3 className="text-xl font-semibold">Start with what your customers ask most</h3><p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">Your services, prices, opening hours and FAQs are a good place to begin.</p><Button className="mt-6" onClick={()=>setAdd(true)}>Add your first source</Button></div>:
  !visible.length?<p className="ep-empty">No knowledge matches these filters.</p>:
  <ul aria-label="Knowledge sources" className="ep-rows">{visible.map(s=>{const Icon=icons[s.type]||FileText;const state=stateOf(s);const chosen=selection.has(s.id);return <li key={s.id} className="ep-row" data-selected={chosen}>
   <Checkbox disabled={busy} checked={chosen} {...range.radix(s.id,visibleIds)} aria-label={'Select '+s.title}/>
   <div className="ep-row-copy"><strong><Icon aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-[-2px] text-muted-foreground"/>{s.title}</strong><p>{s.last_checked_at?'Checked '+formatDateTime(s.last_checked_at)+' · ':''}{s.refresh_error?'Refresh failed: '+s.refresh_error+' · ':''}{s.replaces_source_id?'Replacement · ':''}{({text:'Typed text',document:'Document',website:'Website'})[s.type]||s.type} · {s.chunk_count||0} {Number(s.chunk_count)===1?'passage':'passages'}{s.source_url?' · '+s.source_url:''}</p><HitsLine count={hits.get(s.id)||0}/></div>
   <div className="ep-row-actions"><span className={badgeOf(state)}>{state}</span><div className="ep-controls">
    <Button variant="outline" size="sm" disabled={busy} onClick={()=>action(s,'review')}><Eye className="mr-1 h-3.5 w-3.5"/>Review</Button>
    {s.archived?<Button size="sm" variant="outline" disabled={busy} onClick={()=>action(s,'restore')}><Undo2 className="mr-1 h-3.5 w-3.5"/>Restore</Button>:<Button size="sm" variant="outline" disabled={busy} onClick={()=>action(s,'archive')}><Archive className="mr-1 h-3.5 w-3.5"/>Archive</Button>}
   </div></div>
   <RowMenu label={'More actions for '+s.title} items={[{label:'View details',disabled:busy,onSelect:()=>action(s,'review')},{label:'Delete',danger:true,disabled:busy,onSelect:()=>{setError('');setDeleteOne(s);setConfirmDelete(true);}}]}/>
  </li>;})}</ul>}
  <QuickActions items={[
   {label:'Add knowledge',detail:'Add a source to review',icon:Plus,onClick:()=>setAdd(true),disabled:savingApproval},
   {label:'Find suggestions',detail:onSuggestions?'Review suggested improvements':'Questions your knowledge does not answer yet',icon:Sparkles,onClick:openSuggestions},
   {label:'Show archived sources',detail:'Filter to archived knowledge',icon:Archive,onClick:showArchived},
  ]}/>
  <Dialog open={confirmDelete} onOpenChange={open=>{if(!busy){setConfirmDelete(open);if(!open)setDeleteOne(null);}}}><DialogContent>
   <DialogHeader><DialogTitle>{deleteOne?'Delete '+deleteOne.title+'?':'Delete selected knowledge?'}</DialogTitle><DialogDescription>Permanently delete {deleting.length} {deleting.length===1?'source':'sources'} and their indexed text. This cannot be restored from Knowledge.</DialogDescription></DialogHeader>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>{setConfirmDelete(false);setDeleteOne(null);}}>Cancel</Button><Button variant="destructive" disabled={busy||!deleting.length} onClick={()=>bulkUpdate(bulkActions[3],deleting)}>{busy?'Deleting…':'Delete permanently'}</Button></div>
  </DialogContent></Dialog>
  <AddKnowledgeDialog workspace={{...workspace,auto_approve_sources:autoApprove}} sources={sources} open={add} onOpenChange={setAdd} onSaved={()=>{load();setUploadsKey(k=>k+1);}}/>
  <Dialog open={!!review} onOpenChange={v=>!v&&setReview(null)}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{review?.source?.title}</DialogTitle><DialogDescription>Read the extracted content and check its accuracy. Approved text may be quoted to website visitors.</DialogDescription></DialogHeader>
   {review?.previousContent&&<details className="rounded border p-3"><summary className="cursor-pointer text-sm">Currently approved version: compare with replacement below</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap p-3 text-sm">{review.previousContent}</pre></details>}
   <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-5 font-body text-sm leading-relaxed">{review?.content||'No readable text.'}</pre>
   {review?.speakability?.length>0&&<section aria-label="Hard to read aloud" className="max-h-48 overflow-y-auto rounded border p-3"><p className="text-sm font-medium">Hard to read aloud</p><p className="text-xs text-muted-foreground">The assistant may say this text out loud. Rewriting these parts helps it sound natural. They do not stop approval.</p><ul className="mt-2 space-y-2 text-sm">{review.speakability.map((issue,index)=><li key={issue.code+index}><span className="italic">“{issue.excerpt}”</span> <span className="text-muted-foreground">{issue.advice}</span></li>)}</ul></section>}
   <div className="flex flex-wrap justify-end gap-3">{review?.source?.approved?<Button disabled={busy} variant="outline" onClick={()=>action(review.source,'withdraw')}>Withdraw approval</Button>:<Button disabled={busy||review?.source?.archived||!review?.content} onClick={()=>action(review.source,'approve')}>Approve for agent</Button>}<Button variant="ghost" onClick={()=>setReview(null)}>Close</Button></div>
  </DialogContent></Dialog>
 </div>{ownSuggestions&&<SuggestionsDrawer kind="knowledge" open={findOpen} call={suggestCall} listAction="proposals" onClose={()=>setFindOpen(false)}/>}</div>;
}
