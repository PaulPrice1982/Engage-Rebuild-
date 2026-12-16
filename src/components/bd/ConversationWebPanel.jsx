import {useEffect,useRef,useState} from 'react';
import {Loader2,Save,Upload,PlayCircle,CheckCircle2,Rocket,RotateCcw,Lightbulb,X} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {useToast} from '@/components/ui/use-toast';
import {describeChange,linesToList,listToLines,withNode,fileToBase64,newRequestId} from '@/lib/conversationWebView';
import {OUTCOME_LABELS,testedPath,addRoute,conceptLabel,replyLinks,linkReply,unlinkReply,activeReply} from '@/lib/conversationFlow';
import {routeRows,hasNoConversations,routeForAdded} from '@/lib/conversationWebList';
import ConversationFlowDesigner,{StepTypeChanger} from './ConversationFlowDesigner';
import ConceptPicker from './ConceptPicker';
// A one-item-per-line box that keeps the text exactly as typed (spaces, a new empty line) while editing and passes the
// tidied list up. Rebuilding the text from the trimmed list on every keystroke deleted any space typed at the end of a
// line, so phrases such as "can I book" could not be typed (bug reported 07/12/2026).
export function LinesTextarea({list,onList,...props}){
 const [text,setText]=useState(()=>listToLines(list));
 const incoming=listToLines(list);
 useEffect(()=>{setText(current=>listToLines(linesToList(current))===incoming?current:incoming);},[incoming]);
 return <textarea {...props} value={text} onChange={e=>{setText(e.target.value);onList(linesToList(e.target.value));}}/>;
}
import ConversationWebList,{AddConversationForm} from './ConversationWebList';
import UploadAndGoPanel from './UploadAndGoPanel';
import SuggestionsDrawer from '@/components/SuggestionsDrawer';
import UploadJobs from '@/components/knowledge/UploadJobs';
import {useRangeSelection} from '@/hooks/useRangeSelection';
import {AMBER_BUTTON} from '@/components/InstantRepliesPanel';

