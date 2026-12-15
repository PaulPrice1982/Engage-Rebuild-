import {useState} from 'react';
import {base44} from '@/api/base44Client';
import {Switch} from '@/components/ui/switch';

// The Move booking switch (build six, 15/12/2026): "Let your team move bookings", on Calendar under Moving bookings.
// On for every workspace unless the business switches it off (the server reads a missing setting as on). Saved with
// manageInternalCalendar setMoveSwitch, which only the business's own owner or admins may use; it is audited. While it
// is off, Move booking is hidden on Calendar, on leads and on callback leads (each says why instead), and the server
// refuses any move. Detent staff see it read-only (readOnly), here on Calendar and in their Staff controls card, so
// staff and the customer see the same setting; the server refuses a change from staff.
const changedText=value=>{const date=new Date(value);if(!Number.isFinite(date.getTime()))return '';return date.toLocaleDateString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/London'})+' '+date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});};

/** @param {{workspace:any,enabled:boolean,changed?:{at?:string,by?:string}|null,readOnly?:boolean,onSaved?:(enabled:boolean,changed:any)=>any}} props */
export default function BookingMoveSwitch({workspace,enabled,changed=null,readOnly=false,onSaved=undefined}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const on=enabled!==false,id='booking-move-'+workspace.id,when=changed?.at?changedText(changed.at):'';
 const change=async next=>{
  setBusy(true);setError('');setNotice('');
  try{
   const {data}=await base44.functions.invoke('manageInternalCalendar',{workspaceId:workspace.id,action:'setMoveSwitch',on:next});
   await onSaved?.(data.enabled===true,data.changed||null);
   // 15/12/2026 QA: just "Saved." either way, as the On or Off line above it already says what the switch does now.
   setNotice('Saved.');
  }catch(e){setError(e?.response?.data?.error||'The change could not be saved. Please retry.');}
  finally{setBusy(false);}
 };
 return <section className="ep-card space-y-2 md:p-6" aria-labelledby={id+'-title'} data-booking-move-switch="">
  <h2 id={id+'-title'} className="font-semibold">Moving bookings</h2>
  {/* 15/12/2026 QA: the console's own on/off switch (Radix, role switch, aria-checked), named by its label text and
      described by the line under it. The whole label is clickable and at least 44px tall, so it is easy to tap. */}
  <label htmlFor={id} className={'-mx-2 flex min-h-11 items-start gap-3 rounded-md px-2 py-2 text-sm'+(readOnly||busy?'':' cursor-pointer hover:bg-muted/50')} data-move-switch-label="">
   <Switch id={id} className="mt-0.5" checked={on} disabled={readOnly||busy} aria-labelledby={id+'-name'} aria-describedby={id+'-help'} onCheckedChange={next=>change(next===true)}/>
   <span><strong id={id+'-name'}>Let your team move bookings</strong><br/><span id={id+'-help'} className="text-muted-foreground">Owners and admins can move a confirmed booking to another free time, and the visitor is emailed the new time.</span></span>
  </label>
  <p className="text-sm">{on?'On: Move booking is offered on Calendar and Leads for bookings that can be moved.':'Off: Move booking is hidden on Calendar and Leads, and no booking can be moved.'}</p>
  {readOnly&&<p className="text-xs text-muted-foreground">This is the customer's choice. Only the business's owner or an admin can change it.</p>}
  {when&&<p className="text-xs text-muted-foreground">Last changed {when}{changed?.by?' by '+changed.by:''}.</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </section>;
}
