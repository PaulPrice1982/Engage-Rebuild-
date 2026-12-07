// Instant replies: the business's own decisions about the common questions its assistant answers straight away.
//
// The questions themselves come from the pre-answer list (server/shared/answer-warm.ts). For each one the business
// can confirm the kept answer, replace it with its own approved wording, or stop it being answered instantly. Those
// decisions are stored on the workspace as instant_replies:
//   [{question, answer, status:'confirmed'|'edited'|'removed', updated_at, updated_by}]
//
// The chat path reads them through the two pure helpers below; nothing here reads or writes the database.
//  - businessReply(workspace, normalisedQuestion) returns the business's own reply text for that question, or null.
//  - removedQuestion(workspace, normalisedQuestion) is true when the business asked for no instant answer.
// Questions are matched by the same normalisation the answer cache uses (normaliseQuestion in answer-cache.ts).
//
// Evidence rule: a business reply may state a figure (a price, a time, a size) only when that figure appears in
// approved knowledge. It is checked when the reply is saved, and again at answer time when the caller passes the
// approved knowledge text, so a reply whose figure has since been withdrawn from knowledge is not used.
import {normaliseQuestion} from './answer-cache.ts';
import {numbersIn} from './conversation-web.ts';

export type InstantReplyStatus='confirmed'|'edited'|'removed';
// Spec v3.1 QQ-03: a reply accepted from a Suggested quick reply also keeps its proposal, the visitor wordings it covers
// (aliases), the approved knowledge it came from and that knowledge's fingerprint at acceptance.
// v0.7: source says how a reply the business wrote reached the list: 'manual' (Add instant reply) or 'import' (CSV).
export type InstantReply={question:string,answer:string,status:InstantReplyStatus,updated_at:string,updated_by:string,aliases?:string[],proposal_id?:string,evidence?:any[],fingerprint?:string,source?:'manual'|'import'};

export const INSTANT_REPLY_LIMITS={entries:300,question:300,answer:1200};
const STATUSES=new Set(['confirmed','edited','removed']);
const figureKey=(figure:string)=>String(figure||'').replace(/[£$€%]/g,'');

// The stored decisions, cleaned. Anything malformed is ignored.
export function instantReplies(workspace:any):InstantReply[]{
 const rows=Array.isArray(workspace?.instant_replies)?workspace.instant_replies:[];
 return rows.filter((row:any)=>row&&typeof row==='object'&&STATUSES.has(row.status)&&String(row.question||'').trim()).slice(0,INSTANT_REPLY_LIMITS.entries).map((row:any)=>({
  question:String(row.question).replace(/\s+/g,' ').trim().slice(0,INSTANT_REPLY_LIMITS.question),
  answer:String(row.answer||'').trim().slice(0,INSTANT_REPLY_LIMITS.answer),
  status:row.status,
  updated_at:String(row.updated_at||''),
  updated_by:String(row.updated_by||''),
  ...(Array.isArray(row.aliases)&&row.aliases.length?{aliases:row.aliases.map((a:any)=>String(a||'').replace(/\s+/g,' ').trim().slice(0,INSTANT_REPLY_LIMITS.question)).filter(Boolean).slice(0,10)}:{}),
  ...(row.proposal_id?{proposal_id:String(row.proposal_id)}:{}),...(Array.isArray(row.evidence)?{evidence:row.evidence.slice(0,5)}:{}),...(row.fingerprint?{fingerprint:String(row.fingerprint)}:{}),
  ...(row.source==='manual'||row.source==='import'?{source:row.source}:{}),
 }));
}

// The decision for one question, matched on the normalised wording.
export function instantReplyFor(workspace:any,normalisedQuestion:string):InstantReply|null{
 const key=normaliseQuestion(normalisedQuestion);
 if(!key)return null;
 return instantReplies(workspace).find(row=>normaliseQuestion(row.question)===key)||null;
}

// Figures in a reply that approved knowledge does not contain. Currency and percentage signs are ignored, so
// "£1,200" in the reply matches "1200" in knowledge.
export function unsupportedFigures(answer:string,approvedText:string){
 const approved=new Set(numbersIn(approvedText).map(figureKey));
 return [...new Set(numbersIn(answer))].filter(figure=>!approved.has(figureKey(figure)));
}

// The business's own reply for this question, or null. Pass approvedText (the approved knowledge the turn would use)
// to re-check the evidence rule at answer time; a reply whose figures are no longer in approved knowledge is null.
export function businessReply(workspace:any,normalisedQuestion:string,{approvedText}:{approvedText?:string}={}):string|null{
 const row=instantReplyFor(workspace,normalisedQuestion);
 if(!row||row.status!=='edited'||!row.answer)return null;
 if(typeof approvedText==='string'&&unsupportedFigures(row.answer,approvedText).length)return null;
 return row.answer;
}

// True when the business has asked for this question never to be answered instantly.
export function removedQuestion(workspace:any,normalisedQuestion:string):boolean{
 return instantReplyFor(workspace,normalisedQuestion)?.status==='removed';
}

// Returns the new list with one decision set (or, with status null, cleared so the question is automatic again).
export function setInstantReply(workspace:any,question:string,change:{status:InstantReplyStatus|null,answer?:string,actor:string,now:string,aliases?:string[],proposal_id?:string,evidence?:any[],fingerprint?:string,source?:'manual'|'import'}){
 const key=normaliseQuestion(question);
 const rows=instantReplies(workspace).filter(row=>normaliseQuestion(row.question)!==key);
 if(change.status)rows.unshift({question:String(question).replace(/\s+/g,' ').trim().slice(0,INSTANT_REPLY_LIMITS.question),answer:String(change.answer||'').trim().slice(0,INSTANT_REPLY_LIMITS.answer),status:change.status,updated_at:change.now,updated_by:change.actor,
  ...(change.aliases?.length?{aliases:change.aliases.slice(0,10)}:{}),...(change.proposal_id?{proposal_id:change.proposal_id}:{}),...(change.evidence?{evidence:change.evidence.slice(0,5)}:{}),...(change.fingerprint?{fingerprint:change.fingerprint}:{}),...(change.source?{source:change.source}:{})});
 return rows.slice(0,INSTANT_REPLY_LIMITS.entries);
}

// v0.7 uploads + knowledge: the one locked save for instant_replies. Every writer (a decision on one question, a reply
// added by hand, a CSV import and accepted suggestions) re-reads the workspace under the workspace's instant-replies
// lock (service.atomic: the store's exclusive per-key lock, held across processes) and applies its change to that
// current list, so two saves at once never lose each other's change. A service without a lock (a test double) runs
// the work directly.
export const instantRepliesLockKey=(workspaceId:string)=>'instant-replies:'+workspaceId;
export async function withInstantRepliesLock<T>(service:any,workspace:any,work:(current:any)=>Promise<T>):Promise<T>{
 const lock=typeof service?.atomic==='function'?service.atomic:(_key:string,run:()=>Promise<T>)=>run();
 return lock(instantRepliesLockKey(workspace.id),async()=>work({...workspace,...((await service.entities.Workspace.get(workspace.id).catch(()=>null))||{})}));
}
