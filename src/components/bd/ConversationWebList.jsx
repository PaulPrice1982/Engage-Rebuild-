import {useState} from 'react';
import {Info,Lightbulb,Search,GitBranch,PlayCircle,FolderOpen,Sparkles} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {AMBER_BUTTON} from '@/components/InstantRepliesPanel';
import RowMenu from '@/components/portal/RowMenu';
import {UsageFilters,HitsLine,byActivity,QuickActions,currentMonth} from '@/components/portal/ListParts';
import useUsageHits from '@/lib/useUsageHits';
import {ROUTE_STATUSES,filterRows} from '@/lib/conversationWebList';

// Conversation Web list page (UI prototype, 07/12/2026): every conversation the assistant can follow, as rows with a
// real status, this month's hits and the actions that exist for it. Opening a row goes to the existing editor, where
// Save draft, Approve and Publish keep every publication check. The four-step setup sits behind a Quick action.
const BADGE={Live:'ep-badge ep-live',Draft:'ep-badge ep-review','Not published':'ep-badge ep-disabled'};

export default function ConversationWebList({workspace,rows,revision,liveVersion,busy,dirty,suggestOpen,onSuggest,onAdd,onOpen,onSimulate,onSteps,onTranscripts,onHistory,onSetup,onTest}){
 const [query,setQuery]=useState(''),[status,setStatus]=useState('all'),[month,setMonth]=useState(currentMonth()),[activity,setActivity]=useState('all');
 const [selected,setSelected]=useState([]),[showInfo,setShowInfo]=useState(true);
 const {hits}=useUsageHits(workspace.id,'flows',month);
 const visible=byActivity(filterRows(rows,query,status),activity,hits,row=>row.id);
 const chosen=selected.filter(id=>rows.some(row=>row.id===id));
 const allChosen=visible.length>0&&visible.every(row=>chosen.includes(row.id));
 const toggle=id=>setSelected(list=>list.includes(id)?list.filter(item=>item!==id):[...list,id]);
 const toggleAll=()=>setSelected(allChosen?chosen.filter(id=>!visible.some(row=>row.id===id)):[...new Set([...chosen,...visible.map(row=>row.id)])]);

 return <section aria-label="Conversation Web list">
  <div className="ep-toolbar">
   <Button type="button" className={AMBER_BUTTON} disabled={busy} aria-expanded={!!suggestOpen} onClick={onSuggest}><Lightbulb className="mr-2 h-4 w-4"/>Suggested flows</Button>
   <Button type="button" variant="outline" disabled={busy} onClick={onAdd}><GitBranch className="mr-2 h-4 w-4"/>Add a conversation</Button>
   <label className="ep-search"><span className="sr-only">Search conversation web</span><Search aria-hidden="true"/>
    <input className="ep-field" type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search conversation web..."/>
   </label>
   <label><span className="sr-only">Status</span>
    <select className="ep-field" aria-label="Filter by status" value={status} onChange={event=>setStatus(event.target.value)}>
     <option value="all">All statuses</option>
     {ROUTE_STATUSES.map(item=><option key={item} value={item}>{item}</option>)}
    </select>
   </label>
  </div>
  <UsageFilters month={month} onMonth={setMonth} activity={activity} onActivity={setActivity}/>
  {showInfo&&<div className="ep-info"><Info aria-hidden="true"/><div><strong>Conversation Web</strong>
   <p>Routes the assistant can follow. Draft revision {revision}{liveVersion?', live version '+liveVersion:', nothing published yet'}. Changes only reach visitors after you publish.</p></div>
   <button type="button" className="ep-dismiss" aria-label="Hide Conversation Web note" onClick={()=>setShowInfo(false)}>×</button></div>}
  {dirty&&<p role="status" className="ep-notice">You have changes in the editor that are not saved. Open a conversation and press Save draft to keep them.</p>}
  {rows.length>0&&<div className="ep-bulk">
   <label><input type="checkbox" className="ep-check" checked={allChosen} disabled={!visible.length} onChange={toggleAll}/>Select all</label>
   {chosen.length>0&&<><span className="ep-count" role="status">{chosen.length} selected</span><Button size="sm" variant="ghost" onClick={()=>setSelected([])}>Clear selection</Button></>}
  </div>}
  {!visible.length?<p className="ep-empty">{rows.length?'No records match these filters.':'No conversations yet. Use Suggested flows, Add a conversation or the setup steps below.'}</p>:
   <ul aria-label="Conversations" className="ep-rows">{visible.map(row=>{const isChosen=chosen.includes(row.id);return <li key={row.id} className="ep-row" data-selected={isChosen}>
    <input type="checkbox" className="ep-check" aria-label={'Select '+row.label} checked={isChosen} onChange={()=>toggle(row.id)}/>
    <div className="ep-row-copy"><strong>{row.label}</strong><p>{row.description}</p><HitsLine count={hits.get(row.id)}/></div>
    <div className="ep-row-actions"><span className={BADGE[row.status]}>{row.status}</span>
     <div className="ep-controls">
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>onOpen(row)}><FolderOpen className="mr-1 h-3.5 w-3.5"/>Open</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>onSimulate(row)}><PlayCircle className="mr-1 h-3.5 w-3.5"/>Simulate</Button>
     </div>
    </div>
    <RowMenu label={'More actions for '+row.label} items={[
     {label:'Show all steps',onSelect:()=>onSteps(row)},
     {label:'Transcripts',onSelect:onTranscripts},
     {label:'Published versions',onSelect:onHistory},
    ]}/>
   </li>;})}</ul>}
  <QuickActions items={[
   {label:'Add a conversation',detail:'Start a new route in your draft and open it in the editor.',icon:GitBranch,onClick:onAdd,disabled:busy},
   {label:'Set up from your knowledge and conversations',detail:'The four setup steps: knowledge, example conversations, what only you know, go live.',icon:Sparkles,onClick:onSetup},
   {label:'Test the Conversation Web',detail:'Try visitor messages against your draft. Nothing is booked or sent.',icon:PlayCircle,onClick:onTest},
  ]}/>
 </section>;
}
