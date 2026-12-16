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
// Evidence rule (6.1.1, product owner decision 16/12/2026): a reply the business wrote itself (ownerWritten: its own
// wording, added by hand or imported) counts as approved, as for Conversation Web, and is used as written even when a
// price or figure in it is not in approved knowledge. A reply the assistant drafted (a kept answer marked as reviewed,
// or an accepted Suggested quick reply) may state a figure only when it appears in approved knowledge, checked again at
// answer time, so a drafted reply whose figure has since been withdrawn from knowledge is not used.
import {normaliseQuestion} from './answer-cache.ts';
import {numbersIn} from './conversation-web.ts';

export type InstantReplyStatus='confirmed'|'edited'|'removed';
// Spec v3.1 QQ-03: a reply accepted from a Suggested quick reply also keeps its proposal, the visitor wordings it covers
// (aliases), the approved knowledge it came from and that knowledge's fingerprint at acceptance.
// v0.7: source says how a reply the business wrote reached the list: 'manual' (Add instant reply) or 'import' (CSV).
// 6.1.1: previous_questions holds the wordings a reply had before its question was changed on Edit, so it stays the
// same reply: its usage counts, its link to a Conversation Web step and its place on the list carry over, and the old
// wording is not listed again as a second reply. They are history only; an old wording is never matched to the reply
// (the business lists it under other ways visitors ask this if it should be).
export type InstantReply={question:string,answer:string,status:InstantReplyStatus,updated_at:string,updated_by:string,aliases?:string[],proposal_id?:string,evidence?:any[],fingerprint?:string,source?:'manual'|'import'|'suggestion',previous_questions?:string[]};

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
  ...(row.source==='manual'||row.source==='import'||row.source==='suggestion'?{source:row.source}:{}),
  ...(Array.isArray(row.previous_questions)&&row.previous_questions.length?{previous_questions:row.previous_questions.map((a:any)=>String(a||'').replace(/\s+/g,' ').trim().slice(0,INSTANT_REPLY_LIMITS.question)).filter(Boolean).slice(0,10)}:{}),
 }));
}

// 6.1.1: the business wrote this reply itself (status edited: its own wording on Edit, Add instant reply or an import).
// A suggestion's drafted answer saved unchanged through Add instant reply is stored as confirmed with source
// 'suggestion' (v0.91), so it is not owner-written and still needs approved knowledge behind it.
export const ownerWritten=(reply:any)=>!!reply&&reply.source!=='suggestion'&&(reply.status==='edited'||reply.source==='manual'||reply.source==='import');

// 6.1.1 (v0.91): the same wording, ignoring case, spacing and closing punctuation, so saving a drafted answer with a
// stray full stop or a changed capital is not counted as the business writing its own reply.
const wordingKey=(text:any)=>String(text||'').toLowerCase().replace(/\s+/g,' ').trim().replace(/[\s.!?…,;:]+$/u,'');
export const sameWording=(a:any,b:any)=>wordingKey(a)===wordingKey(b);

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

// The business's own reply for this question, or null. approvedText (the approved knowledge the turn would use) is
// checked only for a reply the business did not write; this returns owner-written replies only, so since 6.1.1 they are
// returned as written whatever approved knowledge holds.
export function businessReply(workspace:any,normalisedQuestion:string,{approvedText}:{approvedText?:string}={}):string|null{
 const row=instantReplyFor(workspace,normalisedQuestion);
 if(!row||row.status!=='edited'||!row.answer)return null;
 if(!ownerWritten(row)&&typeof approvedText==='string'&&unsupportedFigures(row.answer,approvedText).length)return null;
 return row.answer;
}

// True when the business has asked for this question never to be answered instantly.
export function removedQuestion(workspace:any,normalisedQuestion:string):boolean{
 return instantReplyFor(workspace,normalisedQuestion)?.status==='removed';
}

