// v0.7 billing (spec v3.2 A1, A2, A3 and the B1 plan editor). One usage and charges model for the customer dashboard,
// the Charges statement, allowance alerts, the staff Plan and billing page and the margin view built on top of it.
//
// Decisions (product owner, 07/12/2026):
//  P1 a billable reply is one assistant message to a visitor in a TEXT conversation. Instant replies count;
//     clarifications, errors and system notices (booking status messages) do not. Replies in a voice call are not
//     replies; the call is billed in minutes.
//  P2 a voice minute is connected call time per call, rounded UP to the next whole minute per call.
//  P3 plans come from a staff-editable catalogue seeded from server/content/engage-price-list.json, with per-customer
//     overrides. Every change is audited (server/shared/staff-audit.ts).
//  P4 the billing period is the calendar month in the customer's display time zone (Europe/London by default).
//  P6 charges are in the plan currency (GBP, EUR, USD or AUD). There is no currency conversion on charges.
//
// Nothing here runs on a visitor's reply. Dashboards read UsageDailySummary rows (one per workspace per local day),
// built in the background by daily maintenance, or on first read of a page; only today's partial day is read raw.
import {readFileSync} from 'node:fs';
import {recordStaffAudit} from './staff-audit.ts';

export const CURRENCIES=['GBP','EUR','USD','AUD'] as const;
export const CURRENCY_SYMBOLS:Record<string,string>={GBP:'£',EUR:'€',USD:'$',AUD:'A$'};
export const CYCLES=['monthly','annual_upfront'] as const;
export const PRICE_FIELDS=['monthly_fee','annual_upfront_fee','included_replies','included_voice_minutes','overage_per_reply','overage_per_voice_minute'] as const;
export const COUNT_FIELDS=['included_replies','included_voice_minutes'];
export const VOICE_SESSION_OPERATIONS=['live_session','natural_session','live_voice_session'];
// Reply outcomes that are not billable replies (P1): clarifications and errors.
// v0.7 provider busy: the calm line given when OpenAI could not answer after the retries is never billed.
export const NON_BILLABLE_STATUSES=['clarification','answer_unavailable','error','provider_busy'];
export const SUMMARY_VERSION=3;// v0.7 commercial: 3 when handover and Live failure replies stopped counting
export const DEFAULT_TIME_ZONE='Europe/London';

// ---------- money ----------
export const pennies=(value:number)=>Math.round((Number(value)||0)*100+Number.EPSILON*Math.sign(Number(value)||0));
export const round2=(value:number)=>pennies(value)/100;
export function formatMoney(amount:number,currency='GBP'){
 const symbol=CURRENCY_SYMBOLS[currency]||currency+' ',value=round2(amount);
 return (value<0?'-':'')+symbol+Math.abs(value).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
}

// ---------- dates in the customer's time zone ----------
export function validTimeZone(value:any){try{if(value){new Intl.DateTimeFormat('en-GB',{timeZone:String(value)});return String(value);}}catch{}return DEFAULT_TIME_ZONE;}
const formatters=new Map<string,Intl.DateTimeFormat>();
function partsIn(ms:number,timeZone:string){
 let format=formatters.get(timeZone);
 if(!format){format=new Intl.DateTimeFormat('en-GB',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});formatters.set(timeZone,format);}
 return Object.fromEntries(format.formatToParts(new Date(ms)).map(part=>[part.type,part.value]));
}
// YYYY-MM-DD of an instant in a time zone.
export function localDay(value:string|number|Date,timeZone=DEFAULT_TIME_ZONE){
 const ms=value instanceof Date?value.getTime():typeof value==='number'?value:Date.parse(value);
 const p=partsIn(ms,timeZone);return p.year+'-'+p.month+'-'+p.day;
}
const offsetAt=(ms:number,timeZone:string)=>{const p=partsIn(ms,timeZone);return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-Math.floor(ms/1000)*1000;};
// The UTC instant at which a local day starts.
export function dayStart(day:string,timeZone=DEFAULT_TIME_ZONE){
 const [y,m,d]=day.split('-').map(Number),guess=Date.UTC(y,m-1,d);
 let at=guess-offsetAt(guess,timeZone);at=guess-offsetAt(at,timeZone);
 return new Date(at).toISOString();
}
export function addDays(day:string,count:number){const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+count)).toISOString().slice(0,10);}
export const monthOf=(day:string)=>day.slice(0,7);
export function daysInMonth(month:string){const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m,0)).getUTCDate();}
export const monthFirst=(month:string)=>month+'-01';
export const monthLast=(month:string)=>month+'-'+String(daysInMonth(month)).padStart(2,'0');
export function addMonths(month:string,count:number){const [y,m]=month.split('-').map(Number);const date=new Date(Date.UTC(y,m-1+count,1));return date.toISOString().slice(0,7);}
export const validDay=(value:any)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&addDays(value,0)===value;
export const validMonth=(value:any)=>typeof value==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export function eachDay(from:string,to:string){const days:string[]=[];for(let day=from;day<=to;day=addDays(day,1))days.push(day);return days;}
export const ukDate=(day:string)=>day?day.slice(8,10)+'/'+day.slice(5,7)+'/'+day.slice(0,4):'';

// ---------- usage classification (P1, P2) ----------
// Seconds of connected call time on one call record. connected_seconds is wall-clock connected time; older records
// carry only duration_seconds (provider-reported for Live sessions, wall time for the ChatGPT Live call record).
export function callSeconds(row:any){
 const candidates=[row?.connected_seconds,(row?.duration_reported||row?.operation==='live_voice_session')?row?.duration_seconds:undefined];
 for(const value of candidates)if(Number.isFinite(value)&&value>=0)return Number(value);
 return 0;
}
export const billableMinutes=(seconds:number)=>seconds>0?Math.ceil(seconds/60-1e-9):0;
const isVoiceCall=(row:any)=>VOICE_SESSION_OPERATIONS.includes(row?.operation);
// Conversation ids that had at least one voice turn.
export function voiceConversationIds({conversations=[],messages=[],usage=[]}:any){
 const ids=new Set<string>();
 for(const row of usage)if(isVoiceCall(row)&&row.conversation_id)ids.add(String(row.conversation_id));
 for(const row of messages)if(row?.turn_trace?.channel==='voice'&&row.conversation_id)ids.add(String(row.conversation_id));
 for(const row of conversations)if(row?.voice_used===true||(Array.isArray(row?.chat_turns)&&row.chat_turns.some((turn:any)=>turn?.channel==='voice')))ids.add(String(row.id));
 return ids;
}
// v0.7 commercial (integrator scope check gap 8): only replies the assistant actually generated for the visitor count.
//  - A message typed by a person during a live handover, and the handover's own notices ("... has joined the chat"),
//    are stored with role 'agent' for display but are never billable (author_kind 'person' or 'handover_notice', or any
//    message carrying live_handover_id or live_notice for rows written before author_kind existed).
//  - Live's failure line ("Sorry, I can't reply just now") is never billable: Live now records answer_status
//    'answer_unavailable', and older Live rows without a status are recognised by that exact line.
//  - Safeguarding replies are not billable (product owner decision, 07/12/2026).
export const BILL_SAFEGUARDING_REPLIES=false;
export const NON_BILLABLE_AUTHORS=['person','handover_notice'];
const LIVE_FAILURE_LINES=['Sorry, I can’t reply just now. Please try again in a moment.',"Sorry, I can't reply just now. Please try again in a moment."];
export function billableReply(message:any){
 if(message?.role!=='agent'||message.callback_request_id||message.clarification===true||message.error)return false;
 if(NON_BILLABLE_AUTHORS.includes(String(message.author_kind||''))||message.live_handover_id||message.live_notice===true)return false;
 const trace=message.turn_trace||{};
 // 6.1.1: the business's closing message after a completed request is a courtesy line, not an answer.
 if(trace.engine==='closing')return false;
 if(trace.channel==='voice')return false;
 const status=String(trace.answer_status||message.answer_status||'');
 if(NON_BILLABLE_STATUSES.includes(status))return false;
 if(trace.engine==='live'&&!trace.answer_status&&LIVE_FAILURE_LINES.includes(String(message.content||'').trim()))return false;
 if(!BILL_SAFEGUARDING_REPLIES&&(status==='safe_escalation'||trace.guard?.kind==='safeguarding'))return false;
 return true;
}
const emptyDay=(date:string)=>({date,voice_conversations:0,text_conversations:0,voice_calls:0,voice_seconds:0,voice_minutes:0,replies:0,
 raw_voice_minutes:0,raw_replies:0,billing_conversations:0,capped_conversations:0,currency:'',cap_amount:0,uncapped_value:0,capped_value:0,absorbed_value:0,conversation_values:[] as any[]});
