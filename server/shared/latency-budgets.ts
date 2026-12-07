// TECH-03 latency budgets (Master Requirements v1.0). Proposed p95 targets: acknowledgement 1 s, simple answer first
// audio 1.5 s, grounded answer first substantive audio 3 s, interruption stop 300 ms. Measurement only: nothing here
// changes how a reply is produced. Each budget row gives the p95, how many turns missed it, and where the time went,
// split into network (including speech recognition and playback in voice), model and tool time where the turn records
// them. A p95 needs at least MIN_P95 samples, otherwise the row says there is not enough data.
import {percentile,MIN_P95} from './responsiveness.ts';

export const BUDGETS=[
 {key:'voice_ack',channel:'voice',label:'Voice: acknowledgement',budget_ms:1000,detail:'From the visitor stopping talking to the first short acknowledgement.'},
 {key:'voice_simple',channel:'voice',label:'Voice: simple answer, first audio',budget_ms:1500,detail:'Instant, kept or fixed-wording replies, from end of speech to first audio.'},
 {key:'voice_grounded',channel:'voice',label:'Voice: grounded answer, first substantive audio',budget_ms:3000,detail:'Answers checked against approved knowledge, from end of speech to first useful audio.'},
 {key:'voice_interrupt',channel:'voice',label:'Voice: stops when interrupted',budget_ms:300,detail:'From the visitor starting to talk over the assistant to the assistant stopping.'},
 {key:'text_simple',channel:'text',label:'Typed: simple answer on screen',budget_ms:1500,detail:'Instant, kept or fixed-wording replies, from send to reply on screen.'},
 {key:'text_grounded',channel:'text',label:'Typed: grounded answer on screen',budget_ms:3000,detail:'Answers checked against approved knowledge, from send to reply on screen.'},
] as const;

const finite=(value:any)=>{const n=Number(value);return Number.isFinite(n)&&n>=0&&n<600_000?Math.round(n):null;};
const p95=(values:number[])=>values.length>=MIN_P95?percentile(values,95):null;
const SIMPLE_DELIVERY=new Set(['instant_reply','answer_cache','guard','small_talk']);

// traces: agent turn traces (Message.turn_trace) in the window; sessions: voice usage rows with voice_timing.
export function latencyBudgets({traces=[],sessions=[]}:{traces?:any[],sessions?:any[]}){
 const series:Record<string,number[]>={};const split:Record<string,{network:number[],model:number[],tool:number[],server:number[]}>={};
 const add=(key:string,value:any)=>{const v=finite(value);if(v!==null)(series[key]||=[]).push(v);};
 const part=(key:string,name:'network'|'model'|'tool'|'server',value:any)=>{const v=finite(value);if(v!==null)((split[key]||={network:[],model:[],tool:[],server:[]})[name]).push(v);};
 for(const trace of traces){
  if(trace?.channel==='voice')continue;
  const t=trace?.timings||{},shown=finite(t.client_displayed_ms);if(shown===null)continue;
  const key=SIMPLE_DELIVERY.has(trace.delivery)||trace.engine==='instant'||trace.engine==='guard'?'text_simple':'text_grounded';
  add(key,shown);
  if(finite(t.total_ms)!==null)part(key,'network',Math.max(0,shown-Number(t.total_ms)));
  part(key,'model',(Number(t.answer_generation_ms)||0)+(Number(t.answer_verification_ms)||0));
  part(key,'tool',Number(t.knowledge_fetch_ms)||0);
 }
 for(const row of sessions){
  const v=row?.voice_timing||{};
  for(const value of Array.isArray(v.holding_samples)?v.holding_samples:[])add('voice_ack',value);
  for(const value of Array.isArray(v.simple_samples)?v.simple_samples:[])add('voice_simple',value);
  // Sessions recorded before reply classes were kept count every answer against the stricter grounded budget only.
  const grounded=Array.isArray(v.grounded_samples)?v.grounded_samples:Array.isArray(v.simple_samples)?[]:(Array.isArray(v.useful_samples)?v.useful_samples:[]);
  for(const value of grounded)add('voice_grounded',value);
  for(const value of Array.isArray(row.barge_in_detection_ms)?row.barge_in_detection_ms:[])add('voice_interrupt',value);
  for(const s of Array.isArray(v.split_samples)?v.split_samples:[]){part('voice_grounded','network',s.network_ms);part('voice_grounded','server',s.server_ms);}
 }
 const rows=BUDGETS.map(budget=>{
  const values=series[budget.key]||[],value=p95(values),misses=values.filter(v=>v>budget.budget_ms).length,parts=split[budget.key];
  const breakdown=parts?Object.fromEntries((['network','model','tool','server'] as const).filter(name=>parts[name].length).map(name=>[name+'_p95_ms',p95(parts[name])])):{};
  return {...budget,samples:values.length,p95_ms:value,misses,miss_rate:values.length?Math.round(misses/values.length*1000)/10:null,
   status:value===null?'not_enough_data':value<=budget.budget_ms?'within':'missed',breakdown};
 });
 return {rows,missed:rows.filter(row=>row.status==='missed').map(row=>({key:row.key,label:row.label,p95_ms:row.p95_ms,budget_ms:row.budget_ms,misses:row.misses,samples:row.samples})),minimum:MIN_P95};
}
