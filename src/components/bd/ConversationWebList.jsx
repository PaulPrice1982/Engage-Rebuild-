import {useState} from 'react';
import {Info,Lightbulb,Search,GitBranch,PlayCircle,FolderOpen,Upload,BookOpen,Sparkles} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {AMBER_BUTTON} from '@/components/InstantRepliesPanel';
import RowMenu from '@/components/portal/RowMenu';
import {UsageFilters,HitsLine,byActivity,QuickActions,currentMonth} from '@/components/portal/ListParts';
import useUsageHits from '@/lib/useUsageHits';
import {ROUTE_STATUSES,filterRows,checkConversationName} from '@/lib/conversationWebList';
import {useRangeSelection} from '@/hooks/useRangeSelection';

// Conversation Web page (UI prototype p-flows, 07/12/2026; first-look review 08/12/2026): one place for the business.
// The header actions row puts Suggested flows first, then Add a conversation, search and status. Below it sit the info
// banner, whatever is open (the add form, the editor or the upload steps, passed in as `panel`), the list of
// conversations and Quick actions. Nothing opens on a separate screen, so the list stays in view while editing.
// Build 6.1 (Paul's feedback 16/12/2026): Build with AI sits beside Add a conversation, and Quick actions no longer repeat
// the buttons in the header row (Suggested flows, Add a conversation); they keep only what the header does not offer.
const BADGE={Live:'ep-badge ep-live',Draft:'ep-badge ep-review','Not published':'ep-badge ep-disabled'};

// Add a conversation, inline. It replaces a browser prompt(), which embedded and preview browsers block or suppress
// silently (review 08/12/2026: "nothing happens"). onCreate resolves true once the server has saved the draft.
// initial: from a suggestion's Create conversation flow, its name, trigger and preferred response (2026.12.16 gaps).
export function AddConversationForm({rows,busy,error,onCreate,onCancel,initial=null}){
 const [label,setLabel]=useState(()=>String(initial?.name||'').slice(0,80)),[phrase,setPhrase]=useState(()=>String(initial?.trigger||'').slice(0,300)),[problem,setProblem]=useState('');
 const response=String(initial?.response||'');
 const submit=async event=>{
  event.preventDefault();
  const issue=checkConversationName(label,rows);setProblem(issue);if(issue)return;
  if(await onCreate(label.trim(),phrase.trim(),...(response?[response]:[]))){setLabel('');setPhrase('');}
 };
 const shown=problem||error;
 return <form aria-label="Add a conversation" className="ep-cw-card ep-cw-add" onSubmit={submit} noValidate>
  <h2>Add a conversation</h2>
  <p className="ep-cw-hint">Name the kind of enquiry. Engage adds it to your draft with a first step and opens it in the editor below. Nothing reaches visitors until you publish.</p>
  {(initial?.name||initial?.trigger||initial?.response)&&<p role="note" className="ep-notice">Filled in from a suggestion. Check the wording before saving.</p>}
  <label className="ep-cw-label">What kind of enquiry is this?
   <input className="ep-field" name="conversation-name" maxLength={80} autoFocus value={label} disabled={busy} aria-invalid={!!problem} onChange={event=>{setLabel(event.target.value);setProblem('');}} placeholder="For example: Wedding dress appointments"/></label>
  <label className="ep-cw-label">What might a visitor say to start it? <span className="ep-cw-optional">(optional)</span>
   <input className="ep-field" name="conversation-phrase" maxLength={300} value={phrase} disabled={busy} onChange={event=>setPhrase(event.target.value)} placeholder="For example: Can I book a bridal appointment?"/></label>
  {response&&<div className="ep-cw-label"><span>Preferred response (added to the first step; once you save it, the assistant says it as written, so check the wording)</span><p className="ep-cw-hint">{response}</p></div>}
  {shown&&<p role="alert" className="ep-error">{shown}</p>}
  <div className="ep-cw-actions">
   <Button type="submit" className={AMBER_BUTTON} disabled={busy}>{busy?'Saving…':'Create conversation'}</Button>
   <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
  </div>
 </form>;
}

