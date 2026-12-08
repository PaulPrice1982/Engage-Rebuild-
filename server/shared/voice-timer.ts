// v0.7 limits: the voice call length, ended gracefully. The limit is per customer (voice_call_minutes, default 20,
// shared/voice-capacity.ts voiceCallLimitMs). Two minutes before it, the assistant says so and the visitor sees the same
// on screen, with the offer to take their details or carry on in typed chat. At the limit the assistant says a short
// goodbye with the same offer, and the call closes a few seconds later. The conversation, its transcript and every
// fact the visitor gave are kept: typed chat continues in the same conversation.
//
// The browser is given the same limit in the start response (maxDurationMs). Its own timer is a safety net set a
// little after the server's close, so the server always ends the call first and the two never disagree.
export const VOICE_WARNING_MS=2*60_000;
export const VOICE_GOODBYE_MS=15_000;
export const CLIENT_MARGIN_MS=30_000;

export const VOICE_WARNING_TEXT='We have about two minutes left on this voice call. I can take your details so the team can follow up, or we can carry on in typed chat whenever you like.';
export const VOICE_TIME_UP_TEXT='Our voice call has reached its time limit. Your conversation is saved: carry on typing here, or leave your details and the team will get back to you.';
export const VOICE_WARNING_INSTRUCTIONS='Without interrupting yourself mid-sentence, tell the visitor warmly, in one or two short sentences, that there are about two minutes left on this voice call, and offer to take their details for the team or to carry on in typed chat on screen. Then carry on helping with what they were asking.';
export const VOICE_TIME_UP_INSTRUCTIONS='Tell the visitor warmly, in one or two short sentences, that this voice call has reached its time limit, that their conversation is saved, and that they can carry on in typed chat on screen or leave their details for the team. Then say goodbye. Do not ask a question.';

// When each step happens, in milliseconds from the start of the call.
export function voiceTimerPlan(limitMs:number){
 const limit=Math.max(60_000,Math.floor(Number(limitMs))||0);
 return {warnAt:Math.max(0,limit-VOICE_WARNING_MS),endAt:limit,closeAt:limit+VOICE_GOODBYE_MS,clientMs:limit+CLIENT_MARGIN_MS};
}

// Starts the three timers. warn and end are told what to say; close ends the call. Returns a function that cancels them.
export function startVoiceTimers(limitMs:number,{warn,end,close,setTimer=setTimeout,clearTimer=clearTimeout}:{warn:()=>void,end:()=>void,close:()=>void,setTimer?:any,clearTimer?:any}){
 const plan=voiceTimerPlan(limitMs),timers:any[]=[];
 const at=(ms:number,run:()=>void)=>{const timer=setTimer(()=>{try{run();}catch{}},ms);timer?.unref?.();timers.push(timer);};
 at(plan.warnAt,warn);at(plan.endAt,end);at(plan.closeAt,close);
 const cancel:any=()=>{for(const timer of timers)clearTimer(timer);};
 cancel.timers=timers;// warn, end, close (tests fire them directly)
 return cancel;
}

// The notice the status call returns to the browser (shown on screen; the spoken line comes from the assistant).
export const voiceNotice=(kind:'time_warning'|'time_up',seq:number)=>({id:kind+':'+seq,kind,text:kind==='time_warning'?VOICE_WARNING_TEXT:VOICE_TIME_UP_TEXT});
