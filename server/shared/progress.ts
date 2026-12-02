// CH07 truthful progress. A progress update describes an operation that has actually started and is
// still pending. It is released only after a meaningful delay (fast work stays silent), at most once per
// operation, never when the result is already available, and is cancelled when the visitor changes the
// request. Wording rotates per operation and avoids the phrases used most recently.
export const PROGRESS_DELAY_MS=1500;
export const OPERATIONS:Record<string,string[]>={
 answer_lookup:['Let me just check that for you.','One moment while I check the details.','I’m just checking that now.'],
 availability_check:['I’m checking the available times now.','Let me look at the calendar for you.'],
 request_submission:['I’m sending your request now.','One moment while I send that.'],
};

// P2-02: wording also follows elapsed time. When the visitor has already waited LATE_MS before the update would be
// spoken, the single update acknowledges the wait instead of sounding as though the check has just begun.
export const LATE_MS=3000;
export const LATE_OPERATIONS:Record<string,string[]>={
 answer_lookup:['Thanks for waiting, I’m still checking that.','I’m still looking into that for you.'],
 availability_check:['Thanks for waiting, I’m still checking the calendar.'],
 request_submission:['Thanks for waiting, I’m still sending your request.'],
};

export function progressEvent(operationId:string,operation:string,text:string){
 return {type:'progress',operation_id:String(operationId),operation,text};
}

export function createProgressGate({emit,delayMs=PROGRESS_DELAY_MS,schedule=(fn:()=>void,ms:number)=>{const t=setTimeout(fn,ms);(t as any).unref?.();return t;},cancel=(t:any)=>clearTimeout(t)}:any){
 const timers=new Map<string,any>(),sent=new Set<string>();let recent:string[]=[];
 const choose=(operation:string,late=false)=>{const options=(late?LATE_OPERATIONS[operation]||LATE_OPERATIONS.answer_lookup:OPERATIONS[operation])||OPERATIONS.answer_lookup;const text=options.find(option=>!recent.includes(option))||options[0];recent=[...recent,text].slice(-2);return text;};
 return {
  // Called when work actually starts. Nothing is said if the operation finishes within the delay.
  // elapsedMs: how long the visitor had already waited when this work started (for example since speech ended).
  start(operationId:string,operation='answer_lookup',{elapsedMs=0}:{elapsedMs?:number}={}){
   if(!operationId||timers.has(operationId)||sent.has(operationId))return;
   const late=Math.max(0,Number(elapsedMs)||0)+delayMs>=LATE_MS;
   timers.set(operationId,schedule(()=>{timers.delete(operationId);if(sent.has(operationId))return;sent.add(operationId);emit(progressEvent(operationId,operation,choose(operation,late)));},delayMs));
  },
  finish(operationId:string){const timer=timers.get(operationId);if(timer!==undefined){cancel(timer);timers.delete(operationId);}sent.add(operationId);},
  cancelAll(){for(const timer of timers.values())cancel(timer);timers.clear();},
  get pending(){return timers.size;},
 };
}
