import {useEffect,useRef,useState} from 'react';
import {Loader2,Save,PlayCircle,CheckCircle2,Rocket,RotateCcw,Lightbulb,X,ChevronDown,ChevronRight} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {useToast} from '@/components/ui/use-toast';
import {describeChange,linesToList,listToLines,withNode} from '@/lib/conversationWebView';
import {OUTCOME_LABELS,testedPath,addRoute,conceptLabel,replyLinks,linkReply,unlinkReply,activeReply} from '@/lib/conversationFlow';
import {routeRows,hasNoConversations,routeForAdded} from '@/lib/conversationWebList';
import {readFlow,writeFlow,addFlow} from '@/lib/simpleFlow';
import ConversationFlowDesigner,{StepTypeChanger} from './ConversationFlowDesigner';
import ConceptPicker from './ConceptPicker';
import SimpleFlowEditor,{FlowWizard} from './SimpleFlowEditor';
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
import {useRangeSelection} from '@/hooks/useRangeSelection';
import {AMBER_BUTTON} from '@/components/InstantRepliesPanel';
import ClosingMessageField from './ClosingMessageField';

// CH10: customer editor for the Conversation Web. Review transcript proposals, edit steps, compare with the live
// version, simulate without side effects, approve, publish and restore. Shown only when the workspace has the
// conversation_web_v1 capability.
// page: the Conversation Web menu page, one place (first-look review 08/12/2026). The list of conversations
// (ConversationWebList) stays on screen; the add form, this editor and the upload steps open inside it, under the info
// banner, with a Close button instead of a separate screen. Suggested flows come first: the first button, and the panel
// opens by itself when the workspace has no conversations yet. Choosing a suggestion opens it in the editor as a draft
// to save. Without page (Enquiry setup) the editor shows as before.
// Build 6.1 (Paul's feedback 16/12/2026, "too complex, too many steps, features that duplicate each other"): on the
// page, opening a conversation shows the simple editor first (SimpleFlowEditor: trigger, preferred response, optional
// follow-on steps). The flowchart, branches and conditions, transcripts, tests and history sit behind one More options
// button. Build with AI (FlowWizard) drafts a flow from a short description for the business to check, edit and save.
// The saved shape is the same Conversation Web graph (src/lib/simpleFlow.js), so existing and imported flows load and
// run unchanged.
// 2026.12.16 gaps: Create on a suggestion from another page opens this page with its wording in the address
// (SuggestionsDrawer gapCreateHref). Read once, then removed from the address so a reload does not open it again.
// 2026.12.16v0.7.1: a step made from an uploaded instant-reply row (id reply-...) with no response of its own uses the
// row's suggested response once published, while approved knowledge supports it (the same rule as
// src/lib/conversationFlow.js importedResponse and server/shared/web-answer.ts preferredResponse).
const importedResponse=node=>(node?.variants||[]).length||!String(node?.id||'').startsWith('reply-')?''
 :(node?.examples||[]).map(example=>String(example?.text||'').trim()).find(Boolean)||'';