// Returns the new list with one decision set (or, with status null, cleared so the question is automatic again).
// 6.1.1 Edit: renameFrom is the reply's current question when Edit may have changed it. The reply stored under that
// wording is replaced (never left behind as a duplicate), and whatever the change does not set is carried over from it:
// its other wordings (aliases), the suggestion it came from (proposal_id), its evidence and fingerprint, how it reached
// the list (source) and its earlier wordings, to which the old question is added when the wording changed. The caller
// checks first that the new wording is not another reply's question (renameConflict).
export function setInstantReply(workspace:any,question:string,change:{status:InstantReplyStatus|null,answer?:string,actor:string,now:string,aliases?:string[],proposal_id?:string,evidence?:any[],fingerprint?:string,source?:'manual'|'import'|'suggestion',renameFrom?:string}){
 const key=normaliseQuestion(question),fromKey=change.renameFrom!==undefined?normaliseQuestion(change.renameFrom):'';
 const all=instantReplies(workspace);
 const old=fromKey?all.find(row=>normaliseQuestion(row.question)===fromKey)||null:null;
 const rows=all.filter(row=>{const k=normaliseQuestion(row.question);return k!==key&&(!fromKey||k!==fromKey);});
 const wording=String(question).replace(/\s+/g,' ').trim().slice(0,INSTANT_REPLY_LIMITS.question);
 // A field the change names (even as undefined, which clears it) is the change's; any other is carried over.
 const carry=<K extends 'aliases'|'proposal_id'|'evidence'|'fingerprint'|'source'>(name:K):InstantReply[K]=>name in change?(change as any)[name]:old?.[name];
 const aliases=carry('aliases'),proposal=carry('proposal_id'),evidence=carry('evidence'),fingerprint=carry('fingerprint'),source=carry('source');
 // Earlier wordings: the reply's own history (kept by every writer, not only Edit) plus the wording it had until now,
 // less the new question and its aliases.
 const history=(old||all.find(row=>normaliseQuestion(row.question)===key))?.previous_questions||[];
 const current=new Set([key,...(aliases||[]).map(a=>normaliseQuestion(a))]);
 const previous:string[]=[];
 for(const text of [...(old&&fromKey!==key?[old.question]:[]),...history])if(normaliseQuestion(text)&&!current.has(normaliseQuestion(text))&&!previous.some(p=>normaliseQuestion(p)===normaliseQuestion(text)))previous.push(text);
 if(change.status)rows.unshift({question:wording,answer:String(change.answer||'').trim().slice(0,INSTANT_REPLY_LIMITS.answer),status:change.status,updated_at:change.now,updated_by:change.actor,
  ...(aliases?.length?{aliases:aliases.slice(0,10)}:{}),...(proposal?{proposal_id:proposal}:{}),...(evidence?{evidence:evidence.slice(0,5)}:{}),...(fingerprint?{fingerprint}:{}),...(source?{source}:{}),
  ...(previous.length?{previous_questions:previous.slice(0,10)}:{})});
 return rows.slice(0,INSTANT_REPLY_LIMITS.entries);
}

// 6.1.1 Edit: why the reply now worded `from` cannot be given the question `to` and these other wordings, or ''. A new
// question may not be the question or another wording of a different reply (any status, including a disabled one), and
// no other wording may be another reply's question or wording, so one visitor question never points at two replies.
export function renameConflict(workspace:any,from:string,to:string,aliases:string[]=[]){
 const fromKey=normaliseQuestion(from),toKey=normaliseQuestion(to);
 const others=instantReplies(workspace).filter(row=>normaliseQuestion(row.question)!==fromKey);
 const owner=(key:string)=>others.find(row=>normaliseQuestion(row.question)===key||(row.aliases||[]).some(a=>normaliseQuestion(a)===key))||null;
 const clash=owner(toKey);
 if(clash)return clash.status==='removed'?'You already have a disabled instant reply for "'+clash.question+'". Restore and edit that reply instead, or choose different wording for this question.'
  :'You already have an instant reply for "'+clash.question+'". Edit that reply instead, or choose different wording for this question.';
 for(const alias of aliases){
  const found=owner(normaliseQuestion(alias));
  if(found)return '"'+alias+'" is already used by your instant reply for "'+found.question+'". Take it out of the other ways visitors ask this, or change that reply first.';
 }
 return '';
}

// Every wording a reply has been known by, its current question first. Used for its usage counts and flow link.
export const replyWordings=(reply:any)=>[reply?.question,...(Array.isArray(reply?.previous_questions)?reply.previous_questions:[])].map(text=>String(text||'')).filter(Boolean);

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