// A reply counts towards a text conversation. In a conversation that also had voice, only replies explicitly sent as
// text count (spoken replies are billed as call minutes); older messages without a channel in a voice conversation do not.
const replyInVoiceConversation=(row:any)=>row?.turn_trace?.channel==='text';
// v0.7 fix-staff (review finding 9): the billable replies of one conversation, stored by retention when its messages
// are removed, so a later recalculation bills exactly what was billed before (no handover notices, person-typed
// messages, Live failure lines, errors or safeguarding replies; in a voice conversation only replies sent as text).
export function billableReplyCount(conversation:any,messages:any[],usage:any[]=[]){
 return billableReplyTimes(conversation,messages,usage).length;
}
// 09/12/2026 (code audit of Conversations delete): the time of each billable reply, oldest first. Stored as
// billable_reply_at on the counts-only record (timestamps only, never text), so classifyUsage bills the same replies on
// the same days with the same cap segments after the messages are removed, by retention or by the business deleting it.
export function billableReplyTimes(conversation:any,messages:any[],usage:any[]=[]){
 const voice=voiceConversationIds({conversations:[conversation],messages,usage}).has(String(conversation?.id));
 return messages.filter(row=>billableReply(row)&&(!voice||replyInVoiceConversation(row))).map(row=>String(row.created_date||'')).filter(at=>Number.isFinite(Date.parse(at))).sort();
}

// ---------- per-conversation cap (product owner, 07/12/2026) ----------
// The chargeable value of one billing conversation is capped. Value = billable replies x the plan's overage price per
// reply + billable voice minutes (rounded up per call) x the plan's overage price per voice minute, valued at those
// prices whether the units come out of the allowance or are overage. Text and voice in one conversation share the cap.
// Units are walked in time order: the unit that reaches the cap counts only for the fraction that fits and every later
// unit counts zero (it neither uses allowance nor is charged). A conversation that resumes after more than the resume gap
// without activity starts a new billing conversation with a new cap. Detent carries the value above the cap.
export const DEFAULT_CAP_AMOUNTS:Record<string,number>={GBP:3,EUR:3.5,USD:4,AUD:6};
export const DEFAULT_RESUME_GAP_MINUTES=30;
export const CAP_SETTINGS_KEY='conversation-cap';
const CAP_SINCE='2000-01-01';
// The cap amounts and resume gap in force on a local day. Settings are kept with the date each version took effect, so
// a staff edit applies from that day and never rewrites earlier statements.
export function capSettingsOn(row:any,day:string){
 const history=[...(Array.isArray(row?.cap_history)?row.cap_history:[])].filter((entry:any)=>entry?.from).sort((a:any,b:any)=>a.from.localeCompare(b.from));
 let found:any=null;for(const entry of history)if(entry.from<=day)found=entry;
 const amounts:Record<string,number>={...DEFAULT_CAP_AMOUNTS};
 for(const currency of CURRENCIES){const value=Number(found?.cap_amounts?.[currency]);if(found&&Number.isFinite(value)&&value>0)amounts[currency]=value;}
 const gap=Number(found?.resume_gap_minutes);
 return {cap_amounts:amounts,resume_gap_minutes:Number.isFinite(gap)&&gap>0?gap:DEFAULT_RESUME_GAP_MINUTES};
}
// Prices that value units on a local day, or null when the customer has no plan that day (units then count uncapped).
export function pricingOn(subscription:any,capRow:any,day:string){
 const resolved=resolveTerms(termsOn(subscription,day));if(!resolved)return null;
 const settings=capSettingsOn(capRow,day);
 return {currency:resolved.currency,reply:resolved.overage_per_reply,minute:resolved.overage_per_voice_minute,cap:settings.cap_amounts[resolved.currency]};
}
export const resumeGapOn=(capRow:any,day:string)=>capSettingsOn(capRow,day).resume_gap_minutes;
// units: {conversation_id, at (ms), end (ms), kind 'reply'|'minute', count, counted_in_range}. Returns each unit with
// counted (fractional units), uncapped and capped value in pennies, plus one record per billing conversation.
export function capConversations(units:any[],{pricingFor,gapFor,dayOf}:{pricingFor:(day:string)=>any,gapFor:(day:string)=>number,dayOf:(ms:number)=>string}){
 const byConversation=new Map<string,any[]>();
 for(const unit of units){const key=String(unit.conversation_id||'');if(!byConversation.has(key))byConversation.set(key,[]);byConversation.get(key)!.push(unit);}
 const out:any[]=[],segments:any[]=[];
 for(const [conversationId,list] of byConversation){
  list.sort((a,b)=>a.at-b.at||(a.kind===b.kind?0:a.kind==='reply'?-1:1));
  let segment:any=null,lastActivity=-Infinity;
  for(const unit of list){
   const day=dayOf(unit.at);
   if(!segment||!conversationId||unit.at-lastActivity>gapFor(day)*60_000){
    const pricing=pricingFor(day);
    segment={conversation_id:conversationId,started_at:new Date(unit.at).toISOString(),day,pricing,capPennies:pricing?pennies(pricing.cap):0,running:0,uncapped:0,capped:0,capped_at:null as any};
    segments.push(segment);
   }
   lastActivity=Math.max(lastActivity,unit.end||unit.at);
   const pricing=segment.pricing,price=pricing?pennies(unit.kind==='reply'?pricing.reply:pricing.minute):0,value=unit.count*price;
   let counted=unit.count,capped=value;
   if(pricing&&value>0){
    const remaining=Math.max(0,segment.capPennies-segment.running);
    if(value>remaining){counted=remaining>0?unit.count*remaining/value:0;capped=remaining;if(!segment.capped_at)segment.capped_at={at:unit.at,in_range:unit.in_range!==false};}
   }
   segment.running+=capped;segment.uncapped+=value;segment.capped+=capped;
   out.push({...unit,day,counted,uncapped:value,capped,segment});
  }
 }
 return {units:out,segments};
}

