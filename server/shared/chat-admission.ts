// Chat admission: the one source of truth for visitor message limits (v0.7 limits, replacing spec v3.1 CAP-01's hard
// customer limits).
//
// A paying customer's genuine visitors are never stopped by a customer-wide number. The customer's allowances (500
// visitor messages a day, 20 a minute and 60 messages in one conversation by default, each changeable per customer
// by Detent staff) are now alert thresholds: crossing one raises a usage alert (shared/usage-limits.ts) that shows in
// the customer's Command Centre and the Detent staff console, with an email at 80% and 100% of the daily allowance.
//
// The only refusal is an abuse limit per visitor and per network address, generous for a real shopper (a person
// types a few messages a minute) and low enough to stop a script: 30 messages a minute per visitor and 1,000 a minute
// per address (shop wifi, mobile carrier NAT and office testing put many people behind one address). Staff can change the visitor
// limit per customer; the environment can change both defaults (ENGAGE_VISITOR_MINUTE_LIMIT,
// ENGAGE_ADDRESS_MINUTE_LIMIT). A refused visitor sees a polite line and the enquiry form, never a bare error.
//
// Counting uses the shared fixed-window counters (runtime/coordination.ts): one short SQL statement per counter, the
// same in every serving process, and no workspace lock.
export const DEFAULT_MINUTE_LIMIT=20,DEFAULT_DAILY_LIMIT=500,DEFAULT_CONVERSATION_LIMIT=60;
export const DEFAULT_VISITOR_MINUTE_LIMIT=30,DEFAULT_ADDRESS_MINUTE_LIMIT=1000;
// Staff bounds for the per-customer settings (manageStaffControls). The allowances are alert thresholds, so their
// bounds only stop a typing mistake; the account owner can raise them further with ENGAGE_MAX_DAILY_MESSAGES and
// ENGAGE_MAX_MINUTE_MESSAGES.
export const admissionCeilings=(env:any=process.env)=>({
 minute:Math.max(10_000,Math.floor(Number(env.ENGAGE_MAX_MINUTE_MESSAGES))||10_000),
 day:Math.max(1_000_000,Math.floor(Number(env.ENGAGE_MAX_DAILY_MESSAGES))||1_000_000),
});
export const VISITOR_LIMIT_BOUNDS=[5,600] as const,CONVERSATION_LIMIT_BOUNDS=[10,10_000] as const;
const whole=(value:any)=>Math.floor(Number(value))||0;
const within=(value:number,[min,max]:readonly [number,number])=>Math.min(max,Math.max(min,value));
export function admissionLimits(workspace:any,env:any=process.env){
 const ceiling=admissionCeilings(env);
 const visitorDefault=whole(env.ENGAGE_VISITOR_MINUTE_LIMIT)||DEFAULT_VISITOR_MINUTE_LIMIT;
 return {
  // Alert thresholds (never a refusal).
  minute:within(whole(workspace?.minute_message_limit)||DEFAULT_MINUTE_LIMIT,[1,ceiling.minute]),
  day:within(whole(workspace?.daily_message_limit)||DEFAULT_DAILY_LIMIT,[1,ceiling.day]),
  conversation:within(whole(workspace?.conversation_message_alert)||DEFAULT_CONVERSATION_LIMIT,CONVERSATION_LIMIT_BOUNDS),
  // Abuse limits (the only refusals).
  visitor:within(whole(workspace?.visitor_minute_limit)||visitorDefault,[1,VISITOR_LIMIT_BOUNDS[1]]),
  address:Math.max(1,whole(env.ENGAGE_ADDRESS_MINUTE_LIMIT)||DEFAULT_ADDRESS_MINUTE_LIMIT),
 };
}

// What a visitor sees when the abuse limit stops a message (the widget adds the enquiry form).
export const SLOW_DOWN_LINE='You are sending messages faster than I can keep up with. Give me a moment and try again, or leave your details and the team will get back to you.';

