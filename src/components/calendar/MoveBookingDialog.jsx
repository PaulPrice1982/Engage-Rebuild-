import {useCallback,useEffect,useRef,useState} from 'react';
import {randomId} from '@/lib/randomId';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import DateWords from '@/components/ui/date-words';

// Move a booked appointment to another free time (server/shared/booking-move.ts). Opened from a booking on Calendar
// and from the lead. Only the free times a visitor could book are offered, for the booking's own length. One request
// key per window, so a double click moves the booking once; a time taken meanwhile is refused and the times reload.
// Days and times are in the calendar's time zone, which the server gives with the first answer (it picks the
// booking's own day in that zone when no day has been chosen yet). The move is sent with the day it was chosen on, so
// the server refuses a time from any other day. The free times are one radio group: one Tab stop, arrow keys between
// times. When the window closes (Escape, Keep current time or a move), focus goes back to returnFocus(), the button
// that opened it or, when that has gone, the nearest sensible place the opener names.
const localDay=(value,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
// "Tue 8 Jan, 14:00": the day in the calendar's zone, the time as the server worded it (the business's 12 or 24 hour).
// Auditor N1: the server's refusal while the business has switched moving bookings off (403, MOVE_SWITCHED_OFF in
// server/shared/booking-move.ts). A page opened before the switch went off still offers Move booking; the window's first
// request (moveTimes) is then refused, so the window opens straight onto the reason as an alert, with no day or times,
// and tells the page (onSwitchedOff) so it hides Move booking and it cannot be pressed again.
const switchedOffError=e=>(e?.status||e?.response?.status)===403&&/^Move booking is switched off for this workspace\./.test(String(e?.response?.data?.error||''));
const shortChoice=(time,zone)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,weekday:'short',day:'numeric',month:'short'}).format(new Date(time.start))+', '+time.label.replace(/^.* at /,'');

