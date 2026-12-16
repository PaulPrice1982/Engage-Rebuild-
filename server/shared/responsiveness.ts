// Responsiveness dashboard: how quickly the assistant responds, by channel and by stage, from what each turn already
// records. Typed chat and the server side of voice come from each reply's turn trace (Message.turn_trace.timings);
// spoken timings come from voice session usage records (AgentUsage.voice_timing and barge-in detections); on-screen
// time is reported by the widget after the reply is drawn (Message.turn_trace.timings.client_displayed_ms).
//
// Medians need at least MIN_MEDIAN samples and 95th percentiles at least MIN_P95, otherwise they are reported as not
// enough data rather than a misleading number. Counts and milliseconds only; no message text is read.
//
// The ChatGPT comparison uses reference times entered by Detent staff (stopwatch measurements of ChatGPT, or a
// measured OpenAI API baseline), always shown with the date and method, because ChatGPT itself cannot be timed from
// inside Engage.

import {latencyBudgets} from './latency-budgets.ts';

export const MIN_MEDIAN=5,MIN_P95=20,MAX_SAMPLES=5000;

export type ReferenceKey='text_first_words_ms'|'text_full_reply_ms'|'voice_first_audio_ms'|'voice_interrupt_ms';
export const REFERENCE_KEYS:ReferenceKey[]=['text_first_words_ms','text_full_reply_ms','voice_first_audio_ms','voice_interrupt_ms'];
export const REFERENCE_LABELS:Record<ReferenceKey,string>={
 text_first_words_ms:'ChatGPT typed: first words on screen',text_full_reply_ms:'ChatGPT typed: full reply on screen',
 voice_first_audio_ms:'ChatGPT voice: first words spoken',voice_interrupt_ms:'ChatGPT voice: stops when interrupted',
};
export const METHODS=['stopwatch','openai_api_baseline','other'] as const;

// Each row of the table: which channel, what it measures, and which ChatGPT reference (if any) it compares with.
export const AREAS=[
 {key:'text_screen',channel:'text',label:'Typed chat: reply on screen',detail:'From sending a message to the reply appearing in the chat window.',reference:'text_full_reply_ms'},
 {key:'text_ready',channel:'text',label:'Typed chat: answer ready',detail:'Server time to a checked answer.',reference:''},
 {key:'text_total',channel:'text',label:'Typed chat: full reply',detail:'Server time to the complete reply, including any follow-up question.',reference:''},
 {key:'voice_first_audio',channel:'voice',label:'Voice: first useful words',detail:'From the visitor stopping talking to the first words of the answer being spoken.',reference:'voice_first_audio_ms'},
 {key:'voice_holding',channel:'voice',label:'Voice: first holding reply',detail:'From the visitor stopping talking to hearing a short holding reply, such as "Let me check". A recorded line counts from when it starts playing in the visitor\'s browser.',reference:''},
 {key:'voice_ready',channel:'voice',label:'Voice: answer ready',detail:'Server time to a checked spoken answer.',reference:''},
 {key:'voice_interrupt',channel:'voice',label:'Voice: stops when interrupted',detail:'From the visitor starting to talk over the assistant to it stopping.',reference:'voice_interrupt_ms'},
 {key:'first_sentence',channel:'all',label:'First checked sentence',detail:'Server time to the first checked sentence of a new answer, released while the rest is still being written (streaming answers only).',reference:''},
 {key:'kept_answer',channel:'all',label:'Repeat questions (kept answers)',detail:'Answer ready for questions answered from a kept, already checked answer.',reference:''},
 {key:'knowledge_fetch',channel:'stage',label:'Stage: knowledge lookup',detail:'Finding the approved knowledge to answer from.',reference:''},
 {key:'answer_generation',channel:'stage',label:'Stage: writing the answer',detail:'The AI model writing the answer from approved knowledge.',reference:''},
 {key:'answer_check',channel:'stage',label:'Stage: checking the answer',detail:'Checking the answer against approved knowledge and prices.',reference:''},
] as const;

