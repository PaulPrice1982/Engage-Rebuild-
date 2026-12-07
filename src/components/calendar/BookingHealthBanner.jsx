import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
// v0.7 booking reliability: what needs attention about bookings, shown in the Command Centre (Calendar and Leads) and,
// with staff, on the customer's care page in the staff console. Shows nothing when all is well.
//  - the connected diary needs reconnecting (visitors are offered the enquiry form until it is);
//  - bookings the diary has not confirmed yet (they are checked again automatically);
//  - handover emails that could not be sent after every retry.
const NAMES={outlook:'Microsoft 365 Outlook diary','google-calendar':'Google Calendar'};
export default function BookingHealthBanner({workspace,staff=false}){
 const [state,setState]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let live=true;base44.functions.invoke('manageCallbacks',{workspaceId:workspace.id,action:'bookingHealth'}).then(r=>{if(live)setState(r.data);}).catch(()=>{});return()=>{live=false;};},[workspace.id]);
 const reconnect=async()=>{const provider=state?.calendar?.provider||'outlook';setBusy(true);setError('');try{const response=await fetch('/api/oauth/'+provider+'/start?returnTo='+encodeURIComponent(window.location.pathname+window.location.search),{credentials:'include'});const result=await response.json();if(!response.ok)throw Error(result.error);window.location.assign(result.url);}catch(e){setError(e?.message||'Reconnecting is unavailable just now.');setBusy(false);}};
 if(!state)return null;
 const broken=state.calendar?.state==='reconnect_needed',name=NAMES[state.calendar?.provider]||'connected diary';
 const since=state.calendar?.since?new Date(state.calendar.since).toLocaleString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}):'';
 if(!broken&&!state.unconfirmed&&!state.handover_failed)return null;
 return <div className="space-y-2" data-warning="booking-health">
  {broken&&<div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"><p><strong>{staff?'The customer’s '+name+' needs reconnecting.':'Your '+name+' needs reconnecting.'}</strong> {staff?'Booking into the diary is paused: visitors are offered the enquiry form and the team arranges times. The customer has been emailed.':'Until it is reconnected, the website assistant cannot book appointments or callbacks into it. Visitors are offered the enquiry form instead, and their requests appear in Leads.'}{since?' Since '+since+' (UK time).':''}</p>
   {!staff&&<><Button size="sm" className="mt-2" disabled={busy} onClick={reconnect}>{busy?'Opening…':'Reconnect diary'}</Button><p className="mt-1 text-xs">Sign in with the same Microsoft or Google account as before.</p></>}{error&&<p role="alert" className="mt-1 text-xs">{error}</p>}</div>}
  {!!state.unconfirmed&&<p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><strong>{state.unconfirmed} {state.unconfirmed===1?'booking is':'bookings are'} not yet confirmed by the diary.</strong> {staff?'They are checked again automatically; the customer is emailed if the checks stop.':'They are checked again automatically every few minutes. If a check cannot confirm one, you will be emailed. You can also open it in Leads and choose Recover.'}</p>}
  {!!state.handover_failed&&<p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><strong>{state.handover_failed} handover {state.handover_failed===1?'email':'emails'} could not be sent.</strong> {staff?'Every retry failed; the customer has been alerted.':'The details are safe in Leads. Open the request to contact the visitor, and use Resend to try the email again.'}</p>}
 </div>;
}
