import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';

// How appointment requests are handled: the customer's own choice (one per workspace, audited). Booking options
// (09/12/2026): one setting with three options, in Enquiry setup under How visitors book.
//  - Enquiry form only: collect details with a form, your team confirms a time.
//  - Book into our Outlook diary (or Google diary, or Engage calendar): visitors pick a real free time. Offered only once
//    the diary is connected and Engage can read it; otherwise it says why it is unavailable.
//  - Send my booking link: after the assistant's questions, a Book button opens the business's own booking page in a new
//    tab. The page address (https only) and the button wording are saved with the choice.
// Detent staff see it read-only in the staff console (WorkspaceConsole); the server refuses a change from staff.
export const HANDLING_OPTIONS=[
 {value:'enquiry',label:'Enquiry form only',help:'Collect details with a form (your team confirms). No times are ever offered. Visitors fill in the enquiry form, your team gets the handover email and the request appears in the Command Centre, and you arrange the time with them.'},
 {value:'diary',label:'Book into our Outlook diary',help:'Visitors pick a real free time and the appointment is written straight into your connected Outlook diary. Callbacks are booked the same way.'},
 {value:'link',label:'Send my booking link',help:'Send your booking link. After your questions, the assistant gives a Book button that opens your own booking page in a new tab. Nothing about the visitor is added to the address, and each click is shown on the conversation.'},
];
export const whenText=value=>{const date=new Date(value);if(!Number.isFinite(date.getTime()))return '';return date.toLocaleDateString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/London'})+' '+date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});};
// The same check the server makes (server/shared/booking-method.ts bookingLinkUrl and privateBookingHost): a full https
// address on a public name, never an IP address, localhost or a name used only inside a private network.
const PRIVATE_SUFFIXES=['.local','.internal','.localhost','.lan','.home.arpa'];
const NUMERIC_LABEL=/^(0x[0-9a-f]*|[0-9]+)$/i;
export const privateLinkHost=hostname=>{const host=String(hostname||'').trim().toLowerCase();if(!host||host.endsWith('.')||host.startsWith('[')||host.includes(':'))return true;const labels=host.split('.');if(labels.length<2||labels.some(label=>!label)||NUMERIC_LABEL.test(labels[labels.length-1])||labels.every(label=>NUMERIC_LABEL.test(label)))return true;return host==='localhost'||PRIVATE_SUFFIXES.some(suffix=>host.endsWith(suffix));};
export const LINK_NOT_SECURE='Use the full secure address, starting https://';
export const LINK_NOT_PUBLIC='Use your public booking page address. An IP address, localhost or an address on your own network (such as .local, .internal or .lan) cannot be used.';
export const linkProblem=value=>{let url;try{url=new URL(String(value||'').trim());}catch{return LINK_NOT_SECURE;}if(url.protocol!=='https:'||url.username||url.password)return LINK_NOT_SECURE;return privateLinkHost(url.hostname)?LINK_NOT_PUBLIC:'';};
export const secureLink=value=>!linkProblem(value);

// The plain summary of the choice, shared with the Detent staff console (read-only there).
// The diary option names the connected diary: Outlook (the default wording), Google or Engage's own calendar.
export const diaryLabel=provider=>provider==='google-calendar'?'Book into our Google diary':provider==='internal'?'Book into our Engage calendar':'Book into our Outlook diary';
export const diaryHelp=provider=>provider==='google-calendar'?'Visitors pick a real free time and the appointment is written straight into your connected Google diary. Callbacks are booked the same way.':provider==='internal'?'Visitors pick a real free time from your Engage calendar and it is booked there. Callbacks are booked the same way.':'Visitors pick a real free time and the appointment is written straight into your connected Outlook diary. Callbacks are booked the same way.';
const labelFor=(option,provider)=>option.value==='diary'?diaryLabel(provider):option.label;
// The choice shown: the three-way choice the server works out (an older saved setup included), else the saved one.
const choiceOf=handling=>handling?.choice||handling?.chosen||'';
export function handlingSummary(handling){
 if(!handling)return '';
 const value=choiceOf(handling);
 const chosen=HANDLING_OPTIONS.find(option=>option.value===value);
 const now=value==='link'?(handling.linkReady?'Visitors get a Book button that opens your booking page.':'No booking page address is saved yet, so visitors get the enquiry form.'):handling.effective==='diary'?'Visitors can choose a free time.':'Visitors get the enquiry form; no times are offered.';
 return (chosen?labelFor(chosen,handling.provider):'Not chosen yet')+'. '+now;
}

// First look 08/12: set in Enquiry setup (How visitors book, embedded) and shown read-only to Detent staff. The Calendar
// page no longer repeats it; it links to Enquiry setup. onChange tells the parent the new choice once it is saved.
export default function AppointmentHandling({workspace,refresh=0,readOnly:readOnlyProp=false,embedded=false,onChange=undefined}){
 // The choice is the customer's: wherever it appears, Detent staff see it read-only (the server refuses a change).
 const [staffView,setStaffView]=useState(false);const readOnly=readOnlyProp||staffView;
 const [handling,setHandling]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 // The booking link being entered: shown once Send my booking link is picked, and saved with the choice.
 const [linkPicked,setLinkPicked]=useState(false),[linkUrl,setLinkUrl]=useState(''),[linkLabel,setLinkLabel]=useState('');
 const show=useCallback(next=>{setHandling(next);setLinkUrl(next?.link?.url||'');setLinkLabel(next?.link?.url?next.link.label||'':'');},[]);
 const load=useCallback(async()=>{try{const {data}=await base44.functions.invoke('manageCallbacks',{workspaceId:workspace.id,action:'handling'});show(data.handling);setStaffView(data.staffView===true);}catch(e){setError(e?.response?.data?.error||'How appointment requests are handled could not be loaded.');}},[workspace.id,show]);
 useEffect(()=>{load();},[load,refresh]);
 const save=async(value,link=undefined)=>{setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageCallbacks',{workspaceId:workspace.id,action:'setHandling',value,...(link?{link}:{})});show(data.handling);setLinkPicked(false);onChange?.(data.handling);setNotice(value==='diary'?'Saved. Engage read your diary successfully, so visitors can now choose a free time.':value==='link'?'Saved. Visitors now get a Book button that opens your booking page in a new tab.':'Saved. Visitors now get the enquiry form and no times are offered.');}catch(e){setError(e?.response?.data?.error||'The change could not be saved. Please retry.');}finally{setBusy(false);}};
 // The diary and the form are saved as soon as they are chosen. The link needs its address first, so choosing it shows
 // the address and wording boxes; a link already saved is used straight away.
 const choose=value=>{if(value==='link'&&!handling?.linkReady){setLinkPicked(true);setError('');setNotice('');return;}setLinkPicked(false);save(value);};
 if(!handling)return <p role="status" className="text-sm text-muted-foreground">{error||'Loading how appointment requests are handled…'}</p>;
 const diaryReady=!!handling.provider;
 const selected=linkPicked?'link':choiceOf(handling);
 const linkError=linkUrl?linkProblem(linkUrl):'',linkBad=!!linkError;
 const fieldId='appointment-link-'+workspace.id;
 // QA F11 (15/12/2026): min-w-0, because a fieldset is never narrower than its widest line by default, which pushed the
 // staff controls card (and the whole page) sideways; the option rows wrap their words instead.
 return <fieldset className={(embedded?'ep-enq-handling space-y-3':'ep-card space-y-3 md:p-6')+' min-w-0 max-w-full'} aria-label="How appointment requests are handled">
  <legend className={embedded?'font-semibold':'font-display text-2xl'}>How appointment requests are handled</legend>
  {embedded&&!readOnly&&<p className="text-xs text-muted-foreground">Choose one of three. It is saved as soon as you choose (your booking link once you save its address) and applies to the chat window and voice conversations alike.</p>}
  {handling.unavailable&&<p role="alert" className="text-sm text-destructive">Your {handling.diary||'Outlook'} diary has needed reconnecting since {whenText(handling.unavailable.at)}, so visitors are getting the enquiry form and no times are offered. Reconnect it on the Calendar page under Calendar connections; your choice is kept and booking starts again once it is reconnected.</p>}
  {HANDLING_OPTIONS.map(option=>{const disabled=readOnly||busy||(option.value==='diary'&&!diaryReady);return <label key={option.value} className="flex min-w-0 gap-3 text-sm">
   <input type="radio" name={'appointment-handling-'+workspace.id} value={option.value} checked={selected===option.value} disabled={disabled} onChange={()=>choose(option.value)}/>
   <span className="min-w-0 break-words"><strong>{labelFor(option,handling.provider)}</strong><br/><span className="text-muted-foreground">{option.value==='diary'?diaryHelp(handling.provider):option.help}</span>{option.value==='diary'&&!diaryReady&&<><br/><span className="text-muted-foreground">Not available yet: {handling.diaryReason}</span></>}</span>
  </label>;})}
  {selected==='link'&&(readOnly
   ?<p className="text-sm">Booking page: {handling.link?.url?<span className="break-all">{handling.link.url}</span>:'none saved'}{handling.link?.url?' (button: '+(handling.link.label||'Book your appointment')+')':''}</p>
   :<div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Your booking link">
    <label className="space-y-1 text-sm" htmlFor={fieldId}><span className="font-medium">Booking page address</span>
     <input id={fieldId} className="block w-full rounded-md border px-3 py-2" type="url" inputMode="url" placeholder="https://" value={linkUrl} maxLength={500} disabled={busy} onChange={event=>setLinkUrl(event.target.value)}/></label>
    <label className="space-y-1 text-sm" htmlFor={fieldId+'-label'}><span className="font-medium">Button wording</span>
     <input id={fieldId+'-label'} className="block w-full rounded-md border px-3 py-2" placeholder="Book your appointment" value={linkLabel} maxLength={60} disabled={busy} onChange={event=>setLinkLabel(event.target.value)}/></label>
    {linkBad&&<p role="alert" className="text-xs text-destructive sm:col-span-2">{linkError}</p>}
    <div className="sm:col-span-2"><button type="button" className="rounded-md border px-3 py-1.5 text-sm font-medium" disabled={busy||!linkUrl||linkBad} onClick={()=>save('link',{url:linkUrl.trim(),label:linkLabel})}>Save booking link</button></div>
   </div>)}
  {selected==='diary'&&handling.link?.url&&<p className="text-sm" data-diary-saved-link="">Saved booking link (read only): <span className="break-all">{handling.link.url}</span> (button: {handling.link.label||'Book your appointment'}). Steps in your conversation flow set to Send booking link still use it; every other step books into your diary. To change it, choose Send my booking link and save a new address.</p>}
  <p className="break-words text-sm">{handlingSummary(handling)}</p>
  {handling.changed_at&&<p className="text-xs text-muted-foreground">Last changed {whenText(handling.changed_at)}{handling.changed_by?' by '+handling.changed_by:''}.</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </fieldset>;
}