function takeGapPrefill(fix){
 try{
  const url=new URL(globalThis.location.href);
  if(url.searchParams.get('gap_fix')!==fix)return null;
  const out={name:url.searchParams.get('gap_name')||'',trigger:url.searchParams.get('gap_q')||'',response:url.searchParams.get('gap_a')||'',id:url.searchParams.get('gap_id')||''};
  for(const key of ['gap_fix','gap_name','gap_q','gap_a','gap_id'])url.searchParams.delete(key);
  globalThis.history?.replaceState?.(globalThis.history.state,'',url.pathname+url.search+url.hash);
  return out;
 }catch{return null;}
}
export default function ConversationWebPanel({workspace,page=false}){
 const {toast}=useToast();
 const [view,setView]=useState(null),[draft,setDraft]=useState(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [suggest,setSuggest]=useState(false),[fromProposals,setFromProposals]=useState([]);
 const [chosen,setChosen]=useState({}),[script,setScript]=useState(''),[simulation,setSimulation]=useState(null),[mode,setMode]=useState('map');
 // screen: what is open inside the page ('list' nothing, 'add', 'wizard', 'editor' or 'setup'); opened: the route being
 // edited; advanced: More options is open under the simple editor.
 const [screen,setScreen]=useState('list'),[advanced,setAdvanced]=useState(false);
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
 const selectRoutes=(job,value)=>setChosen(previous=>({...previous,...Object.fromEntries((job.proposal?.items||[]).filter(item=>['add_route','extend_node'].includes(item.kind)&&!job.merged_items.includes(item.id)).map(item=>[job.id+item.id,value]))}));
 const adoptable=job=>(job.proposal?.items||[]).filter(item=>['add_route','extend_node'].includes(item.kind)&&!job.merged_items.includes(item.id)).map(item=>job.id+item.id);

 // docked: worker A's SuggestionsDrawer docks beside the list instead of overlaying it. Passed by spread so this builds
 // against the drawer before and after that change.
 const dockProps={docked:page};
 const drawer=<SuggestionsDrawer kind="flow" open={suggest} call={call} listAction="flow_proposals" draftRevision={view.revision} onClose={()=>setSuggest(false)}
   onDrafted={out=>{void load().then(data=>{
   // Approve into draft saved it on the server; on the page the new conversation then opens in the editor.
   const route=routeForAdded(data?.graph,(out?.results||[]).find(item=>item.outcome==='drafted')?.added?.nodes);
   if(page&&route){setSelected(route.entry);setOpened(route.entry);setMode('map');setAdvanced(false);setScreen('editor');}
  });}} {...dockProps} onPreview={(graph,id,out)=>{setDraft(graph);setFromProposals(list=>[...new Set([...list,id])]);setSuggest(false);
   if(page){const entry=String(out?.entry||'');setSelected(entry);setOpened(entry);setMode('map');setAdvanced(false);setScreen('editor');}
   toast({title:'Suggested flow opened in the editor as a draft. Press Save draft to keep it.'});}}/>;
 const routeName=(draft?.routes||[]).find(route=>route.entry===(page?opened:selected))?.label||'';
 const closePanel=()=>{setScreen('list');setAddError('');setGapPrefill(null);};
 // The simple view of the open conversation (page only). Every edit is written straight back into the draft graph.
 const flow=page&&opened?readFlow(draft,opened):null;
 const showAdvanced=!page||!flow||advanced;
 const tabs={map:'Flowchart',imports:'Transcripts',simulate:'Test',history:'History'};
 // 2026.12.16v0.84 (Paul: publish from the same screen): Save draft and Publish sit under the flow as well as at the top.
 // Publish with unsaved changes saves them first, then publishes that saved draft through the same publish action and
 // checks. If publishing is refused (for example a second person must approve), the changes stay saved as a draft and
 // the reason is shown.
 // Declared before the editor below, which reads it (2026.12.16v0.84).
 const empty={routes:[],nodes:[],edges:[]};
 const dirty=JSON.stringify(draft)!==JSON.stringify(view.graph||empty);
 const saveDraft=async()=>{const out=await run(()=>call('save',{graph:draft,expectedRevision:view.revision,fromProposalIds:fromProposals}),'Draft saved');if(out?.saved)setFromProposals([]);return out;};
 const publishNow=()=>run(async()=>{
  let revision=view.revision,saved=false;
  if(dirty){const out=await call('save',{graph:draft,expectedRevision:view.revision,fromProposalIds:fromProposals});revision=out.revision;saved=true;setFromProposals([]);}
  try{return await call('publish',{expectedRevision:revision});}
  catch(err){
   if(saved){await load();if(err?.response?.data)err.response.data={...err.response.data,error:'Your changes are saved as a draft but not published yet. '+String(err.response.data.error||'')};}
   throw err;
  }
 },'Conversation Web published');
 const liveDiffers=JSON.stringify(view.graph||null)!==JSON.stringify(liveGraph);
 // 2026.12.16v0.86 (release audit): Publish puts the whole draft live, so the other conversations with changes that
 // are not live yet are named before the business presses it.
 const otherChanged=routeRows(draft,liveGraph).filter(row=>row.entry!==opened&&row.status!=='Live').map(row=>row.label);
 const editor=<section aria-label={page?'Conversation Web editor':'Conversation Web'} className={page?'ep-cw-card ep-cw-editor space-y-6':'space-y-6 border-t border-border pt-6'}>
  {!page&&drawer}
  {page&&<div className="ep-cw-head"><h2>{routeName?'Editing: '+routeName:'Editing your draft'}</h2><button type="button" className="ep-btn" onClick={closePanel}><X aria-hidden="true"/>Close editor</button></div>}
  {fromProposals.length>0&&<p role="status" className="rounded-md border border-amber-500 p-3 text-sm">Showing {fromProposals.length} suggested flow{fromProposals.length===1?'':'s'} in the editor. Nothing is saved until you press Save draft.</p>}
  <div className="flex flex-wrap items-start justify-between gap-4">
   <div>{/* On its own page the page title already says Conversation Web (one heading per title), and the list's note gives the revision. */}{!page&&<h2 className="text-xl font-semibold">Conversation Web</h2>}<p className="mt-1 text-sm text-muted-foreground">{page?'':'Routes the assistant can follow. Draft revision '+view.revision+(live?' · live version '+live.version:'')+'. '}Changes only reach visitors after you publish.</p></div>
   <div className="flex flex-wrap gap-2">
    {/* On the page Suggested flows is already the first button of the header actions row. */}{!page&&<Button type="button" className={AMBER_BUTTON} disabled={busy} onClick={()=>setSuggest(true)}><Lightbulb className="mr-1.5 h-4 w-4"/>Suggested flows</Button>}
    <Button type="button" variant="outline" disabled={busy} onClick={saveDraft}><Save className="mr-1.5 h-4 w-4"/>Save draft</Button>
    {view.separation&&<Button type="button" variant="outline" disabled={busy} onClick={()=>run(()=>call('approve',{expectedRevision:view.revision}),'Draft approved')}><CheckCircle2 className="mr-1.5 h-4 w-4"/>Approve</Button>}
    <Button type="button" disabled={busy||(!dirty&&view.blockers.length>0)} onClick={publishNow}><Rocket className="mr-1.5 h-4 w-4"/>{dirty?'Save and publish':'Publish'}</Button>
   </div>
  </div>
  {error&&<p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
  {(view.notes||[]).length>0&&<div role="note" aria-label="Worth a check" className="rounded-md border p-3 text-sm"><p className="font-medium">Worth a check</p><ul className="mt-1 list-disc pl-5">{view.notes.map(item=><li key={item}>{item}</li>)}</ul></div>}
  {view.blockers.length>0&&<div role="status" className="rounded-md border border-amber-500 p-3 text-sm"><p className="font-medium">Before you can publish</p><ul className="mt-1 list-disc pl-5">{view.blockers.map(item=><li key={item}>{item}</li>)}</ul></div>}
  {flow&&<SimpleFlowEditor flow={flow} saved={view.graph?readFlow(view.graph,opened):null} sources={view.sources} disabled={busy} onChange={next=>setDraft(writeFlow(draft,next))} onAdvanced={()=>{setMode('map');setAdvanced(true);}}/>}
  {flow&&<div role="group" aria-label="Save and publish this flow" className="ep-cw-actions flex flex-wrap items-center gap-2 rounded-md border p-3">
   <Button type="button" variant="outline" disabled={busy||!dirty} onClick={saveDraft}><Save className="mr-1.5 h-4 w-4"/>Save draft</Button>
   <Button type="button" disabled={busy||(!dirty&&view.blockers.length>0)} onClick={publishNow}><Rocket className="mr-1.5 h-4 w-4"/>{dirty?'Save and publish':'Publish'}</Button>
   <span role="status" className="text-sm text-muted-foreground">{dirty?'You have changes that are not saved yet.':liveDiffers?'Saved. Visitors see it once you publish.':'Saved and live.'}</span>
   {otherChanged.length>0&&<p role="note" aria-label="Also published" className="w-full text-sm">Publishing also puts live your changes to {otherChanged.length===1?'this conversation':'these conversations'}: {otherChanged.join(', ')}.</p>}
  </div>}
  {flow&&<button type="button" className="ep-btn" aria-expanded={advanced} aria-controls="cw-more-options" onClick={()=>setAdvanced(open=>!open)}>{advanced?<ChevronDown aria-hidden="true"/>:<ChevronRight aria-hidden="true"/>}More options</button>}
  {showAdvanced&&<div id="cw-more-options" role="group" aria-label="More options" className="space-y-4">
  {flow&&<p className="text-xs text-muted-foreground">For branches and conditions, details to ask for, instant replies at a step, transcripts, tests and earlier versions.</p>}
  <div role="tablist" className="flex gap-2 text-sm">{Object.keys(tabs).map(id=><button key={id} role="tab" aria-selected={mode===id} type="button" className={'rounded px-2 py-1 '+(mode===id?'bg-primary text-primary-foreground':'border')} onClick={()=>setMode(id)}>{tabs[id]}</button>)}</div>
  {mode==='map'&&<ConversationFlowDesigner graph={draft} selected={selected} onSelect={setSelected} onChange={setDraft} highlight={testedPath(simulation)} disabled={busy} replies={view.replies}/>}
  {mode==='map'&&<div className="grid gap-4">
   {node?<fieldset disabled={busy} aria-label={'Step '+node.id} className="space-y-3 text-sm">
    <StepTypeChanger graph={draft} node={node} replies={view.replies} disabled={busy} onChange={setDraft}/>
    <label className="block">Step name (what is happening at this step)<textarea className="mt-1 w-full rounded border p-2" value={node.purpose||''} onChange={e=>update({purpose:e.target.value})}/></label>
    <label className="block">What visitors say (one per line)<LinesTextarea className="mt-1 w-full rounded border p-2" rows={4} list={node.phrases} onList={phrases=>update({phrases})}/></label>
    <ConceptPicker label="The assistant asks for" help="Details this step may ask the visitor for, one at a time and only if not already known." graph={draft} value={node.follow_up_concepts} onChange={value=>update({follow_up_concepts:value})} disabled={busy}/>
    {/* P2-06: a step whose details are already known is passed through instead of being asked as a script. */}
    <ConceptPicker label="Skip this step once we know" help="If the visitor has already given these, the conversation moves straight past this step." graph={draft} value={(node.exit||[]).filter(c=>c.op==='exists').map(c=>c.fact)} onChange={facts=>update({exit:facts.length?facts.map(fact=>({fact,op:'exists'})):undefined})} disabled={busy}/>
    <label className="block">If the visitor wants to book at this step<select aria-label="Booking at this step" className="mt-1 w-full rounded border bg-background p-2" value={node.outcome||''} onChange={e=>update({outcome:e.target.value||undefined})}>{Object.entries(OUTCOME_LABELS).map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>
     <span className="mt-1 block text-xs text-muted-foreground">Set your booking link and calendar in Enquiry setup, How visitors book.</span></label>
    <ClosingMessageField label={'step '+node.id} outcome={node.outcome} value={node.closing_message} onChange={value=>update({closing_message:value.trim()?value:undefined})}/>
    <StepReplies graph={draft} node={node} replies={view.replies} disabled={busy} onChange={setDraft}/>
    <div><p className="font-medium">What the assistant says</p><p className="text-xs text-muted-foreground">Your own wording is used as you write it, prices included. Linking it to approved knowledge is optional.</p>
     {(node.variants||[]).map((variant,index)=><div key={index} className="mt-2 rounded border p-2">
      <textarea aria-label="Response wording" className="w-full rounded border p-2" value={variant.text} onChange={e=>update({variants:node.variants.map((v,i)=>i===index?{...v,text:e.target.value}:v)})}/>
      <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted-foreground">Link to approved knowledge (optional)</summary>
      <select aria-label="Evidence source" className="mt-1 w-full rounded border p-1" value={variant.evidence?.[0]?.source_id||''} onChange={e=>update({variants:node.variants.map((v,i)=>i===index?{...v,evidence:[{source_id:e.target.value,quote:v.evidence?.[0]?.quote||''}]}:v)})}><option value="">Choose approved knowledge</option>{view.sources.map(source=><option key={source.id} value={source.id}>{source.title}</option>)}</select>
      <textarea aria-label="Exact quote" className="mt-1 w-full rounded border p-2" placeholder="Paste the exact sentence from that knowledge" value={variant.evidence?.[0]?.quote||''} onChange={e=>update({variants:node.variants.map((v,i)=>i===index?{...v,evidence:[{source_id:v.evidence?.[0]?.source_id||'',quote:e.target.value}]}:v)})}/>
      </details>
     </div>)}
     <Button type="button" variant="outline" className="mt-2" onClick={()=>update({variants:[...(node.variants||[]),{id:'v'+((node.variants||[]).length+1),text:'',evidence:[]}]})}>Add response</Button>
    </div>
    {node.journey&&<p className="text-xs text-muted-foreground">Built from uploaded conversations: seen in {node.journey.conversations} of {node.journey.of} “{node.journey.type}” conversation{node.journey.of===1?'':'s'}{node.journey.variations?', with '+node.journey.variations+' rare variation'+(node.journey.variations===1?'':'s')+' kept as examples':''}.{(node.follow_up_concepts||[]).length?' The business then asked for: '+node.follow_up_concepts.map(conceptLabel).join(', ')+'.':''}</p>}
    {(node.needs_facts||[]).length>0&&<div role="note" className="rounded border border-amber-500 p-2"><p className="font-medium">Needs a fact</p><p className="text-xs text-muted-foreground">In the uploaded conversations the reply at this step relied on something your approved knowledge does not contain. Nothing from the conversations is used as a fact: add it under Knowledge, or leave it and the assistant will say it will check.</p><ul className="list-disc pl-5 text-xs">{node.needs_facts.map(item=><li key={item}>{item}</li>)}</ul></div>}
    {importedResponse(node)?<div><p className="font-medium">Preferred response (from your uploaded instant replies)</p><p className="text-xs text-muted-foreground">Once published, the assistant gives this response while your approved knowledge supports it. Add a response above to replace it.</p><p className="mt-1 rounded border p-2">{importedResponse(node)}</p></div>
    :(node.examples||[]).length>0&&<div><p className="font-medium">Example wording from transcripts</p><p className="text-xs text-muted-foreground">Examples show tone only. They are never sent to visitors.</p><ul className="list-disc pl-5">{node.examples.map((example,i)=><li key={i}>{example.text}</li>)}</ul></div>}
   </fieldset>:<p className="text-sm text-muted-foreground">Choose a step on the flowchart to edit its details.</p>}
  </div>}
  {/* Build 6.1: uploading and creating example conversations happen in one place, Upload example conversations on the
      page; this tab keeps the review of what each upload proposes. */}
  {mode==='imports'&&<div className="space-y-4 text-sm">
   <span className="sr-only" aria-live="polite" data-range-announcer="">{range.announcement}</span>
   <p className="text-xs text-muted-foreground">To add example conversations, use Upload example conversations on the Conversation Web page. What each upload proposes is listed here to adopt or leave out. Personal details are removed before anything is saved, transcripts never become approved knowledge, and nothing is published automatically.</p>
   {!view.imports.length&&<p className="text-xs text-muted-foreground">No transcripts to review.</p>}
   {view.imports.map(job=><div key={job.id} className="rounded border p-3">
    <p className="font-medium">{job.file_name} · {job.status}{job.conversations>1?' · '+job.conversations+' conversations':''}{job.generated&&<span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs">Written from your approved knowledge</span>}</p>
    {(job.proposal?.items||[]).some(item=>['add_route','extend_node'].includes(item.kind)&&!job.merged_items.includes(item.id))&&<p className="mt-1 text-xs">Tick the changes to adopt; anything left unticked is declined. After adding them, change any wording in the editor before publishing. <button type="button" className="underline" onClick={()=>selectRoutes(job,true)}>Select all</button> · <button type="button" className="underline" onClick={()=>selectRoutes(job,false)}>Clear</button></p>}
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
   {simulation?.steps?.length>0&&<Button type="button" size="sm" variant="outline" onClick={()=>setMode('map')}>Show this path on the flowchart</Button>}
   {simulation?.steps?.map((step,i)=><div key={i} className="rounded border p-2"><p><span className="font-medium">Visitor:</span> {step.message}</p><p className="text-muted-foreground">Route {step.route||'none'} · step {step.node||'none'} · {step.response_status.replaceAll('_',' ')}</p>{step.response&&<p><span className="font-medium">Response:</span> {step.response.text}</p>}{step.tools.map(tool=><p key={tool.tool} className="text-xs">Simulated action: {tool.tool.replaceAll('_',' ')} (nothing sent)</p>)}</div>)}
  </div>}
  {mode==='history'&&<div className="space-y-2 text-sm">
   <p className="text-xs text-muted-foreground">Compared with live: {describeChange(liveGraph,draft).join('; ')}</p>
   <ul className="space-y-2">{view.history.map(item=><li key={item.version} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
   <span>Version {item.version} · {item.status==='published'?'live':'earlier'} · {item.hasWeb?'Conversation Web '+(item.publication?.digest||'').slice(0,8):'no Conversation Web'}{item.publication?.approved_by?' · approved by '+item.publication.approved_by:''}</span>
   {item.hasWeb&&item.status!=='published'&&<Button type="button" variant="outline" className="h-7" disabled={busy} onClick={()=>run(()=>call('rollback',{version:item.version}),'Earlier Conversation Web restored')}><RotateCcw className="mr-1 h-3 w-3"/>Restore</Button>}
   {item.hasWeb&&item.status==='published'&&<Button type="button" variant="outline" className="h-7" disabled={busy} onClick={()=>run(()=>call('withdraw'),'Conversation Web withdrawn')}>Withdraw</Button>}
  </li>)}</ul></div>}
  </div>}
 </section>;
 if(!page)return editor;
 const openEditor=(entry,nextMode,more=nextMode!=='map')=>{setSelected(entry||'');setOpened(entry||'');setMode(nextMode);setAdvanced(more);setAddError('');setScreen('editor');};
 // Add a new conversation to the draft, saved at the revision seen. build(graph) returns {graph,id} with id the new
 // first step. If someone else saved in the meantime (409), the latest draft is read and the conversation added to that
 // once, so nothing of theirs is lost. If the editor holds unsaved changes the conversation is added there instead, so
 // saving never happens behind the business's back. Resolves true once saved (or added to the open editor); a refusal
 // is thrown with the server's reason.
 const addToDraft=async(build,saved,{publish=false}={})=>{
  if(dirty){const {graph:next,id}=build(draft);setDraft(next);openEditor(id,'map');toast({title:publish?'Added in the editor, which has other unsaved changes. Press Save and publish there.':'Added in the editor. Press Save draft to keep it.'});return true;}
  setBusy(true);setError('');
  try{
   let current=view;
   for(let attempt=0;;attempt++){
    const {graph:next,id}=build(current.graph);
    let out;
    try{out=await call('save',{graph:next,expectedRevision:current.revision});}
    catch(err){
     if(err?.response?.status===409&&attempt===0){const latest=await call('get');setView(latest);setDraft(latest.graph||empty);current=latest;continue;}
     throw err;
    }
    toast({title:saved});
    if(publish){
     try{await call('publish',{expectedRevision:out?.revision});toast({title:'Conversation Web published'});}
     catch(err){const data=err?.response?.data;setError(['Saved to your draft but not published yet.',data?.error,...(data?.blockers||[])].filter(Boolean).join(' '));}
    }
    await load();openEditor(id,'map');return true;
   }
  }finally{setBusy(false);}
 };
 // Add a conversation: a real draft route through the editor's own addRoute.
 // response: a gap suggestion's preferred response (2026.12.16 gaps), added as the first step's first response for the
 // business to check before publishing (2026.12.16v0.84: once saved it is the business's own wording, no quote needed).
 const createConversation=async(label,phrase,response='')=>{
  setAddError('');
  try{return await addToDraft(graph=>{const {graph:next,id}=addRoute(graph||empty,label);const patch={...(phrase?{phrases:[phrase]}:{}),...(response?{variants:[{id:'v1',text:response,evidence:[]}]}:{})};return {graph:Object.keys(patch).length?withNode(next,id,patch):next,id};},'Conversation added to your draft');}
  catch(err){const data=err?.response?.data;setAddError([data?.error,...(data?.errors||[])].filter(Boolean).join(' ')||'The conversation could not be saved. Please try again.');return false;}
 };
 // Build with AI: the server drafts (nothing saved); the business's reviewed flow is saved like any other conversation.
 const draftFlow=answers=>call('draft_flow',answers);
 // 2026.12.16v0.84: Save and publish on the wizard saves the flow, then publishes the draft through the same publish action.
 const saveWizardFlow=(flowToSave,{publish=false}={})=>addToDraft(graph=>{const {graph:next,entry}=addFlow(graph||empty,flowToSave);return {graph:next,id:entry};},publish?'Flow saved.':'Flow saved to your draft. Visitors see it after you publish.',{publish});
 const rows=routeRows(draft,liveGraph);
 const setup=<section aria-label="Upload example conversations" className="ep-cw-card space-y-4">
  <div className="ep-cw-head"><h2>Upload example conversations</h2><button type="button" className="ep-btn" onClick={()=>{closePanel();void load();}}><X aria-hidden="true"/>Close</button></div>
  <UploadAndGoPanel workspace={workspace}/>
 </section>;
 const panel=screen==='add'?<AddConversationForm key={gapPrefill?'gap':'add'} initial={gapPrefill} rows={rows} busy={busy} error={addError} onCreate={async(label,phrase,response)=>{const ok=await createConversation(label,phrase,response);if(ok)setGapPrefill(null);return ok;}} onCancel={closePanel}/>
  :screen==='wizard'?<FlowWizard busy={busy} sources={view.sources} onDraft={draftFlow} onSave={saveWizardFlow} onCancel={closePanel}/>
  :screen==='editor'?editor:screen==='setup'?setup:null;
 const list=<ConversationWebList workspace={workspace} rows={rows} revision={view.revision} liveVersion={live?.version} busy={busy} dirty={dirty&&screen!=='editor'}
  suggestOpen={suggest} onSuggest={()=>setSuggest(open=>!open)} onAdd={()=>{setAddError('');setScreen('add');}} onBuild={()=>setScreen('wizard')} knowledgeHref={knowledgeHref()}
  panel={panel&&<div ref={panelRef} className="ep-cw-panel">{panel}</div>} openEntry={screen==='editor'?opened:''}
  onOpen={row=>openEditor(row.entry,'map')} onSimulate={row=>{setScript(row.phrase);setSimulation(null);openEditor(row.entry,'simulate');}} onSteps={row=>openEditor(row.entry,'map',true)}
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