// CH10: customer editor for the Conversation Web. Review transcript proposals, edit steps, compare with the live
// version, simulate without side effects, approve, publish and restore. Shown only when the workspace has the
// conversation_web_v1 capability.
// page: the Conversation Web menu page, one place (first-look review 08/12/2026). The list of conversations
// (ConversationWebList) stays on screen; the add form, this editor and the upload steps open inside it, under the info
// banner, with a Close button instead of a separate screen. Suggested flows come first: the first button, the first
// Quick action, and the panel opens by itself when the workspace has no conversations yet. Choosing a suggestion opens
// it in the editor as a draft to save. Without page (Enquiry setup) the editor shows as before.
// 2026.12.16 gaps: Create on a suggestion from another page opens this page with its wording in the address
// (SuggestionsDrawer gapCreateHref). Read once, then removed from the address so a reload does not open it again.
function takeGapPrefill(fix){
 try{
  const url=new URL(globalThis.location.href);
  if(url.searchParams.get('gap_fix')!==fix)return null;
  const out={name:url.searchParams.get('gap_name')||'',trigger:url.searchParams.get('gap_q')||'',response:url.searchParams.get('gap_a')||''};
  for(const key of ['gap_fix','gap_name','gap_q','gap_a'])url.searchParams.delete(key);
  globalThis.history?.replaceState?.(globalThis.history.state,'',url.pathname+url.search+url.hash);
  return out;
 }catch{return null;}
}
export default function ConversationWebPanel({workspace,page=false}){
 const {toast}=useToast();
 const [progress,setProgress]=useState(''),[generateCount,setGenerateCount]=useState(10),[tone,setTone]=useState('');
 const [view,setView]=useState(null),[draft,setDraft]=useState(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [suggest,setSuggest]=useState(false),[fromProposals,setFromProposals]=useState([]);
 const [chosen,setChosen]=useState({}),[script,setScript]=useState(''),[simulation,setSimulation]=useState(null),[mode,setMode]=useState('map');
 const [screen,setScreen]=useState('list'),[rarePercent,setRarePercent]=useState(10),[jobsKey,setJobsKey]=useState(0);
 // screen: what is open inside the page ('list' nothing, 'add', 'editor' or 'setup'); opened: the route being edited.
 const [opened,setOpened]=useState(''),[addError,setAddError]=useState('');
 // 2026.12.16 gaps: a suggestion's Create conversation flow opens Add a conversation with its trigger and preferred response.
 const [gapPrefill,setGapPrefill]=useState(null);
 // Build five: Shift-click ticks a range of a transcript's proposed changes. Keys are import id plus item id.
 const range=useRangeSelection({selected:Object.keys(chosen).filter(key=>chosen[key]),setSelected:keys=>setChosen(Object.fromEntries(keys.map(key=>[key,true]))),resetKey:mode,prune:false});
 const panelRef=useRef(null);
 const call=(action,extra={})=>base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action,...extra}).then(({data})=>data);
 const load=async()=>{setError('');try{const data=await call('get');setView(data);setDraft(data.graph||{routes:[],nodes:[],edges:[]});return data;}catch(err){setError(err?.response?.data?.error||'The Conversation Web could not be loaded. Refresh to retry.');return null;}};
 // With nothing in the Conversation Web yet, draft or live, Suggested flows is the first thing offered.
 useEffect(()=>{setView(null);setScreen('list');void load().then(data=>{if(page&&data&&hasNoConversations(data))setSuggest(true);});},[workspace.id]);
 useEffect(()=>{if(!page)return;const from=takeGapPrefill('flow');if(from){setGapPrefill(from);setScreen('add');}},[]);
 // Whatever opens inside the page is brought into view, as it sits above the list.
 useEffect(()=>{if(page&&screen!=='list')panelRef.current?.scrollIntoView?.({block:'start',behavior:'smooth'});},[screen,opened]);
 const run=async(work,success)=>{setBusy(true);setError('');try{const result=await work();if(success)toast({title:success});await load();return result;}
  catch(err){const data=err?.response?.data;setError([data?.error,...(data?.blockers||data?.errors||[])].filter(Boolean).join(' ')||'That did not work. Please try again.');}finally{setBusy(false);}};
 if(!view)return error?<p role="alert" className="text-sm text-destructive">{error}</p>:<p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Loading Conversation Web…</p>;
 const node=draft?.nodes?.find(item=>item.id===selected);
 const live=view.history.find(item=>item.status==='published');
 const liveGraph=view.live||null;
 const update=patch=>setDraft(withNode(draft,selected,patch));
 const upload=async file=>{if(!file)return;await run(async()=>base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'import',fileName:file.name,contentBase64:await fileToBase64(file)}),'Transcript checked and redacted');};
 // Spec v3.2 D2: uploaded conversations (several files, or one file holding many) become step-by-step draft journeys,
 // one per conversation type. The files are saved with a background job and the screen follows its progress.
 const uploadMany=async files=>{
  const list=[...(files||[])];if(!list.length)return;
  setProgress('Reading '+list.length+' file'+(list.length===1?'':'s')+'…');
  try{
   const payload=[];for(const file of list)payload.push({fileName:file.name,contentBase64:await fileToBase64(file)});
   setProgress('Uploading…');
   // v0.7 uploads: the answer only means the files are stored and queued. The journeys are reported as added only
   // when the server says the job has finished (Uploads list below, shared with every page of this workspace), so
   // leaving the page and coming back shows the true state. The request id makes a resend return the same job.
   const started=await run(()=>base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'buildJourneys',files:payload,rarePercent,requestId:newRequestId()}));
   const data=started?.data??started;if(!data?.job)return;
   toast({title:data.same_content?'These conversations are already being turned into journeys. Progress shows under Uploads.':'Uploaded, processing. The journeys are added to your draft when the server has finished; progress shows under Uploads. You can leave this page.'});
   setJobsKey(k=>k+1);
  }finally{setProgress('');}
 };
 // Engage writes example conversations from this business's approved knowledge, for review like an upload.
 const generate=async()=>{
  setProgress('Writing '+generateCount+' conversations from your approved knowledge. This can take a minute…');
  try{
   const result=await run(()=>base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'generate',count:generateCount,tone}),'Conversations written from your approved knowledge');
   const report=(result?.data??result)?.generated;if(report?.failed)toast({title:report.written+' of '+report.requested+' conversations written. Try again for the rest.'});
  }finally{setProgress('');}
 };
 const adoptable=job=>(job.proposal?.items||[]).filter(item=>['add_route','extend_node'].includes(item.kind)&&!job.merged_items.includes(item.id)).map(item=>job.id+item.id);
 const selectRoutes=(job,value)=>setChosen(previous=>({...previous,...Object.fromEntries((job.proposal?.items||[]).filter(item=>['add_route','extend_node'].includes(item.kind)&&!job.merged_items.includes(item.id)).map(item=>[job.id+item.id,value]))}));

 // docked: worker A's SuggestionsDrawer docks beside the list instead of overlaying it. Passed by spread so this builds
 // against the drawer before and after that change.
 const dockProps={docked:page};
 const drawer=<SuggestionsDrawer kind="flow" open={suggest} call={call} listAction="flow_proposals" draftRevision={view.revision} onClose={()=>setSuggest(false)}
   onDrafted={out=>{void load().then(data=>{
   // Approve into draft saved it on the server; on the page the new conversation then opens in the editor.
   const route=routeForAdded(data?.graph,(out?.results||[]).find(item=>item.outcome==='drafted')?.added?.nodes);
   if(page&&route){setSelected(route.entry);setOpened(route.entry);setMode('map');setScreen('editor');}
  });}} {...dockProps} onPreview={(graph,id,out)=>{setDraft(graph);setFromProposals(list=>[...new Set([...list,id])]);setSuggest(false);
   if(page){const entry=String(out?.entry||'');setSelected(entry);setOpened(entry);setMode('map');setScreen('editor');}
   toast({title:'Suggested flow opened in the editor as a draft. Press Save draft to keep it.'});}}/>;
 const routeName=(draft?.routes||[]).find(route=>route.entry===(page?opened:selected))?.label||'';
 const closePanel=()=>{setScreen('list');setAddError('');setGapPrefill(null);};
 const editor=<section aria-label={page?'Conversation Web editor':'Conversation Web'} className={page?'ep-cw-card ep-cw-editor space-y-6':'space-y-6 border-t border-border pt-6'}>
  {!page&&drawer}
  {page&&<div className="ep-cw-head"><h2>{routeName?'Editing: '+routeName:'Editing your draft'}</h2><button type="button" className="ep-btn" onClick={closePanel}><X aria-hidden="true"/>Close editor</button></div>}
  {fromProposals.length>0&&<p role="status" className="rounded-md border border-amber-500 p-3 text-sm">Showing {fromProposals.length} suggested flow{fromProposals.length===1?'':'s'} in the editor. Nothing is saved until you press Save draft.</p>}
  <div className="flex flex-wrap items-start justify-between gap-4">
   <div>{/* On its own page the page title already says Conversation Web (one heading per title). */}{!page&&<h2 className="text-xl font-semibold">Conversation Web</h2>}<p className="mt-1 text-sm text-muted-foreground">Routes the assistant can follow. Draft revision {view.revision}{live?' · live version '+live.version:''}. Changes only reach visitors after you publish.</p></div>
   <div className="flex flex-wrap gap-2">
    {/* On the page Suggested flows is already the first button of the header actions row. */}{!page&&<Button type="button" className={AMBER_BUTTON} disabled={busy} onClick={()=>setSuggest(true)}><Lightbulb className="mr-1.5 h-4 w-4"/>Suggested flows</Button>}
    <Button type="button" variant="outline" disabled={busy} onClick={async()=>{const out=await run(()=>call('save',{graph:draft,expectedRevision:view.revision,fromProposalIds:fromProposals}),'Draft saved');if(out?.saved)setFromProposals([]);}}><Save className="mr-1.5 h-4 w-4"/>Save draft</Button>
    {view.separation&&<Button type="button" variant="outline" disabled={busy} onClick={()=>run(()=>call('approve',{expectedRevision:view.revision}),'Draft approved')}><CheckCircle2 className="mr-1.5 h-4 w-4"/>Approve</Button>}
    <Button type="button" disabled={busy||view.blockers.length>0} onClick={()=>run(()=>call('publish',{expectedRevision:view.revision}),'Conversation Web published')}><Rocket className="mr-1.5 h-4 w-4"/>Publish</Button>
   </div>
  </div>
  {error&&<p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
  {view.blockers.length>0&&<div role="status" className="rounded-md border border-amber-500 p-3 text-sm"><p className="font-medium">Before you can publish</p><ul className="mt-1 list-disc pl-5">{view.blockers.map(item=><li key={item}>{item}</li>)}</ul></div>}
  <div role="tablist" className="flex gap-2 text-sm">{['map','list','imports','simulate','history'].map(id=><button key={id} role="tab" aria-selected={mode===id} type="button" className={'rounded px-2 py-1 '+(mode===id?'bg-primary text-primary-foreground':'border')} onClick={()=>setMode(id)}>{({map:'Flow',list:'All steps',imports:'Transcripts',simulate:'Test',history:'History'})[id]}</button>)}</div>
  {mode==='map'&&<ConversationFlowDesigner graph={draft} selected={selected} onSelect={setSelected} onChange={setDraft} highlight={testedPath(simulation)} disabled={busy} replies={view.replies}/>}
  {(mode==='map'||mode==='list')&&<div className={mode==='map'?'grid gap-4':'grid gap-4 md:grid-cols-2'}>
   {mode==='list'&&<div aria-label="Routes" className="space-y-3 text-sm">
    {(draft.nodes||[]).map(item=><button type="button" key={item.id} onClick={()=>setSelected(item.id)} className="block w-full rounded border p-2 text-left"><span className="font-medium">{item.id}</span>: {item.purpose}<span className="block text-xs text-muted-foreground">{(item.phrases||[]).length} example phrases · {(item.variants||[]).length} approved responses · asks {(item.follow_up_concepts||[]).join(', ')||'nothing'}</span></button>)}
    <p className="text-xs text-muted-foreground">Compared with live: {describeChange(liveGraph,draft).join('; ')}</p>
   </div>}
   {node?<fieldset disabled={busy} aria-label={'Step '+node.id} className="space-y-3 text-sm">
    <StepTypeChanger graph={draft} node={node} replies={view.replies} disabled={busy} onChange={setDraft}/>
    <label className="block">Step name (what is happening at this step)<textarea className="mt-1 w-full rounded border p-2" value={node.purpose||''} onChange={e=>update({purpose:e.target.value})}/></label>
    <label className="block">What visitors say (one per line)<LinesTextarea className="mt-1 w-full rounded border p-2" rows={4} list={node.phrases} onList={phrases=>update({phrases})}/></label>
    <ConceptPicker label="The assistant asks for" help="Details this step may ask the visitor for, one at a time and only if not already known." graph={draft} value={node.follow_up_concepts} onChange={value=>update({follow_up_concepts:value})} disabled={busy}/>
    {/* P2-06: a step whose details are already known is passed through instead of being asked as a script. */}
    <ConceptPicker label="Skip this step once we know" help="If the visitor has already given these, the conversation moves straight past this step." graph={draft} value={(node.exit||[]).filter(c=>c.op==='exists').map(c=>c.fact)} onChange={facts=>update({exit:facts.length?facts.map(fact=>({fact,op:'exists'})):undefined})} disabled={busy}/>
    <label className="block">If the visitor wants to book at this step<select aria-label="Booking at this step" className="mt-1 w-full rounded border bg-background p-2" value={node.outcome||''} onChange={e=>update({outcome:e.target.value||undefined})}>{Object.entries(OUTCOME_LABELS).map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>
     <span className="mt-1 block text-xs text-muted-foreground">Set your booking link and calendar in Enquiry setup, How visitors book.</span></label>
    <StepReplies graph={draft} node={node} replies={view.replies} disabled={busy} onChange={setDraft}/>
    <div><p className="font-medium">What the assistant says (approved responses)</p><p className="text-xs text-muted-foreground">Each response must quote your approved knowledge exactly. Any price or figure must appear in the quote.</p>
     {(node.variants||[]).map((variant,index)=><div key={index} className="mt-2 rounded border p-2">
      <textarea aria-label="Response wording" className="w-full rounded border p-2" value={variant.text} onChange={e=>update({variants:node.variants.map((v,i)=>i===index?{...v,text:e.target.value}:v)})}/>
      <select aria-label="Evidence source" className="mt-1 w-full rounded border p-1" value={variant.evidence?.[0]?.source_id||''} onChange={e=>update({variants:node.variants.map((v,i)=>i===index?{...v,evidence:[{source_id:e.target.value,quote:v.evidence?.[0]?.quote||''}]}:v)})}><option value="">Choose approved knowledge</option>{view.sources.map(source=><option key={source.id} value={source.id}>{source.title}</option>)}</select>
      <textarea aria-label="Exact quote" className="mt-1 w-full rounded border p-2" placeholder="Paste the exact sentence from that knowledge" value={variant.evidence?.[0]?.quote||''} onChange={e=>update({variants:node.variants.map((v,i)=>i===index?{...v,evidence:[{source_id:v.evidence?.[0]?.source_id||'',quote:e.target.value}]}:v)})}/>
     </div>)}
     <Button type="button" variant="outline" className="mt-2" onClick={()=>update({variants:[...(node.variants||[]),{id:'v'+((node.variants||[]).length+1),text:'',evidence:[]}]})}>Add response</Button>
    </div>
    {node.journey&&<p className="text-xs text-muted-foreground">Built from uploaded conversations: seen in {node.journey.conversations} of {node.journey.of} “{node.journey.type}” conversation{node.journey.of===1?'':'s'}{node.journey.variations?', with '+node.journey.variations+' rare variation'+(node.journey.variations===1?'':'s')+' kept as examples':''}.{(node.follow_up_concepts||[]).length?' The business then asked for: '+node.follow_up_concepts.map(conceptLabel).join(', ')+'.':''}</p>}
    {(node.needs_facts||[]).length>0&&<div role="note" className="rounded border border-amber-500 p-2"><p className="font-medium">Needs a fact</p><p className="text-xs text-muted-foreground">In the uploaded conversations the reply at this step relied on something your approved knowledge does not contain. Nothing from the conversations is used as a fact: add it under Knowledge, or leave it and the assistant will say it will check.</p><ul className="list-disc pl-5 text-xs">{node.needs_facts.map(item=><li key={item}>{item}</li>)}</ul></div>}
    {(node.examples||[]).length>0&&<div><p className="font-medium">Example wording from transcripts</p><p className="text-xs text-muted-foreground">Examples show tone only. They are never sent to visitors.</p><ul className="list-disc pl-5">{node.examples.map((example,i)=><li key={i}>{example.text}</li>)}</ul></div>}
   </fieldset>:<p className="text-sm text-muted-foreground">Choose a step to review or edit it.</p>}
  </div>}
  {mode==='imports'&&<div className="space-y-4 text-sm">
   <span className="sr-only" aria-live="polite" data-range-announcer="">{range.announcement}</span>
   <section className="space-y-2 rounded border p-3" aria-label="Build journeys from conversations"><p className="font-medium">Build step-by-step journeys from your conversations</p>
    <p className="text-xs text-muted-foreground">Each type of conversation becomes one journey: every kind of thing visitors say is a step, arrows follow the order the conversations happen, and real branches keep their condition. Conversations of the same type are merged. Everything is added to your draft as Not published.</p>
    <div className="flex flex-wrap items-center gap-3"><label className={'inline-flex cursor-pointer items-center gap-2 rounded border px-3 py-2 '+(busy||progress?'pointer-events-none opacity-50':'')}><Upload className="h-4 w-4"/>Upload conversations (.txt, .srt, .vtt, .docx, .xlsx, .xls or .csv; choose several at once)<input type="file" multiple className="sr-only" accept=".txt,.srt,.vtt,.docx,.xlsx,.xls,.csv" disabled={busy||!!progress} onChange={e=>{void uploadMany(e.target.files);e.target.value='';}}/></label>
     <label className="flex items-center gap-1 text-xs">Keep variations seen in fewer than<input aria-label="Rare variation percentage" type="number" min={1} max={50} className="w-14 rounded border bg-background px-1 py-0.5" value={rarePercent} onChange={e=>setRarePercent(Math.min(50,Math.max(1,Number(e.target.value)||10)))}/>% of a type's conversations as examples, not branches</label></div>
    {progress&&<p role="status" className="text-xs text-muted-foreground">{progress}</p>}
    <UploadJobs workspace={workspace} types={['journey_import']} title="Conversations being turned into journeys" refreshKey={jobsKey} onFinished={()=>{void load();}}/></section>
   <section className="rounded border p-3" aria-label="Create from approved knowledge"><p className="font-medium">Create from your approved knowledge</p>
    <p className="mt-1 text-xs text-muted-foreground">Engage writes realistic example conversations using only your approved products, services, brochures and FAQs, then proposes routes for you to adopt or leave out. Anything your knowledge does not cover is listed as a fact needed, never invented. Nothing is published until you choose to.</p>
    <div className="mt-2 flex flex-wrap items-end gap-2"><label className="grid gap-1 text-xs">Conversations<select aria-label="Number of conversations" className="rounded border bg-background px-2 py-1.5 text-sm" value={generateCount} disabled={busy} onChange={e=>setGenerateCount(Number(e.target.value))}>{[10,20,30].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
     <label className="grid min-w-[220px] flex-1 gap-1 text-xs">Tone (optional)<input aria-label="Tone" maxLength={300} className="rounded border bg-background px-2 py-1.5 text-sm" placeholder="For example: warm, reassuring, exceptional personal service" value={tone} disabled={busy} onChange={e=>setTone(e.target.value)}/></label>
     <Button type="button" size="sm" disabled={busy} onClick={generate}>Create conversations</Button></div></section>
   <p className="text-xs text-muted-foreground">Upload scripts written elsewhere too: choose several files, one file with many conversations separated by --- or a heading such as "Conversation 12", or a spreadsheet with ID, Character and Dialogue columns (and optionally an instant replies sheet with example and response columns). Use "Customer:" and "Consultant:" (or "Staff:") at the start of each line. To say which conversations are the same type, use a Scenario group (or Type) column in a spreadsheet, or a line such as "Type: Booking enquiry" in a text or Word file; without one, conversations are grouped by what the visitor first asks. Personal details are removed before anything is saved, and the original file is not kept. Transcripts never become approved knowledge and nothing is published automatically.</p>
   {view.imports.map(job=><div key={job.id} className="rounded border p-3">
    <p className="font-medium">{job.file_name} · {job.status}{job.conversations>1?' · '+job.conversations+' conversations':''}{job.generated&&<span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs">Written from your approved knowledge</span>}</p>
    {(job.proposal?.items||[]).some(item=>['add_route','extend_node'].includes(item.kind)&&!job.merged_items.includes(item.id))&&<p className="mt-1 text-xs">Tick the changes to adopt; anything left unticked is declined. After adding them, change any wording in Map or List before publishing. <button type="button" className="underline" onClick={()=>selectRoutes(job,true)}>Select all</button> · <button type="button" className="underline" onClick={()=>selectRoutes(job,false)}>Clear</button></p>}
    <p className="text-xs text-muted-foreground">Removed: {Object.entries(job.redaction?.counts||{}).map(([kind,count])=>count+' '+kind).join(', ')||'nothing'} · Flags: {(job.flags||[]).map(f=>f.kind.replaceAll('_',' ')).join(', ')||'none'}</p>
    <ul className="mt-2 space-y-1">{(job.proposal?.items||[]).map(item=><li key={item.id} className="flex items-start gap-2">
     {['add_route','extend_node'].includes(item.kind)&&<input type="checkbox" aria-label={'Include '+item.label} disabled={job.merged_items.includes(item.id)} checked={!!chosen[job.id+item.id]||job.merged_items.includes(item.id)} {...range.input(job.id+item.id,adoptable(job))}/>}
     <span>{item.kind==='add_journey'?'Journey “'+item.label+'”: '+item.steps+' step'+(item.steps===1?'':'s')+', '+(item.branches||0)+' branch'+(item.branches===1?'':'es')+', from '+item.conversations+' conversation'+(item.conversations===1?'':'s')+(item.merged_into_existing?' (merged into the journey already in your draft)':' (added to your draft as Not published)')+(item.needs_facts?'. '+item.needs_facts+' step'+(item.needs_facts===1?' needs':'s need')+' a fact from approved knowledge.':'.'):item.kind==='conflict'?(item.reason==='claim_needs_confirmation'?'Check this promise with the business before relying on it ("'+item.claim+'"): '+(item.text||''):'Conflict: the transcript states '+(item.figures||[]).join(', ')+', which your approved knowledge does not contain.'):item.kind==='evidence_gap'?(item.reason==='fact_needed'?'Fact needed from the business: '+item.text+'. Add the real answer under Knowledge.':'Unanswered question: '+item.text):(item.kind==='extend_node'?'Extend ':'Add ')+item.label+' with '+item.phrases.length+' example phrases'}
      {item.kind==='conflict'&&!job.resolved_items.includes(item.id)&&<Button type="button" variant="outline" className="ml-2 h-7" disabled={busy} onClick={()=>run(()=>call('resolveConflict',{importId:job.id,itemId:item.id}),'Conflict marked resolved')}>Mark resolved</Button>}</span>
    </li>)}</ul>
    <Button type="button" className="mt-2" disabled={busy} onClick={()=>run(()=>base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'merge',importId:job.id,expectedRevision:view.revision,itemIds:(job.proposal?.items||[]).filter(item=>chosen[job.id+item.id]).map(item=>item.id)}),'Changes added to the draft')}>Add selected to draft</Button>
    <Button type="button" variant="outline" className="ml-2 mt-2" disabled={busy} onClick={()=>{if(window.confirm('Delete this imported transcript? The draft is not changed.'))run(()=>base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'delete',importId:job.id}),'Transcript deleted');}}>Delete transcript</Button>
   </div>)}
  </div>}
  {mode==='simulate'&&<div className="space-y-3 text-sm">
   <label className="block">Visitor messages to test (one per line)<textarea className="mt-1 w-full rounded border p-2" rows={4} value={script} onChange={e=>setScript(e.target.value)}/></label>
   <Button type="button" variant="outline" disabled={busy||!script.trim()} onClick={async()=>setSimulation(await run(()=>call('simulate',{messages:linesToList(script)})))}><PlayCircle className="mr-1.5 h-4 w-4"/>Run test</Button>
   <p className="text-xs text-muted-foreground">Tests never book, email or create leads. Actions are shown as simulated.</p>
   {simulation?.steps?.length>0&&<Button type="button" size="sm" variant="outline" onClick={()=>setMode('map')}>Show this path on the flow</Button>}
   {simulation?.steps?.map((step,i)=><div key={i} className="rounded border p-2"><p><span className="font-medium">Visitor:</span> {step.message}</p><p className="text-muted-foreground">Route {step.route||'none'} · step {step.node||'none'} · {step.response_status.replaceAll('_',' ')}</p>{step.response&&<p><span className="font-medium">Response:</span> {step.response.text}</p>}{step.tools.map(tool=><p key={tool.tool} className="text-xs">Simulated action: {tool.tool.replaceAll('_',' ')} (nothing sent)</p>)}</div>)}
  </div>}
  {mode==='history'&&<ul className="space-y-2 text-sm">{view.history.map(item=><li key={item.version} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
   <span>Version {item.version} · {item.status==='published'?'live':'earlier'} · {item.hasWeb?'Conversation Web '+(item.publication?.digest||'').slice(0,8):'no Conversation Web'}{item.publication?.approved_by?' · approved by '+item.publication.approved_by:''}</span>
   {item.hasWeb&&item.status!=='published'&&<Button type="button" variant="outline" className="h-7" disabled={busy} onClick={()=>run(()=>call('rollback',{version:item.version}),'Earlier Conversation Web restored')}><RotateCcw className="mr-1 h-3 w-3"/>Restore</Button>}
   {item.hasWeb&&item.status==='published'&&<Button type="button" variant="outline" className="h-7" disabled={busy} onClick={()=>run(()=>call('withdraw'),'Conversation Web withdrawn')}>Withdraw</Button>}
  </li>)}</ul>}
 </section>;
 if(!page)return editor;
 const empty={routes:[],nodes:[],edges:[]};
 const dirty=JSON.stringify(draft)!==JSON.stringify(view.graph||empty);
 const openEditor=(entry,nextMode)=>{setSelected(entry||'');setOpened(entry||'');setMode(nextMode);setAddError('');setScreen('editor');};
 // Add a conversation: a real draft route through the editor's own addRoute, saved at the revision seen. If someone
 // else saved in the meantime (409), the latest draft is read and the route added to that once, so nothing of theirs
 // is lost. If the editor holds unsaved changes the route is added there instead, so saving never happens behind the
 // business's back. Resolves true once saved (or added to the open editor).
 const createConversation=async(label,phrase,response='')=>{
  // response: a suggestion's preferred response, added as the step's first response for the business to check and back with a quote.
  const build=graph=>{const {graph:next,id}=addRoute(graph||empty,label);const patch={...(phrase?{phrases:[phrase]}:{}),...(response?{variants:[{id:'v1',text:response,evidence:[]}]}:{})};return {graph:Object.keys(patch).length?withNode(next,id,patch):next,id};};
  setAddError('');
  if(dirty){const {graph:next,id}=build(draft);setDraft(next);openEditor(id,'map');toast({title:'Conversation added in the editor. Press Save draft to keep it.'});return true;}
  setBusy(true);setError('');
  try{
   let current=view;
   for(let attempt=0;;attempt++){
    const {graph:next,id}=build(current.graph);
    try{await call('save',{graph:next,expectedRevision:current.revision});}
    catch(err){
     if(err?.response?.status===409&&attempt===0){const latest=await call('get');setView(latest);setDraft(latest.graph||empty);current=latest;continue;}
     throw err;
    }
    toast({title:'Conversation added to your draft'});
    await load();openEditor(id,'map');return true;
   }
  }catch(err){const data=err?.response?.data;setAddError([data?.error,...(data?.errors||[])].filter(Boolean).join(' ')||'The conversation could not be saved. Please try again.');return false;}
  finally{setBusy(false);}
 };
 const rows=routeRows(draft,liveGraph);
 const setup=<section aria-label="Upload example conversations" className="ep-cw-card space-y-4">
  <div className="ep-cw-head"><h2>Upload example conversations</h2><button type="button" className="ep-btn" onClick={()=>{closePanel();void load();}}><X aria-hidden="true"/>Close</button></div>
  <UploadAndGoPanel workspace={workspace}/>
 </section>;
 const panel=screen==='add'?<AddConversationForm key={gapPrefill?'gap':'add'} initial={gapPrefill} rows={rows} busy={busy} error={addError} onCreate={async(label,phrase,response)=>{const ok=await createConversation(label,phrase,response);if(ok)setGapPrefill(null);return ok;}} onCancel={closePanel}/>:screen==='editor'?editor:screen==='setup'?setup:null;
 const list=<ConversationWebList workspace={workspace} rows={rows} revision={view.revision} liveVersion={live?.version} busy={busy} dirty={dirty&&screen!=='editor'}
  suggestOpen={suggest} onSuggest={()=>setSuggest(open=>!open)} onAdd={()=>{setAddError('');setScreen('add');}} knowledgeHref={knowledgeHref()}
  panel={panel&&<div ref={panelRef} className="ep-cw-panel">{panel}</div>} openEntry={screen==='editor'?opened:''}
  onOpen={row=>openEditor(row.entry,'map')} onSimulate={row=>{setScript(row.phrase);setSimulation(null);openEditor(row.entry,'simulate');}} onSteps={row=>openEditor(row.entry,'list')}
  onTranscripts={()=>openEditor(opened,'imports')} onHistory={()=>openEditor(opened,'history')} onUpload={()=>setScreen('setup')} onTest={()=>openEditor(opened,'simulate')}/>;
 return <div className={'ep-screen'+(suggest?' ep-has-panel':'')}>
  <div className="min-w-0">
   {error&&screen!=='editor'&&<p role="alert" className="ep-error">{error}</p>}
   {list}
  </div>
  {drawer}
 </div>;
}

