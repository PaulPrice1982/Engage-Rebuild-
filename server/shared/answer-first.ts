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
import {similarQuestion} from './instant-match.ts';
import {instantReplies,unsupportedFigures,removedQuestion} from './instant-replies.ts';
import {UNCONFIRMED_CLAIM} from './transcript-import.ts';

export const answerFirstEnabled=(env:any=process.env)=>String(env.ENGAGE_ANSWER_FIRST||'').toLowerCase()!=='off';
const TEXT_TTL_MS=30_000;
const textCache=new Map<string,{revision:string,text:string,at:number}>();
export const clearAnswerFirstCache=()=>textCache.clear();

export async function approvedTextFor(service:any,workspaceId:string,{now=Date.now()}:{now?:number}={}){
 const revision=typeof service?.knowledgeSourceRevision==='function'?String(await service.knowledgeSourceRevision(workspaceId).catch(()=>'')):'';
 const cached=textCache.get(workspaceId);
 if(cached&&cached.revision===revision&&now-cached.at<TEXT_TTL_MS)return cached.text;
 const {approvedWorkspaceSources,workspaceKnowledgeChunks}=await import('./knowledge-review.ts');
 const sources=await approvedWorkspaceSources(service,workspaceId);
 const chunks=await workspaceKnowledgeChunks(service,workspaceId,sources);
 const text=chunks.map((c:any)=>String(c?.content||'')).join('\n');
 textCache.set(workspaceId,{revision,text,at:now});
 if(textCache.size>2000)textCache.delete(textCache.keys().next().value!);
 return text;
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
 return best?{reply:phrases.get(best.question),matched:best.question,how:'similar'}:null;
}

// The published flow step this reply leads into: the entry step linked to the reply's suggestion, or whose aliases
// match the reply's question. Returns null when there is none (the reply is answered on its own).
export function flowEntryFor(graph:any,reply:any){
 if(!graph||!Array.isArray(graph.nodes))return null;
 const question=normaliseQuestion(reply?.question||'');
 const node=graph.nodes.find((n:any)=>reply?.proposal_id&&(n.linked_reply_ids||[]).includes(reply.proposal_id))
  ||graph.nodes.find((n:any)=>(n.aliases||[]).some((a:any)=>normaliseQuestion(a)===question));
 if(!node)return null;
 const route=(graph.routes||[]).find((r:any)=>r.entry===node.id);
 return route?{route:route.id,node:node.id}:null;
}

// Turn states where an instant reply would cut across something the visitor is in the middle of.
export function answerFirstBlocked(conversation:any,body:any){
 if(body?.formVersion!==undefined||body?.fieldEdits)return 'form';
 if(conversation?.voice_form?.active)return 'form';
 if(['details_required','finding_time','collecting_details'].includes(String(conversation?.bd_state||'')))return 'booking';
 return '';
}

// Decides the instant answer for one turn, or null. Reads only the approved-knowledge cache and, for a linked reply,
// the conversation's pinned published version.
export async function instantAnswer(service:any,workspace:any,conversation:any,message:string){
 const found=matchInstantReply(workspace,message);
 if(!found)return null;
 const approved=await approvedTextFor(service,workspace.id);
 if(!supportedNow(found.reply.answer,approved))return {skipped:'evidence_changed'};
 let entry=null,graph:any=null,questions:any[]=[];
 if(found.reply.proposal_id||(found.reply.aliases||[]).length){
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
 return {answer:found.reply.answer,question:found.reply.question,how:found.how,proposal_id:found.reply.proposal_id||'',evidence:found.reply.evidence||[],entry,graph,questions};
}

// ChatGPT Live voice speaks for itself (the browser audio goes straight to the provider), so it cannot be answered by
// this module directly. Instead the approved answers Live is given are re-checked here at session start: a reply whose
// figures or claim words are no longer in approved knowledge is left out, so Live looks it up instead of saying it.
export async function liveApprovedAnswers(service:any,workspace:any){
 const usable=instantReplies(workspace).filter(r=>(r.status==='confirmed'||r.status==='edited')&&r.question&&r.answer);
 if(!usable.length)return [];
 const approved=await approvedTextFor(service,workspace.id).catch(()=>null);
 if(approved===null)return [];
 return usable.filter(r=>supportedNow(r.answer,approved)).map(r=>({question:String(r.question),answer:String(r.answer)}));
}

// Live voice turn class for timing records: instant when the question matched an accepted reply and Live answered it
// without a lookup; verified otherwise.
export const liveVoiceClass=(workspace:any,question:string,lookups:number)=>lookups===0&&matchInstantReply(workspace,question)?'instant':'verified';
