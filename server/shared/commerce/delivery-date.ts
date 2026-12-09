// Delivery estimates (2026-12-09). The assistant confirms an order "with its number and delivery date": that date is
// worked out here, only from the rules the business set in Settings > Shop and payments > Delivery estimates, never
// from the model and never guessed. With no transit days set for the chosen delivery option there is no estimate.
//
// How a date is worked out (all in Europe/London local time, so the cut-off follows the BST and GMT change):
//  1. The order counts from the day it was placed if it was placed before the cut-off on a dispatch day; otherwise
//     from the next dispatch day. A dispatch day is a ticked weekday that is not an England and Wales bank holiday and
//     not in a close-down.
//  2. Processing days move dispatch on by that many further dispatch days.
//  3. Transit is counted in working days from dispatch: Monday to Friday, not bank holidays (carriers do not deliver
//     on them, whatever the business does). Close-downs stop dispatch only, not carriers.
//  4. earliest = dispatch + minimum transit days, latest = dispatch + maximum transit days.
// A date outside the embedded bank holiday years (bank-holidays.ts) gives no estimate rather than one that might ignore
// a holiday.
import {BANK_HOLIDAY_DATES,BANK_HOLIDAY_YEARS} from './bank-holidays.ts';

export const DELIVERY_TIME_ZONE='Europe/London';
// ISO weekday numbers: 1 Monday to 7 Sunday.
export const WEEKDAYS=[1,2,3,4,5,6,7] as const;
export const WEEKDAY_NAMES:Record<number,string>={1:'Monday',2:'Tuesday',3:'Wednesday',4:'Thursday',5:'Friday',6:'Saturday',7:'Sunday'};
export const DELIVERY_LIMITS={processing_days:[0,30],transit_days:[0,30],options:20,closures:50,closure_days:366,title:120} as const;
export type TransitRule={title:string;min_days:number;max_days:number};
export type Closure={from:string;to:string};
export type DeliveryRules={dispatch_days:number[];cutoff:string;processing_days:number;options:TransitRule[];closures:Closure[]};
export type DeliveryEstimate={earliest:string;latest:string};
export const DEFAULT_DELIVERY_RULES:DeliveryRules={dispatch_days:[1,2,3,4,5],cutoff:'14:00',processing_days:0,options:[],closures:[]};

const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
const CUTOFF=/^([01]\d|2[0-3]):([0-5]\d)$/;
export const isIsoDate=(value:unknown):value is string=>typeof value==='string'&&ISO_DATE.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
// Option titles are matched as the store writes them, ignoring case and repeated spaces.
export const optionKey=(title:unknown)=>String(title??'').replace(/\s+/g,' ').trim().toLowerCase();

