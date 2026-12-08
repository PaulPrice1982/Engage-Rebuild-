// v0.7 provider busy: when OpenAI is rate limiting (429), erroring or slow, a typed visitor never sees a raw error or a
// dead chat. The Live call is retried with a short backoff (at most two more tries, about 4 seconds of waiting in all,
// honouring a short Retry-After); if it still fails, the visitor gets a calm line and the enquiry form so the team can
// get back to them. That turn is recorded as provider_busy and is never billed (billing.ts NON_BILLABLE_STATUSES).

export const PROVIDER_BUSY_LINE="Sorry, I'm a little busy right now. Could you leave your details and the team will get back to you?";
// When no form may be offered (a visitor under 18, after stop or a safeguarding reply, or only wanting answers).
export const PROVIDER_BUSY_RETRY_LINE="Sorry, I'm a little busy right now. Please try again in a moment.";
// When the visitor has already sent their details.
export const PROVIDER_BUSY_SENT_LINE="Sorry, I'm a little busy right now. Your details are already with the team, and they will be in touch soon.";
// When the form is already on screen.
export const PROVIDER_BUSY_FORM_LINE="Sorry, I'm a little busy right now. You can add your details in the form below and the team will get back to you.";

export const RETRY_BUDGET_MS=4000;// waiting between tries, in all
export const RETRY_BACKOFF_MS=[500,1500];
export const MAX_RETRY_AFTER_MS=3000;// a longer Retry-After is not waited for: the visitor gets the calm line at once
export const RETRY_TURN_TIMEOUT_MS=8000;// a try after a timed-out one gets less time

// An error from the provider with what is known about it. status: HTTP-like status (429, 500 ...).
export function providerError(message:string,{status=0,code='',retryAfterMs=null}:{status?:number,code?:string,retryAfterMs?:number|null}={}){
 return Object.assign(Error(message),{provider:true,status,code,retryAfterMs});
}
// Retry-After as seconds or an HTTP date, in milliseconds.
export function parseRetryAfter(value:any,now=Date.now()){
 const text=String(Array.isArray(value)?value[0]:value??'').trim();
 if(!text)return null;
 if(/^\d+(?:\.\d+)?$/.test(text))return Math.round(Number(text)*1000);
 const at=Date.parse(text);
 return Number.isFinite(at)?Math.max(0,at-now):null;
}
// A Realtime error object ({type, code, message}) as a provider error; "try again in 1.2s" gives the wait.
export function realtimeError(error:any){
 const type=String(error?.type||''),code=String(error?.code||''),message=String(error?.message||'');
 const rate=/rate_limit|rate limit|too many requests/i.test(type+' '+code+' '+message);
 const wait=message.match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s)\b/i);
 const retryAfterMs=wait?Math.round(Number(wait[1])*(wait[2].toLowerCase()==='ms'?1:1000)):null;
 return providerError('Live error',{status:rate?429:/server_error|internal/i.test(type+code)?500:0,code:code||type,retryAfterMs});
}

export type Failure={kind:'rate_limit'|'provider'|'timeout'|'local_busy'|'refused',retryable:boolean,status:number,retryAfterMs:number|null};
// What went wrong, and whether trying again could help. Never includes provider text in anything shown to a visitor.
export function classifyFailure(error:any):Failure{
 const message=String(error?.message||'');
 const fromHandshake=message.match(/Unexpected server response:\s*(\d{3})/i);
 const status=Number(error?.status)||(fromHandshake?Number(fromHandshake[1]):0);
 const retryAfterMs=typeof error?.retryAfterMs==='number'?error.retryAfterMs:null;
 if(error?.liveBusy)return {kind:'local_busy',retryable:true,status:0,retryAfterMs};
 if(status===429||/rate.?limit/i.test(String(error?.code||'')+' '+message))return {kind:'rate_limit',retryable:true,status:429,retryAfterMs};
 if(/timed out|timeout/i.test(message))return {kind:'timeout',retryable:true,status,retryAfterMs};
 if(status>=400&&status<500)return {kind:'refused',retryable:false,status,retryAfterMs};
 return {kind:'provider',retryable:true,status,retryAfterMs};
}

// The wait between tries. The timer is kept referenced on purpose: it is short (bounded by RETRY_BUDGET_MS) and a
// visitor's turn is waiting on it, so the process must not treat it as idle (an unreferenced timer let Node 22's test
// runner end a file mid-turn). It is cleared at once if the turn is aborted (a newer message or the visitor leaving).
export function pause(ms:number,signal?:AbortSignal|null){
 return new Promise<void>((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason??Error('aborted'));return;}
  const done=()=>{signal?.removeEventListener?.('abort',onAbort);resolve();};
  const timer=setTimeout(done,ms);
  const onAbort=()=>{clearTimeout(timer);reject(signal?.reason??Error('aborted'));};
  signal?.addEventListener?.('abort',onAbort,{once:true});
 });
}
// Runs `run(attempt, lastFailure)` until it succeeds or trying again cannot help. At most `maxAttempts` tries; the waits
// between them add up to no more than `budgetMs`; a timeout is retried once; a Retry-After longer than MAX_RETRY_AFTER_MS
// is not waited for.
export async function withProviderRetry<T>(run:(attempt:number,last:Failure|null)=>Promise<T>,{maxAttempts=3,budgetMs=RETRY_BUDGET_MS,backoffMs=RETRY_BACKOFF_MS,sleep,signal=null}:
 {maxAttempts?:number,budgetMs?:number,backoffMs?:number[],sleep?:(ms:number)=>Promise<any>,signal?:AbortSignal|null}={}){
 const wait=sleep||((ms:number)=>pause(ms,signal));
 const failures:Failure[]=[];let waited=0;
 for(let attempt=1;;attempt++){
  try{return {value:await run(attempt,failures.at(-1)||null),attempts:attempt,failures,waitedMs:waited};}
  catch(error){
   const failure=classifyFailure(error);failures.push(failure);
   const timeouts=failures.filter(f=>f.kind==='timeout').length;
   // An aborted turn (a newer message replaced it) is never retried.
   if(signal?.aborted||!failure.retryable||attempt>=maxAttempts||(failure.kind==='timeout'&&timeouts>1))return {value:null as T|null,attempts:attempt,failures,waitedMs:waited};
   if(failure.retryAfterMs!==null&&failure.retryAfterMs>MAX_RETRY_AFTER_MS)return {value:null as T|null,attempts:attempt,failures,waitedMs:waited};
   const delay=Math.max(failure.retryAfterMs??0,backoffMs[attempt-1]??backoffMs.at(-1)??0);
   if(waited+delay>budgetMs)return {value:null as T|null,attempts:attempt,failures,waitedMs:waited};
   try{await wait(delay);}catch{return {value:null as T|null,attempts:attempt,failures,waitedMs:waited};}
   waited+=delay;
  }
 }
}
