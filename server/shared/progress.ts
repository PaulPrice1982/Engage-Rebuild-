// CH07 truthful progress. A progress update describes an operation that has actually started and is
// still pending. It is released only after a meaningful delay (fast work stays silent), at most once per
// operation, never when the result is already available, and is cancelled when the visitor changes the
// request. Wording rotates per operation and avoids the phrases used most recently.
export const PROGRESS_DELAY_MS=1500;
export const OPERATIONS:Record<string,string[]>={
 answer_lookup:['Let me check that for you.','One moment while I check the details.','I’m checking that now.'],
 availability_check:['I’m checking the available times now.','Let me look at the calendar for you.'],
 request_submission:['I’m sending your request now.','One moment while I send that.'],
};

export function progressEvent(operationId:string,operation:string,text:string){
 return {type:'progress',operation_id:String(operationId),operation,text};
}

export function createProgressGate({emit,delayMs=PROGRESS_DELAY_MS,schedule=(fn:()=>void,ms:number)=>{const t=setTimeout(fn,ms);(t as any).unref?.();return t;},cancel=(t:any)=>clearTimeout(t)}:any){
 const timers=new Map<string,any>(),sent=new Set<string>();let recent:string[]=[];
 const choose=(operation:string)=>{const options=OPERATIONS[operation]||OPERATIONS.answer_lookup;const text=options.find(option=>!recent.includes(option))||options[0];recent=[...recent,text].slice(-2);return text;};
 return {
  // Called when work actually starts. Nothing is said if the operation finishes within the delay.
  start(operationId:string,operation='answer_lookup'){
   if(!operationId||timers.has(operationId)||sent.has(operationId))return;
   timers.set(operationId,schedule(()=>{timers.delete(operationId);if(sent.has(operationId))return;sent.add(operationId);emit(progressEvent(operationId,operation,choose(operation)));},delayMs));
  },
  finish(operationId:string){const timer=timers.get(operationId);if(timer!==undefined){cancel(timer);timers.delete(operationId);}sent.add(operationId);},
  cancelAll(){for(const timer of timers.values())cancel(timer);timers.clear();},
  get pending(){return timers.size;},
 };
}
