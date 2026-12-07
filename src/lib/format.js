export function formatDate(value,prefs={}){
 if(!value)return 'Not set';const date=new Date(value);if(!Number.isFinite(date.getTime()))return 'Not set';
 const parts=Object.fromEntries(new Intl.DateTimeFormat(prefs.regional_locale||'en-GB',{timeZone:prefs.display_timezone||'Europe/London',day:'2-digit',month:'2-digit',year:'numeric'}).formatToParts(date).map(part=>[part.type,part.value]));
 return (prefs.date_format==='month_day_year'?[parts.month,parts.day,parts.year]:prefs.date_format==='year_month_day'?[parts.year,parts.month,parts.day]:[parts.day,parts.month,parts.year]).join(prefs.date_format==='year_month_day'?'-':'/');
}
export function formatDateTime(value,prefs={}){
 if(!value)return 'Not set';const date=new Date(value);if(!Number.isFinite(date.getTime()))return 'Not set';
 return formatDate(value,prefs)+' '+new Intl.DateTimeFormat(prefs.regional_locale||'en-GB',{timeZone:prefs.display_timezone||'Europe/London',hour:'numeric',minute:'2-digit',hour12:prefs.time_format!=='24'}).format(date);
}
