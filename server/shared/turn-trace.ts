// CH12 per-turn trace and quality measures. A trace explains each decision (release, adapter, models, graph
// version, intent, fact changes, question concept, evidence, action state, delivery) with timings per stage.
// It holds identifiers, concept names, statuses and numbers only: free text, contact details and visitor
// wording are never written to it. Values that do not match the safe pattern are dropped.
const SAFE=/^[A-Za-z0-9_.:@-]{0,96}$/;
const safe=(value:any)=>typeof value==='string'&&SAFE.test(value)&&!value.includes('@')?value:'';
const safeList=(values:any,limit=20)=>(Array.isArray(values)?values:[]).map(safe).filter(Boolean).slice(0,limit);
const ms=(value:any)=>Number.isFinite(Number(value))&&Number(value)>=0?Math.round(Number(value)):null;

export function buildTurnTrace(input:any={}){
 const timings=Object.fromEntries(Object.entries(input.timings||{}).map(([key,value])=>[safe(key),ms(value)]).filter(([key,value])=>key&&value!==null));
 return {version:1,release:safe(input.release||process.env.ENGAGE_RELEASE_VERSION||''),turn:safe(input.turn),input_revision:Number(input.inputRevision)||0,
  channel:['text','voice','form'].includes(input.channel)?input.channel:'text',adapter:safe(input.adapter),
  models:{answer:safe(input.models?.answer),speech:safe(input.models?.speech)},graph_version:Number(input.graphVersion)||0,
  intent:safe(input.intent),route:safe(input.route),node:safe(input.node),answer_status:safe(input.answerStatus),reply_mode:safe(input.replyMode),
  fact_changes:safeList(input.factChanges),question_concept:safe(input.questionConcept),evidence:safeList(input.evidence,10),
  action:safe(input.actionState),delivery:safe(input.delivery),qualification:safe(input.qualification),commercial:safe(input.commercial),timings};
}

// Concepts whose fact changed between two snapshots of the shared record.
export function changedConcepts(before:any,after:any){
 const a=before?.facts||{},b=after?.facts||{};
 return Object.keys(b).filter(concept=>a[concept]?.event_seq!==b[concept]?.event_seq);
}

// Quality measures across conversations, from the records earlier changes keep (spec section 11.2).
export function qualityMeasures(conversations:any[]){
 const measures={conversations:0,permitted_repeats:0,corrections:0,superseded_turns:0,unheard_questions:0,unknown_action_outcomes:0,duplicate_committed_actions:0,channel_switches:0,unresolved_switches:0};
 for(const conversation of conversations||[]){
  if(conversation?.anonymised)continue;measures.conversations++;
  measures.permitted_repeats+=(conversation.bd_question_repeats||[]).length;
  const events=conversation.conversation_state?.events||[];
  measures.corrections+=events.filter((e:any)=>e.type==='fact_corrected').length;
  measures.channel_switches+=events.filter((e:any)=>e.type==='channel_switch').length;
  measures.unheard_questions+=(conversation.conversation_state?.questions||[]).filter((q:any)=>q.status==='interrupted').length;
  measures.superseded_turns+=(conversation.chat_turns||[]).filter((t:any)=>t.status==='superseded').length;
  const attempts=conversation.action_attempts||[];
  measures.unknown_action_outcomes+=attempts.filter((a:any)=>['unknown','running'].includes(a.status)).length;
  const succeeded=new Map<string,number>();for(const attempt of attempts.filter((a:any)=>a.status==='succeeded'))succeeded.set(attempt.action+':'+attempt.review_digest,(succeeded.get(attempt.action+':'+attempt.review_digest)||0)+1);
  measures.duplicate_committed_actions+=[...succeeded.values()].filter(count=>count>1).reduce((sum,count)=>sum+count-1,0);
  if(conversation.channel_switch?.status==='switching')measures.unresolved_switches++;
 }
 return measures;
}
