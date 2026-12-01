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