// Per local day: voice and text conversations (by the day they started), voice calls and billable minutes (by the day
// the call started) and billable replies (by the day they were sent). Test conversations are excluded. Conversations
// whose messages were removed by retention (anonymised) count their stored reply total on the day they started.
// Without options.pricingFor, replies and voice_minutes are the raw counts. With it, they are the counts after the
// per-conversation cap (fractional), and raw_replies and raw_voice_minutes keep the raw counts. options.range limits
// counting to [start, end) ISO instants; rows outside it still take part in a conversation's cap walk.
export function classifyUsage(data:any,timeZone=DEFAULT_TIME_ZONE,options:any={}){
 const inRange=(at:any)=>!options.range||(String(at)>=options.range.start&&String(at)<options.range.end);
 const conversations=(data.conversations||[]).filter((row:any)=>row.test_harness!==true);
 const tests=new Set((data.conversations||[]).filter((row:any)=>row.test_harness===true).map((row:any)=>String(row.id)));
 for(const id of data.testConversationIds||[])tests.add(String(id));
 const voice=voiceConversationIds(data),days=new Map<string,any>();
 const bucket=(at:any)=>{const date=localDay(at,timeZone);if(!days.has(date))days.set(date,emptyDay(date));return days.get(date);};
 const units:any[]=[];
 const anonymised=new Set(conversations.filter((row:any)=>row.anonymised===true).map((row:any)=>String(row.id)));
 for(const row of conversations){
  const counted=inRange(row.created_date),id=String(row.id);
  if(counted){const day=bucket(row.created_date);if(voice.has(id))day.voice_conversations++;else day.text_conversations++;}
  // billable_reply_count (stored by retention from v0.7 fix-staff) is exact; older rows fall back to agent_reply_count.
  const exact=row.billable_reply_count!==undefined&&row.billable_reply_count!==null;
  const stored=Math.max(0,Number(exact?row.billable_reply_count:row.agent_reply_count)||0);
  // billable_reply_at (from 09/12/2026) holds each billable reply's time: one reply unit per time, exactly as the live
  // messages were billed (same day, same cap segments). Older counts-only records bill their total on the start day.
  if(row.anonymised===true&&Array.isArray(row.billable_reply_at)){for(const at of row.billable_reply_at)if(Number.isFinite(Date.parse(at)))units.push({conversation_id:id,at:Date.parse(at),kind:'reply',count:1,in_range:inRange(at)});}
  else if(row.anonymised===true&&(exact||!voice.has(id))&&stored)units.push({conversation_id:id,at:Date.parse(row.created_date),kind:'reply',count:stored,in_range:counted});
 }
 for(const row of data.usage||[]){
  if(!isVoiceCall(row)||tests.has(String(row.conversation_id||'')))continue;
  const seconds=callSeconds(row),at=Date.parse(row.created_date),counted=inRange(row.created_date);
  if(counted){const day=bucket(row.created_date);day.voice_calls++;day.voice_seconds+=seconds;}
  units.push({conversation_id:String(row.conversation_id||''),at,end:at+seconds*1000,kind:'minute',count:billableMinutes(seconds),in_range:counted});
 }
 for(const row of data.messages||[]){
  const id=String(row.conversation_id||'');
  if(tests.has(id)||anonymised.has(id)||(voice.has(id)&&!replyInVoiceConversation(row))||!billableReply(row))continue;
  units.push({conversation_id:id,at:Date.parse(row.created_date),kind:'reply',count:1,in_range:inRange(row.created_date)});
 }
 const pricingFor=options.pricingFor||(()=>null),gapFor=options.gapFor||(()=>DEFAULT_RESUME_GAP_MINUTES);
 const walked=capConversations(units,{pricingFor,gapFor,dayOf:(ms:number)=>localDay(ms,timeZone)});
 for(const unit of walked.units){
  if(unit.in_range===false||!unit.count)continue;
  const day=bucket(unit.at);
  if(unit.kind==='reply'){day.raw_replies+=unit.count;day.replies+=unit.counted;}else{day.raw_voice_minutes+=unit.count;day.voice_minutes+=unit.counted;}
  day.uncapped_value+=unit.uncapped;day.capped_value+=unit.capped;
 }
 for(const segment of walked.segments){
  if(segment.capped_at?.in_range){const day=bucket(segment.capped_at.at);day.capped_conversations++;}
  const startedInRange=inRange(segment.started_at);if(!startedInRange)continue;
  const day=bucket(segment.started_at);day.billing_conversations++;
  if(segment.pricing){day.currency=segment.pricing.currency;day.cap_amount=segment.pricing.cap;}
  if(segment.uncapped>0)day.conversation_values.push({conversation_id:segment.conversation_id,started_at:segment.started_at,uncapped:segment.uncapped/100,capped:segment.capped/100,absorbed:(segment.uncapped-segment.capped)/100});
 }
 for(const day of days.values()){
  // Values are summed in pennies (fractions of a penny only where a unit crossed a cap) and stored in currency units.
  day.absorbed_value=(day.uncapped_value-day.capped_value)/100;day.uncapped_value/=100;day.capped_value/=100;
  if(!options.pricingFor){day.replies=day.raw_replies;day.voice_minutes=day.raw_voice_minutes;}
 }
 return days;
}
export const TOTAL_KEYS=['voice_conversations','text_conversations','voice_calls','voice_seconds','voice_minutes','replies','raw_voice_minutes','raw_replies','billing_conversations','capped_conversations','uncapped_value','capped_value','absorbed_value'];
export function totalDays(rows:Iterable<any>){
 const total:any=Object.fromEntries(TOTAL_KEYS.map(key=>[key,0]));
 for(const row of rows)for(const key of TOTAL_KEYS)total[key]+=Number(row?.[key])||0;
 return total;
}

// ---------- plan catalogue (P3) ----------
let priceList:any=null;
export function readPriceList(){
 if(!priceList)priceList=JSON.parse(readFileSync(new URL('../content/engage-price-list.json',import.meta.url),'utf8'));
 return priceList;
}
export function catalogueSeed(list=readPriceList()){
 const tiers=(list.tiers||[]).map((tier:any,index:number)=>({key:tier.key,name:tier.name,kind:'tier',currency:list.currency||'GBP',
  monthly_fee:tier.monthly_fee,annual_upfront_fee:tier.annual_upfront_fee,annual_discount_pct:list.annual_discount_pct||0,
  included_replies:tier.included_replies,included_voice_minutes:tier.included_voice_minutes,overage_per_reply:tier.overage_per_reply,
  overage_per_voice_minute:tier.overage_per_voice_minute,price_note:list.vat||'',sort_order:index+1,active:true,source:'price-list',updated_by:'price-list'}));
 const addOns=(list.add_ons||[]).map((item:any,index:number)=>({key:item.key,name:item.name,kind:'add_on',currency:list.currency||'GBP',price_note:'Price '+String(item.price||'quoted per customer'),sort_order:100+index,active:true,source:'price-list',updated_by:'price-list'}));
 return [...tiers,...addOns];
}
const listOf=(result:any)=>Array.isArray(result)?result:result?.items||[];
export async function planCatalogue(service:any,{seed=true,lock=(_key:string,work:any)=>work()}:any={}){
 let rows=listOf(await service.entities.PlanTier.filter({},'sort_order',500));
 if(!rows.length&&seed){
  await lock('plan-catalogue',async()=>{
   const again=listOf(await service.entities.PlanTier.filter({},'sort_order',1));if(again.length)return;
   for(const row of catalogueSeed())await service.entities.PlanTier.create(row);
  });
  rows=listOf(await service.entities.PlanTier.filter({},'sort_order',500));
 }
 return rows.filter((row:any)=>row.kind!=='settings').sort((a:any,b:any)=>(Number(a.sort_order)||0)-(Number(b.sort_order)||0));
}
// The conversation cap settings row (kind 'settings') of the catalogue, or null while staff have never edited it (the
// defaults then apply).
export async function capSettingsRow(service:any){
 const rows=listOf(await service.entities.PlanTier.filter({key:CAP_SETTINGS_KEY},'-updated_date',5));
 return rows.find((row:any)=>row.kind==='settings')||null;
}
// Validates a staff edit of the cap amounts and resume gap. Returns {value} or {error}.
export function validateCapSettings(input:any){
 const cap_amounts:Record<string,number>={};
 for(const currency of CURRENCIES){const value=money(input?.cap_amounts?.[currency]);if(value===null||value<=0)return {error:'Set a cap of more than 0 for '+currency+'.'};cap_amounts[currency]=value;}
 const gap=Number(input?.resume_gap_minutes);if(!Number.isSafeInteger(gap)||gap<1||gap>1440)return {error:'The resume gap must be a whole number of minutes from 1 to 1440.'};
 return {value:{cap_amounts,resume_gap_minutes:gap}};
}
// Saves new cap settings from a local day (staff edit). Earlier days keep the settings that applied then.
export function nextCapSettings(row:any,value:any,from:string,actor:string){
 const history=[...(Array.isArray(row?.cap_history)?row.cap_history:[])].filter((entry:any)=>entry?.from&&entry.from<from);
 if(!history.length)history.push({from:CAP_SINCE,...capSettingsOn(null,CAP_SINCE),updated_by:'default'});
 history.push({from,...value,updated_by:actor});
 return {key:CAP_SETTINGS_KEY,name:'Conversation cap',kind:'settings',active:true,sort_order:0,price_note:'Cap on the chargeable value of one conversation',...value,cap_history:history.slice(-60),source:'staff',updated_by:actor};
}
const money=(value:any)=>{const n=Number(value);return Number.isFinite(n)&&n>=0&&n<=10_000_000?round2(n):null;};
const whole=(value:any)=>{const n=Number(value);return Number.isSafeInteger(n)&&n>=0&&n<=100_000_000?n:null;};
// Validates a staff edit of one catalogue entry. Returns {value} or {error}.
export function validateTier(input:any,existing:any=null){
 const key=String(input?.key??existing?.key??'').trim().toLowerCase();
 if(!/^[a-z0-9][a-z0-9-]{0,39}$/.test(key))return {error:'Use a key of lower-case letters, numbers and hyphens.'};
 const name=String(input?.name??existing?.name??'').trim().slice(0,80);if(!name)return {error:'Give the plan a name.'};
 const kind=(input?.kind??existing?.kind??'tier')==='add_on'?'add_on':'tier';
 const currency=String(input?.currency??existing?.currency??'GBP');if(!CURRENCIES.includes(currency as any))return {error:'Choose GBP, EUR, USD or AUD.'};
 const value:any={key,name,kind,currency,active:input?.active===undefined?existing?.active!==false:input.active===true,price_note:String(input?.price_note??existing?.price_note??'').trim().slice(0,200),sort_order:Number.isFinite(Number(input?.sort_order??existing?.sort_order))?Number(input?.sort_order??existing?.sort_order):999};
 if(kind==='tier'){
  for(const field of PRICE_FIELDS){const raw=input?.[field]??existing?.[field];const parsed=COUNT_FIELDS.includes(field)?whole(raw):money(raw);if(parsed===null)return {error:COUNT_FIELDS.includes(field)?'Included replies and voice minutes must be whole numbers of 0 or more.':'Prices must be amounts of 0 or more.'};value[field]=parsed;}
  const pct=Number(input?.annual_discount_pct??existing?.annual_discount_pct??0);if(!Number.isFinite(pct)||pct<0||pct>100)return {error:'The annual saving must be between 0 and 100%.'};value.annual_discount_pct=pct;
 }
 return {value};
}

