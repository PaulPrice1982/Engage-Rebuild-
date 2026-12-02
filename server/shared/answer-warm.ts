// Lag fix: answer the questions visitors are most likely to ask BEFORE they ask them. After a publish or knowledge
// change clears the kept answers, Engage works through a short list of likely questions in the background, using
// the real chat handler in warm-up mode: every grounding, price and Conversation Web check runs exactly as for a
// visitor, nothing is written except the kept answer, and an answer is kept only when a live turn would keep it.
// The first visitor to ask one of these questions then gets the kept answer straight away.
//
// Likely questions come from the example phrases on the business's published Conversation Web steps, question lines
// in its approved knowledge (FAQ entries), a short fixed list of general questions, and the questions Detent Memory
// has learned visitors ask across several conversations (detent-memory.ts). Those learned questions are visitor
// wording, so like every other source they are used only when they are questions: a statement ("I'm getting married
// in October") carries one visitor's circumstances and is never pre-answered. A digit or an @ also rules a line out.
// At least a third of the limit is kept for the FAQ lines and the general list, so phrases cannot crowd them out.
// Model usage for warm-ups is recorded like any other turn.
//
// ANSWER_WARM=off turns it off. ANSWER_WARM_LIMIT sets the number of questions per channel (default 120, at most 300).
// This module must not import server/runtime/store.ts or the chat handler statically (see tests/guardrails.mjs).
import {normaliseQuestion} from './answer-cache.ts';
import {questionLike} from './instant-match.ts';

export const CORE_QUESTIONS=['What services do you offer?','What do you do?','How much does it cost?','How do I book an appointment?','Where are you based?','What are your opening hours?'];
export const WARM_DELAY_MS=5_000;
const QUESTION_LINE=/^(?:q(?:uestion)?:\s*)?(?:can|do|does|what|how|when|where|who|which|why|is|are|will|would|should|could)\b.{2,150}\?$/i;

export const warmEnabled=(env:any=process.env)=>env.ANSWER_WARM!=='off';
// v0.9: every example phrase from the customer's uploaded conversations should be pre-answered, so the default is 120 per
// channel and the ceiling 300 (each warm-up is one answer and, where needed, one check; see docs/RESPONSIVENESS.md for cost).
export function warmLimit(env:any=process.env){const value=Number(env.ANSWER_WARM_LIMIT);return Number.isFinite(value)&&value>=0?Math.min(300,Math.floor(value)):120;}

// Question lines in approved text, such as "Do you offer alterations?" in an FAQ.
export function questionLines(text:any){
 return String(text||'').split(/\r?\n/).map(line=>line.trim().replace(/^q(?:uestion)?:\s*/i,'').replace(/^[-*•\d.)\s]+/,'').trim()).filter(line=>QUESTION_LINE.test(line));
}

// Example phrases on published Conversation Web steps.
export function webPhrases(web:any){
 const nodes=Array.isArray(web?.nodes)?web.nodes:[];
 return nodes.flatMap((node:any)=>Array.isArray(node?.phrases)?node.phrases:[]).map((phrase:any)=>String(phrase||'').trim());
}

// The final list: Conversation Web phrases first (the business's own "when a customer asks X"), then knowledge
// questions, then the general list. Deduplicated by the same normalisation the answer cache uses. Only questions are
// kept; anything with a digit or an @ (a reference, date, phone number or email) is left out, as are very short or
// long phrases. Phrases take at most two thirds of the limit while FAQ lines or general questions are waiting; any
// room those leave is then given back to the remaining phrases.
export const RESERVED_SHARE=1/3;
export function warmQuestions({phrases=[],knowledge=[],core=CORE_QUESTIONS,limit=warmLimit()}:{phrases?:string[],knowledge?:string[],core?:string[],limit?:number}={}){
 const seen=new Set<string>();
 const usable=(list:string[])=>{
  const kept:string[]=[];
  for(const question of list){
   const text=String(question||'').replace(/\s+/g,' ').trim(),key=normaliseQuestion(text);
   if(text.length<4||text.length>160||/[\d@]/.test(text)||!questionLike(text)||!key||seen.has(key))continue;
   seen.add(key);kept.push(text);
  }
  return kept;
 };
 const max=Math.max(0,Math.floor(limit));
 const fromPhrases=usable(phrases),reservedPool=usable([...knowledge,...core]);
 const reserve=Math.min(reservedPool.length,Math.ceil(max*RESERVED_SHARE));
 const firstPhrases=fromPhrases.slice(0,max-reserve);
 const reserved=reservedPool.slice(0,max-firstPhrases.length);
 const rest=fromPhrases.slice(firstPhrases.length,firstPhrases.length+Math.max(0,max-firstPhrases.length-reserved.length));
 return [...firstPhrases,...reserved,...rest];
}

