// Spec v3.1 CAP-01, SCALE-09: chat admission without a workspace-wide lock.
//
// Before v3.1 every typed turn read up to 1,000 visitor Message rows inside a lock on the whole workspace to count
// the minute and day limits, so all of one customer's visitors queued behind each other (and behind any upload that
// held the same lock). Admission now counts in shared fixed-window counters (runtime/coordination.ts): one short SQL
// statement per limit, the same in every serving process, and no workspace lock.
//
// The limits themselves are unchanged by default: 20 visitor messages a minute and the workspace's daily limit
// (default 500, at most 1,000). Both ceilings can be raised for a high-volume customer by the account owner
// (ENGAGE_MAX_MINUTE_MESSAGES, ENGAGE_MAX_DAILY_MESSAGES) and then per customer by Detent staff
// (minute_message_limit, daily_message_limit). A per-visitor limit (ENGAGE_VISITOR_MINUTE_LIMIT, default 12) stops
// one visitor using a whole customer's allowance.
export const DEFAULT_MINUTE_LIMIT=20,DEFAULT_DAILY_LIMIT=500,DEFAULT_VISITOR_MINUTE_LIMIT=12;
export const admissionCeilings=(env:any=process.env)=>({
 minute:Math.max(DEFAULT_MINUTE_LIMIT,Math.floor(Number(env.ENGAGE_MAX_MINUTE_MESSAGES))||DEFAULT_MINUTE_LIMIT),
 day:Math.max(1000,Math.floor(Number(env.ENGAGE_MAX_DAILY_MESSAGES))||1000),
});
export function admissionLimits(workspace:any,env:any=process.env){
 const ceiling=admissionCeilings(env);
 return {
  minute:Math.min(Number(workspace?.minute_message_limit)||DEFAULT_MINUTE_LIMIT,ceiling.minute),
  day:Math.min(Number(workspace?.daily_message_limit)||DEFAULT_DAILY_LIMIT,ceiling.day),
  visitor:Math.max(1,Math.floor(Number(env.ENGAGE_VISITOR_MINUTE_LIMIT))||DEFAULT_VISITOR_MINUTE_LIMIT),
 };
}

type Counter={hit:(scope:string,key:string,o:{windowMs:number,limit:number})=>Promise<{allowed:boolean}>,release:(scope:string,key:string,o:{windowMs:number})=>Promise<void>};
const MINUTE=60_000,DAY=86_400_000;

// Shared-counter admission. Takes one hit from each limit; if any is refused, the hits already taken are given back.
// Returns null when admitted (with release() to give the hits back if the turn is then not recorded), or the reason.
export function counterAdmission(counter:Counter,env:any=process.env){
 return async(workspace:any,visitorKey:string)=>{
  const limits=admissionLimits(workspace,env);
  const steps=[['chat-visitor',workspace.id+'\n'+visitorKey,MINUTE,limits.visitor,'visitor'],['chat-minute',workspace.id,MINUTE,limits.minute,'workspace'],['chat-day',workspace.id,DAY,limits.day,'workspace']] as const;
  const taken:any[]=[];
  for(const [scope,key,windowMs,limit,kind] of steps){
   const result=await counter.hit(scope,key,{windowMs,limit});
   if(!result.allowed){await Promise.all(taken.map(([s,k,w])=>counter.release(s,k,{windowMs:w})));return {refused:kind};}
   taken.push([scope,key,windowMs]);
  }
  return {refused:null,release:()=>Promise.all(taken.map(([s,k,w])=>counter.release(s,k,{windowMs:w}))).then(()=>{})};
 };
}

// The pre-v3.1 rule, kept for callers with no shared database (unit tests that drive the handler with fake entities).
export function scanAdmission(service:any,env:any=process.env){
 return async(workspace:any)=>{
  const limits=admissionLimits(workspace,env);
  const rows=await service.entities.Message.filter({workspace_id:workspace.id,role:'visitor'},{sort:'-created_date',limit:1000});
  const recent=Array.isArray(rows)?rows:[];
  const now=Date.now(),today=new Date().toISOString().slice(0,10);
  if(recent.filter((m:any)=>Date.parse(m.created_date)>now-MINUTE).length>=limits.minute||recent.filter((m:any)=>String(m.created_date).startsWith(today)).length>=limits.day)return {refused:'workspace'};
  return {refused:null,release:async()=>{}};
 };
}
