// Action attempt ledger (CH03). Every external action is recorded before it runs and settled with its
// actual outcome. It wraps the existing idempotency safeguards (callback idempotency keys and one lead per
// conversation); it never replaces them. A lost response is "unknown": the next attempt for the same
// reviewed details reuses the same idempotency key to reconcile, and is recorded as a reconciliation.
export const ATTEMPT_STATUSES=['pending','running','succeeded','failed','cancel_requested','cancelled','unknown'] as const;
export const ATTEMPT_LIMIT=20;

export function beginAttempt(attempts:any[],{action,reviewDigest,idempotencyKey,at=new Date().toISOString()}:any){
 const list=Array.isArray(attempts)?attempts:[];
 const previous=[...list].reverse().find(item=>item.action===action&&item.review_digest===reviewDigest);
 if(previous?.status==='succeeded')return {attempts:list,attempt:previous,alreadySucceeded:true};
 const attempt={id:'attempt-'+(list.length+1)+'-'+Date.parse(at),action,review_digest:String(reviewDigest||''),idempotency_key:String(idempotencyKey||''),
  status:'running',started_at:at,...(previous&&['unknown','running'].includes(previous.status)?{reconciles:previous.id}:{})};
 return {attempts:[...list,attempt].slice(-ATTEMPT_LIMIT),attempt,alreadySucceeded:false};
}

// Map a provider response to an outcome. Only an explicit success or an explicit rejection is final;
// anything else is unknown and must be reconciled before it is described to the visitor.
export function outcomeFor(httpStatus:number|null){
 if(httpStatus!==null&&httpStatus>=200&&httpStatus<300)return 'succeeded';
 if(httpStatus===400||httpStatus===403||httpStatus===409)return 'failed';
 return 'unknown';
}

export function settleAttempt(attempts:any[],id:string,{status,httpStatus=null,receipt=null,at=new Date().toISOString()}:any){
 if(!ATTEMPT_STATUSES.includes(status))throw Error('Unknown attempt status');
 return (Array.isArray(attempts)?attempts:[]).map(item=>item.id===id?{...item,status,settled_at:at,...(httpStatus!==null?{http_status:httpStatus}:{}),...(receipt?{receipt}:{})}:item);
}

// P2-07: the latest outcome of each action, for a visitor reconnecting on any device or channel. "uncertain" means
// the last attempt started or its result was lost: it must be reconciled (the same request checked again with the
// same idempotency key) before anything is retried, and the visitor is told so instead of being asked again.
export function actionSummary(attempts:any[]){
 const latest=new Map<string,any>();
 for(const attempt of Array.isArray(attempts)?attempts:[])if(attempt?.action)latest.set(attempt.action,attempt);
 return [...latest.values()].map(attempt=>({action:attempt.action,status:['running','unknown','pending'].includes(attempt.status)?'uncertain':attempt.status,...(attempt.receipt?.status?{receipt_status:String(attempt.receipt.status)}:{}),at:attempt.settled_at||attempt.started_at||''}));
}
export const UNCERTAIN_ACTION_MESSAGE='I couldn’t confirm whether your request was sent before the connection dropped. Say confirm to check the same request again; nothing will be sent twice.';