// ---------- subscriptions and plan terms ----------
// Terms are what applies from a date: the tier snapshot taken when the plan was assigned (so a later catalogue edit
// does not rewrite past statements), the customer's overrides, cycle, currency, discount and add-ons.
export function resolveTerms(terms:any){
 if(!terms)return null;
 const base=terms.base||{},overrides=terms.overrides||{},out:any={tier_key:terms.tier_key,tier_name:terms.tier_name,billing_cycle:terms.billing_cycle==='annual_upfront'?'annual_upfront':'monthly',currency:terms.currency||'GBP',discount_pct:Number(terms.discount_pct)||0,discount_end_date:terms.discount_end_date||'',add_ons:Array.isArray(terms.add_ons)?terms.add_ons:[]};
 for(const field of PRICE_FIELDS){const value=overrides[field]!==undefined&&overrides[field]!==null&&overrides[field]!==''?overrides[field]:base[field];out[field]=Number(value)||0;}
 return out;
}
// Monthly plan fee before any discount. An annual upfront plan is shown as its monthly equivalent (annual fee / 12).
export function planMonthlyFee(resolved:any){
 if(!resolved)return 0;
 const fee=resolved.billing_cycle==='annual_upfront'?resolved.annual_upfront_fee/12:resolved.monthly_fee;
 return fee+resolved.add_ons.reduce((n:number,item:any)=>n+(Number(item?.monthly_fee)||0),0);
}
export const discountActive=(resolved:any,day:string)=>!!resolved&&resolved.discount_pct>0&&(!resolved.discount_end_date||day<=resolved.discount_end_date);
// The raw terms that apply on a local day, or null when the customer has no plan that day.
export function termsOn(subscription:any,day:string){
 if(!subscription||!subscription.start_date||day<subscription.start_date)return null;
 if(subscription.end_date&&day>=subscription.end_date)return null;
 const entries=[...(Array.isArray(subscription.history)?subscription.history:[]),{from:subscription.terms_from||subscription.start_date,terms:subscription.terms},
  ...(subscription.pending_change?.effective_date&&subscription.pending_change?.terms?[{from:subscription.pending_change.effective_date,terms:subscription.pending_change.terms}]:[])]
  .filter((entry:any)=>entry?.terms&&entry.from&&entry.superseded!==true).sort((a:any,b:any)=>a.from.localeCompare(b.from));
 let found=null;for(const entry of entries)if(entry.from<=day)found=entry.terms;
 return found;
}
// Charges for one calendar month (A3). The plan fee is for the whole month; a plan that starts, ends or changes in the
// month applies from its date, with its fee and allowance pro rata by days. Each part's usage is charged at that part's
// overage prices. dayRows maps local day to {voice_minutes, replies}.
export function monthCharges(subscription:any,month:string,dayRows:Map<string,any>|Record<string,any>,capRow:any=null){
 const rowFor=(day:string)=>dayRows instanceof Map?dayRows.get(day):(dayRows as any)[day];
 const total=daysInMonth(month),segments:any[]=[];
 for(const day of eachDay(monthFirst(month),monthLast(month))){
  // v0.7 fix-staff (review finding 2): a discount starting or ending in the month does not cut the month in two. The
  // allowance and overage stay with the plan terms; only the fee is worked out day by day with the discount that day.
  const resolved=resolveTerms(termsOn(subscription,day)),discount=discountActive(resolved,day);
  const key=resolved?JSON.stringify({...resolved,discount_pct:0,discount_end_date:''}):'none',last=segments[segments.length-1];
  if(last&&last.key===key){last.to=day;last.days++;}else segments.push({key,from:day,to:day,days:1,resolved,fee:0,discount_pct:0,discount_days:0});
  const row=rowFor(day),seg=segments[segments.length-1];
  if(resolved){const pct=discount?resolved.discount_pct:0;seg.fee+=planMonthlyFee(resolved)/total*(1-pct/100);if(pct){seg.discount_days++;seg.discount_pct=Math.max(seg.discount_pct,pct);}}
  seg.used_minutes=(seg.used_minutes||0)+(Number(row?.voice_minutes)||0);seg.used_replies=(seg.used_replies||0)+(Number(row?.replies)||0);
  for(const key of VALUE_KEYS)seg[key]=(seg[key]||0)+(Number(row?.[key])||0);
 }
 const parts=segments.map(seg=>{
  const r=seg.resolved;
  if(!r)return {from:seg.from,to:seg.to,days:seg.days,plan:null,used_minutes:seg.used_minutes,used_replies:seg.used_replies,fee:0,included_minutes:0,included_replies:0,overage_minutes:0,overage_replies:0,overage_minutes_charge:0,overage_replies_charge:0};
  const share=seg.days/total,discountPct=seg.discount_pct;
  const fee=round2(seg.fee);
  const includedMinutes=seg.days===total?r.included_voice_minutes:Math.round(r.included_voice_minutes*share);
  const includedReplies=seg.days===total?r.included_replies:Math.round(r.included_replies*share);
  const overageMinutes=Math.max(0,seg.used_minutes-includedMinutes),overageReplies=Math.max(0,seg.used_replies-includedReplies);
  return {from:seg.from,to:seg.to,days:seg.days,plan:{tier_key:r.tier_key,tier_name:r.tier_name,billing_cycle:r.billing_cycle,currency:r.currency,monthly_fee:round2(planMonthlyFee(r)),discount_pct:discountPct,discount_days:seg.discount_days,overage_per_voice_minute:r.overage_per_voice_minute,overage_per_reply:r.overage_per_reply,included_voice_minutes:r.included_voice_minutes,included_replies:r.included_replies},
   used_minutes:seg.used_minutes,used_replies:seg.used_replies,fee,included_minutes:includedMinutes,included_replies:includedReplies,
   overage_minutes:overageMinutes,overage_replies:overageReplies,overage_minutes_charge:round2(overageMinutes*r.overage_per_voice_minute),overage_replies_charge:round2(overageReplies*r.overage_per_reply)};
 });
 const sum=(key:string)=>parts.reduce((n,part)=>n+(Number(part[key])||0),0),sumMoney=(key:string)=>parts.reduce((n,part)=>n+pennies(part[key]),0)/100;
 const planned=parts.filter(part=>part.plan),currency=planned.length?planned[planned.length-1].plan.currency:(subscription?.currency||'GBP');
 const planFee=sumMoney('fee'),overageMinutesCharge=sumMoney('overage_minutes_charge'),overageRepliesCharge=sumMoney('overage_replies_charge');
 const planOnly=(plan:any)=>plan?{...plan,discount_pct:0,discount_days:0}:null;
 const changes=parts.slice(1).filter((part,index)=>JSON.stringify(planOnly(part.plan))!==JSON.stringify(planOnly(parts[index].plan)));
 const values=Object.fromEntries(VALUE_KEYS.map(key=>[key,segments.reduce((n,seg)=>n+(Number(seg[key])||0),0)]));
 const lastDay=planned.length?planned[planned.length-1].to:monthLast(month);
 // v0.7 fix-staff (QA D8): a month the plan only partly covers (it started or ended in the month, with no plan change)
 // has an allowance shared by days. The dashboard and the Charges page both say so in the same words, with the
 // part-month and full-month figures, so "68 of 84" is never left unexplained.
 const coveredDays=planned.reduce((n,part)=>n+part.days,0);
 const part_month=planned.length===1&&coveredDays<total?(()=>{const p=planned[0],from=p.from,to=p.to;
  const text=(from>monthFirst(month)?'Your plan started on '+ukDate(from):'Your plan ended on '+ukDate(addDays(to,1)))+', so this part month includes '+p.included_minutes+' of the '+p.plan.included_voice_minutes+' voice minutes and '+p.included_replies+' of the '+p.plan.included_replies+' replies a full month includes (shared by days, '+p.days+' of '+total+').';
  return {from,to,days:p.days,total_days:total,included_minutes:p.included_minutes,included_replies:p.included_replies,full_minutes:p.plan.included_voice_minutes,full_replies:p.plan.included_replies,text};})():null;
 return {month,currency,has_plan:planned.length>0,parts,cap_amount:capSettingsOn(capRow,lastDay).cap_amounts[currency]||0,
  capped_conversations:values.capped_conversations,billing_conversations:values.billing_conversations,raw_minutes:values.raw_voice_minutes,raw_replies:values.raw_replies,
  uncapped_value:round2(values.uncapped_value),capped_value:round2(values.capped_value),absorbed_value:round2(values.absorbed_value),plan_fee:planFee,included_minutes:sum('included_minutes'),included_replies:sum('included_replies'),
  used_minutes:sum('used_minutes'),used_replies:sum('used_replies'),overage_minutes:sum('overage_minutes'),overage_replies:sum('overage_replies'),
  overage_minutes_charge:overageMinutesCharge,overage_replies_charge:overageRepliesCharge,overage_charge:round2(overageMinutesCharge+overageRepliesCharge),
  total:round2(planFee+overageMinutesCharge+overageRepliesCharge),
  plan_changes:changes.map(part=>({from:part.from,plan:part.plan?.tier_name||'No plan'})),part_month,
  notes:[...(part_month?[part_month.text]:[]),...changes.map(part=>part.plan?'Plan changed to '+part.plan.tier_name+' from '+ukDate(part.from)+'. The new plan applies from that date, with its fee and allowance shared by days.':'The plan ended on '+ukDate(part.from)+'.')]};
}

