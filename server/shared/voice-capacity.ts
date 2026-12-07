// CH12 voice admission. The caller reserves a slot synchronously after a successful check, before any provider setup,
// so simultaneous starts cannot both pass.
//
// v0.7 limits (product owner, 08/12/2026): our own caps must never be what turns a genuine visitor away. Only a real
// infrastructure limit, or clear abuse, refuses.
//  - Per customer: designed for 1,000 simultaneous voice calls. No refusal by default; staff are alerted when a customer
//    reaches voice_alert_calls (default 800, 80% of 1,000). Staff may set a hard cap for one customer (voice_hard_cap,
//    0 or unset means none). The pre-v0.7 live_voice_session_limit field is no longer read: values stored under the old
//    default (2) or the first v0.7 default (10, 25) would otherwise cap customers silently.
//  - Platform: the deployment's measured capacity, ENGAGE_VOICE_PER_PROCESS (measured calls one serving process holds;
//    docs/CAPACITY.md) times ENGAGE_SERVING_PROCESSES (default 1). LIVE_VOICE_MAX_SESSIONS, when set, overrides the
//    product. At most ENGAGE_VOICE_PLATFORM_CEILING (default 100,000). Staff are alerted at 70% of it, and when it is
//    full the visitor is offered typed chat (VOICE_BUSY_LINE) and platform owners are emailed.
//  - Call length: the customer's voice_call_minutes (default ENGAGE_VOICE_CALL_MINUTES or 20, from 5 to 120), with a
//    warning two minutes before the end (shared/voice-timer.ts).
export const DEFAULT_VOICE_PER_PROCESS=1000;
export const DEFAULT_TENANT_VOICE_DESIGN=1000,DEFAULT_TENANT_VOICE_ALERT=800,PLATFORM_ALERT_SHARE=0.7;
export const DEFAULT_CALL_MINUTES=20,CALL_MINUTE_BOUNDS=[5,120] as const;
export const VOICE_BUSY_LINE='All our voice lines are busy just now. Type your question here and I will answer straight away, or try voice again in a few minutes.';
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
const whole=(value:any)=>Math.floor(Number(value))||0;
export const servingProcesses=(env:any=process.env)=>clamp(whole(env.ENGAGE_SERVING_PROCESSES)||1,1,1000);
export function voiceLimits(workspace:any,env:any=process.env){
 const ceiling=clamp(whole(env.ENGAGE_VOICE_PLATFORM_CEILING)||100_000,1,1_000_000);
 const measured=(whole(env.ENGAGE_VOICE_PER_PROCESS)||DEFAULT_VOICE_PER_PROCESS)*servingProcesses(env);
 const platform=clamp(whole(env.LIVE_VOICE_MAX_SESSIONS)||measured,1,ceiling);
 const tenant=Math.max(0,whole(workspace?.voice_hard_cap));// 0: no per-customer cap
 const tenantAlert=Math.max(1,whole(workspace?.voice_alert_calls)||DEFAULT_TENANT_VOICE_ALERT);
 return {platform,tenant,tenantAlert,platformAlert:Math.max(1,Math.ceil(platform*PLATFORM_ALERT_SHARE))};
}
// One call's length in milliseconds, for both the server's timers and the browser's (the start response carries it).
export function voiceCallLimitMs(workspace:any,env:any=process.env){
 const platformDefault=clamp(whole(env.ENGAGE_VOICE_CALL_MINUTES)||DEFAULT_CALL_MINUTES,CALL_MINUTE_BOUNDS[0],CALL_MINUTE_BOUNDS[1]);
 return clamp(whole(workspace?.voice_call_minutes)||platformDefault,CALL_MINUTE_BOUNDS[0],CALL_MINUTE_BOUNDS[1])*60_000;
}

export function voiceAdmission(entries:any[],workspace:any,env:any=process.env){
 const open=entries.filter(entry=>!entry.closed);
 return voiceAdmissionCounts(open.length,open.filter(entry=>entry.workspaceId===workspace?.id).length,workspace,env);
}
// The same decision from counts (the shared admission counts leases in SQL instead of reading them).
export function voiceAdmissionCounts(openCount:number,tenantOpen:number,workspace:any,env:any=process.env){
 const limits=voiceLimits(workspace,env),open={length:openCount};
 const reason=open.length>=limits.platform?'platform_limit':limits.tenant>0&&tenantOpen>=limits.tenant?'customer_limit':'';
 // Alerts (never refusals): this call takes the customer or the platform to its alert threshold.
 const alerts={customer:!reason&&tenantOpen+1>=limits.tenantAlert,platform:!reason&&open.length+1>=limits.platformAlert};
 return {ok:!reason,reason,open:open.length,tenantOpen,...limits,alerts};
}

// Playback evidence for a closed session, from the clips it issued and the receipts the browser returned.
// Recommendation 1: speech cache hits and misses for the session are counts only; no text is recorded.
export function deliverySummary(issued:Map<number,any>|undefined,speechCache?:{hits:number,misses:number}){
 const clips=[...(issued?.values()||[])];
 const count=(status:string)=>clips.filter(clip=>clip.status===status).length;
 return {segments_issued:clips.length,segments_played:count('played'),segments_interrupted:count('interrupted'),segments_unplayed:count('unplayed'),segments_unreported:count('issued'),
  played_ms:clips.reduce((sum,clip)=>sum+(Number(clip.played_ms)||0),0),
  ...(speechCache?{speech_cache_hits:Math.max(0,Number(speechCache.hits)||0),speech_cache_misses:Math.max(0,Number(speechCache.misses)||0)}:{})};
}
