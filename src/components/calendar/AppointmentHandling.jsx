import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';

// How appointment requests are handled: the customer's own choice (one per workspace, audited). "Book into our Outlook
// diary" is offered only once the diary is connected and Engage can read it; otherwise it says why it is unavailable.
// Detent staff see it read-only in the staff console (WorkspaceConsole); the server refuses a change from staff.
export const HANDLING_OPTIONS=[
 {value:'diary',label:'Book into our Outlook diary',help:'Visitors pick a real free time and the appointment is written straight into your connected Outlook diary. Callbacks are booked the same way.'},
 {value:'enquiry',label:'Enquiry form only',help:'No times are ever offered. Visitors fill in the enquiry form, your team gets the handover email and the request appears in the Command Centre, and you arrange the time with them.'},
];
export const whenText=value=>{const date=new Date(value);if(!Number.isFinite(date.getTime()))return '';return date.toLocaleDateString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/London'})+' '+date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});};

// The plain summary of the choice, shared with the Detent staff console (read-only there).
// The diary option names the connected diary: Outlook (the default wording), Google or Engage's own calendar.
export const diaryLabel=provider=>provider==='google-calendar'?'Book into our Google diary':provider==='internal'?'Book into our Engage calendar':'Book into our Outlook diary';
export const diaryHelp=provider=>provider==='google-calendar'?'Visitors pick a real free time and the appointment is written straight into your connected Google diary. Callbacks are booked the same way.':provider==='internal'?'Visitors pick a real free time from your Engage calendar and it is booked there. Callbacks are booked the same way.':'Visitors pick a real free time and the appointment is written straight into your connected Outlook diary. Callbacks are booked the same way.';
const labelFor=(option,provider)=>option.value==='diary'?diaryLabel(provider):option.label;
export function handlingSummary(handling){
 if(!handling)return '';
 const chosen=HANDLING_OPTIONS.find(option=>option.value===handling.chosen);
 const now=handling.effective==='diary'?'Visitors can choose a free time.':'Visitors get the enquiry form; no times are offered.';
 return (chosen?labelFor(chosen,handling.provider):'Not chosen yet')+'. '+now;
}

// First look 08/12: set in Enquiry setup (How visitors book, embedded) and shown read-only to Detent staff. The Calendar
// page no longer repeats it; it links to Enquiry setup. onChange tells the parent the new choice once it is saved.
export default function AppointmentHandling({workspace,refresh=0,readOnly:readOnlyProp=false,embedded=false,onChange=undefined}){
 // The choice is the customer's: wherever it appears, Detent staff see it read-only (the server refuses a change).
 const [staffView,setStaffView]=useState(false);const readOnly=readOnlyProp||staffView;
 const [handling,setHandling]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=useCallback(async()=>{try{const {data}=await base44.functions.invoke('manageCallbacks',{workspaceId:workspace.id,action:'handling'});setHandling(data.handling);setStaffView(data.staffView===true);}catch(e){setError(e?.response?.data?.error||'How appointment requests are handled could not be loaded.');}},[workspace.id]);
 useEffect(()=>{load();},[load,refresh]);
 const choose=async value=>{setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageCallbacks',{workspaceId:workspace.id,action:'setHandling',value});setHandling(data.handling);onChange?.(data.handling);setNotice(value==='diary'?'Saved. Engage read your diary successfully, so visitors can now choose a free time.':'Saved. Visitors now get the enquiry form and no times are offered.');}catch(e){setError(e?.response?.data?.error||'The change could not be saved. Please retry.');}finally{setBusy(false);}};
 if(!handling)return <p role="status" className="text-sm text-muted-foreground">{error||'Loading how appointment requests are handled…'}</p>;
 const diaryReady=!!handling.provider;
 return <fieldset className={embedded?'ep-enq-handling space-y-3':'ep-card space-y-3 md:p-6'} aria-label="How appointment requests are handled">
  <legend className={embedded?'font-semibold':'font-display text-2xl'}>How appointment requests are handled</legend>
  {embedded&&!readOnly&&<p className="text-xs text-muted-foreground">Saved as soon as you choose. It applies to the chat window and voice conversations alike.</p>}
  {handling.unavailable&&<p role="alert" className="text-sm text-destructive">Your {handling.diary||'Outlook'} diary has needed reconnecting since {whenText(handling.unavailable.at)}, so visitors are getting the enquiry form and no times are offered. Reconnect it on the Calendar page under Calendar connections; your choice is kept and booking starts again once it is reconnected.</p>}
  {HANDLING_OPTIONS.map(option=>{const disabled=readOnly||busy||(option.value==='diary'&&!diaryReady);return <label key={option.value} className="flex gap-3 text-sm">
   <input type="radio" name={'appointment-handling-'+workspace.id} value={option.value} checked={handling.chosen===option.value} disabled={disabled} onChange={()=>choose(option.value)}/>
   <span><strong>{labelFor(option,handling.provider)}</strong><br/><span className="text-muted-foreground">{option.value==='diary'?diaryHelp(handling.provider):option.help}</span>{option.value==='diary'&&!diaryReady&&<><br/><span className="text-muted-foreground">Not available yet: {handling.diaryReason}</span></>}</span>
  </label>;})}
  <p className="text-sm">{handlingSummary(handling)}</p>
  {handling.changed_at&&<p className="text-xs text-muted-foreground">Last changed {whenText(handling.changed_at)}{handling.changed_by?' by '+handling.changed_by:''}.</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </fieldset>;
}
