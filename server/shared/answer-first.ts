// Spec v3.1 RT-01 to RT-04 and PERF-01: answer first. When a visitor's question matches an instant reply the business
// has accepted or written (Instant replies page, or an accepted Suggested quick reply), that reply is the answer: it is
// returned straight away, before any model call, on text and on voice (voice asks come through the same chat handler,
// and the early-answer hook starts speech at once). This is the instant response class (deadline strictly under 1 s).
// Every other turn keeps the full path and is the verified class (strictly under 2 s).
//
// Safety rules, checked on every use:
//  - only replies with status confirmed or edited and a non-empty answer; a question the business removed never matches;
//  - the wording match is the strict matcher the instant-reply page already uses (similarQuestion: content words,
//    numbers, negation and fact words must agree), over the reply's question and its aliases;
//  - the evidence rule is re-checked at answer time: every figure and every claim word (free, guaranteed, same day...)
//    must still be in approved knowledge. If knowledge has changed so the reply is no longer supported, the full path
//    runs instead. Approved knowledge text is cached per customer and refreshed when its knowledge revision changes.
//  - an active request form, booking step or guided question is never interrupted by an instant reply.
// When the matched reply came from a Suggested quick reply linked to a published flow, the visitor enters that flow at
// its first step, so the next turn continues the journey (FLOW-02, node entry by linked reply or alias).
// ENGAGE_ANSWER_FIRST=off switches the whole path off (the full path then answers every turn).
import {normaliseQuestion} from './answer-cache.ts';
import {similarQuestion,meaningWords,paraphraseQuestion,businessContext} from './instant-match.ts';
import {instantReplies,unsupportedFigures,removedQuestion,replyWordings,ownerWritten} from './instant-replies.ts';
import {UNCONFIRMED_CLAIM} from './transcript-import.ts';
import {outstandingQuestion} from './live-turn-plan.ts';
import {readState} from './conversation-state.ts';
import {findMeaning,meaningCandidates,meaningAvailable,startMeaningMessage,type MeaningHit} from './meaning-match.ts';
// 2026.12.16v0.113: web-answer.ts registers its trigger-step reader here (registerWebTriggerSteps) instead of this file
// importing web-answer.ts, which already imports this file. The import cycle broke the guardrails test loader.
let webTriggerSteps:(graph:any)=>any[]=()=>[];
export function registerWebTriggerSteps(reader:(graph:any)=>any[]){webTriggerSteps=reader;}

export const answerFirstEnabled=(env:any=process.env)=>String(env.ENGAGE_ANSWER_FIRST||'').toLowerCase()!=='off';
// Instant first (2026.12.09): the approved knowledge text is keyed on the knowledge revision (a fingerprint of every
// approved source, so a withdrawn or changed source is seen on the very next turn), and is kept for REVISION_TTL_MS when
// that revision is known, as the core pack is (live-core.ts). Without a revision it is kept for TEXT_TTL_MS, as before.
// Reading every approved chunk again every 30 seconds put a full knowledge read in front of most instant replies.
// The cache is capped by its total size (TEXT_CACHE_CHARS), not only by its number of customers, so a few very large
// knowledge bases cannot hold an unbounded amount of memory; the oldest entries go first.
const TEXT_TTL_MS=30_000,REVISION_TTL_MS=2*60*1000,TEXT_CACHE_ENTRIES=2000,TEXT_CACHE_CHARS=32_000_000;
const textCache=new Map<string,{revision:string,text:string,at:number}>();
let cachedChars=0;
const forget=(workspaceId:string)=>{const old=textCache.get(workspaceId);if(old){cachedChars-=old.text.length;textCache.delete(workspaceId);}};
const remember=(workspaceId:string,entry:{revision:string,text:string,at:number})=>{
 forget(workspaceId);
 if(entry.text.length>TEXT_CACHE_CHARS)return;
 textCache.set(workspaceId,entry);cachedChars+=entry.text.length;
 while(textCache.size>TEXT_CACHE_ENTRIES||cachedChars>TEXT_CACHE_CHARS)forget(textCache.keys().next().value!);
};
export const answerFirstCacheSize=()=>({entries:textCache.size,chars:cachedChars});
// A read already under way for the same customer and revision is shared, so the early start (startInstantCheck) and
// the check itself never read the knowledge twice.
const reading=new Map<string,Promise<string>>();
// The knowledge revision is one database read; it is kept for REVISION_MEMO_MS per customer, so the early start and
// the check in the same turn ask for it once.
const REVISION_MEMO_MS=1000;
const revisions=new Map<string,{service:any,at:number,value:Promise<string>}>();
function knowledgeRevision(service:any,workspaceId:string,now:number){
 if(typeof service?.knowledgeSourceRevision!=='function')return Promise.resolve('');
 const hit=revisions.get(workspaceId);
 if(hit&&hit.service===service&&now>=hit.at&&now-hit.at<REVISION_MEMO_MS)return hit.value;
 const value=Promise.resolve().then(()=>service.knowledgeSourceRevision(workspaceId)).then((r:any)=>String(r||''),()=>'');
 revisions.delete(workspaceId);revisions.set(workspaceId,{service,at:now,value});
 while(revisions.size>TEXT_CACHE_ENTRIES)revisions.delete(revisions.keys().next().value!);
 return value;
}
export const clearAnswerFirstCache=()=>{textCache.clear();cachedChars=0;reading.clear();revisions.clear();};

