// Durable turn identity (CH03). Each accepted visitor input advances the conversation's input revision
// and is recorded under its client turn ID. A retry of the same turn returns the recorded result instead
// of running again; work for an older revision cannot advance the dialogue once newer input exists.
export const TURN_LIMIT=30;
export const ABANDONED_AFTER_MS=120_000;
export const RESPONSE_LIMIT=24_000;
const TURN_ID=/^[A-Za-z0-9_-]{8,160}$/;

export const validTurnId=(value:any)=>TURN_ID.test(String(value||''))?String(value):'';

// What to do with a turn ID the conversation has already seen. A missing record means a new turn.
export function replayDecision(turns:any[],turnId:string,now=Date.now()){
 if(!turnId)return null;
 const prior=(Array.isArray(turns)?turns:[]).find(turn=>turn?.id===turnId);
 if(!prior)return null;
 if(prior.status==='completed'&&prior.response){
  try{return {kind:'replay',status:200,body:JSON.parse(prior.response)};}catch{return {kind:'error',status:409,body:{error:'This message was already answered. Refresh the conversation to see the reply.',replayed:true}};}
 }
 if(prior.status==='superseded')return {kind:'error',status:409,body:{error:'A newer message in this conversation replaced this reply.',superseded:true}};
// v0.7 live: a message still being answered is reported with 202 and pending:true, not 409, so a visitor's browser does
// not log an error while the widget waits for the reply. Callers treat 202 as "no answer yet" (answeredResponse).
 if(prior.status==='running'&&now-Date.parse(prior.at)<ABANDONED_AFTER_MS)return {kind:'error',status:PENDING_STATUS,body:{error:'This message is still being answered. Please wait.',pending:true}};
 return {kind:'error',status:409,body:{error:'This message could not be completed. Please send it again.',abandoned:true}};
}

export function startTurn(turns:any[],{id,revision,channel='text',at=new Date().toISOString()}:any){
 return [...(Array.isArray(turns)?turns:[]).filter(turn=>turn?.id!==id),{id,revision,channel,status:'running',at}].slice(-TURN_LIMIT);
}

// The stored response never carries the session token; a replay adds the caller's own token back.
export function finishTurn(turns:any[],id:string,{status,messageId='',response=null,at=new Date().toISOString()}:any){
 const stored=response?(()=>{const {sessionToken:_token,...safe}=response;const text=JSON.stringify(safe);return text.length<=RESPONSE_LIMIT?text:'';})():'';
 return (Array.isArray(turns)?turns:[]).map(turn=>turn?.id===id?{...turn,status,finished_at:at,...(messageId?{message_id:messageId}:{}),...(stored?{response:stored}:{})}:turn);
}

export const isCurrentRevision=(conversation:any,revision:number)=>(Number(conversation?.input_revision)||0)===revision;
// 09/12/2026 (re-audit of Conversations delete): a conversation deleted by the business, or anonymised by retention,
// while a reply was being prepared is a counts-only record. Nothing from that turn (turns, counts, state, preview or
// the reply itself) is written onto it.
export const isAnonymised=(conversation:any)=>conversation?.anonymised===true;
export const PENDING_STATUS=202;
// True only for a response that carries an answer (a 202 pending turn is not one).
export const answeredResponse=(response:{ok:boolean,status:number})=>response.ok&&response.status!==PENDING_STATUS;