const VALUE_KEYS=['uncapped_value','capped_value','absorbed_value','capped_conversations','billing_conversations','raw_voice_minutes','raw_replies'];
// Allowance counts are fractional once a conversation reaches its cap; shown to 2 decimal places for replies and 1 for
// minutes. Charges are worked out from the exact counts.
export const showReplies=(value:number)=>Math.round((Number(value)||0)*100)/100;
export const showMinutes=(value:number)=>Math.round((Number(value)||0)*10)/10;

// ---------- forecast (A2) ----------
export const FORECAST_WINDOWS=[{key:'yesterday',label:'Based on yesterday',days:1},{key:'7',label:'Based on the last 7 days',days:7},{key:'14',label:'Based on the last 14 days',days:14},{key:'21',label:'Based on the last 21 days',days:21}];
// today: the customer's local day. firstDay: the first local day with history (the workspace's start). Windows use only
// complete days (yesterday back). Projection = used so far this month (complete days) + average per day x days left
// (today to month end). Projections are rounded to whole minutes and replies; charges to the penny.
export function forecastMonth({dayRows,today,firstDay,charges,prices}:any){
 const rowFor=(day:string)=>dayRows instanceof Map?dayRows.get(day):dayRows?.[day];
 const month=monthOf(today),yesterday=addDays(today,-1),start=monthFirst(month);
 const usedMinutes=today>start?eachDay(start,yesterday).reduce((n,day)=>n+(Number(rowFor(day)?.voice_minutes)||0),0):0;
 const usedReplies=today>start?eachDay(start,yesterday).reduce((n,day)=>n+(Number(rowFor(day)?.replies)||0),0):0;
 const remaining=daysInMonth(month)-Number(today.slice(8,10))+1;
 const includedMinutes=charges?.included_minutes||0,includedReplies=charges?.included_replies||0,hasPlan=!!charges?.has_plan;
 return FORECAST_WINDOWS.map(window=>{
  const from=addDays(today,-window.days);
  if(!firstDay||from<firstDay)return {...window,enough:false};
  const days=eachDay(from,yesterday),minutes=days.reduce((n,day)=>n+(Number(rowFor(day)?.voice_minutes)||0),0),replies=days.reduce((n,day)=>n+(Number(rowFor(day)?.replies)||0),0);
  const avgMinutes=minutes/window.days,avgReplies=replies/window.days;
  // Day rows already carry the counts after the conversation cap, so the averages project capped usage.
  const exactMinutes=usedMinutes+avgMinutes*remaining,exactReplies=usedReplies+avgReplies*remaining;
  const projectedMinutes=Math.round(exactMinutes),projectedReplies=Math.round(exactReplies);
  const exactOverMinutes=hasPlan?Math.max(0,exactMinutes-includedMinutes):0,exactOverReplies=hasPlan?Math.max(0,exactReplies-includedReplies):0;
  const overMinutes=Math.round(exactOverMinutes),overReplies=Math.round(exactOverReplies);
  const minutesCharge=round2(exactOverMinutes*(prices?.overage_per_voice_minute||0)),repliesCharge=round2(exactOverReplies*(prices?.overage_per_reply||0));
  return {...window,enough:true,from,to:yesterday,average_minutes:Math.round(avgMinutes*100)/100,average_replies:Math.round(avgReplies*100)/100,
   used_minutes:showMinutes(usedMinutes),used_replies:showReplies(usedReplies),days_remaining:remaining,projected_minutes:projectedMinutes,projected_replies:projectedReplies,
   projected_overage_minutes:overMinutes,projected_overage_replies:overReplies,projected_overage_charge:round2(minutesCharge+repliesCharge)};
 });
}

// ---------- daily summaries (read side) ----------
async function readAll(entity:any,filter:any,cap=50000){
 const rows:any[]=[];for(let skip=0;skip<cap;skip+=1000){const batch=listOf(await entity.filter(filter,'id',1000,skip));rows.push(...batch);if(batch.length<1000)return {rows,truncated:false};}
 return {rows,truncated:true};
}
// What values a workspace's usage for the cap: its subscription and the cap settings, with a key per day that changes
// whenever the prices, cap or resume gap that apply to that day change (a stored summary with another key is recomputed).
export async function pricingContext(service:any,workspace:any){
 const [subscription,capRow]=await Promise.all([subscriptionFor(service,workspace.id),capSettingsRow(service)]);
 const pricingFor=(day:string)=>pricingOn(subscription,capRow,day),gapFor=(day:string)=>resumeGapOn(capRow,day);
 return {subscription,capRow,pricingFor,gapFor,keyFor:(day:string)=>JSON.stringify([pricingFor(day),gapFor(day),pricingFor(addDays(day,-1))])};
}
// Raw usage for local days [from, to] of one workspace, classified per day with the conversation cap applied.
export async function computeDays(service:any,workspaceId:string,from:string,to:string,timeZone:string,context:any=null){
 const start=dayStart(from,timeZone),end=dayStart(addDays(to,1),timeZone);
 // A day either side picks up a conversation's voice turns and earlier units (for its cap) that fall outside the range.
 const wideStart=dayStart(addDays(from,-1),timeZone),wideEnd=dayStart(addDays(to,2),timeZone);
 const [conversations,earlier,messages,usage]=await Promise.all([
  readAll(service.entities.Conversation,{workspace_id:workspaceId,created_date:{$gte:wideStart,$lt:wideEnd}}),
  // A counts-only record started earlier but last active in the range carries reply times in the range.
  readAll(service.entities.Conversation,{workspace_id:workspaceId,anonymised:true,created_date:{$lt:wideStart},last_activity_at:{$gte:wideStart}},5000),
  readAll(service.entities.Message,{workspace_id:workspaceId,role:'agent',created_date:{$gte:wideStart,$lt:wideEnd}}),
  readAll(service.entities.AgentUsage,{workspace_id:workspaceId,operation:{$in:VOICE_SESSION_OPERATIONS},created_date:{$gte:wideStart,$lt:wideEnd}}),
 ]);
 // Reply times on a counts-only record are read through the same window as live messages, so a recalculation after
 // the messages go walks the cap over exactly the replies it walked before.
 const windowed=(row:any)=>Array.isArray(row?.billable_reply_at)?{...row,billable_reply_at:row.billable_reply_at.filter((at:any)=>String(at)>=wideStart&&String(at)<wideEnd)}:row;
 const days=classifyUsage({conversations:[...conversations.rows,...earlier.rows].map(windowed),messages:messages.rows,usage:usage.rows},timeZone,
  {range:{start,end},pricingFor:context?.pricingFor||(()=>null),gapFor:context?.gapFor});
 for(const day of [...days.keys()])if(day<from||day>to)days.delete(day);
 for(const day of eachDay(from,to))if(!days.has(day))days.set(day,emptyDay(day));
 return {days,truncated:conversations.truncated||earlier.truncated||messages.truncated||usage.truncated};
}
// Ensures a stored summary exists for every complete local day in [from, to] (to must be before today). A summary is
// final once computed two days after its day ended (late call records are in by then); earlier ones are recomputed.
export async function ensureDailySummaries(service:any,workspace:any,from:string,to:string,{now=new Date(),lock=(_key:string,work:any)=>work(),context=null}:any={}){
 const timeZone=validTimeZone(workspace.display_timezone),today=localDay(now,timeZone);
 if(to>=today)to=addDays(today,-1);
 const result=new Map<string,any>();if(from>to)return result;
 const stored=listOf(await service.entities.UsageDailySummary.filter({workspace_id:workspace.id,date:{$gte:from,$lte:to}},'date',1000));
 const pricing=context||await pricingContext(service,workspace);
 // v0.7 fix-staff (review finding 9): a final summary for a day older than the 30-day transcript retention is kept
 // across SUMMARY_VERSION bumps. Its messages are gone, so recomputing it could only change a closed, billed day.
 const settled=addDays(today,-31);
 const usable=new Map<string,any>();for(const row of stored)if(row.time_zone===timeZone&&(row.version===SUMMARY_VERSION||(row.final&&row.date<settled))&&row.pricing_key===pricing.keyFor(row.date))usable.set(row.date,row);
 const missing=eachDay(from,to).filter(day=>!usable.get(day)?.final);
 if(missing.length){
  const computed=await computeDays(service,workspace.id,missing[0],missing[missing.length-1],timeZone,pricing);
  await lock('usage-summary:'+workspace.id,async()=>{
   for(const day of missing){
    const counts=computed.days.get(day)||emptyDay(day),final=now.toISOString()>=dayStart(addDays(day,2),timeZone);
    const record={workspace_id:workspace.id,date:day,time_zone:timeZone,...counts,pricing_key:pricing.keyFor(day),partial:computed.truncated,final:final&&!computed.truncated,computed_at:now.toISOString(),version:SUMMARY_VERSION};
    const existing=stored.filter((row:any)=>row.date===day);
    if(existing.length){await service.entities.UsageDailySummary.update(existing[0].id,record);for(const extra of existing.slice(1))await service.entities.UsageDailySummary.delete(extra.id).catch(()=>{});}
    else await service.entities.UsageDailySummary.create(record);
    usable.set(day,record);
   }
  });
 }
 for(const day of eachDay(from,to))result.set(day,usable.get(day)||emptyDay(day));
 return result;
}
// Daily rows for [from, to] including today's partial day (read raw, today only).
export async function usageDays(service:any,workspace:any,from:string,to:string,options:any={}){
 const now=options.now||new Date(),timeZone=validTimeZone(workspace.display_timezone),today=localDay(now,timeZone);
 const context=options.context||await pricingContext(service,workspace);
 const rows=await ensureDailySummaries(service,workspace,from,to<today?to:addDays(today,-1),{...options,context});
 if(to>=today&&from<=today){const live=await computeDays(service,workspace.id,today,today,timeZone,context);rows.set(today,live.days.get(today)||emptyDay(today));}
 return rows;
}