export async function approvedTextFor(service:any,workspaceId:string,{now=Date.now()}:{now?:number}={}){
 const revision=await knowledgeRevision(service,workspaceId,now);
 const cached=textCache.get(workspaceId);
 if(cached&&cached.revision===revision&&now-cached.at<(revision?REVISION_TTL_MS:TEXT_TTL_MS))return cached.text;
 const key=workspaceId+'|'+revision;
 const pending=reading.get(key);
 if(pending)return pending;
 const read=(async()=>{
  const {approvedWorkspaceSources,workspaceKnowledgeChunks}=await import('./knowledge-review.ts');
  const sources=await approvedWorkspaceSources(service,workspaceId);
  const chunks=await workspaceKnowledgeChunks(service,workspaceId,sources);
  const text=chunks.map((c:any)=>String(c?.content||'')).join('\n');
  remember(workspaceId,{revision,text,at:now});
  return text;
 })();
 reading.set(key,read);
 try{return await read;}finally{if(reading.get(key)===read)reading.delete(key);}
}

// Instant first: called as soon as the workspace is known, before the turn is admitted and recorded. When the message
// matches an approved reply (a pure check, no I/O), the approved knowledge the evidence re-check needs starts loading
// now, alongside admission, instead of after it. Nothing is decided here and nothing is released early.
export function startInstantCheck(service:any,workspace:any,message:string){
 if(!answerFirstEnabled()||!matchInstantReply(workspace,message))return;
 void approvedTextFor(service,workspace.id).catch(()=>'');
}

export function supportedNow(answer:string,approvedText:string){
 if(unsupportedFigures(answer,approvedText).length)return false;
 const known=approvedText.toLowerCase();
 for(const match of String(answer||'').matchAll(new RegExp(UNCONFIRMED_CLAIM.source,'gi')))if(!known.includes(match[0].toLowerCase()))return false;
 return true;
}

// The accepted reply this visitor message asks for, or null. Pure; no I/O.
export function matchInstantReply(workspace:any,message:string){
 const text=String(message||'').replace(/\s+/g,' ').trim();
 const key=normaliseQuestion(text);
 if(!key||text.length>300)return null;
 if(removedQuestion(workspace,key))return null;
 const usable=instantReplies(workspace).filter(r=>(r.status==='confirmed'||r.status==='edited')&&r.answer);
 if(!usable.length)return null;
 const phrases=new Map<string,any>();
 for(const reply of usable)for(const phrase of [reply.question,...(reply.aliases||[])])if(phrase&&!phrases.has(phrase))phrases.set(phrase,reply);
 for(const [phrase,reply] of phrases)if(normaliseQuestion(phrase)===key)return {reply,matched:phrase,how:'exact'};
 const best=similarQuestion(text,[...phrases.keys()]);
 if(best)return {reply:phrases.get(best.question),matched:best.question,how:'similar'};
 // TDR testing (2026.12.09): a clear paraphrase that differs only by the business's own name or sector words, or by
 // "try on" for "available" (instant-match.ts paraphraseQuestion), with every other safeguard kept.
 const near=paraphraseQuestion(text,[...phrases.keys()],businessContext(workspace));
 return near?{reply:phrases.get(near.question),matched:near.question,how:'paraphrase'}:null;
}

