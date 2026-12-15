import {useCallback,useEffect,useState} from 'react';
import {History,Info,Loader2,Pause,Pencil,Plus,Search,Send,SearchCheck,FlaskConical} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {useRangeSelection} from '@/hooks/useRangeSelection';
import NextStepEditor from './NextStepEditor';
import {AMBER_BUTTON} from '@/components/InstantRepliesPanel';
import {NEXT_STEP_LIMITS as L,NEXT_STEP_STATUS,NEXT_STEP_BADGE,addTriggerLines,dateWindow,emptyNextStep,filterMessages,firesText,historyRows,savePayload,scoreText,testSummary,timingSummary,triggerCount} from '@/lib/nextStepMessages';

const readError=error=>error?.response?.data?.error||error?.data?.error||error?.message||'That could not be completed. Please try again.';

// Build six: one loader for Enquiry setup, shared by the pace setting and the next-step messages list
// (manageNextStepMessages list -> {messages, pace}). The server checks who may see and change them: customer admins of
// this workspace, and Detent staff working on it.
export function useNextStepMessages(workspaceId){
 const [data,setData]=useState(null),[error,setError]=useState('');
 const call=useCallback(async(action,payload={})=>{
  const response=await base44.functions.invoke('manageNextStepMessages',{workspaceId,action,...payload});
  const body=response?.data??response;if(body?.error)throw new Error(body.error);return body;
 },[workspaceId]);
 const reload=useCallback(async()=>{const next=await call('list');setData({messages:Array.isArray(next?.messages)?next.messages:[],pace:next?.pace});return next;},[call]);
 useEffect(()=>{setData(null);setError('');reload().catch(err=>setError(err?.status===404?'Next-step messages are not available on this server yet.':'Next-step messages could not be loaded. Refresh the page to try again.'));},[reload]);
 return {data,setData,error,call,reload};
}

function TestBox({call,disabled,onAddTrigger}){
 const [text,setText]=useState(''),[history,setHistory]=useState(''),[result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [tested,setTested]=useState('');
 const run=async event=>{
  event.preventDefault();if(!text.trim())return;
  setBusy(true);setError('');
  try{const earlier=history.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);setResult(await call('test',{text:text.trim(),...(earlier.length?{history:earlier}:{})}));setTested(text.trim());}
  catch(err){setResult(null);setError(readError(err));}
  finally{setBusy(false);}
 };
 const summary=result&&testSummary(result);
 const near=Array.isArray(result?.near_misses)?result.near_misses:[];
 return <section className="ep-card md:p-6" aria-label="Try a visitor message" data-next-step-test="">
  <h3 className="ep-ns-h3"><FlaskConical aria-hidden="true" className="h-4 w-4"/>Try a visitor message</h3>
  <p className="text-sm text-muted-foreground">Type what a visitor might say to see which next-step message would be sent, and why. Drafts are included here, so you can test before you publish. Nothing is sent to anyone.</p>
  <form onSubmit={run} className="ep-ns-test">
   <label htmlFor="ns-test-text">Visitor message</label>
   <div className="ep-ns-add">
    <input id="ns-test-text" className="ep-field" value={text} maxLength={L.trigger*2} onChange={e=>setText(e.target.value)} placeholder="For example: Do you have a seamstress?"/>
    <Button type="submit" disabled={busy||disabled||!text.trim()}>{busy?<Loader2 className="mr-1.5 h-4 w-4 animate-spin"/>:null}Test</Button>
   </div>
   <details><summary>Earlier visitor messages in the same conversation (optional)</summary>
    <label htmlFor="ns-test-history" className="sr-only">Earlier visitor messages, one per line</label>
    <textarea id="ns-test-history" className="ep-field mt-2" rows={3} value={history} onChange={e=>setHistory(e.target.value)} placeholder="One message per line, oldest first. Use this to test Send after the visitor has asked about this several times."/>
   </details>
  </form>
  {error&&<p role="alert" className="ep-error mt-3">{error}</p>}
  <div role="status" aria-live="polite" className="ep-ns-result" data-test-result="">
   {summary&&<div className={summary.fires?'ep-ns-fires':'ep-ns-nofire'}>
    <strong>{summary.title}</strong>
    {result.match?.trigger&&<p>Matched trigger: <q>{result.match.trigger}</q>{scoreText(result.match.score)?' ('+scoreText(result.match.score)+')':''}</p>}
    {summary.detail&&<p>Why: {summary.detail}</p>}
   </div>}
  </div>
  {near.length>0&&<div className="ep-ns-near" data-near-misses="">
   <p className="ep-review-label">Close, but not close enough to send</p>
   <ul>{near.map((miss,i)=><li key={i}><span><strong>{miss.name}</strong>: <q>{miss.trigger}</q> {scoreText(miss.score)&&<small>{scoreText(miss.score)}</small>}</span>
    <Button size="sm" variant="outline" disabled={disabled} aria-label={'Add “'+tested+'” as a trigger of '+miss.name} onClick={()=>onAddTrigger(miss.id,tested)}><Plus className="mr-1 h-3.5 w-3.5"/>Add as trigger</Button></li>)}</ul>
  </div>}
 </section>;
}

