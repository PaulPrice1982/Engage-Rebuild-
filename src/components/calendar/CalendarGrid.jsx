import {useEffect,useRef,useState} from 'react';
import {DAY_MINUTES,DEFAULT_START,STATUS_LABELS,addMonths,clock,closedRanges,dayKeyOf,dayName,layoutColumns,localInput,monthLabel,monthMatrix,nowMinutes,openRanges,placement,shortDate,slotFromOffset,statusTone,ukDate,zonedToUtc} from '@/lib/calendarGrid';
// Spec v3.2 E1: Outlook-style hours grid. 48px per hour; the scroll box shows 07:00 to 21:00 and scrolls to the full day.
export const PX_PER_MINUTE=0.8;
const px=minutes=>minutes*PX_PER_MINUTE+'px';
const HOURS=Array.from({length:24},(_,hour)=>hour);
// Everything drawn in one day column: bookings, blocked time and connected-calendar busy time, side by side where they overlap.
export function dayEvents(key,data,zone){
 const items=data?.items||[],live=items.filter(item=>item.status!=='Cancelled');
 const events=[];
 for(const item of items){const place=placement(item.start,item.end||item.start,key,zone);if(place)events.push({...place,kind:'booking',tone:statusTone(item),item});}
 for(const block of data?.blocks||[]){if(block.allDay)continue;const place=placement(block.start,block.end,key,zone);if(place)events.push({...place,kind:'block',block});}
 const seen=new Set();
 for(const period of data?.availability?.busy||[]){
  const id=period.start+'|'+period.end;if(seen.has(id)||live.some(item=>item.start===period.start))continue;seen.add(id);
  const place=placement(period.start,period.end,key,zone);if(place)events.push({...place,kind:'busy',period});
 }
 return layoutColumns(events.map(event=>({...event,height:Math.max(event.height,15)})));
}
export const allDayBlocks=(key,data,zone)=>(data?.blocks||[]).filter(block=>block.allDay&&placement(block.start,block.end,key,zone));
// Real start and end times in the display timezone, so a booking across midnight or a clock change still reads correctly.
function eventLabel(event,zone){
 const source=event.kind==='booking'?event.item:event.kind==='block'?event.block:event.period;
 return localInput(Date.parse(source.start),zone).slice(11)+' to '+localInput(Date.parse(source.end||source.start),zone).slice(11);
}
export function CalendarGrid({days,data,zone,hoursZone,today,onSlot,onOpenBooking,onOpenBlock}){
 const scroller=useRef(null),[now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return ()=>clearInterval(timer);},[]);
 useEffect(()=>{if(scroller.current)scroller.current.scrollTop=DEFAULT_START*PX_PER_MINUTE-10;},[days.length]);
 const slot=(key,minutes)=>{const instant=zonedToUtc(key,minutes,zone);onSlot({key,minutes,instant,displayLocal:localInput(instant,zone),hoursLocal:localInput(instant,hoursZone),hoursEndLocal:localInput(instant+3600000,hoursZone)});};
 return <div className="ep-cal" style={/** @type {any} */({'--ep-cal-days':days.length})}>
  <div className="ep-cal-head" role="row">
   <div className="ep-cal-gutter" aria-hidden="true"/>
   {days.map(key=>{const open=openRanges(key,data?.hours,hoursZone,zone),allDay=allDayBlocks(key,data,zone);return <div key={key} role="columnheader" className={'ep-cal-dayhead'+(key===today?' ep-cal-today':'')}>
    <span className="ep-cal-dayname">{dayName(key)}</span> <strong>{shortDate(key)}</strong>
    {!open.length&&<span className="ep-cal-closedtag">Closed</span>}
    {allDay.map(block=><button type="button" key={block.id} className="ep-cal-allday" onClick={()=>onOpenBlock(block)}>Unavailable all day</button>)}
   </div>;})}
  </div>
  <div className="ep-cal-scroll" ref={scroller} data-testid="calendar-scroll">
   <div className="ep-cal-body" style={{height:px(DAY_MINUTES)}}>
    <div className="ep-cal-gutter">{HOURS.map(hour=><span key={hour} className="ep-cal-hour" style={{top:px(hour*60)}}>{hour?clock(hour*60):''}</span>)}</div>
    {days.map(key=>{
     const open=openRanges(key,data?.hours,hoursZone,zone),closed=closedRanges(open),line=nowMinutes(key,zone,now),allDay=allDayBlocks(key,data,zone);
     return <div key={key} className="ep-cal-day" data-day={key} aria-label={dayName(key)+' '+ukDate(key)}>
      {closed.map(([s,e])=><div key={'c'+s} className="ep-cal-closed" data-closed={clock(s)+'-'+clock(e)} style={{top:px(s),height:px(e-s)}}/>)}
      {allDay.map(block=><div key={'a'+block.id} className="ep-cal-blocked ep-cal-blocked-day" style={{top:0,height:px(DAY_MINUTES)}}/>)}
      <div className="ep-cal-hit" title="Click to add a booking or block time" onClick={event=>{const rect=event.currentTarget.getBoundingClientRect?.();slot(key,slotFromOffset(rect?event.clientY-rect.top:0,PX_PER_MINUTE));}}/>
      {dayEvents(key,data,zone).map(event=>{
       const style={top:px(event.top),height:px(event.height),left:`calc(${event.column} * 100% / ${event.columns})`,width:`calc(100% / ${event.columns} - 3px)`},time=eventLabel(event,zone);
       if(event.kind==='booking')return <button type="button" key={'b'+event.item.id} data-kind="booking" data-booking-id={event.item.id} data-tone={event.tone} data-top={event.top} data-height={event.height} className={'ep-cal-event ep-cal-'+event.tone+(event.height<60?' ep-cal-compact':'')} style={style} aria-label={time+', '+event.item.name+', '+event.item.service+', '+STATUS_LABELS[event.tone]} onClick={()=>onOpenBooking(event.item)}><strong>{event.item.name}</strong><span>{event.item.service}</span><span className="ep-cal-time">{time}</span></button>;
       if(event.kind==='block')return <button type="button" key={'k'+event.block.id} data-kind="block" data-top={event.top} data-height={event.height} className={'ep-cal-event ep-cal-blocked'+(event.height<60?' ep-cal-compact':'')} style={style} aria-label={time+', unavailable'} onClick={()=>onOpenBlock(event.block)}><strong>Unavailable</strong>{event.block.note&&<span>{event.block.note}</span>}<span className="ep-cal-time">{time}</span></button>;
       return <div key={'u'+event.period.start} data-kind="busy" data-top={event.top} data-height={event.height} className="ep-cal-event ep-cal-busy" style={style} aria-label={time+', busy'}><strong>Busy</strong></div>;
      })}
      {line!==null&&<div className="ep-cal-now" data-now={line} style={{top:px(line)}} aria-label={'Now, '+clock(line)}/>}
     </div>;
    })}
   </div>
  </div>
 </div>;
}
export function MiniMonth({anchor,days,today,onPick}){
 const [shown,setShown]=useState(anchor);
 useEffect(()=>{setShown(anchor);},[anchor]);
 const weeks=monthMatrix(shown),month=shown.slice(0,7);
 return <div className="ep-cal-mini" aria-label="Jump to a date">
  <div className="ep-cal-mini-head"><button type="button" aria-label="Previous month" onClick={()=>setShown(addMonths(shown,-1))}>‹</button><strong>{monthLabel(shown)}</strong><button type="button" aria-label="Next month" onClick={()=>setShown(addMonths(shown,1))}>›</button></div>
  <div className="ep-cal-mini-grid" role="grid">
   {['M','T','W','T','F','S','S'].map((d,i)=><span key={i} className="ep-cal-mini-dow" aria-hidden="true">{d}</span>)}
   {weeks.flat().map(key=><button type="button" key={key} aria-label={ukDate(key)} aria-pressed={days.includes(key)} className={(key.slice(0,7)!==month?'ep-cal-mini-out ':'')+(days.includes(key)?'ep-cal-mini-on ':'')+(key===today?'ep-cal-mini-today':'')} onClick={()=>onPick(key)}>{Number(key.slice(8,10))}</button>)}
  </div>
 </div>;
}
export function CalendarLegend(){
 return <ul className="ep-cal-legend" aria-label="Key">
  {[['open','Open'],['closed','Closed'],['confirmed','Confirmed'],['awaiting','Awaiting confirmation'],['cancelled','Cancelled'],['blocked','Unavailable'],['busy','Busy in a connected calendar']].map(([tone,label])=><li key={tone}><span className={'ep-cal-swatch ep-cal-swatch-'+tone}/>{label}</li>)}
 </ul>;
}
export const todayKey=zone=>dayKeyOf(Date.now(),zone);