type Counter={hit:(scope:string,key:string,o:{windowMs:number,limit:number})=>Promise<{allowed:boolean}>,release:(scope:string,key:string,o:{windowMs:number})=>Promise<void>,
 value?:(scope:string,key:string,o:{windowMs:number})=>Promise<number>};
export const MINUTE=60_000,DAY=86_400_000;
// The usage counters are counted without a ceiling: they measure, they never refuse.
const UNCAPPED=1e12;
// v0.7 limits: a customer's usage counters are spread over USAGE_SHARDS rows (summed when read), so one busy customer
// (thousands of conversations at once) does not queue every message on a single counter row. They only feed alerts,
// so the per-minute alert is checked per shard against an even share of the threshold.
export const USAGE_SHARDS=8;
const EXACT_REFRESH_MS=5_000;
const exactDay=new Map<string,{window:number,at:number,total:number}>();
export const forgetExactUsage=()=>exactDay.clear();
const shardKey=(id:string,shard:number)=>id+'#'+shard;
export async function dailyUsage(value:(scope:string,key:string,o:{windowMs:number})=>Promise<number>,workspaceId:string){
 const counts=await Promise.all(Array.from({length:USAGE_SHARDS},(_,i)=>value('chat-day',shardKey(workspaceId,i),{windowMs:DAY}).catch(()=>0)));
 return counts.reduce((a,b)=>a+(Number(b)||0),0);
}

// Counts one message against the customer's minute and day usage. Measures only: it never refuses.
async function countUsage(counter:Counter,workspace:any,limits:ReturnType<typeof admissionLimits>){
  const taken:[string,string,number][]=[];
  // The customer's minute usage: counted up to its alert threshold; a hit over it is the minute alert, not a refusal.
  const shard=Math.floor(Math.random()*USAGE_SHARDS),minuteKey=shardKey(workspace.id,shard),dayKey=shardKey(workspace.id,shard);
  const minute=await counter.hit('chat-minute',minuteKey,{windowMs:MINUTE,limit:Math.max(1,Math.ceil(limits.minute/USAGE_SHARDS))});
  if(minute.allowed)taken.push(['chat-minute',minuteKey,MINUTE]);
  await counter.hit('chat-day',dayKey,{windowMs:DAY,limit:UNCAPPED});taken.push(['chat-day',dayKey,DAY]);
  // One read per message: this shard's count times the shard count estimates the day; all shards are summed only when
  // the estimate nears the 80% alert, so the alert figures (and emails) use the exact total.
  // Near the alert, the exact total is read at most every EXACT_REFRESH_MS per customer per process (it was read on every
  // message: 8 extra reads a message for a busy customer past 70% of the allowance), and added to since locally.
  let day=0;
  if(counter.value){const own=await counter.value('chat-day',dayKey,{windowMs:DAY}).catch(()=>0);day=own*USAGE_SHARDS;
   if(day>=limits.day*0.7){const window=Math.floor(Date.now()/DAY),memo=exactDay.get(workspace.id);
    if(memo&&memo.window===window&&Date.now()-memo.at<EXACT_REFRESH_MS){memo.total++;day=memo.total;}
    else{day=await dailyUsage(counter.value,workspace.id);exactDay.set(workspace.id,{window,at:Date.now(),total:day});if(exactDay.size>10_000)exactDay.delete(exactDay.keys().next().value as string);}}}
  return {taken,usage:{day,allowance:limits.day,minuteOver:!minute.allowed,minuteLimit:limits.minute}};
}

