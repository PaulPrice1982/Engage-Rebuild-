// Detent Memory: the assistant learns from every conversation it has (2026.12.02v0.9). Per workspace, never across
// workspaces. Rebuilt from the workspace's own recent conversations (test conversations excluded), so it improves as
// usage grows and forgets anything that has been deleted or aged out by retention within a day.
//
// Two loops run automatically, each with a safety limit:
//  1. Questions visitors really ask become instant replies. A question asked in at least MIN_ASKS separate
//     conversations (no figures, @ or contact details) is added to the list answered in advance (answer-warm.ts). Each
//     pre-answer gets the full AI check against approved knowledge, so learning never adds an unchecked answer.
//  2. Follow-up questions that keep visitors engaged and lead to outcomes are asked more readily. For each question the
//     assistant asks, Memory records how often visitors answer it and how often those conversations end in a request,
//     lead or booking. Once a question has been asked MIN_SAMPLE times, its priority moves by at most MAX_ADJUST
//     points; an optional question that visitors very rarely answer stops being asked. The appointment offer and
//     questions the business marked as required are never changed.
// The business sees what has been learned in Detent Memory on the dashboard (manageDetentMemory). Unanswered visitor
// questions continue to produce reviewed suggestions (manageLearning).
import {meaningWords} from './instant-match.ts';

export const MEMORY_WINDOW_DAYS=90;
export const MIN_ASKS=2;
export const MIN_SAMPLE=20;
export const MAX_ADJUST=15;
export const LEARNED_LIMIT=60;
const QUESTION=/\?\s*$|^(?:what|how|why|where|when|which|who|do|does|is|are|can|could|will|would|should|have|has)\b/i;
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
const clean=(text:any)=>String(text||'').replace(/\s+/g,' ').trim();

// Questions visitors asked in at least MIN_ASKS separate conversations, grouped by meaning, most asked first.
export function learnedQuestions(messages:any[],{exclude=new Set<string>(),limit=LEARNED_LIMIT}:{exclude?:Set<string>,limit?:number}={}){
 const groups=new Map<string,{phrasings:Map<string,number>,conversations:Set<string>}>();
 for(const message of messages){
  if(message?.role!=='visitor'||exclude.has(String(message.conversation_id||'')))continue;
  const text=clean(message.content);
  if(text.length<8||text.length>160||/[\d@]/.test(text)||!QUESTION.test(text))continue;
  const words=[...meaningWords(text)].sort();if(!words.length)continue;
  const key=words.join(' ');
  const group=groups.get(key)||{phrasings:new Map(),conversations:new Set()};
  group.phrasings.set(text,(group.phrasings.get(text)||0)+1);group.conversations.add(String(message.conversation_id||message.id||''));
  groups.set(key,group);
 }
 return [...groups.values()].filter(group=>group.conversations.size>=MIN_ASKS)
  .map(group=>({question:[...group.phrasings.entries()].sort((a,b)=>b[1]-a[1])[0][0],count:group.conversations.size}))
  .sort((a,b)=>b.count-a.count).slice(0,limit);
}

// Build six: a click on a link in a next-step message counts as a positive outcome too.
const converted=(conversation:any)=>!!(conversation?.booking_link_clicked_at||conversation?.next_step_link_clicked_at||conversation?.lead_id||(Array.isArray(conversation?.callback_request_ids)&&conversation.callback_request_ids.length)||conversation?.bd_state==='requested');

// For each question the assistant asked: how often it was asked, answered, and part of a conversation with an outcome.
export function questionPerformance(conversations:any[]){
 const out:Record<string,{asked:number,answered:number,converted:number}>={};
 for(const conversation of conversations){
  if(conversation?.test_harness===true)continue;
  const asked=Array.isArray(conversation?.bd_asked_keys)?conversation.bd_asked_keys:[];
  const answered=new Set(Array.isArray(conversation?.bd_answered_keys)?conversation.bd_answered_keys:[]);
  for(const key of new Set<string>(asked.map(String))){
   const row=out[key]||={asked:0,answered:0,converted:0};
   row.asked++;if(answered.has(key))row.answered++;if(converted(conversation))row.converted++;
  }
 }
 return out;
}