export class DeliveryRulesError extends Error{status=400;}
// Checks and tidies rules sent from the settings page. Throws DeliveryRulesError with a message for the business.
export function validDeliveryRules(input:any):DeliveryRules{
 const fail=(message:string)=>{throw new DeliveryRulesError(message);};
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Delivery estimate settings were not understood.');
 const whole=(value:any,[min,max]:readonly [number,number],label:string)=>{const n=Number(value);if(!Number.isInteger(n)||n<min||n>max)fail(label+' must be a whole number from '+min+' to '+max+'.');return n;};
 const days=Array.isArray(input.dispatch_days)?[...new Set<number>((input.dispatch_days as unknown[]).map(Number))].sort((a,b)=>a-b):[];
 if(!days.length)fail('Tick at least one dispatch day.');
 if(days.some(d=>!WEEKDAYS.includes(d as any)))fail('Dispatch days were not understood.');
 const cutoff=String(input.cutoff??'').trim();
 if(!CUTOFF.test(cutoff))fail('Enter the order cut-off as a 24-hour time, for example 14:00.');
 const processing=whole(input.processing_days??0,DELIVERY_LIMITS.processing_days,'Processing days');
 const rawOptions=Array.isArray(input.options)?input.options:[];
 if(rawOptions.length>DELIVERY_LIMITS.options)fail('Add at most '+DELIVERY_LIMITS.options+' delivery options.');
 const seen=new Set<string>(),options:TransitRule[]=[];
 for(const raw of rawOptions){
  const title=String(raw?.title??'').replace(/[\u0000-\u001f]/g,'').replace(/\s+/g,' ').trim().slice(0,DELIVERY_LIMITS.title);
  const blank=(v:any)=>v===undefined||v===null||String(v).trim()==='';
  if(!title){if(blank(raw?.min_days)&&blank(raw?.max_days))continue;fail('Give each delivery option its name.');}
  if(seen.has(optionKey(title)))fail('"'+title+'" is listed twice.');
  seen.add(optionKey(title));
  // An option with neither number set is kept out: it gives no estimate, which is the same as not listing it.
  if(blank(raw?.min_days)&&blank(raw?.max_days))continue;
  const min=whole(raw?.min_days,DELIVERY_LIMITS.transit_days,'Minimum transit days for '+title);
  const max=whole(raw?.max_days,DELIVERY_LIMITS.transit_days,'Maximum transit days for '+title);
  if(max<min)fail('The maximum transit days for '+title+' must not be less than the minimum.');
  options.push({title,min_days:min,max_days:max});
 }
 const rawClosures=Array.isArray(input.closures)?input.closures:[];
 if(rawClosures.length>DELIVERY_LIMITS.closures)fail('Add at most '+DELIVERY_LIMITS.closures+' close-downs.');
 const closures:Closure[]=[];
 for(const raw of rawClosures){
  const from=String(raw?.from??'').trim(),to=String(raw?.to||raw?.from||'').trim();
  if(!isIsoDate(from)||!isIsoDate(to))fail('Enter close-down dates as dates, for example 2026-12-24.');
  if(to<from)fail('A close-down cannot end before it starts ('+from+' to '+to+').');
  if((Date.parse(to)-Date.parse(from))/86400000>=DELIVERY_LIMITS.closure_days)fail('A close-down can be at most '+DELIVERY_LIMITS.closure_days+' days long.');
  closures.push({from,to});
 }
 closures.sort((a,b)=>a.from.localeCompare(b.from));
 return {dispatch_days:days as number[],cutoff,processing_days:processing,options,closures};
}
// The rules a workspace uses: its saved rules, field by field over the defaults. Rules that do not pass validation give
// the defaults with no options, so a damaged record means no estimate rather than a wrong one.
export function deliveryRules(settings:any):DeliveryRules{
 const saved=settings?.delivery;
 if(!saved||typeof saved!=='object')return {...DEFAULT_DELIVERY_RULES,options:[],closures:[]};
 try{return validDeliveryRules({...DEFAULT_DELIVERY_RULES,...saved});}catch{return {...DEFAULT_DELIVERY_RULES,options:[],closures:[]};}
}
export const transitRule=(rules:DeliveryRules,optionTitle:unknown)=>{const key=optionKey(optionTitle);return key?rules.options.find(o=>optionKey(o.title)===key)||null:null;};

// Calendar arithmetic on plain dates (YYYY-MM-DD) at UTC midnight, so no day is ever 23 or 25 hours long.
const addDays=(date:string,n:number)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const isoWeekday=(date:string)=>{const d=new Date(date+'T00:00:00Z').getUTCDay();return d===0?7:d;};
const covered=(date:string)=>{const y=Number(date.slice(0,4));return y>=BANK_HOLIDAY_YEARS.first&&y<=BANK_HOLIDAY_YEARS.last;};
// The London calendar date and minutes past midnight of an instant (follows BST and GMT).
export function londonClock(at:Date|string|number){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:DELIVERY_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at));
 const get=(type:string)=>parts.find(p=>p.type===type)?.value||'';
 return {date:get('year')+'-'+get('month')+'-'+get('day'),minutes:Number(get('hour'))*60+Number(get('minute'))};
}
class OutOfRange extends Error{}
const SEARCH_LIMIT=400;

