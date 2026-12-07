// Spec v3.2 E1: Outlook-style calendar maths. Pure functions, no React, so the gate tests can check placement directly.
// A day column is drawn by local wall-clock minutes (0 to 1440) in the display timezone, so 10:00 sits at the same height
// on both sides of a BST change. Day keys are 'YYYY-MM-DD' strings in that timezone; weekday 0 is Sunday.
export const DAY_MINUTES=1440;
export const DEFAULT_START=7*60;
export const DEFAULT_END=21*60;
export const SLOT_MINUTES=30;
const pad=n=>String(n).padStart(2,'0');
const formatters=new Map();
function formatter(zone){
 if(!formatters.has(zone))formatters.set(zone,new Intl.DateTimeFormat('en-GB',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',weekday:'short'}));
 return formatters.get(zone);
}
const WEEKDAYS={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
export function validZone(zone,fallback='Europe/London'){try{formatter(String(zone||''));return String(zone);}catch{return fallback;}}
// Local date, minutes after midnight and weekday of an instant in a timezone.
export function zoneParts(instant,zone){
 const p=Object.fromEntries(formatter(zone).formatToParts(new Date(instant)).map(part=>[part.type,part.value]));
 const hour=Number(p.hour)%24;
 return {date:p.year+'-'+p.month+'-'+p.day,minutes:hour*60+Number(p.minute),weekday:WEEKDAYS[p.weekday]};
}
export const dayKeyOf=(instant,zone)=>zoneParts(instant,zone).date;
export function addDays(key,amount){const date=new Date(key+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+amount);return date.toISOString().slice(0,10);}
export const weekdayOf=key=>new Date(key+'T12:00:00Z').getUTCDay();
function offsetAt(ms,zone){const p=zoneParts(ms,zone),[y,m,d]=p.date.split('-').map(Number);return Date.UTC(y,m-1,d)+p.minutes*60000-Math.floor(ms/60000)*60000;}
// UTC milliseconds for a local wall-clock time. A time skipped by a clock change resolves to the instant after the gap;
// a repeated time resolves to its first occurrence.
export function zonedToUtc(key,minutes,zone){
 const [y,m,d]=key.split('-').map(Number),wall=Date.UTC(y,m-1,d)+minutes*60000;
 const before=wall-offsetAt(wall-43200000,zone),after=wall-offsetAt(wall+43200000,zone);
 const local=t=>{const p=zoneParts(t,zone);return p.date===key&&p.minutes===minutes;};
 const valid=[before,after].filter(local);
 return valid.length?Math.min(...valid):before;
}
export const dayStart=(key,zone)=>zonedToUtc(key,0,zone);
export const dayEnd=(key,zone)=>zonedToUtc(addDays(key,1),0,zone);
// Wall-clock position of [start,end) within one day column, or null when it does not touch that day.
export function placement(start,end,key,zone){
 const s=Date.parse(start),e=Date.parse(end),from=dayStart(key,zone),to=dayEnd(key,zone);
 if(!Number.isFinite(s)||!Number.isFinite(e)||e<=from||s>=to)return null;
 const top=s<=from?0:zoneParts(s,zone).minutes;
 let bottom=e>=to?DAY_MINUTES:zoneParts(e,zone).minutes;
 // The repeated hour when clocks go back can put the local end before the local start: fall back to real duration.
 if(bottom<=top)bottom=Math.min(DAY_MINUTES,top+Math.max(1,Math.round((Math.min(e,to)-Math.max(s,from))/60000)));
 return {top,height:bottom-top,startsBefore:s<from,endsAfter:e>to};
}
// Working hours are stored as 'D:HH:MM-HH:MM' in the callback timezone. Returns open [start,end] minute ranges for a
// display-timezone day, converting between zones when they differ.
export function openRanges(key,hours,hoursZone,displayZone){
 const ranges=[];
 for(const candidate of [addDays(key,-1),key,addDays(key,1)]){
  const weekday=weekdayOf(candidate);
  for(const rule of hours||[]){
   const m=String(rule).match(/^([0-6]):(\d\d):(\d\d)-(\d\d):(\d\d)$/);if(!m||Number(m[1])!==weekday)continue;
   const start=zonedToUtc(candidate,Number(m[2])*60+Number(m[3]),hoursZone),end=zonedToUtc(candidate,Number(m[4])*60+Number(m[5]),hoursZone);
   const place=placement(new Date(start).toISOString(),new Date(end).toISOString(),key,displayZone);
   if(place)ranges.push([place.top,place.top+place.height]);
  }
 }
 ranges.sort((a,b)=>a[0]-b[0]);
 const merged=[];for(const range of ranges){const last=merged.at(-1);if(last&&range[0]<=last[1])last[1]=Math.max(last[1],range[1]);else merged.push([...range]);}
 return merged;
}
// Closed hours: everything in the day that is not open. A closed day is one range covering 00:00 to 24:00.
export function closedRanges(open){const closed=[];let cursor=0;for(const [s,e] of open){if(s>cursor)closed.push([cursor,s]);cursor=Math.max(cursor,e);}if(cursor<DAY_MINUTES)closed.push([cursor,DAY_MINUTES]);return closed;}
// Side-by-side columns for overlapping blocks, as Outlook does.
export function layoutColumns(blocks){
 const sorted=[...blocks].sort((a,b)=>a.top-b.top||b.height-a.height),out=[];let group=[],groupEnd=-1;
 const close=()=>{const count=Math.max(1,...group.map(b=>b.column+1));group.forEach(b=>{b.columns=count;});group=[];};
 for(const block of sorted){
  if(block.top>=groupEnd&&group.length){close();groupEnd=-1;}
  const ends=[];group.forEach(b=>{ends[b.column]=Math.max(ends[b.column]??-1,b.top+b.height);});
  let column=0;while(ends[column]!==undefined&&ends[column]>block.top)column++;
  const placed={...block,column};group.push(placed);out.push(placed);groupEnd=Math.max(groupEnd,block.top+block.height);
 }
 if(group.length)close();
 return out;
}
export function statusTone(item){
 if(item.status==='Cancelled')return 'cancelled';
 if(item.status==='Scheduled'&&(!item.reservation||item.reservation==='reserved'))return 'confirmed';
 return 'awaiting';
}
export const STATUS_LABELS={confirmed:'Confirmed',awaiting:'Awaiting confirmation',cancelled:'Cancelled'};
export function viewDays(view,anchor){
 if(view==='day')return [anchor];
 const monday=addDays(anchor,-((weekdayOf(anchor)+6)%7));
 return Array.from({length:view==='workweek'?5:7},(_,i)=>addDays(monday,i));
}
export const stepDays=view=>view==='day'?1:7;
// Six Monday-first weeks covering the month of the anchor.
export function monthMatrix(anchor){
 const first=anchor.slice(0,8)+'01',start=addDays(first,-((weekdayOf(first)+6)%7));
 return Array.from({length:6},(_,w)=>Array.from({length:7},(_,d)=>addDays(start,w*7+d)));
}
export const addMonths=(key,amount)=>{const [y,m]=key.split('-').map(Number),date=new Date(Date.UTC(y,m-1+amount,1,12));return date.toISOString().slice(0,10);};
export const clock=minutes=>minutes>=DAY_MINUTES?'24:00':pad(Math.floor(minutes/60))+':'+pad(minutes%60);
export const ukDate=key=>key.slice(8,10)+'/'+key.slice(5,7)+'/'+key.slice(0,4);
export const shortDate=key=>key.slice(8,10)+'/'+key.slice(5,7);
const DAY_NAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
export const dayName=key=>DAY_NAMES[weekdayOf(key)];
export const MONTH_NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
export const monthLabel=key=>MONTH_NAMES[Number(key.slice(5,7))-1]+' '+key.slice(0,4);
// Minutes on the clicked slot, rounded down to the slot size.
export const slotFromOffset=(offset,pxPerMinute)=>Math.max(0,Math.min(DAY_MINUTES-SLOT_MINUTES,Math.floor(offset/pxPerMinute/SLOT_MINUTES)*SLOT_MINUTES));
// 'YYYY-MM-DDTHH:MM' for a datetime-local input, in a given timezone.
export function localInput(instant,zone){const p=zoneParts(instant,zone);return p.date+'T'+clock(p.minutes);}
// Position of the Today line, or null when now is not on that day.
export function nowMinutes(key,zone,now=Date.now()){const p=zoneParts(now,zone);return p.date===key?p.minutes:null;}