function Coverage({call,disabled,onAddTrigger}){
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=async()=>{setBusy(true);setError('');try{setResult(await call('coverage'));}catch(err){setError(readError(err));}finally{setBusy(false);}};
 const per=Array.isArray(result?.per_message)?result.per_message:[],near=Array.isArray(result?.near_misses)?result.near_misses:[],unmatched=Array.isArray(result?.unmatched_sample)?result.unmatched_sample:[];
 return <section className="ep-card md:p-6" aria-label="Check against past conversations" data-next-step-coverage="">
  <h3 className="ep-ns-h3"><SearchCheck aria-hidden="true" className="h-4 w-4"/>Check against past conversations</h3>
  <p className="text-sm text-muted-foreground">Runs what visitors said in your last 500 conversations through your triggers, including drafts, to show which messages would have been sent and what nearly matched. Nothing is sent to anyone.</p>
  <div className="mt-3"><Button type="button" variant="outline" disabled={busy||disabled} onClick={run}>{busy?<Loader2 className="mr-1.5 h-4 w-4 animate-spin"/>:<SearchCheck className="mr-1.5 h-4 w-4"/>}Check against past conversations</Button></div>
  {error&&<p role="alert" className="ep-error mt-3">{error}</p>}
  <div role="status" className={result?'mt-3':'sr-only'}>{result?(per.reduce((n,row)=>n+(Number(row.count)||0),0)+' visitor messages would have sent a next-step message.'):''}</div>
  {result&&<div className="ep-ns-coverage">
   <ul aria-label="Coverage by message" className="ep-ns-cov-list">{per.map(row=><li key={row.id}>
    <details><summary><strong>{row.name}</strong>: {row.count} {Number(row.count)===1?'visitor message':'visitor messages'}</summary>
     {Array.isArray(row.samples)&&row.samples.length?<ul className="ep-ns-samples">{row.samples.map((s,i)=><li key={i}><q>{s}</q></li>)}</ul>:<p className="ep-ns-hint">No examples in your past conversations.</p>}
    </details></li>)}</ul>
   {near.length>0&&<div className="ep-ns-near"><p className="ep-review-label">Nearly matched</p>
    <ul aria-label="Near misses from past conversations">{near.map((miss,i)=><li key={i}><span><q>{miss.text}</q> nearly matched <strong>{miss.name}</strong> (<q>{miss.trigger}</q>{scoreText(miss.score)?', '+scoreText(miss.score):''})</span>
     <Button size="sm" variant="outline" disabled={disabled} aria-label={'Add “'+miss.text+'” as a trigger of '+miss.name} onClick={()=>onAddTrigger(miss.id,miss.text)}><Plus className="mr-1 h-3.5 w-3.5"/>Add as trigger</Button></li>)}</ul></div>}
   {unmatched.length>0&&<details className="mt-3"><summary>Visitor messages no next-step message matched (a sample)</summary><ul className="ep-ns-samples">{unmatched.map((s,i)=><li key={i}><q>{s}</q></li>)}</ul></details>}
  </div>}
 </section>;
}

