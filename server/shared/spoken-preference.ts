import {zoneParts,WEEKDAY_NAMES} from './calendar.ts';

// Narrow real calendar candidates using an explicit local day and clock time.
// Ambiguous hours retain both possibilities; this helper never reserves a slot.
export function narrowSpokenPreference(slots:any[],hint:string,timeZone:string,now=new Date()){
 const today=zoneParts(now,timeZone),base=Date.UTC(today.year,today.month-1,today.day);
 let date='',minutes:number[]|null=null;
 const words=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
 for(const fragment of hint.toLowerCase().split(/;\s*updated preference:\s*/)){
  if(/\b(?:or|between|before|after|around|about|any|except|not|quarter|half|past|to|next)\b/.test(fragment.replace(/day after tomorrow/g,'')))return {slots,complete:false};
  let offset:number|undefined;
  const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
  const explicit=fragment.match(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?('+months.join('|')+')(?: (20\\d{2}))?\\b'));
  if(explicit){const month=months.indexOf(explicit[2]),day=Number(explicit[1]);let year=Number(explicit[3]||today.year),stamp=Date.UTC(year,month,day);if(!explicit[3]&&stamp<base){year++;stamp=Date.UTC(year,month,day);}const chosen=new Date(stamp),weekday=WEEKDAY_NAMES.findIndex(day=>new RegExp('\\b'+day.toLowerCase()+'\\b').test(fragment));if(chosen.getUTCMonth()!==month||chosen.getUTCDate()!==day||(weekday>=0&&chosen.getUTCDay()!==weekday))return {slots:[],complete:false};date=chosen.toISOString().slice(0,10);}
  else if(/\bday after tomorrow\b/.test(fragment))offset=2;
  else if(/\btomorrow\b/.test(fragment))offset=1;
  else if(/\btoday\b/.test(fragment))offset=0;
  else {const weekday=WEEKDAY_NAMES.findIndex(day=>new RegExp('\\b'+day.toLowerCase()+'\\b').test(fragment));if(weekday>=0){offset=(weekday-today.weekday+7)%7;if(/\bnext\b/.test(fragment)&&offset===0)offset=7;}}
  if(offset!==undefined)date=new Date(base+offset*86400000).toISOString().slice(0,10);
  const numbered=fragment.replace(new RegExp('\\b('+words.join('|')+')\\b','g'),word=>String(words.indexOf(word))).replace(/\b(?:fifteen|thirty|forty five)\b/g,word=>({'fifteen':'15','thirty':'30','forty five':'45'}[word])).replace(/\b(\d{1,2})\s+(15|30|45)\b/g,'$1:$2');
  // Do not truncate an unrecognised spoken minute to its hour.
  if(/\bat\s+\d{1,2}\s+\d{1,2}\b|\b\d{1,2}[:.]\d(?!\d)/.test(numbered))return {slots,complete:false};
  const match=numbered.match(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?|o['’]?clock|in the morning|in the afternoon|in the evening)\b/)||numbered.match(/\bat\s+(\d{1,2})(?:[:.](\d{2}))?\b/);
  if(match){let hour=Number(match[1]);const minute=Number(match[2]||0),period=match[3]||'';if(hour>23||minute>59)return {slots:[],complete:false};
   if(period){if(hour>12)return {slots:[],complete:false};if(/p|afternoon|evening/.test(period))hour=hour%12+12;else if(/a\.?m|morning/.test(period))hour%=12;}
   minutes=period&&!/clock/.test(period)||hour>12||hour===0?[hour*60+minute]:[hour%12*60+minute,(hour%12+12)*60+minute];
  }
 }
 const narrowed=slots.filter(slot=>{const local=zoneParts(new Date(slot.start),timeZone);return (!date||local.date===date)&&(!minutes||minutes.includes(local.minutes));});
 return {slots:narrowed,complete:!!date&&!!minutes};
}