// estimatedDelivery(settings, optionTitle, orderedAt): {earliest, latest} as ISO dates (YYYY-MM-DD), or null when the
// option has no transit days configured (or the date cannot be worked out from the rules and the embedded holidays).
// `settings` is the workspace's commerce settings (rules under settings.delivery).
export function estimatedDelivery(settings:any,optionTitle:string,orderedAt:Date|string|number):DeliveryEstimate|null{
 const rules=deliveryRules(settings);
 const rule=transitRule(rules,optionTitle);
 if(!rule||!rules.dispatch_days.length)return null;
 const at=new Date(orderedAt);if(Number.isNaN(at.getTime()))return null;
 const closed=(date:string)=>rules.closures.some(c=>date>=c.from&&date<=c.to);
 const holiday=(date:string)=>{if(!covered(date))throw new OutOfRange();return BANK_HOLIDAY_DATES.has(date);};
 const dispatchDay=(date:string)=>rules.dispatch_days.includes(isoWeekday(date))&&!holiday(date)&&!closed(date);
 const workingDay=(date:string)=>isoWeekday(date)<=5&&!holiday(date);
 const nextWhere=(from:string,test:(d:string)=>boolean)=>{let d=from;for(let i=0;i<SEARCH_LIMIT;i++){d=addDays(d,1);if(test(d))return d;}throw new OutOfRange();};
 try{
  const [h,m]=rules.cutoff.split(':').map(Number);
  const local=londonClock(at);
  // At or after the cut-off counts as after it.
  let dispatch=local.minutes<h*60+m&&dispatchDay(local.date)?local.date:nextWhere(local.date,dispatchDay);
  for(let i=0;i<rules.processing_days;i++)dispatch=nextWhere(dispatch,dispatchDay);
  const plus=(n:number)=>{let d=dispatch;for(let i=0;i<n;i++)d=nextWhere(d,workingDay);return d;};
  const earliest=plus(rule.min_days),latest=plus(rule.max_days);
  if(!covered(dispatch)||!covered(latest))return null;
  return {earliest,latest};
 }catch(error){if(error instanceof OutOfRange)return null;throw error;}
}

const DAY=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',weekday:'short',day:'numeric'});
const MONTH=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',month:'short'});
const utc=(date:string)=>new Date(date+'T00:00:00Z');
const dayOf=(date:string)=>DAY.format(utc(date)).replace(',','');
const monthOf=(date:string)=>MONTH.format(utc(date)).replace('Sept','Sep');
// "Tue 15 Dec", "between Tue 15 and Thu 17 Dec" or "between Wed 30 Dec and Mon 4 Jan".
export function formatDeliveryWindow(estimate:DeliveryEstimate|null|undefined){
 if(!estimate||!isIsoDate(estimate.earliest)||!isIsoDate(estimate.latest))return '';
 const {earliest,latest}=estimate;
 if(earliest===latest)return dayOf(earliest)+' '+monthOf(earliest);
 if(earliest.slice(0,7)===latest.slice(0,7))return 'between '+dayOf(earliest)+' and '+dayOf(latest)+' '+monthOf(latest);
 return 'between '+dayOf(earliest)+' '+monthOf(earliest)+' and '+dayOf(latest)+' '+monthOf(latest);
}
// The visitor-facing words. Always "estimated": the business's rules give an estimate, never a promise.
export const deliveryEstimateText=(estimate:DeliveryEstimate|null|undefined)=>{const window=formatDeliveryWindow(estimate);return window?'Estimated delivery: '+window:'';};
// What is stored on an order and shown to staff: the option, the dates, the wording and when it was worked out.
export function orderDeliveryEstimate(settings:any,optionTitle:string,orderedAt:number){
 const estimate=estimatedDelivery(settings,optionTitle,orderedAt);
 return estimate?{option:optionTitle,earliest:estimate.earliest,latest:estimate.latest,text:deliveryEstimateText(estimate),worked_out_at:new Date(orderedAt).toISOString()}:null;
}