function Report({call,messages,base}){
 // Build six fix (15/12/2026): the figures shown always belong to the period selected. They are kept with the period
 // they were loaded for, so after choosing another period the previous period's figures are never shown under the new
 // button (they were, for a moment, until the effect below had run: "7 days" pressed above the 30-day figures).
 const [days,setDays]=useState(30),[loaded,setLoaded]=useState({days:0,rows:null}),[error,setError]=useState('');
 const rows=days===30&&base?base:loaded.days===days?loaded.rows:null;
 useEffect(()=>{
  if(days===30&&base)return undefined;
  let current=true;setError('');
  call('report',{days}).then(data=>{if(current)setLoaded({days,rows:Array.isArray(data?.per_message)?data.per_message:[]});}).catch(err=>{if(current)setError(readError(err));});
  return()=>{current=false;};
 },[days,call,base]);
 const named=id=>messages.find(m=>m.id===id)?.name;
 return <section className="ep-card md:p-6" aria-label="Next-step message report" data-next-step-report="">
  <h3 className="ep-ns-h3">Report</h3>
  <div className="ep-ns-days" role="group" aria-label="Report period">{[7,30,90].map(n=><button key={n} type="button" className="ep-ns-day" aria-pressed={days===n} onClick={()=>{setDays(n);setError('');}}>{n} days</button>)}</div>
  {error&&<p role="alert" className="ep-error mt-3">{error}</p>}
  {!rows&&!error&&<p role="status" className="ep-ns-hint mt-3">Loading the report…</p>}
  {rows&&(rows.length?<div className="ep-ns-table-wrap"><table className="ep-ns-table">
   <caption className="sr-only">How often each next-step message was sent and its links were clicked in the last {days} days</caption>
   <thead><tr><th scope="col">Message</th><th scope="col">Sent</th><th scope="col">Link clicks</th><th scope="col">Leads afterwards</th></tr></thead>
   <tbody>{rows.map(row=><tr key={row.id}><th scope="row">{row.name||named(row.id)}</th><td>{row.fired}</td>
    <td>{Array.isArray(row.clicks)&&row.clicks.length?<ul className="ep-ns-clicks">{row.clicks.map(c=><li key={c.url}><span className="ep-ns-url">{c.url}</span>: {c.count}</li>)}</ul>:'None'}</td>
    <td>{row.conversations_with_lead_after??0}</td></tr>)}</tbody>
  </table></div>:<p className="ep-ns-hint mt-3">No next-step messages were sent in the last {days} days.</p>)}
 </section>;
}

function Empty({onNew,disabled}){
 return <div className="ep-empty ep-ns-empty" data-next-step-empty="">
  <strong>No next-step messages yet</strong>
  <p>A next-step message is a message you write that your assistant sends, exactly as you wrote it, when a visitor says something you choose. The visitor’s question is answered first, then your message follows with any links you added.</p>
  <p><b>For example:</b> when a visitor asks “Do you sell gift vouchers?”, the assistant answers, then sends “You can buy a gift voucher online in a couple of minutes: https://www.example.com/vouchers”.</p>
  <Button type="button" className={AMBER_BUTTON} disabled={disabled} onClick={onNew}><Plus className="mr-2 h-4 w-4"/>New next-step message</Button>
 </div>;
}