export default function ConversationWebList({workspace,rows,revision,liveVersion,busy,dirty,suggestOpen,onSuggest,onAdd,onBuild=null,onOpen,onSimulate,onSteps,onTranscripts,onHistory,onUpload,onTest,panel=null,openEntry='',knowledgeHref='?section=knowledge'}){
 const [query,setQuery]=useState(''),[status,setStatus]=useState('all'),[month,setMonth]=useState(currentMonth()),[activity,setActivity]=useState('all');
 const [selected,setSelected]=useState([]),[showInfo,setShowInfo]=useState(true);
 const {hits}=useUsageHits(workspace.id,'flows',month);
 const visible=byActivity(filterRows(rows,query,status),activity,hits,row=>row.id);
 const chosen=selected.filter(id=>rows.some(row=>row.id===id));
 const allChosen=visible.length>0&&visible.every(row=>chosen.includes(row.id));
 // Build five: Shift-click selects a range of the conversations shown; changing search or filters forgets the anchor.
 const range=useRangeSelection({selected:chosen,setSelected,resetKey:[query,status,activity,month].join('|')});
 const visibleIds=visible.map(row=>row.id);
 const toggleAll=()=>setSelected(allChosen?chosen.filter(id=>!visible.some(row=>row.id===id)):[...new Set([...chosen,...visible.map(row=>row.id)])]);

 return <section aria-label="Conversation Web list">
  <div className="ep-toolbar">
   <Button type="button" className={AMBER_BUTTON} disabled={busy} aria-expanded={!!suggestOpen} onClick={onSuggest}><Lightbulb className="mr-2 h-4 w-4"/>Suggested flows</Button>
   {onBuild&&<Button type="button" variant="outline" disabled={busy} onClick={onBuild}><Sparkles className="mr-2 h-4 w-4"/>Build with AI</Button>}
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
   <p>Routes the assistant can follow. Draft revision {revision}{liveVersion?', live version '+liveVersion:', nothing published yet'}. Changes only reach visitors after you publish. The facts the assistant states come from your <a className="ep-cw-link" href={knowledgeHref}>Knowledge</a> page.</p></div>
   <button type="button" className="ep-dismiss" aria-label="Hide Conversation Web note" onClick={()=>setShowInfo(false)}>×</button></div>}
  {dirty&&<p role="status" className="ep-notice">You have changes in the editor that are not saved. Open a conversation and press Save draft to keep them.</p>}
  {panel}
  {rows.length>0&&<div className="ep-bulk">
   <label><input type="checkbox" className="ep-check" checked={allChosen} disabled={!visible.length} onChange={toggleAll}/>Select all</label>
   <span className={chosen.length?'ep-count':'sr-only'} role="status" data-selected-count="">{range.countText(chosen.length)}</span>
   {chosen.length>0&&<><Button size="sm" variant="ghost" onClick={()=>setSelected([])}>Clear selection</Button></>}
  </div>}
  {!visible.length?<p className="ep-empty">{rows.length?'No records match these filters.':'No conversations yet. Start from Suggested flows, Build with AI, add one yourself, or upload example conversations.'}</p>:
   <ul aria-label="Conversations" className="ep-rows">{visible.map(row=>{const isChosen=chosen.includes(row.id),isOpen=!!openEntry&&row.entry===openEntry;return <li key={row.id} className="ep-row" data-selected={isChosen} data-open={isOpen||undefined}>
    <input type="checkbox" className="ep-check" aria-label={'Select '+row.label} checked={isChosen} {...range.input(row.id,visibleIds)}/>
    <div className="ep-row-copy"><strong>{row.label}</strong><p>{row.description}</p><HitsLine count={hits.get(row.id)}/></div>
    <div className="ep-row-actions"><span className={BADGE[row.status]}>{row.status}</span>
     <div className="ep-controls">
      <Button size="sm" variant="outline" disabled={busy} aria-current={isOpen?'true':undefined} onClick={()=>onOpen(row)}><FolderOpen className="mr-1 h-3.5 w-3.5"/>{isOpen?'In the editor':'Open'}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>onSimulate(row)}><PlayCircle className="mr-1 h-3.5 w-3.5"/>Simulate</Button>
     </div>
    </div>
    <RowMenu label={'More actions for '+row.label} items={[
     {label:'Open the flowchart',onSelect:()=>onSteps(row)},
     {label:'Transcripts',onSelect:onTranscripts},
     {label:'Published versions',onSelect:onHistory},
    ]}/>
   </li>;})}</ul>}
  <QuickActions items={[
   {label:'Upload example conversations',detail:'Turn conversations from a spreadsheet, Word or text file into draft journeys, then go live.',icon:Upload,onClick:onUpload},
   {label:'Test the Conversation Web',detail:'Try visitor messages against your draft. Nothing is booked or sent.',icon:PlayCircle,onClick:onTest},
   {label:'Knowledge',detail:'Add and approve the facts the assistant may state, on the Knowledge page.',icon:BookOpen,onClick:()=>{globalThis.location?.assign?.(knowledgeHref);}},
  ]}/>
 </section>;
}
