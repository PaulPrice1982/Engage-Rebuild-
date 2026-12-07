import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import AddKnowledgeDialog from '@/components/knowledge/AddKnowledgeDialog';
import UploadJobs from '@/components/knowledge/UploadJobs';
import {fileToBase64,waitForJob,journeySummary} from '@/lib/conversationWebView';
export const onWebsite=ws=>ws?.status==='active'&&ws?.assistant_on_website!==false&&(!ws?.customer_state||ws.customer_state==='active')&&ws?.onboarding?.status!=='draft';
const OFF_SITE_PUBLISHED='Published. Your assistant is switched off on your website, so visitors see these conversations once it is switched on (Dashboard, Assistant on website).';

// Upload and go: everything a business needs to give the assistant, on one screen, in four steps.
// 1. Knowledge: add the website, documents and answers, and approve them.
// 2. Conversations: upload example conversations (spreadsheet, Word or text) or create them from approved knowledge.
//    Uploaded conversations become step-by-step draft journeys in the background (spec v3.2 D2), one per conversation
//    type; created conversations are adopted step by step as before. Steps hold customer wording, never facts.
// 3. One checklist: the only work left for the business. Facts the conversations need are answered in a box and become
//    approved knowledge; promises and prices the conversations mention are confirmed, corrected or removed.
// 4. Go live: publish. Engage then prepares answers to the likely questions so they come back straight away.
// The detailed Conversation Web screen below stays available for anyone who wants to review or change things.
const ROUTE_KINDS=['add_route','extend_node'];

export function checklistFrom(view){
 const items=[];
 for(const job of view?.imports||[]){
  for(const item of job.proposal?.items||[]){
   if(item.kind==='evidence_gap'&&item.reason==='fact_needed'&&!(job.answered_items||[]).includes(item.id))items.push({job,item,type:'fact'});
   if(item.kind==='conflict'&&!(job.resolved_items||[]).includes(item.id))items.push({job,item,type:item.reason==='claim_needs_confirmation'?'promise':'price'});
  }
 }
 return items;
}

function ChecklistItem({entry,workspace,businessName,busy,onDone}){
 const {item,type}=entry;
 const [answer,setAnswer]=useState(''),[mode,setMode]=useState(''),[error,setError]=useState(''),[saving,setSaving]=useState(false);
 const question=String(item.question||'').trim();
 const saveKnowledge=async(title,content)=>{
  const {data}=await base44.functions.invoke('ingestText',{workspaceId:workspace.id,title:title.slice(0,150),content});
  const source=data?.source||data;
  // Approval is not hidden: if it fails the business sees why, rather than believing the answer is live.
  if(!source?.id)throw new Error('Your answer could not be saved as knowledge. Please try again.');
  await base44.functions.invoke('manageKnowledgeSource',{action:'approve',sourceId:source.id});
 };
 const complete=async work=>{setSaving(true);setError('');try{await work();onDone();}catch(err){setError(err?.response?.data?.error||err?.message||'That could not be saved. Please try again.');}finally{setSaving(false);}};
 const factTitle='Answer: '+(question||(item.placeholders||[]).join(', '));
 const asKnowledge=text=>'Customer question: '+(question||'(from example conversations)')+'\nAnswer from '+businessName+': '+text.trim();
 if(type==='fact')return <li className="rounded-md border p-3">
  <p className="text-sm"><span className="font-medium">A customer may ask:</span> {question||'(see example conversations)'}</p>
  <p className="mt-1 text-xs text-muted-foreground">Your examples needed: {(item.placeholders||[]).join(', ')}</p>
  <div className="mt-2 flex flex-wrap gap-2"><input aria-label={'Your answer to: '+question} className="min-w-[240px] flex-1 rounded-md border bg-background px-3 py-2 text-sm" placeholder="Type the real answer, as you would tell a customer" value={answer} disabled={busy||saving} onChange={e=>setAnswer(e.target.value)}/>
   <Button size="sm" disabled={busy||saving||answer.trim().length<2} onClick={()=>complete(async()=>{await saveKnowledge(factTitle,asKnowledge(answer));await base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'answerItem',importId:entry.job.id,itemId:item.id});})}>Save answer</Button>
   <Button size="sm" variant="ghost" disabled={busy||saving} onClick={()=>complete(()=>base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'answerItem',importId:entry.job.id,itemId:item.id}))}>Not something we offer</Button></div>
  {error&&<p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
 </li>;
 const statement=String(item.text||'').trim();
 const resolve=()=>base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'resolveConflict',importId:entry.job.id,itemId:item.id});
 return <li className="rounded-md border p-3">
  <p className="text-sm"><span className="font-medium">{type==='promise'?'Your examples promise':'Your examples quote '+(item.figures||[]).join(', ')}:</span> “{statement||'(see example conversations)'}”</p>
  {question&&<p className="mt-1 text-xs text-muted-foreground">When a customer said: “{question}”</p>}
  <p className="mt-1 text-sm">Is this right for {businessName}?</p>
  <div className="mt-2 flex flex-wrap gap-2">
   <Button size="sm" disabled={busy||saving||!statement} onClick={()=>complete(async()=>{await saveKnowledge('Confirmed: '+statement,asKnowledge(statement));await resolve();})}>Yes, that is right</Button>
   <Button size="sm" variant="outline" disabled={busy||saving} onClick={()=>setMode(mode==='change'?'':'change')}>Change it</Button>
   <Button size="sm" variant="ghost" disabled={busy||saving} onClick={()=>complete(resolve)}>No, we don't say that</Button></div>
  {mode==='change'&&<div className="mt-2 flex flex-wrap gap-2"><input aria-label="Correct wording" className="min-w-[240px] flex-1 rounded-md border bg-background px-3 py-2 text-sm" placeholder="Type what is true for your business" value={answer} onChange={e=>setAnswer(e.target.value)}/>
   <Button size="sm" disabled={busy||saving||answer.trim().length<2} onClick={()=>complete(async()=>{await saveKnowledge('Correction: '+(question||statement),asKnowledge(answer));await resolve();})}>Save</Button></div>}
  {type==='promise'||type==='price'?<p className="mt-1 text-xs text-muted-foreground">“Yes” and a correction become approved knowledge the assistant can use. “No” keeps it out.</p>:null}
  {error&&<p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
 </li>;
}