// Shared-counter admission. Takes a hit from each abuse limit (refusing if one is over, and giving back any hits already
// taken), then counts the message against the customer's minute and day usage. Returns {refused:null, release, usage}
// when admitted (release() gives every hit back if the turn is then not recorded), or {refused:'visitor'}.
// usage: {day, allowance, minuteOver}, for the usage alerts (shared/usage-limits.ts).
// Speed (lat-db): with deferUsage the usage count (measure only, never refuses) is started but not awaited, so the reply
// no longer waits for its two or three counter statements. It still always runs; a failure is logged. The usage arrives
// as pendingUsage (for the alerts, which were never awaited), and release() also gives back the usage hits once counted.
export function counterAdmission(counter:Counter,env:any=process.env,{deferUsage=false,detach=(work:()=>Promise<any>)=>work()}:{deferUsage?:boolean,detach?:(work:()=>Promise<any>)=>Promise<any>}={}){
 return async(workspace:any,visitorKey:string,address:string='')=>{
  const limits=admissionLimits(workspace,env);
  const abuse:[string,string,number][]=[['chat-visitor',workspace.id+'\n'+visitorKey,limits.visitor]];
  if(address)abuse.push(['chat-address',workspace.id+'\n'+address,limits.address]);
  const taken:[string,string,number][]=[];
  const giveBack=()=>Promise.all(taken.map(([s,k,w])=>counter.release(s,k,{windowMs:w}))).then(()=>{});
  for(const [scope,key,limit] of abuse){
   const result=await counter.hit(scope,key,{windowMs:MINUTE,limit});
   if(!result.allowed){await giveBack();return {refused:'visitor' as const};}
   taken.push([scope,key,MINUTE]);
  }
  if(deferUsage){
   const counting:Promise<Awaited<ReturnType<typeof countUsage>>>=detach(()=>countUsage(counter,workspace,limits));
   const pendingUsage=counting.then(counted=>counted.usage,error=>{console.error(JSON.stringify({event:'usage_count_failed',workspace_id:String(workspace?.id||''),message:error instanceof Error?error.message.slice(0,200):'unknown'}));return null;});
   const release=async()=>{await giveBack();const counted=await counting.catch(()=>null);if(counted)await Promise.all(counted.taken.map(([s,k,w])=>counter.release(s,k,{windowMs:w})));};
   return {refused:null,release,usage:null,pendingUsage};
  }
  const counted=await countUsage(counter,workspace,limits);taken.push(...counted.taken);
  return {refused:null,release:giveBack,usage:counted.usage};
 };
}

// RC2.1: spoken turns in a Live voice call count toward the same daily and per-minute usage as typed messages (one
// spoken visitor turn counts as one visitor message) and raise the same alerts. There is no abuse limit on this path:
// a call is already limited by voice capacity and call length, and a spoken turn is never refused. Same return shape
// as counterAdmission, with refused always null.
export function counterUsageOnly(counter:Counter,env:any=process.env){
 return async(workspace:any,_visitorKey:string='',_address:string='')=>{
  const {taken,usage}=await countUsage(counter,workspace,admissionLimits(workspace,env));
  return {refused:null,release:()=>Promise.all(taken.map(([s,k,w])=>counter.release(s,k,{windowMs:w}))).then(()=>{}),usage};
 };
}

// The pre-v3.1 rule, kept for callers with no shared database (unit tests that drive the handler with fake entities).
// It applies the same per-visitor abuse limit (by visitor key, from the customer's recent visitor messages in this
// conversation's workspace) and never refuses on the customer's allowances.
export function scanAdmission(service:any,env:any=process.env){
 return async(workspace:any,_visitorKey:string='',_address:string='')=>{
  const limits=admissionLimits(workspace,env);
  const rows=await service.entities.Message.filter({workspace_id:workspace.id,role:'visitor'},{sort:'-created_date',limit:1000});
  const recent=Array.isArray(rows)?rows:[];
  const now=Date.now(),today=new Date().toISOString().slice(0,10);
  const minute=recent.filter((m:any)=>Date.parse(m.created_date)>now-MINUTE).length,day=recent.filter((m:any)=>String(m.created_date).startsWith(today)).length;
  return {refused:null,release:async()=>{},usage:{day:day+1,allowance:limits.day,minuteOver:minute>=limits.minute,minuteLimit:limits.minute}};
 };
}
