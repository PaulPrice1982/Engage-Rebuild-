export function formatDate(value,prefs={}){
 if(!value)return 'Not set';const date=new Date(value);if(!Number.isFinite(date.getTime()))return 'Not set';
 const parts=Object.fromEntries(new Intl.DateTimeFormat(prefs.regional_locale||'en-GB',{timeZone:prefs.display_timezone||'Europe/London',day:'2-digit',month:'2-digit',year:'numeric'}).formatToParts(date).map(part=>[part.type,part.value]));
 return (prefs.date_format==='month_day_year'?[parts.month,parts.day,parts.year]:prefs.date_format==='year_month_day'?[parts.year,parts.month,parts.day]:[parts.day,parts.month,parts.year]).join(prefs.date_format==='year_month_day'?'-':'/');
}
export function formatDateTime(value,prefs={}){
 if(!value)return 'Not set';const date=new Date(value);if(!Number.isFinite(date.getTime()))return 'Not set';
 return formatDate(value,prefs)+' '+new Intl.DateTimeFormat(prefs.regional_locale||'en-GB',{timeZone:prefs.display_timezone||'Europe/London',hour:prefs.time_format==='12'?'numeric':'2-digit',minute:'2-digit',hour12:prefs.time_format==='12'}).format(date);// v0.7 QA D6: 24-hour unless the workspace chose 12-hour
}
// v0.7 D6/D7: a booked or requested time with its zone name (GMT or BST in the UK), for Leads and the requests list in
// Conversations: formatDateTime plus the short zone name of the workspace time zone.
// A booked time in the booking's own calendar zone, with the year and "UK time" wording, 12 or 24 hour as the
// workspace chose: "Tuesday 8 January 2030, 14:00 UK time".
export const zoneWords=zone=>{const name=String(zone||'Europe/London');return name==='Europe/London'?'UK time':name.replace(/_/g,' ')+' time';};
export function formatBookingTime(value,zone,prefs={}){
 if(!value)return 'Not set';const date=new Date(value);if(!Number.isFinite(date.getTime()))return 'Not set';
 const timeZone=zone||'Europe/London',hour12=prefs.time_format==='12';
 const day=new Intl.DateTimeFormat('en-GB',{timeZone,weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(date);
 const time=new Intl.DateTimeFormat('en-GB',{timeZone,hour:hour12?'numeric':'2-digit',minute:'2-digit',hour12}).format(date);
 return day+', '+time+' '+zoneWords(timeZone);
}
export function formatZonedDateTime(value,prefs={}){
 const text=formatDateTime(value,prefs);if(text==='–')return text;
 try{const zone=new Intl.DateTimeFormat('en-GB',{timeZone:prefs.display_timezone||'Europe/London',timeZoneName:'short'}).formatToParts(new Date(value)).find(part=>part.type==='timeZoneName')?.value;return zone?text+' '+zone:text;}catch{return text;}
}