// Build six: Next-step messages in Enquiry setup. The list (Shift-click range selection, bulk Publish, Pause and
// Delete), the editor, the Test box, the check against past conversations, the report and each message's history.
export default function NextStepMessages({store}){
 const {data,error:loadError,call,reload}=store;
 const [editing,setEditing]=useState(null),[clashes,setClashes]=useState([]),[editorNotice,setEditorNotice]=useState('');
 const [busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('');
 const [selected,setSelected]=useState([]),[query,setQuery]=useState(''),[status,setStatus]=useState('all');
 const [historyOpen,setHistoryOpen]=useState(''),[showInfo,setShowInfo]=useState(true);
 const [fires,setFires]=useState(null);
 const range=useRangeSelection({selected,setSelected,resetKey:[query,status].join('|')});
 const loadFires=useCallback(()=>call('report',{days:30}).then(r=>setFires(Array.isArray(r?.per_message)?r.per_message:[])).catch(()=>setFires(null)),[call]);
 useEffect(()=>{loadFires();},[loadFires]);

 if(loadError&&!data)return <section className="ep-card md:p-6" aria-label="Next-step messages"><h2 className="ep-ns-title">Next-step messages</h2><p role="status" className="mt-2 text-sm text-muted-foreground">{loadError}</p></section>;
 if(!data)return <section className="ep-card md:p-6" aria-label="Next-step messages"><h2 className="ep-ns-title">Next-step messages</h2><p role="status" className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading next-step messages…</p></section>;

 const messages=data.messages;
 const firesOf=id=>{if(!fires)return null;const row=fires.find(r=>r.id===id);return row?Number(row.fired)||0:0;};
 const visible=filterMessages(messages,{query,status});
 const visibleIds=visible.map(m=>m.id);
 const chosen=messages.filter(m=>selected.includes(m.id));
 const allChosen=visible.length>0&&visible.every(m=>selected.includes(m.id));
 const toggleAll=()=>setSelected(current=>allChosen?current.filter(id=>!visibleIds.includes(id)):[...new Set([...current,...visibleIds])]);
 const working=!!busy;
 const atLimit=messages.length>=L.messages;

 const run=async(label,work,message)=>{
  setBusy(label);setError('');setNotice('');
  try{await work();await reload();loadFires();if(message)setNotice(message);return true;}
  catch(err){setError(readError(err));await reload().catch(()=>{});return false;}
  finally{setBusy('');}
 };
 const bulk=async(action,targets)=>{
  if(!targets.length)return;
  const ids=targets.map(m=>m.id),n=ids.length,word=n===1?'message':'messages';
  if(action==='delete'&&!globalThis.confirm?.('Delete '+n+' next-step '+word+'? '+(n===1?'It stops':'They stop')+' being sent straight away and cannot be restored.'))return;
  range.clearAnchor();
  const ok=await run('bulk:'+action,()=>action==='delete'?call('delete',{ids}):call('bulk_status',{ids,status:action==='publish'?'live':'paused'}),
   action==='delete'?n+' '+word+' deleted.':action==='publish'?n+' '+word+' published. Visitors get '+(n===1?'it':'them')+' from their next message.':n+' '+word+' paused.');
  if(ok){setSelected([]);if(action==='delete'&&editing?.id&&ids.includes(editing.id))setEditing(null);}
 };

 const open=item=>{setClashes([]);setEditorNotice('');setEditing(item?{...emptyNextStep(),...item,saved_name:item.name,dated:!!(item.active_from||item.active_to),dirty:false}:{...emptyNextStep(),dirty:false});
  setTimeout(()=>globalThis.document?.getElementById('ns-name')?.focus(),0);};
 const addTrigger=(id,text)=>{
  const target=editing?.id===id?editing:messages.find(m=>m.id===id);if(!target||!text)return;
  const base=editing?.id===id?editing:{...emptyNextStep(),...target,saved_name:target.name,dated:!!(target.active_from||target.active_to)};
  const result=addTriggerLines(base.triggers,text);
  setClashes([]);
  setEditing({...base,triggers:result.triggers,dirty:base.dirty||result.added>0});
  setEditorNotice(result.added?'Added “'+text+'” to the triggers of '+target.name+'. Save or publish to use it.':'“'+text+'” is already a trigger of '+target.name+', or the message has '+L.triggers+' triggers.');
  setTimeout(()=>globalThis.document?.querySelector('[data-next-step-editor]')?.scrollIntoView?.({block:'start'}),0);
 };
 const others=messages.filter(m=>m.id!==editing?.id);
 const save=async()=>{
  setBusy('save');setError('');setEditorNotice('');
  try{const result=await call('save',{message:savePayload(editing)});const saved=result?.message||{};
   setClashes(Array.isArray(result?.clashes)?result.clashes:[]);
   setEditing(current=>({...current,...saved,saved_name:saved.name||current.name,dirty:false}));
   setEditorNotice('Saved as a draft. Publish it to send it to visitors.');
   await reload();loadFires();return saved;}
  catch(err){setEditorNotice('');setError(readError(err));return null;}
  finally{setBusy('');}
 };
 const publish=async()=>{
  let id=editing.id;
  if(!id||editing.dirty){const saved=await save();if(!saved)return;id=saved.id||id;}
  if(!id)return;
  setBusy('publish');setError('');
  try{await call('publish',{id});setEditing(current=>({...current,id,status:'live',dirty:false}));setEditorNotice('Published. Visitors get this message from their next message.');await reload();loadFires();}
  catch(err){setError(readError(err));}
  finally{setBusy('');}
 };
 const pause=async()=>{setBusy('pause');setError('');try{await call('pause',{id:editing.id});setEditing(current=>({...current,status:'paused'}));setEditorNotice('Paused. This message is not sent until you publish it again.');await reload();}catch(err){setError(readError(err));}finally{setBusy('');}};

 return <section className="ep-card md:p-6 ep-ns" aria-label="Next-step messages" data-next-step="">
  <h2 className="ep-ns-title">Next-step messages</h2>
  <p className="mt-1 text-sm text-muted-foreground">Messages you write, sent exactly as written when a visitor says something you choose, in typed chat and voice. Up to {L.messages} messages, each with up to {L.triggers} triggers.</p>
  {showInfo&&messages.length>0&&<div className="ep-info mt-3"><Info aria-hidden="true"/><div className="ep-info-body"><strong>How next-step messages work</strong>
   <p>When a visitor’s words match one of a live message’s triggers, the assistant answers their question first, then sends your message in its own bubble, word for word. Each message is sent at most once in a conversation, and the assistant leaves at least three visitor messages between two next-step messages. In voice it says the spoken version and shows the full message on screen. Use Try a visitor message below to check which message would be sent.</p></div>
   <button type="button" className="ep-dismiss" aria-label="Hide how next-step messages work" onClick={()=>setShowInfo(false)}>×</button></div>}
  {notice&&<p role="status" className="ep-notice mt-3">{notice}</p>}
  {error&&<p role="alert" className="ep-error mt-3">{error}</p>}

  {editing&&<NextStepEditor draft={editing} setDraft={setEditing} others={others} busy={working} clashes={clashes} notice={editorNotice}
   onSave={save} onPublish={publish} onPause={pause} onCancel={()=>{setEditing(null);setClashes([]);setEditorNotice('');}}/>}

  {!messages.length?(!editing&&<Empty onNew={()=>open(null)} disabled={working}/>):<>
   <div className="ep-toolbar mt-4">
    <Button className={AMBER_BUTTON} disabled={working||atLimit||!!editing} onClick={()=>open(null)}><Plus className="mr-2 h-4 w-4"/>New next-step message</Button>
    <label className="ep-search"><span className="sr-only">Search next-step messages</span><Search aria-hidden="true"/>
     <input className="ep-field" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search names, triggers or messages…"/></label>
    <label><span className="sr-only">Status</span>
     <select className="ep-field" value={status} onChange={e=>setStatus(e.target.value)}>
      <option value="all">All statuses</option>{Object.entries(NEXT_STEP_STATUS).map(([k,v])=><option key={k} value={k}>{v}</option>)}
     </select></label>
   </div>
   {atLimit&&<p className="ep-ns-hint">You have {L.messages} next-step messages, the most a workspace can have. Delete one to add another.</p>}
   <div className="ep-bulk">
    <label><input type="checkbox" className="ep-check" checked={allChosen} disabled={!visible.length} onChange={toggleAll}/>Select all</label>
    <span className={chosen.length?'ep-count':'sr-only'} role="status" data-selected-count="">{range.countText(chosen.length)}</span>
    {!!chosen.length&&<>
     <Button size="sm" variant="outline" disabled={working||!chosen.some(m=>m.status!=='live')} onClick={()=>bulk('publish',chosen.filter(m=>m.status!=='live'))}>Publish selected</Button>
     <Button size="sm" variant="outline" disabled={working||!chosen.some(m=>m.status==='live')} onClick={()=>bulk('pause',chosen.filter(m=>m.status==='live'))}>Pause selected</Button>
     <Button size="sm" variant="outline" disabled={working} onClick={()=>bulk('delete',chosen)}>Delete selected</Button>
     <Button size="sm" variant="ghost" disabled={working} onClick={()=>setSelected([])}>Clear selection</Button>
    </>}
   </div>
   {!visible.length&&<p className="ep-empty">No next-step messages match these filters.</p>}
   <ul aria-label="Next-step messages" className="ep-rows">
    {visible.map(item=>{
     const isChosen=selected.includes(item.id),versions=historyRows(item),showHistory=historyOpen===item.id;
     return <li key={item.id} id={'next-step-'+item.id} className="ep-row" data-selected={isChosen} tabIndex={-1}>
      <input type="checkbox" className="ep-check" aria-label={'Select '+item.name} checked={isChosen} {...range.input(item.id,visibleIds)}/>
      <div className="ep-row-copy">
       <strong>{item.name}</strong>
       <p className="ep-ns-meta">{[timingSummary(item),triggerCount(item),dateWindow(item),firesText(firesOf(item.id))].join(' · ')}</p>
      </div>
      <div className="ep-row-actions">
       <span className={NEXT_STEP_BADGE[item.status]||NEXT_STEP_BADGE.draft}>{NEXT_STEP_STATUS[item.status]||'Draft'}</span>
       <div className="ep-controls">
        <Button size="sm" variant="outline" disabled={working} aria-label={'Edit '+item.name} onClick={()=>open(item)}><Pencil className="mr-1 h-3.5 w-3.5"/>Edit</Button>
        {item.status==='live'?<Button size="sm" variant="outline" disabled={working} aria-label={'Pause '+item.name} onClick={()=>run('pause',()=>call('pause',{id:item.id}),item.name+' is paused.')}><Pause className="mr-1 h-3.5 w-3.5"/>Pause</Button>
         :<Button size="sm" variant="outline" disabled={working} aria-label={'Publish '+item.name} onClick={()=>run('publish',()=>call('publish',{id:item.id}),item.name+' is live.')}><Send className="mr-1 h-3.5 w-3.5"/>Publish</Button>}
        <Button size="sm" variant="ghost" aria-expanded={showHistory} aria-controls={'next-step-history-'+item.id} aria-label={'History of '+item.name} onClick={()=>setHistoryOpen(showHistory?'':item.id)}><History className="mr-1 h-3.5 w-3.5"/>History</Button>
       </div>
      </div>
      {showHistory&&<div id={'next-step-history-'+item.id} className="ep-row-edit ep-row-review" role="region" aria-label={'History of '+item.name}>
       <p className="ep-review-label">Versions (the last 10 are kept)</p>
       {versions.length?<ul className="ep-ns-history">{versions.map(row=><li key={row.version}><span>{row.line}{row.version===item.version?' (current)':''}</span>
        {row.version!==item.version&&<Button size="sm" variant="outline" disabled={working} aria-label={'Restore version '+row.version+' of '+item.name} onClick={()=>run('rollback',()=>call('rollback',{id:item.id,version:row.version}),'Version '+row.version+' of '+item.name+' restored as a new draft. Publish it to send it to visitors.')}>Restore this version</Button>}</li>)}</ul>
        :<p className="ep-ns-hint">No earlier versions yet.</p>}
      </div>}
     </li>;
    })}
   </ul>
  </>}

  <div className="ep-ns-tools">
   <TestBox call={call} disabled={working} onAddTrigger={addTrigger}/>
   {messages.length>0&&<Coverage call={call} disabled={working} onAddTrigger={addTrigger}/>}
   {messages.length>0&&<Report call={call} messages={messages} base={fires}/>}
  </div>
 </section>;
}