// The Knowledge page of the same workspace, from the portal or from a staff member's view of the customer.
export function knowledgeHref(){
 try{const url=new URL(globalThis.location.href);url.searchParams.set('section','knowledge');return url.pathname+url.search;}catch{return '?section=knowledge';}
}

// v0.7 Visio view: the instant replies linked to a step (shown as a note beside it on the flowchart). Linking uses the
// step's existing linked_reply_ids or aliases, so validation and the publish checks are unchanged; a linked reply that
// is no longer active is explained here in plain English, as it stops the flow being published.
export function StepReplies({graph,node,replies,disabled,onChange}){
 if(!Array.isArray(replies))return null;
 const links=replyLinks(graph,replies),linked=links.byNode.get(node.id)||[];
 const entry=(graph.routes||[]).some(route=>route.entry===node.id);
 // A reply leads into one step only, so those already linked elsewhere are not offered again.
 const elsewhere=new Set([...links.byNode.values()].flat().map(item=>item.reply).filter(Boolean));
 const available=replies.filter(reply=>activeReply(reply)&&!elsewhere.has(reply));
 return <div role="group" aria-label="Instant replies at this step" className="space-y-2">
  <p className="font-medium">Instant replies at this step</p>
  <p className="text-xs text-muted-foreground">{entry?'When a visitor asks one of these, the assistant answers instantly and the conversation carries on from this step.':'Only a conversation’s first step leads on from an instant reply. At this step a linked reply is answered on its own, then the visitor returns to the step they were on.'}</p>
  {!linked.length&&<p className="text-xs text-muted-foreground">No instant replies linked.</p>}
  <ul className="space-y-1">{linked.map(item=><li key={item.key} className="flex items-start justify-between gap-2 rounded border p-2">
   <span><span className="font-medium">Visitor asks: {item.question||'a linked instant reply'}</span>
    {item.active?<span className="block text-xs text-muted-foreground">Instant reply: {item.answer}</span>:<span role="note" className="block text-xs text-amber-700">This instant reply is no longer active, so the flow cannot be published. Accept it again on the Instant replies page, or unlink it here.</span>}</span>
   <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>onChange(unlinkReply(graph,node.id,item))}>Unlink</Button></li>)}</ul>
  {available.length>0&&<label className="block text-xs">Link an instant reply<select aria-label="Link an instant reply" className="mt-1 w-full rounded border bg-background p-2 text-sm" value="" disabled={disabled}
   onChange={e=>{const reply=available[Number(e.target.value)];if(reply)onChange(linkReply(graph,node.id,reply));}}>
   <option value="">Choose a question…</option>{available.map((reply,i)=><option key={reply.proposal_id||reply.question} value={i}>{reply.question}</option>)}</select></label>}
 </div>;
}
