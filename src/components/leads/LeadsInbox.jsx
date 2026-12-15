import {useCallback,useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Download,Plus,RefreshCw,Search,X} from 'lucide-react';
import {QuickActions} from '@/components/portal/ListParts';
import {useRegionalFormat} from '@/lib/RegionalContext';
import LeadDetail from './LeadDetail';
import CallbackCrm from './CallbackCrm';
import HandoverPanel from '@/components/handover/HandoverPanel';
import BookingHealthBanner from '@/components/calendar/BookingHealthBanner';
import AddLeadDialog from './AddLeadDialog';
import {useRangeSelection} from '@/hooks/useRangeSelection';
import DateWords from '@/components/ui/date-words';
// v0.7 handover: the email state of each lead's handover, and a link from a handover email (?lead=<source>:<id>).
const HANDOVER_STATES={queued:'Being prepared',sending:'Sending',sent:'Emailed',retrying:'Email failed, retrying',failed:'Email failed',no_recipient:'Not emailed, no address',covered:'Covered by a later request',notice_sent:'Not emailed, no confirmed address'};
const linkedLead=()=>{try{const m=/^(callback|enquiry|handover):([A-Za-z0-9_-]{1,80})$/.exec(new URLSearchParams(window.location?.search||'').get('lead')||'');return m?{source:m[1],requestId:m[2]}:null;}catch{return null;}};
// First look 08/12 (approved Leads design): Add lead, search and filters in one row, Select all, one card row per lead
// with its actions on the right, then Quick actions. Selected leads can be downloaded as a spreadsheet (CSV), built in the
// browser. Add lead opens the Add lead window here (AddLeadDialog): a callback request or an enquiry, to call as soon as
// possible or at a requested time. It no longer opens the Calendar's Add booking window, which the Calendar keeps.
const EMPTY={type:'all',status:'all',search:'',dateFrom:'',dateTo:''};
// A cell starting with = + - or @ is prefixed so a spreadsheet never reads it as a formula.
const cell=value=>{const text=String(value??'');return '"'+(/^[=+\-@]/.test(text)?"'"+text:text).replaceAll('"','""')+'"';};
// staff: Detent staff viewing a customer's workspace. They see bookings but cannot move them (the server refuses too).
// onWorkspaceChange: the console's copy of the workspace, updated when a lead finds moving bookings switched off (N1).
export default function LeadsInbox({workspace,staff=false,onWorkspaceChange=undefined}){
 return <LeadList key={workspace.id} workspace={workspace} staff={staff} onWorkspaceChange={onWorkspaceChange}/>;}
