// CH12 voice admission. Limits are explicit: a platform limit and a per-customer limit. The caller reserves a slot
// synchronously after a successful check, before any provider setup, so simultaneous starts cannot both pass.
//
// v0.7 limits: the defaults are sized for real use (they were 30 calls for the platform and 2 per customer).
//  - Platform: LIVE_VOICE_MAX_SESSIONS (default 250, load-tested on one process) simultaneous calls across every serving process, at most
//    ENGAGE_VOICE_PLATFORM_CEILING (default 1,000). Set it to what the OpenAI account's Realtime rate limits allow.
//  - Per customer: the customer's live_voice_session_limit (Detent staff, default 25), at most
//    ENGAGE_VOICE_TENANT_CEILING (default 100).
//  - Call length: the customer's voice_call_minutes (Detent staff, default ENGAGE_VOICE_CALL_MINUTES or 20, from 5 to
//    120). The visitor is warned, spoken and on screen, two minutes before the end (shared/voice-timer.ts).
// When a limit is full the visitor is offered typed chat straight away (VOICE_BUSY_LINE); the voice button stays usable.
export const DEFAULT_PLATFORM_SESSIONS=250;
export const DEFAULT_TENANT_SESSIONS=25;
export const DEFAULT_CALL_MINUTES=20,CALL_MINUTE_BOUNDS=[5,120] as const;
export const VOICE_BUSY_LINE='All our voice lines are busy just now. Type your question here and I will answer straight away, or try voice again in a few minutes.';
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
const ceiling=(value:any,fallback:number,max:number)=>clamp(Math.floor(Number(value))||fallback,fallback,max);
export function voiceLimits(workspace:any,env:any=process.env){
 const platformMax=ceiling(env.ENGAGE_VOICE_PLATFORM_CEILING,1000,100_000),tenantMax=ceiling(env.ENGAGE_VOICE_TENANT_CEILING,100,10_000);
 return {platform:clamp(Number(env.LIVE_VOICE_MAX_SESSIONS)||DEFAULT_PLATFORM_SESSIONS,1,platformMax),tenant:clamp(Number(workspace?.live_voice_session_limit)||DEFAULT_TENANT_SESSIONS,1,tenantMax)};
}
export const tenantVoiceCeiling=(env:any=process.env)=>ceiling(env.ENGAGE_VOICE_TENANT_CEILING,100,10_000);
// One call's length in milliseconds, for both the server's timers and the browser's (the start response carries it).
export function voiceCallLimitMs(workspace:any,env:any=process.env){
 const platformDefault=clamp(Math.floor(Number(env.ENGAGE_VOICE_CALL_MINUTES))||DEFAULT_CALL_MINUTES,CALL_MINUTE_BOUNDS[0],CALL_MINUTE_BOUNDS[1]);
 return clamp(Math.floor(Number(workspace?.voice_call_minutes))||platformDefault,CALL_MINUTE_BOUNDS[0],CALL_MINUTE_BOUNDS[1])*60_000;
}

export function voiceAdmission(entries:any[],workspace:any,env:any=process.env){
 const limits=voiceLimits(workspace,env),open=entries.filter(entry=>!entry.closed),tenantOpen=open.filter(entry=>entry.workspaceId===workspace?.id).length;
 const reason=open.length>=limits.platform?'platform_limit':tenantOpen>=limits.tenant?'customer_limit':'';
 return {ok:!reason,reason,open:open.length,tenantOpen,...limits};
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