export async function subscriptionFor(service:any,workspaceId:string){
 const rows=listOf(await service.entities.CustomerSubscription.filter({workspace_id:workspaceId},'-created_date',5));
 return rows[0]||null;
}
async function workspaceFor(service:any,workspaceOrId:any){return typeof workspaceOrId==='object'&&workspaceOrId?workspaceOrId:service.entities.Workspace.get(String(workspaceOrId));}

// ---------- helpers for other streams (margin view) ----------
// Billable usage for one calendar month in the customer's time zone. Numbers only; minutes are P2 billable minutes.
export async function billableUsage(service:any,workspaceId:any,month:string,options:any={}){
 if(!validMonth(month))throw Error('Choose a month as YYYY-MM.');
 const workspace=await workspaceFor(service,workspaceId),timeZone=validTimeZone(workspace.display_timezone);
 const rows=await usageDays(service,workspace,monthFirst(month),monthLast(month),options);
 const days=[...rows.values()].filter((row:any)=>monthOf(row.date)===month);
 return {workspaceId:workspace.id,month,timeZone,...totalDaysCamel(totalDays(days)),days:days.map((row:any)=>({date:row.date,voiceMinutes:row.voice_minutes,replies:row.replies,rawVoiceMinutes:row.raw_voice_minutes,rawReplies:row.raw_replies,absorbedValue:round2(row.absorbed_value),voiceCalls:row.voice_calls,voiceSeconds:row.voice_seconds,voiceConversations:row.voice_conversations,textConversations:row.text_conversations}))};
}
// voiceMinutes and replies are the counts after the conversation cap (fractional); rawVoiceMinutes and rawReplies are the
// counts before it. Values are in the currency of the plan on each day.
const totalDaysCamel=(t:any)=>({voiceConversations:t.voice_conversations,textConversations:t.text_conversations,voiceCalls:t.voice_calls,voiceSeconds:t.voice_seconds,voiceMinutes:t.voice_minutes,replies:t.replies,
 rawVoiceMinutes:t.raw_voice_minutes,rawReplies:t.raw_replies,billingConversations:t.billing_conversations,cappedConversations:t.capped_conversations,uncappedValue:round2(t.uncapped_value),cappedValue:round2(t.capped_value),absorbedValue:round2(t.absorbed_value)});
// Revenue for one calendar month in the plan currency: plan fee (pro rata for changes, discount applied) plus overage.
// absorbedValue is the value above the conversation cap that Detent carried (not charged), at the plan's overage prices.
export async function customerRevenue(service:any,workspaceId:any,month:string,options:any={}){
 if(!validMonth(month))throw Error('Choose a month as YYYY-MM.');
 const workspace=await workspaceFor(service,workspaceId),context=options.context||await pricingContext(service,workspace),subscription=context.subscription;
 const rows=await usageDays(service,workspace,monthFirst(month),monthLast(month),{...options,context}),charges=monthCharges(subscription,month,rows,context.capRow);
 return {workspaceId:workspace.id,month,currency:charges.currency,hasPlan:charges.has_plan,planFee:charges.plan_fee,
  includedMinutes:charges.included_minutes,includedReplies:charges.included_replies,voiceMinutes:charges.used_minutes,replies:charges.used_replies,
  overageMinutes:charges.overage_minutes,overageReplies:charges.overage_replies,overageMinutesCharge:charges.overage_minutes_charge,
  overageRepliesCharge:charges.overage_replies_charge,overageCharge:charges.overage_charge,total:charges.total,
  capAmount:charges.cap_amount,cappedConversations:charges.capped_conversations,uncappedValue:charges.uncapped_value,cappedValue:charges.capped_value,absorbedValue:charges.absorbed_value};
}

// ---------- recurring revenue (staff Overview and Customers list) ----------
// Monthly value of an active subscription on a day: the monthly plan fee (annual upfront / 12), discount applied.
export function monthlyValue(subscription:any,day:string){
 if(!subscription||subscription.status==='cancelled'&&(!subscription.end_date||day>=subscription.end_date))return null;
 const resolved=resolveTerms(termsOn(subscription,day));if(!resolved)return null;
 const discount=discountActive(resolved,day)?resolved.discount_pct:0;
 return {currency:resolved.currency,amount:round2(planMonthlyFee(resolved)*(1-discount/100)),tier_name:resolved.tier_name,billing_cycle:resolved.billing_cycle};
}
export function recurringRevenue(subscriptions:any[],day:string){
 const mrr:Record<string,number>={};let active=0;
 for(const subscription of subscriptions){const value=monthlyValue(subscription,day);if(!value)continue;active++;mrr[value.currency]=(mrr[value.currency]||0)+pennies(value.amount);}
 const out:any={active,mrr:{},arr:{}};for(const [currency,amount] of Object.entries(mrr)){out.mrr[currency]=amount/100;out.arr[currency]=amount*12/100;}
 return out;
}

