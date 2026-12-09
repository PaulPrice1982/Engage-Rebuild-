import {useCallback,useEffect,useRef,useState} from 'react';
import {randomId} from '@/lib/randomId';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';

// Move a booked appointment to another free time (server/shared/booking-move.ts). Opened from a booking on Calendar
// and from the lead. Only the free times a visitor could book are offered, for the booking's own length. One request
// key per window, so a double click moves the booking once; a time taken meanwhile is refused and the times reload.
const localDay=(value,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));

/** @param {{workspace:any,booking:{id:string,start:string,timezone?:string,name?:string},onClose:()=>void,onMoved:(booking:any,message:string)=>any}} props */
export default function MoveBookingDialog({workspace,booking,onClose,onMoved}){
 const zone=booking.timezone||'Europe/London';
 const [date,setDate]=useState(()=>localDay(Date.parse(booking.start)>Date.now()?booking.start:Date.now(),zone));
 const [data,setData]=useState(null),[choice,setChoice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const key=useRef(randomId());
 const load=useCallback(async()=>{setLoading(true);setChoice('');try{const {data:result}=await base44.functions.invoke('manageInternalCalendar',{workspaceId:workspace.id,action:'moveTimes',bookingId:booking.id,date});setData(result);}catch(e){setData(null);setError(e?.response?.data?.error||e?.message||'Free times could not be loaded. Please try again.');}finally{setLoading(false);}},[workspace.id,booking.id,date]);
 useEffect(()=>{load();},[load]);
 const submit=async()=>{
  if(!choice||busy)return;setBusy(true);setError('');
  try{const {data:result}=await base44.functions.invoke('manageInternalCalendar',{workspaceId:workspace.id,action:'move',bookingId:booking.id,start:choice,idempotencyKey:key.current});await onMoved(result.booking,result.message||'Booking moved.');}
  catch(e){setError(e?.response?.data?.error||e?.message||'The booking could not be moved. Please try again.');key.current=randomId();setBusy(false);if((e?.status||e?.response?.status)===409)await load();}
 };
 const times=data?.times||[];
 return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Move booking</DialogTitle><DialogDescription>{(booking.name?booking.name+'. ':'')+'Now booked for '+(data?.current?.label||'its current time')+'. Choose a new free time; times are in '+(data?.zone||zone)+'.'}</DialogDescription></DialogHeader>
 <div className="space-y-4">
  <label className="block text-sm">Day<input type="date" className="w-full rounded-md border border-input bg-background p-2 text-sm" value={date} disabled={busy} onChange={e=>{setError('');setDate(e.target.value);}}/></label>
  {loading?<p role="status" className="text-sm text-muted-foreground">Checking free times…</p>:times.length?<fieldset className="space-y-2"><legend className="text-sm font-medium">Free times</legend><div className="flex flex-wrap gap-2">{times.map(time=><button key={time.start} type="button" aria-pressed={choice===time.start} disabled={busy} className={'rounded-md border px-3 py-1.5 text-sm '+(choice===time.start?'border-primary bg-primary text-primary-foreground':'border-input')} onClick={()=>setChoice(time.start)}>{time.label.replace(/^.* at /,'')}</button>)}</div></fieldset>:<p role="status" className="text-sm text-muted-foreground">{data?.reason||'No free times on this day. Choose another day.'}</p>}
  <p className="text-xs text-muted-foreground">The visitor is emailed the new time. A booking in a connected Outlook or Google diary is moved there too.</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Keep current time</Button><Button type="button" disabled={busy||!choice} onClick={submit}>{busy?'Moving…':'Move booking'}</Button></div>
 </div></DialogContent></Dialog>;
}
