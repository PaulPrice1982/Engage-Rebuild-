// CH12 voice admission. Limits are explicit: a platform limit (LIVE_VOICE_MAX_SESSIONS, default 30) and a
// per-customer limit (workspace.live_voice_session_limit, default 2, at most 10). The caller reserves a slot
// synchronously after a successful check, before any provider setup, so simultaneous starts cannot both pass.
export const DEFAULT_PLATFORM_SESSIONS=30;
export const DEFAULT_TENANT_SESSIONS=2;
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));

// v0.7 scale START: the bounds (200 calls on the platform, 10 per customer) stay the defaults, but a deployment sized for
// thousands of simultaneous calls raises them with ENGAGE_VOICE_PLATFORM_CEILING and ENGAGE_VOICE_TENANT_CEILING
// (docs/SCALING.md). The limits themselves are still LIVE_VOICE_MAX_SESSIONS and each customer's live_voice_session_limit.
const ceiling=(value:any,fallback:number,max:number)=>clamp(Math.floor(Number(value))||fallback,fallback,max);
export function voiceLimits(workspace:any,env:any=process.env){
 const platformMax=ceiling(env.ENGAGE_VOICE_PLATFORM_CEILING,200,100_000),tenantMax=ceiling(env.ENGAGE_VOICE_TENANT_CEILING,10,10_000);
 return {platform:clamp(Number(env.LIVE_VOICE_MAX_SESSIONS)||DEFAULT_PLATFORM_SESSIONS,1,platformMax),tenant:clamp(Number(workspace?.live_voice_session_limit)||DEFAULT_TENANT_SESSIONS,1,tenantMax)};
}
// v0.7 scale END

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