// The learned priority change for one question; 0 until it has been asked MIN_SAMPLE times.
export function learnedAdjustment(stats:any){
 if(!stats||Number(stats.asked)<MIN_SAMPLE)return 0;
 const answerRate=stats.answered/stats.asked,outcomeRate=stats.converted/stats.asked;
 return Math.max(-MAX_ADJUST,Math.min(MAX_ADJUST,Math.round((answerRate-0.6)*25+outcomeRate*10)));
}
const protectedQuestion=(question:any)=>question?.key==='handoff_interest'||question?.required_mode==='required_qualification';
export const SUPPRESS_BELOW=0.15;

// The workspace's question configuration with what Memory has learned applied. Returns the same object when nothing
// applies, so a workspace without enough conversations behaves exactly as before.
export function applyDetentMemory(config:any,memory:any){
 const performance=memory?.performance;
 if(!config||!Array.isArray(config.questions)||!performance||typeof performance!=='object')return config;
 let changed=false;
 const questions=config.questions.map((question:any)=>{
  if(protectedQuestion(question))return question;
  const stats=performance[question.key];const change=learnedAdjustment(stats);
  if(!change)return question;
  changed=true;
  const rarelyAnswered=question.required_mode!=='required_qualification'&&stats.answered/stats.asked<SUPPRESS_BELOW;
  return {...question,priority:(Number(question.priority)||50)+change,learned_change:change,...(rarelyAnswered?{enabled:false,learned_suppressed:true}:{})};
 });
 return changed?{...config,questions}:config;
}

// Rebuilds the workspace's memory from its own recent conversations and stores it on the workspace.
export async function refreshMemory(service:any,workspace:any,{now=new Date(),config=null}:{now?:Date,config?:any}={}){
 const since=new Date(now.getTime()-MEMORY_WINDOW_DAYS*86_400_000).toISOString();
 const conversations=list(await service.entities.Conversation.filter({workspace_id:workspace.id,created_date:{$gte:since}},'-created_date',2000));
 const tests=new Set(conversations.filter((row:any)=>row.test_harness===true).map((row:any)=>String(row.id)));
 const messages=list(await service.entities.Message.filter({workspace_id:workspace.id,role:'visitor',created_date:{$gte:since}},'-created_date',5000));
 const learned=learnedQuestions(messages,{exclude:tests});
 const performance=questionPerformance(conversations);
 const questions=Array.isArray(config?.questions)?config.questions:[];
 const adjustments=questions.filter((question:any)=>!protectedQuestion(question)).map((question:any)=>{
  const stats=performance[question.key],change=learnedAdjustment(stats);
  return change?{key:question.key,label:String(question.label||question.wording||question.key).slice(0,120),change,asked:stats.asked,
   answered_rate:Math.round(100*stats.answered/stats.asked),outcome_rate:Math.round(100*stats.converted/stats.asked),
   suppressed:question.required_mode!=='required_qualification'&&stats.answered/stats.asked<SUPPRESS_BELOW}:null;
 }).filter(Boolean);
 const previous=workspace?.detent_memory||{};
 const memory={version:1,updated_at:now.toISOString(),window_days:MEMORY_WINDOW_DAYS,conversations:conversations.length-tests.size,
  learned_questions:learned,performance,adjustments};
 await service.entities.Workspace.update(workspace.id,{detent_memory:memory});
 const before=new Set((previous.learned_questions||[]).map((item:any)=>item.question));
 const newQuestions=learned.filter(item=>!before.has(item.question)).length;
 return {memory,newQuestions};
}

export const learnedQuestionTexts=(workspace:any)=>(Array.isArray(workspace?.detent_memory?.learned_questions)?workspace.detent_memory.learned_questions:[]).map((item:any)=>clean(item?.question)).filter(Boolean);