function LeadList({workspace,staff,onWorkspaceChange}){
 // v0.7 D6: Time and Received in the workspace time zone with GMT or BST, 24-hour unless the workspace chose 12-hour.
 const {formatZonedDateTime}=useRegionalFormat();
 const zone=workspace.display_timezone||'Europe/London',zoneLabel=zone==='Europe/London'?'UK time (GMT or BST)':zone.replaceAll('_',' ');
 const [data,setData]=useState(null),[filters,setFilters]=useState(EMPTY),[selected,setSelected]=useState([]),[active,setActive]=useState(linkedLead),[loading,setLoading]=useState(true),[error,setError]=useState(''),[adding,setAdding]=useState(false),[notice,setNotice]=useState('');const generation=useRef(0);
 const load=useCallback(async()=>{const turn=++generation.current;setLoading(true);setError('');try{const {data:result}=await base44.functions.invoke('manageLeads',{workspaceId:workspace.id,...filters});if(turn===generation.current)setData(result);}catch(e){if(turn===generation.current)setError(e?.response?.data?.error||'Leads could not be loaded.');}finally{if(turn===generation.current)setLoading(false);}},[workspace.id,filters]);
 useEffect(()=>{load();return()=>{generation.current++;};},[load]);
 // Build five: Shift-click selects a range of the leads shown. Each load (a filter change or Refresh) forgets the anchor
 // and drops selected leads that are no longer listed.
 const range=useRangeSelection({selected,setSelected,resetKey:data});const set=(key,value)=>setFilters(current=>({...current,[key]:value}));const close=()=>{setActive(null);load();};
 if(active&&active.source==='handover')return <div className="space-y-4"><Button variant="outline" onClick={close}>Back to leads</Button><HandoverPanel workspace={workspace} source="handover" id={active.requestId}/></div>;
 if(active)return active.source==='callback'?<CallbackCrm workspace={workspace} staff={staff} requestId={active.requestId} onClose={close} onWorkspaceChange={onWorkspaceChange}/>:<LeadDetail workspace={workspace} staff={staff} leadId={active.requestId} onClose={close} onWorkspaceChange={onWorkspaceChange}/>;
 const items=data?.items||[],itemIds=items.map(lead=>lead.id),chosen=items.filter(lead=>selected.includes(lead.id)),allChosen=!!items.length&&chosen.length===items.length;
 const timeText=lead=>lead.start?formatZonedDateTime(lead.start):lead.requestedTime?'Requested: '+formatZonedDateTime(lead.requestedTime):lead.preferredTime==='As soon as possible'?'As soon as possible':lead.preferredTime?'Preferred: '+lead.preferredTime:['Callback','Appointment'].includes(lead.type)?'To arrange':'None';
 const download=rows=>{range.clearAnchor();const text=[['Name','Email','Phone','Type','Status','Request','Time','Received'],...rows.map(lead=>[lead.name||'Visitor',lead.email,lead.phone,lead.type,lead.status,[lead.appointmentType,lead.summary].filter(Boolean).join(': '),timeText(lead),formatZonedDateTime(lead.createdAt)])].map(row=>row.map(cell).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='leads.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 const open=lead=>setActive(lead);
 return <div className="ep-leads">
  {data&&data.handoverAddressConfirmed===false&&<p role="status" data-warning="handover-address" className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><strong>No confirmed handover address.</strong> New handovers are kept here but not emailed to your team. Add an address in Settings, Connections, Handover email addresses, and click the link in its confirmation email.</p>}
  <BookingHealthBanner workspace={workspace}/>
  <div className="ep-toolbar">
   <button type="button" className="ep-btn ep-primary" aria-haspopup="dialog" title="Add a callback request or an enquiry that reached you another way" onClick={()=>{setNotice('');setAdding(true);}}><Plus aria-hidden="true"/>Add lead</button>
   <label className="ep-search"><span className="sr-only">Search leads</span><Search aria-hidden="true"/><input aria-label="Search leads" className="ep-field" type="search" maxLength={80} value={filters.search} placeholder="Search name, email, phone or enquiry…" onChange={e=>set('search',e.target.value)}/></label>
   <label><span className="sr-only">Lead type</span><select aria-label="Lead type" className="ep-field" value={filters.type} onChange={e=>set('type',e.target.value)}><option value="all">All types</option><option>Appointment</option><option>Callback</option><option>Enquiry</option><option>Handover</option></select></label>
   <label><span className="sr-only">Lead status</span><select aria-label="Lead status" className="ep-field" value={filters.status} onChange={e=>set('status',e.target.value)}><option value="all">All statuses</option>{(data?.statuses||[]).map(status=><option key={status}>{status}</option>)}</select></label>
  </div>
  <div className="ep-lead-more">
   {[['dateFrom','Created from'],['dateTo','Created to']].map(([key,label])=><label key={key}>{label}<DateWords><input className="ep-field" type="date" value={filters[key]} onChange={e=>set(key,e.target.value)}/></DateWords></label>)}
   <button type="button" className="ep-btn" onClick={()=>setFilters(EMPTY)}>Clear filters</button>
   <button type="button" className="ep-btn" disabled={loading} onClick={load}><RefreshCw aria-hidden="true"/>Refresh</button>
   {data&&<p className="ep-lead-counts" aria-label="Lead counts">{[['shown','shown',data.counts.shown],['appointment','appointments',data.counts.appointments||0],['callback','callbacks',data.counts.callbacks],['enquiry','enquiries',data.counts.enquiries],['to follow up','to follow up',data.counts.followUp]].map(([one,many,value])=><span key={many}><b>{value}</b> {value===1?one:many}</span>)}</p>}
  </div>
  {error&&<p role="alert" className="ep-error">{error}</p>}
  {notice&&<p role="status" className="ep-notice" data-notice="lead-added">{notice}</p>}
  {loading?<p role="status" className="text-sm text-muted-foreground">Loading leads…</p>:data&&<>
   <div className="ep-bulk">
    <label><input type="checkbox" className="ep-check" checked={allChosen} disabled={!items.length} onChange={()=>setSelected(allChosen?[]:items.map(lead=>lead.id))}/>Select all</label>
    <span className={chosen.length?'ep-count':'sr-only'} role="status" data-selected-count="">{range.countText(chosen.length)}</span>
    {!!chosen.length&&<><Button size="sm" variant="outline" onClick={()=>download(chosen)}><Download className="mr-1 h-3.5 w-3.5"/>Download selected (CSV)</Button><Button size="sm" variant="ghost" onClick={()=>setSelected([])}>Clear selection</Button></>}
   </div>
   {!items.length?<p className="ep-empty">No leads match these filters.</p>:<ul aria-label="Leads" className="ep-rows">{items.map(lead=>{const isChosen=selected.includes(lead.id),name=lead.name||'Visitor';return <li key={lead.id} className="ep-row ep-lead-row" data-selected={isChosen}>
    <input type="checkbox" className="ep-check" aria-label={'Select '+name} checked={isChosen} {...range.input(lead.id,itemIds)}/>
    <div className="ep-row-copy">
     <div className="ep-lead-title"><button type="button" className="ep-lead-name" onClick={()=>open(lead)}>{name}</button><Badge variant="outline">{lead.type}</Badge>{lead.urgent&&<span data-urgent="true" className="ep-badge ep-review">{lead.urgent}</span>}</div>
     {lead.appointmentType&&lead.appointmentType!==lead.summary&&<p className="ep-lead-kind">{lead.appointmentType}</p>}
     <p>{lead.summary||'None'}</p>
     <small className="ep-lead-contact">{[lead.email,lead.phone].filter(Boolean).join(' · ')||'No contact details'}{lead.teamHandover?' · '+[lead.teamHandover.location,lead.teamHandover.department,lead.teamHandover.memberName||'Unassigned'].filter(Boolean).join(' · '):''}{lead.addedBy?' · Added by '+lead.addedBy:''}</small>
    </div>
    <dl className="ep-lead-meta">
     <div><dt>Status</dt><dd><Badge variant="secondary">{lead.status}</Badge>{lead.handover&&<span className={'ep-lead-handover'+(['failed','retrying','no_recipient'].includes(lead.handover.state)?' ep-lead-bad':'')} data-handover={lead.handover.state}>{lead.handover.safeguarding?'Handle with care. ':''}{HANDOVER_STATES[lead.handover.state]||'Handover'}</span>}</dd></div>
     <div><dt>Time</dt><dd>{timeText(lead)}</dd></div>
     <div><dt>Received</dt><dd>{formatZonedDateTime(lead.createdAt)}</dd></div>
    </dl>
    <div className="ep-lead-actions">{lead.email&&<a className="ep-btn ep-small" href={'mailto:'+lead.email} aria-label={'Email '+name}>Email</a>}{lead.phone&&<a className="ep-btn ep-small" href={'tel:'+lead.phone} aria-label={'Call '+name}>Call</a>}<Button size="sm" variant="outline" aria-label={'Open '+name} onClick={()=>open(lead)}>Open</Button></div>
   </li>;})}</ul>}
   <p className="mt-3 text-xs text-muted-foreground">Counts reflect this view. Times are shown in {zoneLabel}. Date filters use GMT, so in summer they run one hour behind UK time.{data.limited?' Showing recent results only. Narrow the date range or search to find older leads.':''}</p>
  </>}
  {adding&&<AddLeadDialog workspace={workspace} onClose={()=>setAdding(false)} onSaved={async lead=>{setAdding(false);setNotice(lead?.name?'Lead added: '+lead.name+'.':'Lead added.');await load();}}/>}
  <QuickActions items={[{label:'Add lead',detail:'A callback request or an enquiry',icon:Plus,onClick:()=>{setNotice('');setAdding(true);}},{label:'Clear filters',detail:'Return to all lead records',icon:X,onClick:()=>setFilters(EMPTY)},{label:'Download all shown',detail:'Save this view as a spreadsheet (CSV)',icon:Download,onClick:()=>download(items),disabled:!items.length}]}/>
 </div>;
}