// ---------- staff plan editor ----------
const ISO_DAY=/^\d{4}-\d{2}-\d{2}$/;
// Builds the terms a staff member is saving from their input and the chosen catalogue tier. Returns {terms} or {error}.
export function buildTerms(input:any,tier:any){
 if(!tier||tier.kind==='add_on')return {error:'Choose a plan from the catalogue.'};
 const billing_cycle=input.billing_cycle==='annual_upfront'?'annual_upfront':input.billing_cycle==='monthly'||input.billing_cycle===undefined?'monthly':null;
 if(!billing_cycle)return {error:'Choose monthly or annual upfront billing.'};
 const currency=String(input.currency||tier.currency||'GBP');if(!CURRENCIES.includes(currency as any))return {error:'Choose GBP, EUR, USD or AUD.'};
 const overrides:any={};
 for(const field of PRICE_FIELDS){const raw=input.overrides?.[field];if(raw===undefined||raw===null||raw==='')continue;const parsed=COUNT_FIELDS.includes(field)?whole(raw):money(raw);if(parsed===null)return {error:COUNT_FIELDS.includes(field)?'Included replies and voice minutes must be whole numbers of 0 or more.':'Prices must be amounts of 0 or more.'};overrides[field]=parsed;}
 if(currency!==tier.currency){
  const fee=billing_cycle==='annual_upfront'?'annual_upfront_fee':'monthly_fee';
  if([fee,'overage_per_reply','overage_per_voice_minute'].some(field=>overrides[field]===undefined))return {error:'The catalogue prices are in '+tier.currency+'. Set this customer’s plan fee and both overage prices in '+currency+'; charges are never converted between currencies.'};
 }
 const discount_pct=Number(input.discount_pct||0);if(!Number.isFinite(discount_pct)||discount_pct<0||discount_pct>100)return {error:'The discount must be between 0 and 100%.'};
 const discount_end_date=String(input.discount_end_date||'');if(discount_end_date&&!validDay(discount_end_date))return {error:'Enter the discount end date as a real date.'};
 const add_ons=[];for(const item of Array.isArray(input.add_ons)?input.add_ons.slice(0,10):[]){const fee=money(item?.monthly_fee);if(fee===null||!String(item?.key||'').trim())return {error:'Add-ons need a quoted monthly price of 0 or more.'};add_ons.push({key:String(item.key).slice(0,40),name:String(item.name||item.key).slice(0,80),monthly_fee:fee});}
 const base=Object.fromEntries(PRICE_FIELDS.map(field=>[field,Number(tier[field])||0]));
 return {terms:{tier_key:tier.key,tier_name:tier.name,billing_cycle,currency,base,base_currency:tier.currency,overrides,discount_pct,discount_end_date,add_ons}};
}
const defaultRenewal=(start:string,cycle:string)=>{const months=cycle==='annual_upfront'?12:1;const [y,m,d]=start.split('-').map(Number);const date=new Date(Date.UTC(y,m-1+months,1));const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();return date.toISOString().slice(0,8)+String(Math.min(d,last)).padStart(2,'0');};
// Applies a staff save to a subscription (or creates one). today is the customer's local day. Returns {record} or {error}.
export function applySubscriptionChange(existing:any,input:any,tier:any,today:string){
 const built=buildTerms(input,tier);if('error' in built)return built;
 const terms=built.terms,notes=String(input.notes??existing?.notes??'').slice(0,2000);
 const status=input.status==='cancelled'?'cancelled':'active';
 const start_date=String(input.start_date||existing?.start_date||today);if(!ISO_DAY.test(start_date)||!validDay(start_date))return {error:'Enter the start date as a real date.'};
 const renewal_date=String(input.renewal_date||defaultRenewal(start_date,terms.billing_cycle));if(!validDay(renewal_date)||renewal_date<=start_date)return {error:'The renewal date must be after the start date.'};
 let end_date=String(input.end_date||'');
 if(status==='cancelled'){end_date=end_date||today;if(!validDay(end_date)||end_date<start_date)return {error:'Enter the date the plan ends, on or after the start date.'};}
 else end_date='';
 const record:any={workspace_id:existing?.workspace_id||input.workspace_id,start_date,renewal_date,end_date,status,notes,alerts:existing?.alerts||{enabled:true,overage_spend_amount:0},updated_by:String(input.updated_by||'')};
 const mirror=(t:any)=>({tier_key:t.tier_key,tier_name:t.tier_name,billing_cycle:t.billing_cycle,currency:t.currency,overrides:t.overrides,discount_pct:t.discount_pct,discount_end_date:t.discount_end_date});
 if(!existing){return {record:{...record,...mirror(terms),terms,terms_from:start_date,history:[],pending_change:null}};}
 const same=JSON.stringify(existing.terms)===JSON.stringify(terms);
 let effective=String(input.effective_date||today);
 if(!validDay(effective))return {error:'Enter the date the change takes effect as a real date.'};
 if(same){return {record:{...record,...mirror(existing.terms),terms:existing.terms,terms_from:existing.terms_from,history:existing.history||[],pending_change:input.cancel_pending===true?null:existing.pending_change||null,start_date:existing.start_date===start_date?existing.start_date:start_date}};}
 if(effective<start_date)effective=start_date;
 if(terms.currency!==existing.terms?.currency&&effective.slice(8)!=='01'&&effective!==start_date)return {error:'A currency change can only take effect from the first day of a month, so no month mixes currencies.'};
 if(effective<String(existing.terms_from||existing.start_date))return {error:'A change cannot take effect before the current plan started ('+ukDate(String(existing.terms_from||existing.start_date))+').'};
 if(effective>today)return {record:{...record,...mirror(existing.terms),terms:existing.terms,terms_from:existing.terms_from,history:existing.history||[],pending_change:{effective_date:effective,terms}}};
 // v0.7 fix-staff (review finding 8): months before the customer's current month are closed (already statemented). A
 // change dated into one is refused unless a platform owner asks to restate them (restate:true with a reason; the
 // caller checks both). Either way the replaced terms are kept in history, so the earlier plan is never lost.
 const closedBefore=monthFirst(monthOf(today));
 if(effective<closedBefore&&input.restate!==true)return {error:'A change cannot take effect before '+ukDate(closedBefore)+': earlier months are closed. A platform owner can restate them with a reason.'};
 const history=[...(existing.history||[]),{from:existing.terms_from||existing.start_date,terms:existing.terms,replaced_on:today,...(effective<=String(existing.terms_from||existing.start_date)?{superseded:true}:{})}];
 // v0.7 fix-staff (review finding 7): a pending change dated after this one stays pending; it is not dropped.
 const keepPending=existing.pending_change?.effective_date>effective?existing.pending_change:null;
 return {record:{...record,...mirror(terms),terms,terms_from:effective,history:history.slice(-60),pending_change:keepPending}};
}
// Folds a pending change whose date has arrived into the current terms (idempotent).
export function settlePending(subscription:any,today:string){
 const pending=subscription?.pending_change;if(!pending?.effective_date||pending.effective_date>today)return null;
 const history=[...(subscription.history||[]),{from:subscription.terms_from||subscription.start_date,terms:subscription.terms}].slice(-60);
 const t=pending.terms;
 return {terms:t,terms_from:pending.effective_date,history,pending_change:null,tier_key:t.tier_key,tier_name:t.tier_name,billing_cycle:t.billing_cycle,currency:t.currency,overrides:t.overrides,discount_pct:t.discount_pct,discount_end_date:t.discount_end_date};
}
// What a customer may see of their own plan: no notes, no catalogue internals, no history of staff edits.
export function customerPlan(subscription:any,day:string){
 const resolved=resolveTerms(termsOn(subscription,day));if(!resolved)return null;
 return {tier_name:resolved.tier_name,billing_cycle:resolved.billing_cycle,currency:resolved.currency,monthly_fee:round2(planMonthlyFee(resolved)),
  discount_pct:discountActive(resolved,day)?resolved.discount_pct:0,discount_end_date:discountActive(resolved,day)?resolved.discount_end_date:'',
  included_voice_minutes:resolved.included_voice_minutes,included_replies:resolved.included_replies,overage_per_voice_minute:resolved.overage_per_voice_minute,
  overage_per_reply:resolved.overage_per_reply,annual_upfront_fee:resolved.billing_cycle==='annual_upfront'?resolved.annual_upfront_fee:null,
  renewal_date:subscription.renewal_date||'',start_date:subscription.start_date||'',status:subscription.status||'active',
  pending_change:subscription.pending_change?.effective_date>day?{effective_date:subscription.pending_change.effective_date,tier_name:subscription.pending_change.terms?.tier_name||''}:null};
}