const finite=(value:any)=>{const n=Number(value);return Number.isFinite(n)&&n>=0&&n<600_000?Math.round(n):null;};
export function percentile(values:number[],p:number){
 if(!values.length)return null;
 const sorted=[...values].sort((a,b)=>a-b);
 return sorted[Math.min(sorted.length-1,Math.max(0,Math.ceil(p/100*sorted.length)-1))];
}
export function stats(values:number[]){
 const clean=values.map(finite).filter((v):v is number=>v!==null).slice(-MAX_SAMPLES);
 return {samples:clean.length,median_ms:clean.length>=MIN_MEDIAN?percentile(clean,50):null,p95_ms:clean.length>=MIN_P95?percentile(clean,95):null};
}

// Reference times: only positive numbers within reason are kept; everything else is dropped.
export function cleanReference(input:any){
 const out:any={};
 for(const key of REFERENCE_KEYS){const value=finite(input?.[key]);if(value!==null&&value>0&&value<=60_000)out[key]=value;}
 if(!Object.keys(out).length)return null;
 const measured=String(input?.measured_on||'').slice(0,10);
 out.measured_on=/^\d{4}-\d{2}-\d{2}$/.test(measured)?measured:'';
 out.method=(METHODS as readonly string[]).includes(input?.method)?input.method:'other';
 out.notes=String(input?.notes||'').replace(/\s+/g,' ').trim().slice(0,300);
 return out;
}

// speed_index: 100 means as fast as the reference; 50 means twice as slow; capped at 200.
export function compare(median:number|null,reference:number|undefined){
 if(median===null||!reference)return null;
 return {reference_ms:reference,difference_ms:median-reference,speed_index:Math.min(200,Math.round(reference/Math.max(1,median)*100))};
}

// Instant first (2026.12.09): which source answered a turn. instant: an approved instant reply, said word for word;
// knowledge: an answer looked up in approved knowledge this turn (or a kept answer that was); model: an answer written
// from what the assistant was already given (core knowledge, approved answers, the conversation). Fixed wording (guards,
// repeated questions, handover lines) is ''. Turns recorded before answer_source was kept are worked out from their trace.
// Build 6.1: Conversation Web answers (the business's preferred response for a trigger) are counted on their own; they
// are checked answers, so their aim is 2 seconds.
export type AnswerSource='instant'|'conversation_web'|'knowledge'|'model';
export const ANSWER_SOURCES:AnswerSource[]=['instant','conversation_web','knowledge','model'];
// The product owner's aims: an instant reply under 1 second, an answer that needs checking under 2 seconds.
export const SOURCE_TARGETS:Record<AnswerSource,number>={instant:1000,conversation_web:2000,knowledge:2000,model:2000};
// Audit of ff3d0be: a spoken instant reply has no aim yet. Its time includes writing down what the visitor said and the
// forced reply's own start, which have not been measured against the real voice provider, so a 1 second aim would not be
// honest. The row shows its times with no aim (target_ms and within_rate null) until one is measured.
export const VOICE_SOURCE_TARGETS:Record<AnswerSource,number|null>={instant:null,conversation_web:2000,knowledge:2000,model:2000};
export const SOURCE_LABELS:Record<AnswerSource,string>={instant:'Instant replies',conversation_web:'Conversation Web answers',knowledge:'Knowledge answers',model:'Other answers'};
export function answerSource(trace:any):AnswerSource|''{
 if(!trace||typeof trace!=='object')return '';
 if(ANSWER_SOURCES.includes(trace.answer_source))return trace.answer_source;
 if(trace.engine==='instant'||trace.delivery==='instant_reply')return 'instant';
 if(trace.delivery==='answer_cache'||trace.delivery==='instant_match')return 'knowledge';
 if(trace.engine==='live'&&trace.answer_status==='answered'&&!trace.guard)return (Array.isArray(trace.lookups)&&trace.lookups.includes('search_knowledge'))||(trace.channel==='voice'&&Array.isArray(trace.evidence)&&trace.evidence.length)?'knowledge':'model';
 if(trace.delivery==='generated')return (Array.isArray(trace.evidence)&&trace.evidence.length)||Number(trace.timings?.knowledge_fetch_ms)>0?'knowledge':'model';
 return '';
}
// Answer time by source and channel. Typed chat: server time to the answer (answer_ready_ms); voice: from the visitor
// stopping talking to the first audio of the answer, from the call's own samples (instant_samples, knowledge_samples,
// model_samples). within_rate is the share of replies inside the aim.
export function sourceBreakdown({traces=[],sessions=[]}:{traces?:any[],sessions?:any[]}){
 const values:Record<string,number[]>={};
 const add=(key:string,value:any)=>{const v=finite(value);if(v!==null)(values[key]||=[]).push(v);};
 for(const trace of traces){
  const source=answerSource(trace);if(!source)continue;
  if(trace.channel==='voice')continue;
  add('text_'+source,trace.timings?.answer_ready_ms);
 }
 for(const row of sessions){const v=row?.voice_timing||{};for(const source of ANSWER_SOURCES)for(const value of Array.isArray(v[source+'_samples'])?v[source+'_samples']:[])add('voice_'+source,value);}
 return (['text','voice'] as const).flatMap(channel=>ANSWER_SOURCES.map(source=>{
  const list=values[channel+'_'+source]||[],target=channel==='voice'?VOICE_SOURCE_TARGETS[source]:SOURCE_TARGETS[source];
  return {key:channel+'_'+source,channel,source,label:SOURCE_LABELS[source],target_ms:target,...stats(list),within_rate:list.length&&target!==null?Math.round(list.filter(v=>v<=target).length/list.length*1000)/10:null};
 }));
}