export async function collectWarmQuestions(service:any,workspace:any,{limit=warmLimit()}:{limit?:number}={}){
 const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
 const published=list(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:'published'},'-version',1))[0]||null;
 const {approvedWorkspaceSources,workspaceKnowledgeChunks}=await import('./knowledge-review.ts');
 const sources=await approvedWorkspaceSources(service,workspace.id);
 const chunks=await workspaceKnowledgeChunks(service,workspace.id,sources);
 // Detent Memory: questions visitors have actually asked in several conversations come straight after the business's own
 // example phrases, so the instant replies grow with use.
 const {learnedQuestionTexts}=await import('./detent-memory.ts');
 return warmQuestions({phrases:[...webPhrases(published?.conversation_web),...learnedQuestionTexts(workspace)],knowledge:chunks.flatMap((chunk:any)=>questionLines(chunk?.content)),limit});
}

// Ask each question once per channel, `concurrency` at a time (two by default; the background warm-up in
// speech-prewarm.ts runs four). ask(question, channel) runs one warm-up and resolves to
// {warmed:boolean}. Failures are counted, never thrown; a later run simply tries again.
export async function warmAnswers({questions,channels,ask,concurrency=2}:{questions:string[],channels:('text'|'voice')[],ask:(question:string,channel:'text'|'voice')=>Promise<any>,concurrency?:number}){
 const work=questions.flatMap(question=>channels.map(channel=>({question,channel})));
 const report={asked:0,kept:0,failed:0};let next=0;
 await Promise.all(Array.from({length:Math.min(concurrency,work.length)},async()=>{
  while(next<work.length){
   const item=work[next++];report.asked++;
   try{const result=await ask(item.question,item.channel);if(result?.warmed)report.kept++;}catch{report.failed++;}
  }
 }));
 return report;
}

// The public origin the widget runs on for this workspace; warm-ups need it to pass the same access check.
export function warmOrigin(workspace:any){
 if(workspace?.status!=='active'||workspace?.access_mode==='internal')return '';
 if(workspace?.access_mode&&workspace.access_mode!=='public')return '';
 const origins=Array.isArray(workspace?.allowed_origins)?workspace.allowed_origins:[];
 return String(origins[0]||'');
}

// One pending warm-up per workspace; a burst of changes is folded into a single run after the last one.
const pending=new Map<string,ReturnType<typeof setTimeout>>();
export function scheduleWarm(workspace:any,run:()=>Promise<any>,{delayMs=WARM_DELAY_MS,env=process.env}:{delayMs?:number,env?:any}={}){
 if(!warmEnabled(env)||!workspace?.id||!workspace?.embed_key||!warmOrigin(workspace)||warmLimit(env)===0)return 'skipped';
 const previous=pending.get(workspace.id);if(previous)clearTimeout(previous);
 const timer=setTimeout(()=>{pending.delete(workspace.id);void run().catch(()=>console.error('Answer warm-up failed.'));},delayMs);
 timer.unref?.();pending.set(workspace.id,timer);
 return previous?'rescheduled':'scheduled';
}
export const pendingWarm=(workspaceId:string)=>pending.has(workspaceId);
