// A native date or datetime-local field shows its value in the browser's language, so a UK owner whose browser is set to
// English (United States) sees 12/17/2026. These words are shown beside every such field in the consoles (DateWords,
// src/components/ui/date-words.jsx), in UK form, so the field's own format no longer matters (QA 15/12/2026).
// The field's value is a calendar date ("2026-12-17") or a wall-clock time ("2026-12-17T14:30") that is already in the
// zone the form states, so it is worded as it stands, never converted; a zone, when given, is named after the time.
const WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
// "Europe/London" is "UK time", any other zone its name ("America/New York time"), as elsewhere in the console.
export const zoneName=zone=>{const name=String(zone||'').trim();return !name?'':name==='Europe/London'?'UK time':name.replace(/_/g,' ')+' time';};
// The parts of "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", or null when it is not a real date and time.
function parts(value){
 const match=/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(value||'').trim());if(!match)return null;
 const [year,month,day]=[Number(match[1]),Number(match[2]),Number(match[3])],date=new Date(Date.UTC(year,month-1,day));
 if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
 const hour=match[4]===undefined?null:Number(match[4]),minute=match[5]===undefined?null:Number(match[5]);
 if(hour!==null&&(hour>23||minute>59))return null;
 return {year,month,day,weekday:date.getUTCDay(),hour,minute};
}
// "Thursday 17 December 2026" (short: "Thu 17 Dec 2026"), or '' for an empty or impossible date.
export function dateWords(value,{short=false}={}){
 const p=parts(value);if(!p)return '';
 const weekday=WEEKDAYS[p.weekday],month=MONTHS[p.month-1];
 return (short?weekday.slice(0,3):weekday)+' '+p.day+' '+(short?month.slice(0,3):month)+' '+p.year;
}
// "Thu 17 Dec 2026, 14:30", with the zone named when given ("Thu 17 Dec 2026, 14:30 UK time"), or '' when incomplete.
export function dateTimeWords(value,zone=''){
 const p=parts(value);if(!p||p.hour===null)return '';
 const words=dateWords(value,{short:true})+', '+String(p.hour).padStart(2,'0')+':'+String(p.minute).padStart(2,'0'),named=zoneName(zone);
 return named?words+' '+named:words;
}