// testConversations: ids of Try assistant conversations, which are left out so tests never distort the figures.
export function responsiveness({messages=[],usage=[],from,to,reference=null,testConversations=new Set<string>()}:{messages?:any[],usage?:any[],from:Date,to:Date,reference?:any,testConversations?:Set<string>}){
 const inWindow=(row:any)=>{const at=Date.parse(row?.created_date||'');return Number.isFinite(at)&&at>=from.getTime()&&at<to.getTime();};
 const traces=messages.filter(row=>row?.role==='agent'&&row?.turn_trace?.timings&&inWindow(row)&&!testConversations.has(row.conversation_id)).map(row=>row.turn_trace);
 const voiceSessions=usage.filter(row=>row?.voice_timing&&inWindow(row));
 const series:Record<string,number[]>={};
 const add=(key:string,value:any)=>{const v=finite(value);if(v!==null)(series[key]||=[]).push(v);};
 let kept=0,generated=0;
 for(const trace of traces){
  const t=trace.timings,channel=trace.channel==='voice'?'voice':'text',cached=trace.delivery==='answer_cache';
  if(cached)kept++;else if(trace.delivery==='generated')generated++;
  add(channel+'_ready',t.answer_ready_ms);
  if(channel==='text'){add('text_total',t.total_ms);add('text_screen',t.client_displayed_ms);}
  if(cached){add('kept_answer',t.answer_ready_ms);continue;}
  if(Number(t.first_sentence_ms)>0)add('first_sentence',t.first_sentence_ms);
  if(Number(t.knowledge_fetch_ms)>0)add('knowledge_fetch',t.knowledge_fetch_ms);
  if(Number(t.answer_generation_ms)>0)add('answer_generation',t.answer_generation_ms);
  if(Number(t.answer_verification_ms)>0)add('answer_check',t.answer_verification_ms);
 }
 for(const row of voiceSessions){
  const v=row.voice_timing;
  for(const value of Array.isArray(v.useful_samples)?v.useful_samples:[])add('voice_first_audio',value);
  for(const value of Array.isArray(v.holding_samples)?v.holding_samples:[])add('voice_holding',value);
  for(const value of Array.isArray(row.barge_in_detection_ms)?row.barge_in_detection_ms:[])add('voice_interrupt',value);
 }
 const ref=cleanReference(reference);
 const rows=AREAS.map(area=>{
  const s=stats(series[area.key]||[]);
  return {key:area.key,channel:area.channel,label:area.label,detail:area.detail,...s,comparison:area.reference?compare(s.median_ms,ref?.[area.reference as ReferenceKey]):null,reference_label:area.reference?REFERENCE_LABELS[area.reference as ReferenceKey]:''};
 });
 return {rows,kept_answer_rate:kept+generated?Math.round(kept/(kept+generated)*100):null,turns:traces.length,voice_sessions:voiceSessions.length,
  reference:ref,minimums:{median:MIN_MEDIAN,p95:MIN_P95},
  // TECH-03: the Master Requirements p95 budgets, with misses listed (measurement only).
  budgets:latencyBudgets({traces,sessions:voiceSessions}),
  // Instant first (2026.12.09): answer time by source (instant reply, knowledge, other) against the 1 s and 2 s aims.
  sources:sourceBreakdown({traces,sessions:voiceSessions})};
}