// ---------- customer and staff views ----------
// Rounds the fractional allowance counts for display (2 decimal places for replies, 1 for minutes). Money is unchanged.
export function displayCharges(charges:any){
 const counts=(item:any)=>({...item,used_minutes:showMinutes(item.used_minutes),used_replies:showReplies(item.used_replies),overage_minutes:showMinutes(item.overage_minutes),overage_replies:showReplies(item.overage_replies)});
 return {...counts(charges),parts:(charges.parts||[]).map(counts)};
}
// Dashboard allowance, overage and forecast for the current month (A1, A2).
export async function billingOverview(service:any,workspace:any,options:any={}){
 const now=options.now||new Date(),timeZone=validTimeZone(workspace.display_timezone),today=localDay(now,timeZone),month=monthOf(today);
 const context=options.context||await pricingContext(service,workspace),subscription=context.subscription;
 const firstDay=localDay(workspace.created_date||now,timeZone);
 const from=[monthFirst(month),addDays(today,-21)].sort()[0];
 const rows=await usageDays(service,workspace,from<firstDay?firstDay:from,today,{...options,context});
 const exact=monthCharges(subscription,month,rows,context.capRow),charges=displayCharges(exact),plan=customerPlan(subscription,today);
 const usedMinutes=charges.used_minutes,usedReplies=charges.used_replies;
 const percent=(used:number,included:number)=>included>0?Math.round(used/included*1000)/10:null;
 return {month,timeZone,today,currency:charges.currency,plan,
  allowance:{minutes:{used:usedMinutes,included:charges.included_minutes,percent:percent(usedMinutes,charges.included_minutes)},replies:{used:usedReplies,included:charges.included_replies,percent:percent(usedReplies,charges.included_replies)},part_month:exact.part_month||null},
  overage:{minutes:charges.overage_minutes,replies:charges.overage_replies,minutes_charge:charges.overage_minutes_charge,replies_charge:charges.overage_replies_charge,total:charges.overage_charge},
  cap:{amount:exact.cap_amount,capped_conversations:exact.capped_conversations,absorbed_value:exact.absorbed_value},
  forecast:forecastMonth({dayRows:rows,today,firstDay,charges:exact,prices:plan}),charges};
}
// This month so far and the previous 12 months (A3).
export async function chargesStatement(service:any,workspace:any,options:any={}){
 const now=options.now||new Date(),timeZone=validTimeZone(workspace.display_timezone),today=localDay(now,timeZone),month=monthOf(today);
 const context=options.context||await pricingContext(service,workspace),subscription=context.subscription,firstDay=localDay(workspace.created_date||now,timeZone);
 const months=Array.from({length:13},(_,index)=>addMonths(month,-index));
 const earliest=[monthFirst(months[months.length-1]),subscription?.start_date||today,firstDay].sort().reverse()[0];
 const rows=earliest<=today?await usageDays(service,workspace,earliest,today,{...options,context}):new Map();
 return {timeZone,today,plan:customerPlan(subscription,today),months:months.map(item=>{const charges=displayCharges(monthCharges(subscription,item,rows,context.capRow));return {...charges,current:item===month,parts:charges.parts.map(({plan,...part}:any)=>({...part,plan:plan?{tier_name:plan.tier_name,billing_cycle:plan.billing_cycle,currency:plan.currency}:null}))};}).filter(item=>item.has_plan||item.current)};
}

// ---------- allowance alerts (A3) ----------
// 80, 95 and 100% of included voice minutes and of included replies, and a customer-set overage spend amount. Each is
// sent once per customer, month and threshold; when several thresholds are crossed at once only the highest is sent.
export async function sendPlanUsageAlerts({service,workspaces,lock=(_key:string,work:any)=>work(),now=new Date(),send}:any){
 let sent=0;
 for(const ws of workspaces){
  if(ws.customer_state&&ws.customer_state!=='active'||!ws.owner_email||String(ws.owner_email).endsWith('.invalid'))continue;
  const subscription=await subscriptionFor(service,ws.id);if(!subscription||subscription.alerts?.enabled===false)continue;
  let overview;try{overview=await billingOverview(service,ws,{now,lock});}catch{continue;}
  if(!overview.charges.has_plan)continue;
  const cycle=overview.month,currency=overview.currency,checks:any[]=[];
  for(const [kind,label,item] of [['voice_minutes','voice minutes',overview.allowance.minutes],['replies','replies',overview.allowance.replies]] as const){
   if(!(item.included>0))continue;const percent=item.used/item.included*100,threshold=[100,95,80].find(value=>percent>=value);
   if(threshold)checks.push({kind,threshold,subject:'Engage usage: '+threshold+'% of your included '+label,
    line:ws.business_name+': you have used '+item.used.toLocaleString('en-GB')+' of the '+item.included.toLocaleString('en-GB')+' '+label+' included in your plan this month ('+threshold+'% alert).'});
  }
  const limit=Number(subscription.alerts?.overage_spend_amount)||0;
  if(limit>0&&overview.overage.total>=limit)checks.push({kind:'overage_spend',threshold:limit,subject:'Engage usage: overage charges have passed '+formatMoney(limit,currency),
   line:ws.business_name+': overage charges this month are '+formatMoney(overview.overage.total,currency)+', above the '+formatMoney(limit,currency)+' alert you set.'});
  for(const check of checks){
   const alert=await lock('usage-alert:'+ws.id+':'+cycle,async()=>{
    const previous=listOf(await service.entities.UsageAlert.filter({workspace_id:ws.id,cycle,kind:check.kind,threshold:{$gte:check.threshold}},'id',1));if(previous.length)return null;
    return service.entities.UsageAlert.create({workspace_id:ws.id,cycle,kind:check.kind,threshold:check.threshold,status:'sending'});
   });if(!alert)continue;
   try{await send({log:{workspace_id:ws.id,template:'usage_alert',category:'alert',related_id:alert.id},to:ws.owner_email,subject:(process.env.PUBLIC_ORIGIN?.includes('engage-dev')?'[Dev] ':'')+check.subject,
    body:check.line+'\n\nOverage this month so far: '+formatMoney(overview.overage.total,currency)+'. Open Settings > Charges in your Engage portal for the details.\n\nMonths are calendar months in your time zone ('+overview.timeZone+'). This is an alert, not a bill. No payment has been taken and your assistant keeps running.'});
    await service.entities.UsageAlert.update(alert.id,{status:'sent',sent_at:now.toISOString()});sent++;}
   catch{await service.entities.UsageAlert.update(alert.id,{status:'failed',error:'Email delivery failed or is unconfirmed. Review before retrying to avoid duplicates.'});}
  }
 }
 return sent;
}

// ---------- maintenance ----------
// Builds missing daily summaries for every active customer (the last 35 days), settles plan changes that have come
// into effect, and is safe to repeat.
// v0.7 fix-staff (scope audit gap 14): a voice call record still open 30 minutes after it started (calls are limited
// to 15 minutes) belongs to a process that stopped mid-call. It is closed at the length last written (live-voice.ts
// writes it every 15 seconds), so those minutes are billed and the record no longer looks live. A record that never had
// a length written (the process stopped in the first 15 seconds) stays at no length: it is never guessed.
export async function reconcileOpenVoiceRecords({service,now=new Date()}:any){
 const cutoff=new Date(now.getTime()-30*60_000).toISOString();
 const open=(await readAll(service.entities.AgentUsage,{operation:{$in:VOICE_SESSION_OPERATIONS},status:'open',created_date:{$lt:cutoff}})).rows;
 let closed=0;
 for(const row of open){
  await service.entities.AgentUsage.update(row.id,{status:'closed',ended_reason:'reconciled',ended_at:row.last_seen_at||row.created_date,reconciled_at:now.toISOString()});closed++;
 }
 return closed;
}
export async function maintainBilling({service,lock=(_key:string,work:any)=>work(),now=new Date()}:any){
 const workspaces=(await readAll(service.entities.Workspace,{customer_state:{$nin:['deleted','archived']}})).rows;
 const report={summaries:0,settled:0,failed:0,reconciled:0};
 try{report.reconciled=await reconcileOpenVoiceRecords({service,now});}catch{report.failed++;}
 for(const ws of workspaces){
  try{
   const timeZone=validTimeZone(ws.display_timezone),today=localDay(now,timeZone),first=localDay(ws.created_date||now,timeZone);
   const from=[addDays(today,-35),first].sort().reverse()[0];
   if(from<today){const rows=await ensureDailySummaries(service,ws,from,addDays(today,-1),{now,lock});report.summaries+=rows.size;}
   const subscription=await subscriptionFor(service,ws.id),patch=settlePending(subscription,today);
   if(patch){await lock('billing:'+ws.id,async()=>{
    // Re-read under the lock (a staff save may have settled it already), then change and audit in one transaction.
    const current=await subscriptionFor(service,ws.id),due=settlePending(current,today);if(!due)return;
    await service.entities.CustomerSubscription.update(current.id,due);
    await recordStaffAudit(service,{workspaceId:ws.id,actor:'system',action:'plan.change_applied',before:{tier:current.terms?.tier_name,from:current.terms_from},after:{tier:due.terms?.tier_name,from:due.terms_from},reason:'Scheduled plan change took effect.'});report.settled++;});}
  }catch{report.failed++;}
 }
 return report;
}