/** @param {{workspace:any,booking:{id:string,start:string,timezone?:string,name?:string},onClose:()=>void,onMoved:(booking:any,message:string)=>any,returnFocus?:()=>void,onSwitchedOff?:()=>void}} props */
export default function MoveBookingDialog({workspace,booking,onClose,onMoved,returnFocus=undefined,onSwitchedOff=undefined}){
 // '' until the server has answered: it then gives the booking's day in the calendar's own zone.
 const [date,setDate]=useState('');
 const [data,setData]=useState(null),[choice,setChoice]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const key=useRef(randomId());
 // Only the latest request for times may change the window: an earlier answer arriving late is ignored.
 const generation=useRef(0);
 // The day whose times are shown. The first answer names the day the server chose; setting it must not ask again.
 const loadedDay=useRef('');
 // The generation of the last answer applied, and the day chosen now: a reload is skipped only when nothing is in
 // flight, and an answer for any other day than the one chosen now is dropped.
 const applied=useRef(0),currentDay=useRef(date);currentDay.current=date;
 // Set as the click happens, before React re-renders, so a double click sends one request.
 const sending=useRef(false);
 const timeRefs=useRef([]);
 const [switchedOff,setSwitchedOff]=useState(false);
 const refusedOff=useRef(onSwitchedOff);refusedOff.current=onSwitchedOff;
 const offRefusal=e=>{if(!switchedOffError(e))return false;setSwitchedOff(true);setData(null);setChoice('');refusedOff.current?.();return true;};
 // Focus back to the opener once the window has gone (after the dialog's own focus handling, which would leave it on
 // the page body because the window was not opened by a dialog trigger).
 const focusBack=useRef(returnFocus);focusBack.current=returnFocus;
 useEffect(()=>()=>{setTimeout(()=>focusBack.current?.(),30);},[]);
 // keepError: after a refused move (409) the reason stays on screen through the reload, so the person sees why the
 // move failed; it clears when they choose another day or time.
 const load=useCallback(async(day,{keepError=false}={})=>{
  const mine=++generation.current;setLoading(true);setChoice('');
  try{
   const {data:result}=await base44.functions.invoke('manageInternalCalendar',{workspaceId:workspace.id,action:'moveTimes',bookingId:booking.id,date:day});
   if(mine!==generation.current||(day&&(result?.date!==day||currentDay.current!==day)))return;
   applied.current=mine;if(!keepError)setError('');setData(result);loadedDay.current=String(result?.date||day||'');if(!day&&result?.date)setDate(result.date);
  }catch(e){if(mine!==generation.current)return;offRefusal(e);setData(null);setError(e?.response?.data?.error||e?.message||'Free times could not be loaded. Please try again.');}
  finally{if(mine===generation.current)setLoading(false);}
 },[workspace.id,booking.id]);
 useEffect(()=>{if(date&&date===loadedDay.current&&applied.current===generation.current)return;load(date);},[load,date]);
 const submit=async()=>{
  if(!choice||sending.current)return;sending.current=true;setBusy(true);setError('');
  try{const {data:result}=await base44.functions.invoke('manageInternalCalendar',{workspaceId:workspace.id,action:'move',bookingId:booking.id,start:choice,date:data?.date||date,idempotencyKey:key.current});await onMoved(result.booking,result.message||'Booking moved.');}
  catch(e){setError(e?.response?.data?.error||e?.message||'The booking could not be moved. Please try again.');key.current=randomId();sending.current=false;setBusy(false);if(offRefusal(e))return;if((e?.status||e?.response?.status)===409)await load(date,{keepError:true});}
 };
 const times=data?.times||[],zone=data?.timezone||booking.timezone||'Europe/London';
 const chosen=times.find(time=>time.start===choice);
 // Arrow keys move through the free times and choose one, as in any radio group; Home and End go to the ends.
 const onTimeKey=(event,index)=>{
  const keys={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1};
  let next=event.key in keys?(index+keys[event.key]+times.length)%times.length:event.key==='Home'?0:event.key==='End'?times.length-1:-1;
  if(next<0)return;event.preventDefault();setError('');setChoice(times[next].start);timeRefs.current[next]?.focus();
 };
 const tabStop=times.some(time=>time.start===choice)?choice:times[0]?.start;
 const now=switchedOff?'This booking keeps its current time.':data?.current?.label?'Now booked for '+data.current.label+(data.zone?' '+data.zone:'')+'.':'Checking the current time…';
 return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent className="max-h-[90vh] overflow-y-auto" onCloseAutoFocus={event=>{if(focusBack.current){event.preventDefault();focusBack.current();}}}><DialogHeader><DialogTitle>Move booking</DialogTitle><DialogDescription>{(booking.name?booking.name+'. ':'')+now+(data?.zone?' Choose a new free time; times are in '+data.zone+'.':'')}</DialogDescription></DialogHeader>
 <div className="space-y-4">
  {!switchedOff&&<>
  <label className="block text-sm">Day<DateWords><input type="date" className="w-full rounded-md border border-input bg-background p-2 text-sm" value={date||(data?.date||localDay(booking.start,zone))} disabled={busy} onChange={e=>{setError('');setDate(e.target.value);}}/></DateWords></label>
  {loading?<p role="status" className="text-sm text-muted-foreground">Checking free times…</p>:times.length?<fieldset className="space-y-2"><legend id="move-free-times" className="text-sm font-medium">Free times</legend><div role="radiogroup" aria-labelledby="move-free-times" className="flex flex-wrap gap-2">{times.map((time,index)=><button key={time.start} ref={el=>{timeRefs.current[index]=el;}} type="button" role="radio" aria-checked={choice===time.start} tabIndex={time.start===tabStop?0:-1} disabled={busy} className={'rounded-md border px-3 py-1.5 text-sm '+(choice===time.start?'border-primary bg-primary text-primary-foreground':'border-input')} onClick={()=>{setError('');setChoice(time.start);}} onKeyDown={event=>onTimeKey(event,index)}>{time.label.replace(/^.* at /,'')}</button>)}</div></fieldset>:!error&&<p role="status" className="text-sm text-muted-foreground">{data?.reason||'No free times on this day. Choose another day.'}</p>}
  <p className="text-xs text-muted-foreground">The visitor is emailed the new time straight away. Agree it with them first if you can. A booking in a connected Outlook or Google diary is moved there too.</p>
  </>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Keep current time</Button>{!switchedOff&&<Button type="button" disabled={busy||!choice} onClick={submit}>{busy?'Moving…':chosen?'Move to '+shortChoice(chosen,zone):'Move booking'}</Button>}</div>
 </div></DialogContent></Dialog>;
}