// TDR testing (2026.12.09): Live (typed or spoken) is given the approved answers. When its whole reply is one of them,
// with no knowledge lookup, the reply is that Instant Reply: it is labelled and counted as one. Audit of ff3d0be: the
// reply must BE the approved answer (case, punctuation and spacing aside), or the approved answer followed by a single
// closing question and nothing else. A preface, an extra sentence, a second question or any reworded part means it is
// Live's own reply, which is not labelled or counted as the Instant Reply. The closing question may hold no figure
// (a digit, £ or %) and no claim word ("Delivery is free, would you like that?" adds a claim): see CLAIM_IN_QUESTION.
// The caller still requires the evidence check to pass. Returns the approved {question, answer} said, or null.
const CLAIM_IN_QUESTION=/[\d£%]|\b(?:free|included|delivery is|costs?|we do|we don['’]?t|available|open|closed|prices?)\b/i;
const sayable=(text:any)=>' '+String(text||'').toLowerCase().replace(/[‐-―]/g,'-').replace(/['’`]/g,'').replace(/[^\p{L}\p{N}£$€%]+/gu,' ').trim()+' ';
export function approvedAnswerSaid(reply:string,approved:{question:string,answer:string}[]){
 const text=String(reply||'').trim(),closing=closingQuestion(text),question=closing&&!CLAIM_IN_QUESTION.test(closing)?closing:'';
 const whole=sayable(text),body=question?sayable(text.slice(0,text.length-question.length)):'';
 for(const item of Array.isArray(approved)?approved:[]){
  const answer=sayable(item?.answer);
  if(answer.trim().split(' ').length<3)continue;
  if(whole===answer||(question&&body===answer))return {question:String(item.question),answer:String(item.answer)};
 }
 return null;
}

// The published flow step this reply leads into: the entry step linked to the reply's suggestion, or whose aliases
// match the reply's question. Returns null when there is none (the reply is answered on its own).
// 6.1.1: a reply whose question was changed on Edit keeps the step its earlier wording led into (replyWordings).
export function flowEntryFor(graph:any,reply:any){
 if(!graph||!Array.isArray(graph.nodes))return null;
 const wordings=replyWordings(reply).map(text=>normaliseQuestion(text)).filter(Boolean);
 const node=graph.nodes.find((n:any)=>reply?.proposal_id&&(n.linked_reply_ids||[]).includes(reply.proposal_id))
  ||wordings.map(question=>graph.nodes.find((n:any)=>(n.aliases||[]).some((a:any)=>normaliseQuestion(a)===question))).find(Boolean);
 if(!node)return null;
 const route=(graph.routes||[]).find((r:any)=>r.entry===node.id);
 return route?{route:route.id,node:node.id}:null;
}

// Turn states where an instant reply would cut across something the visitor is in the middle of.
export function answerFirstBlocked(conversation:any,body:any){
 if(body?.formVersion!==undefined||body?.fieldEdits)return 'form';
 if(conversation?.voice_form?.active)return 'form';
 // Instant first (2026.12.09): the form ChatGPT Live put on screen (live-form.ts) counts too, until it is sent.
 if(conversation?.live_form?.status==='open'&&!conversation?.lead_id&&!conversation?.callback_request_ids?.length&&conversation?.bd_state!=='requested')return 'form';
 if(['details_required','finding_time','collecting_details'].includes(String(conversation?.bd_state||'')))return 'booking';
 return '';
}

// Instant first (2026.12.09): whether the visitor's message may be their answer to the question the assistant last
// asked. Any content word in common with that question counts ("When is the wedding?" then "Do you do wedding dresses
// in lace?"), so this errs towards the normal path, which records the answer. An unrelated question ("What are your
// opening hours?") is still answered instantly, and the outstanding question is asked again after it.
export function answersAssistantQuestion(question:string,message:string){
 const asked=meaningWords(String(question||''));
 if(!asked.size)return false;
 for(const word of meaningWords(String(message||'')))if(asked.has(word))return true;
 return false;
}
// The question a reply ends with, or '' (voice keeps no outstanding-question record, so its last reply is used).
// A full stop after a common abbreviation (St., Dr., Mr., Mrs., Ms., e.g., i.e., etc.) does not end the sentence, so
// "Is that St. Mary's?" stays one question.
const ABBREVIATION_END=/(?:^|[\s(])(?:st|dr|mr|mrs|ms|e\.g|i\.e|etc)\.$/i;
export function closingQuestion(reply:string){
 const text=String(reply||'').trim();
 if(!/\?\s*["'”’)]?\s*$/.test(text))return '';
 let start=0;
 for(const match of text.matchAll(/[.!?]["'”’)]?\s+/g)){
  const at=match.index||0;
  if(text[at]==='.'&&ABBREVIATION_END.test(text.slice(0,at+1)))continue;
  start=at+match[0].length;
 }
 return text.slice(start).trim();
}
// Why an instant reply would not fit this turn, or '' when it fits: the visitor is in a form or booking step, or may be
// answering the assistant's own question. A message carrying details the approved answer does not cover (an extra
// topic, a date, a number, a name, a negation) never matches in the first place (instant-match.ts).
export function instantFit({conversation,body={},message,state,lastQuestion=''}:{conversation:any,body?:any,message:string,state?:any,lastQuestion?:string}){
 const blocked=answerFirstBlocked(conversation,body);
 if(blocked)return blocked;
 const question=lastQuestion||outstandingQuestion(conversation,state||readState(conversation),[])?.wording||'';
 if(question&&answersAssistantQuestion(question,message))return 'answering';
 return '';
}

// 6.1.1 meaning match: the reply a meaning hit (meaning-match.ts) chose, found by its saved wording through the strict
// matcher above (so a removed question or a reply no longer reviewed is never used), recorded as how:'meaning' with
// its score.
export function instantByMeaning(workspace:any,meaning:MeaningHit|null){
 if(!meaning||meaning.source!=='instant')return null;
 const found=matchInstantReply(workspace,meaning.phrase);
 return found?{...found,how:'meaning',score:meaning.score}:null;
}
// The live instant replies the meaning match compares with: reviewed, with an answer, and not removed.
const meaningReplies=(workspace:any)=>instantReplies(workspace).filter(r=>(r.status==='confirmed'||r.status==='edited')&&r.question&&r.answer&&!removedQuestion(workspace,normaliseQuestion(r.question)));
// Typed chat: started as soon as the message and workspace are known, alongside everything else the turn does, so a
// strict miss waits only for whatever is left of one embedding request. Resolves to the meaning hit (instant reply or
// Conversation Web trigger), or null: no match, a strict match exists (it is used instead), or embeddings are
// unavailable, slow or failing (strict only, as in 6.1). Never rejects.
export function startMeaningLookup(workspace:any,message:string,webRead:Promise<any>):Promise<MeaningHit|null>{
 if(!answerFirstEnabled()||!meaningAvailable()||!workspace?.id)return Promise.resolve(null);
 if(matchInstantReply(workspace,message))return Promise.resolve(null);
 startMeaningMessage(message);
 return (async()=>{
  const web=await Promise.resolve(webRead).catch(()=>null);
  const candidates=meaningCandidates(meaningReplies(workspace),web?.graph?webTriggerSteps(web.graph):[]);
  return findMeaning({workspaceId:workspace.id,message,candidates,context:businessContext(workspace)});
 })().catch(()=>null);
}
// Live voice: the same lookup on the transcript, with the call's published web.
export function voiceMeaningLookup(workspace:any,message:string,web:any):Promise<MeaningHit|null>{
 if(!answerFirstEnabled()||!meaningAvailable()||!workspace?.id)return Promise.resolve(null);
 const candidates=meaningCandidates(meaningReplies(workspace),web?.graph?webTriggerSteps(web.graph):[]);
 return findMeaning({workspaceId:workspace.id,message,candidates,context:businessContext(workspace)}).catch(()=>null);
}

// Decides the instant answer for one turn, or null. Reads only the approved-knowledge cache and, for a linked reply,
// the conversation's pinned published version.
export async function instantAnswer(service:any,workspace:any,conversation:any,message:string,meaning:MeaningHit|null=null){
 const found:any=meaning?instantByMeaning(workspace,meaning):matchInstantReply(workspace,message);
 if(!found)return null;
 const approved=await approvedTextFor(service,workspace.id);
 // 6.1.1 (product owner, 16/12/2026): a reply the business wrote itself is approved as written (ownerWritten), as for
 // Conversation Web; only a reply the assistant drafted must still be backed by approved knowledge.
 const owner=ownerWritten(found.reply);
 if(!owner&&!supportedNow(found.reply.answer,approved))return {skipped:'evidence_changed'};
 let entry=null,graph:any=null,questions:any[]=[];
 if(found.reply.proposal_id||(found.reply.aliases||[]).length||(found.reply.previous_questions||[]).length){
  const pinned=Number(conversation?.bd_version),isPinned=Number.isFinite(pinned)&&pinned>0;
  // v0.7 live: the business's questions are read alongside the version (in parallel, so no extra wait), so the linked
  // step's question can follow the reply in the same turn.
  const [rows,bank]=await Promise.all([
   service.entities.BDConfigVersion.filter(isPinned?{workspace_id:workspace.id,version:pinned}:{workspace_id:workspace.id,status:'published'},'-version',1).catch(()=>[]),
   service.entities.BDQuestion.filter(isPinned?{workspace_id:workspace.id,config_version:pinned}:{workspace_id:workspace.id,status:'published'},'order',200).catch(()=>[])]);
  const version=(Array.isArray(rows)?rows:rows?.items||[])[0];
  const position=flowEntryFor(version?.conversation_web,found.reply);
  if(position){entry={...position,version:version.version};graph=version.conversation_web;questions=Array.isArray(bank)?bank:bank?.items||[];}
 }
 return {answer:found.reply.answer,question:found.reply.question,how:found.how,...(found.score?{score:found.score}:{}),proposal_id:found.reply.proposal_id||'',evidence:found.reply.evidence||[],entry,graph,questions,owner_written:owner};
}

// ChatGPT Live voice speaks for itself (the browser audio goes straight to the provider), so it cannot be answered by
// this module directly. Instead the approved answers Live is given are re-checked here at session start: a reply whose
// figures or claim words are no longer in approved knowledge is left out, so Live looks it up instead of saying it.
export async function liveApprovedAnswers(service:any,workspace:any){
 const usable=instantReplies(workspace).filter(r=>(r.status==='confirmed'||r.status==='edited')&&r.question&&r.answer);
 if(!usable.length)return [];
 const approved=await approvedTextFor(service,workspace.id).catch(()=>null);
 if(approved===null)return [];
 // 6.1.1: owner-written replies are approved as written; drafted ones are re-checked against approved knowledge.
 return usable.filter(r=>ownerWritten(r)||supportedNow(r.answer,approved)).map(r=>({question:String(r.question),answer:String(r.answer)}));
}

// Instant first (2026.12.09): the approved answers for one Live voice call, kept up to date while it lasts. refresh()
// (after each thing the visitor says, and on the call's 15 second heartbeat with the workspace as read then) checks the
// knowledge revision and the accepted instant replies; when either has changed, the answers are checked again against
// approved knowledge and onChange is called (Live's instructions are updated), so an edited or withdrawn reply applies
// part-way through the call. A failed check keeps the answers as they were.
export async function liveApprovedTracker(service:any,workspace:any,onChange:()=>void=()=>{}){
 const repliesKey=(ws:any)=>JSON.stringify(Array.isArray(ws?.instant_replies)?ws.instant_replies:[]);
 const revisionNow=()=>typeof service?.knowledgeSourceRevision==='function'?Promise.resolve().then(()=>service.knowledgeSourceRevision(workspace.id)).then((r:any)=>String(r||''),()=>null):Promise.resolve('');
 let current=workspace,approved:{question:string,answer:string}[]=await liveApprovedAnswers(service,workspace).catch(()=>[]);
 let seen={revision:await revisionNow(),replies:repliesKey(workspace)};
 let running:Promise<boolean>|null=null;
 const check=async(fresh?:any)=>{
  const replies=fresh&&Array.isArray(fresh.instant_replies)?repliesKey(fresh):seen.replies,revision=await revisionNow();
  if(revision===null||(revision===seen.revision&&replies===seen.replies))return false;
  const next={...current,instant_replies:JSON.parse(replies)};
  const answers=await liveApprovedAnswers(service,next).catch(()=>null);
  if(answers===null)return false;
  seen={revision,replies};current=next;approved=answers;
  try{onChange();}catch{}
  return true;
 };
 return {
  approved:()=>approved,workspace:()=>current,
  refresh:(fresh?:any)=>{if(running)return running.then(()=>check(fresh));const run=check(fresh).finally(()=>{if(running===run)running=null;});running=run;return run;},
 };
}

// Instant first on Live voice (2026.12.09). The visitor's words, once transcribed, are checked against the accepted
// replies before anything else is done with them. On a match that fits the conversation, the server stops Live's own
// reply (and any knowledge lookup it was about to make) and has Live say the approved answer word for word, as it does
// for a guarded turn (live-brain-voice.ts). Pure; no I/O:
//  - approved: the replies re-checked against approved knowledge at call start (liveApprovedAnswers), so a reply whose
//    figures or claim words are no longer in approved knowledge is never said;
//  - blocked while a form or booking step is on screen (formOpen), or when the words may answer the question the last
//    reply asked (the same guards as typed chat, instantFit);
//  - the follow-up is the same as typed chat: an outstanding question is asked again after the answer, unless the
//    visitor only wants answers.
// Returns {answer, question, how, proposal_id, said} on a fitting match, {skipped:reason} when one matched but does not
// fit, and null otherwise.
export function voiceInstantReply({workspace,approved,message,formOpen=false,lastReply='',answerOnly=false,meaning=null}:{workspace:any,approved:{question:string,answer:string}[],message:string,formOpen?:boolean,lastReply?:string,answerOnly?:boolean,meaning?:MeaningHit|null}){
 if(!answerFirstEnabled())return null;
 const found:any=meaning?instantByMeaning(workspace,meaning):matchInstantReply(workspace,message);
 if(!found)return null;
 if(!(approved||[]).some(a=>a.question===found.reply.question&&a.answer===found.reply.answer))return {skipped:'evidence_changed'};
 if(formOpen)return {skipped:'form'};
 const asked=closingQuestion(lastReply);
 if(asked&&answersAssistantQuestion(asked,message))return {skipped:'answering'};
 const answer=String(found.reply.answer);
 const follow=asked&&!answerOnly&&!/\?\s*["'”’)]?\s*$/.test(answer)?asked:'';
 return {answer,said:follow?answer+' '+follow:answer,question:String(found.reply.question),how:found.how,...(found.score?{score:found.score}:{}),proposal_id:String(found.reply.proposal_id||'')};
}

// Live voice turn class for timing records: instant when the question matched an accepted reply and Live answered it
// without a lookup; verified otherwise.
export const liveVoiceClass=(workspace:any,question:string,lookups:number)=>lookups===0&&matchInstantReply(workspace,question)?'instant':'verified';