export default function UploadAndGoPanel({workspace}){
 const [uploadsKey,setUploadsKey]=useState(0);
 const [sources,setSources]=useState(null),[view,setView]=useState(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState(''),[adding,setAdding]=useState(false),[live,setLive]=useState('');
 const businessName=String(workspace.business_name||'your business');
 const load=useCallback(async()=>{
  try{
   const [knowledge,web]=await Promise.all([base44.functions.invoke('getWorkspaceData',{workspaceId:workspace.id,action:'sources'}),base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'get'})]);
   setSources(knowledge?.data?.items||[]);setView(web?.data||null);
  }catch(err){setError(err?.response?.data?.error||'Setup could not be loaded. Please try again.');}
 },[workspace.id]);
 useEffect(()=>{load();},[load]);
 const step=async(message,work)=>{setBusy(true);setError('');setStatus(message);try{await work();}catch(err){const data=err?.response?.data,reasons=Array.isArray(data?.blockers)?data.blockers.map(b=>typeof b==='string'?b:b?.message||b?.reason||'').filter(Boolean):[];setError((data?.error||err?.message||'That did not work. Please try again.')+(reasons.length?' '+reasons.slice(0,5).join(' · '):''));}finally{setBusy(false);setStatus('');await load();}};
 // Adopt every proposed conversation step of an import into the draft, against the latest draft revision.
 const adoptAll=async importId=>{
  const {data:current}=await base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'get'});
  const job=(current?.imports||[]).find(item=>item.id===importId);
  const ids=(job?.proposal?.items||[]).filter(item=>ROUTE_KINDS.includes(item.kind)&&!(job.merged_items||[]).includes(item.id)).map(item=>item.id);
  if(ids.length)await base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'merge',importId,expectedRevision:current.revision,itemIds:ids});
  return ids.length;
 };
 const upload=files=>step('Reading and checking your conversations…',async()=>{
  const list=[...(files||[])];if(!list.length)return;
  const payload=[];for(const file of list)payload.push({fileName:file.name,contentBase64:await fileToBase64(file)});
  const {data}=await base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'buildJourneys',files:payload});
  setStatus('Building step-by-step journeys in the background. You can leave this page; they will appear in your Conversation Web list…');
  const done=await waitForJob((name,args)=>base44.functions.invoke(name,args),workspace.id,data.job.id,{onProgress:job=>setStatus('Building step-by-step journeys: '+String(job.stage||'waiting to start')+' ('+(job.progress?.percent||0)+'%)…')});
  if(done&&done.status!=='completed')throw new Error(journeySummary(done));
  // done is null when polling stopped before the job finished: nothing is finished yet, so claim nothing about it.
  setLive(journeySummary(done)+(done?' Personal details were removed.':''));
 });
 const generate=()=>step('Writing example conversations from your approved knowledge. This can take a minute…',async()=>{
  const {data}=await base44.functions.invoke('importConversationTranscript',{workspaceId:workspace.id,action:'generate',count:20});
  const adopted=await adoptAll(data.import.id);
  setLive((data.import.conversations||0)+' conversations written from your knowledge, '+adopted+' conversation types added.');
 });
 const approveReady=()=>step('Approving your knowledge…',async()=>{
  const ready=(sources||[]).filter(s=>!s.archived&&s.status==='ready'&&!s.approved).map(s=>s.id);
  if(ready.length)await base44.functions.invoke('manageKnowledgeSource',{action:'approveMany',workspaceId:workspace.id,sourceIds:ready});
 });
 // Publishing is not the same as being on the website: while the assistant is switched off (by the business, by Detent or
 // because set-up is not finished) say so, instead of telling the business it is live.
 const goLive=()=>step('Going live…',async()=>{
  const {data:current}=await base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'get'});
  if(current.separation)throw new Error('Your account needs a second person to approve before publishing. Ask a colleague to approve and publish in the Conversation Web editor.');
  await base44.functions.invoke('manageConversationWeb',{workspaceId:workspace.id,action:'publish',expectedRevision:current.revision});
  setLive(onWebsite(workspace)?'Your assistant is live with your conversations. It is now preparing answers to your most likely questions so they come back straight away.':OFF_SITE_PUBLISHED+' Engage is now preparing answers to your most likely questions so they come back straight away.');
 });
 if(!sources||!view)return <section className="rounded-lg border p-5" aria-label="Upload and go">{error?<p role="alert" className="text-sm text-destructive">{error}</p>:<p className="text-sm text-muted-foreground">Loading setup…</p>}</section>;
 const approved=sources.filter(s=>s.approved&&!s.archived).length,waiting=sources.filter(s=>!s.archived&&s.status==='ready'&&!s.approved).length;
 const checklist=checklistFrom(view),blocking=checklist.filter(entry=>entry.type!=='fact').length;
 const steps=(view.graph?.nodes||[]).length,conversations=(view.imports||[]).reduce((n,job)=>n+(job.conversations||1),0);
 const published=!!view.live,changed=published&&JSON.stringify(view.live)!==JSON.stringify(view.graph);
 const card='rounded-md border p-4';
 return <section className="space-y-4 rounded-lg border p-5" aria-label="Upload and go">
  <div><h2 className="text-xl font-semibold">Set up your assistant</h2><p className="mt-1 text-sm text-muted-foreground">Four steps. Upload what you have and Engage does the rest; you only confirm the facts it cannot know.</p></div>
  <div className={card}><h3 className="font-medium">1. Your knowledge</h3>
   <p className="mt-1 text-sm">{approved} approved source{approved===1?'':'s'}{waiting?', '+waiting+' ready to approve':''}. Add your website, brochures, price lists and FAQs. The assistant only states facts from approved knowledge.</p>
   <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={()=>setAdding(true)}>Add knowledge</Button>{waiting>0&&<Button size="sm" variant="outline" disabled={busy} onClick={approveReady}>Approve {waiting} ready source{waiting===1?'':'s'}</Button>}</div>
  </div>
  <div className={card}><h3 className="font-medium">2. Example conversations</h3>
   <p className="mt-1 text-sm">{conversations?conversations+' conversation'+(conversations===1?'':'s')+' added so far, '+steps+' step'+(steps===1?'':'s')+' in your Conversation Web. ':''}Upload the conversations your customers have, in a spreadsheet, Word or text file, or let Engage write them from your approved knowledge.</p>
   <div className="mt-2 flex flex-wrap gap-2"><label className={'inline-flex cursor-pointer items-center rounded-md border px-3 py-1.5 text-sm '+(busy?'pointer-events-none opacity-50':'')}>Upload conversations<input type="file" multiple className="sr-only" accept=".xlsx,.docx,.txt,.srt,.vtt" disabled={busy} onChange={e=>{void upload(e.target.files);e.target.value='';}}/></label>
    <Button size="sm" variant="outline" disabled={busy||!approved} onClick={generate}>Create from my knowledge</Button></div>
  </div>
  <div className={card}><h3 className="font-medium">3. Confirm what only you know {checklist.length>0&&<span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{checklist.length} to do</span>}</h3>
   {!checklist.length?<p className="mt-1 text-sm text-muted-foreground">{conversations?'Nothing to confirm. Everything your conversations need is covered by your approved knowledge.':'Questions appear here after you add conversations.'}</p>:
    <><p className="mt-1 text-sm">Your conversations mention things your approved knowledge does not cover yet. Answer each one; your answers become approved knowledge.</p>
     <ul className="mt-3 space-y-2">{checklist.slice(0,30).map(entry=><ChecklistItem key={entry.job.id+entry.item.id} entry={entry} workspace={workspace} businessName={businessName} busy={busy} onDone={load}/>)}</ul>
     {checklist.length>30&&<p className="mt-2 text-xs text-muted-foreground">Showing 30 of {checklist.length}. The rest appear as you answer these.</p>}</>}
  </div>
  <div className={card}><h3 className="font-medium">4. Go live</h3>
   <p className="mt-1 text-sm">{blocking?'Confirm the '+blocking+' promise'+(blocking===1?'':'s')+' and price'+(blocking===1?'':'s')+' above first.':!steps?'Add conversations first.':published&&!changed?(onWebsite(workspace)?'Your assistant is live with these conversations.':OFF_SITE_PUBLISHED):'Ready. Questions you have not answered are handled honestly: the assistant says it will check rather than guess.'}</p>
   <Button className="mt-2" size="sm" disabled={busy||blocking>0||!steps||(published&&!changed)} onClick={goLive}>Go live</Button>
  </div>
  {status&&<p role="status" className="text-sm text-muted-foreground">{status}</p>}
  {live&&!status&&<p role="status" className="text-sm">{live}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <UploadJobs workspace={workspace} onFinished={load} refreshKey={uploadsKey}/>
  <AddKnowledgeDialog workspace={workspace} sources={sources} open={adding} onOpenChange={setAdding} onSaved={()=>{load();setUploadsKey(k=>k+1);}}/>
 </section>;
}
