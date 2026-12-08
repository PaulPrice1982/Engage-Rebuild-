// Canonical conversation state (CH02). One record per conversation holds the visitor's current facts,
// the questions actually asked and their status, keyed by stable concept IDs rather than question
// keys, so text, voice and the request form read the same values. Visitor facts are what the visitor
// said; they are never business evidence. Every change keeps provenance and the value it replaced.
export const STATE_SCHEMA_VERSION=1;
export const EVENT_LIMIT=200;
export const SUPERSEDED_LIMIT=10;
export const FACT_STATUSES=['confirmed','provisional','declined','unknown'] as const;
export const QUESTION_STATUSES=['proposed','delivered','answered','declined','deferred','interrupted'] as const;

// Stable concept IDs for the platform's question keys and request-form fields. Two questions that ask
// for the same thing share a concept, so answering one completes the other.
export const CONCEPT_BY_FIELD:Record<string,string>={
 need:'service.need',details:'service.need',product:'service.product',intended_use:'service.intended_use',
 buying_stage:'purchase.stage',timeframe:'purchase.timeframe',budget_range:'purchase.budget',
 handoff_interest:'contact.handoff_interest',handoff_notes:'handoff.notes',
 name:'contact.name',email:'contact.email',phone:'contact.phone',timezone:'contact.timezone',company:'contact.company',
 booking_confirmation:'booking.confirmation',confirmation:'booking.confirmation',preferred:'booking.preferred_time',preferred_time:'booking.preferred_time',
 meeting_format:'booking.meeting_format',format:'booking.meeting_format',meeting_type:'booking.meeting_format',appointment_type:'booking.meeting_format',
};
const CONCEPT_PATTERN=/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;

// An explicit approved mapping wins; then the question's target field; then the platform key map.
// A tenant-only key gets its own concept and is never merged by wording similarity.
export function conceptFor(question:any){
 const explicit=String(question?.concept_id||'').trim();
 if(CONCEPT_PATTERN.test(explicit))return explicit;
 const field=String(question?.target_field||'').trim();
 if(CONCEPT_BY_FIELD[field])return CONCEPT_BY_FIELD[field];
 const key=String(question?.key||'').trim();
 if(CONCEPT_BY_FIELD[key])return CONCEPT_BY_FIELD[key];
 return 'custom.'+key.toLowerCase().replace(/[^a-z0-9_]/g,'_').slice(0,80);
}

export function emptyState(){
 return {schema:STATE_SCHEMA_VERSION,state_version:0,sequence:0,facts:{} as Record<string,any>,questions:[] as any[],events:[] as any[]};
}

// CH14 strict contract for a stored state. Extra keys are allowed (later features add them); the core shape is not
// negotiable, because a fact read from a malformed record could be presented to the visitor as their own words.
export function stateProblems(raw:any){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return ['not an object'];
 const problems:string[]=[];
 if(raw.schema!==STATE_SCHEMA_VERSION)problems.push('schema '+String(raw.schema));
 for(const key of ['state_version','sequence'])if(raw[key]!==undefined&&!(Number.isFinite(raw[key])&&raw[key]>=0))problems.push(key);
 if(raw.facts!==undefined&&(!raw.facts||typeof raw.facts!=='object'||Array.isArray(raw.facts)))problems.push('facts');
 else for(const [concept,fact] of Object.entries<any>(raw.facts||{}))
  if(!CONCEPT_PATTERN.test(concept)||!fact||typeof fact!=='object'||!FACT_STATUSES.includes(fact.status)||typeof fact.value!=='string'){problems.push('fact '+concept.slice(0,40));break;}
 for(const key of ['questions','events'])if(raw[key]!==undefined&&(!Array.isArray(raw[key])||raw[key].some((item:any)=>!item||typeof item!=='object')))problems.push(key);
 return problems;
}

// Older documents without state start empty; unknown shapes are never trusted as facts. A record that fails the
// contract, including one written by a newer release before a rollback, is not discarded: it is carried, unread,
// in preserved_unreadable, so the next write keeps it and a later release or a person can recover it.
export function readState(conversation:any){
 const raw=conversation?.conversation_state;
 if(raw===undefined||raw===null)return emptyState();
 const problems=stateProblems(raw);
 if(problems.length)return {...emptyState(),preserved_unreadable:{reason:problems.slice(0,5).join(', '),schema:raw?.schema??null,data:structuredClone(raw)}};
 return {...emptyState(),...structuredClone(raw),facts:{...(raw.facts||{})},questions:[...(raw.questions||[])],events:[...(raw.events||[])]};
}

function event(state:any,type:string,detail:any,at:string){
 state.sequence=(Number(state.sequence)||0)+1;
 state.events=[...state.events,{seq:state.sequence,type,at,...detail}].slice(-EVENT_LIMIT);
 return state.sequence;
}

const clean=(value:any)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,2000);
const same=(a:any,b:any)=>clean(a).toLowerCase()===clean(b).toLowerCase();

// Apply visitor facts. Each entry is {concept, value, raw, status, confidence, inputSeq, reason}.
// inputSeq is the ordering of the visitor input that produced the fact: a result derived from older
// input can never overwrite a fact from newer input, so a slow extraction cannot undo a correction.
export function recordFacts(previous:any,entries:any[],{messageId='',channel='text',at=new Date().toISOString(),source='visitor'}:any={}){
 const state=readState({conversation_state:previous});
 const changed:string[]=[];
 for(const entry of entries||[]){
  const concept=String(entry?.concept||'');
  if(!CONCEPT_PATTERN.test(concept))continue;
  const status=FACT_STATUSES.includes(entry.status)?entry.status:'confirmed';
  const value=status==='declined'||status==='unknown'?'':clean(entry.value);
  if(!value&&!['declined','unknown'].includes(status))continue;
  const current=state.facts[concept];
  const inputSeq=Number.isFinite(Number(entry.inputSeq))?Number(entry.inputSeq):Number.MAX_SAFE_INTEGER;
  if(current&&Number(current.input_seq)>inputSeq)continue;
  if(current&&current.status===status&&same(current.value,value)){
   // v0.7 live: the same detail, now properly capitalised (a day name the visitor typed in lower case and the assistant
   // then recorded as "Saturday morning"), keeps the better wording. No new event: nothing about the fact changed.
   if(current.value!==value&&current.value===String(current.value).toLowerCase()&&value.toLowerCase()===current.value){state.facts[concept]={...current,value};changed.push(concept);}
   continue;
  }
  // A provisional guess never replaces something the visitor confirmed.
  if(current?.status==='confirmed'&&status==='provisional')continue;
  const seq=event(state,current?'fact_corrected':'fact_recorded',{concept,status,message_id:messageId,channel,...(entry.reason?{reason:String(entry.reason).slice(0,80)}:{})},at);
  const superseded=current?[{value:current.value,status:current.status,message_id:current.message_id,at:current.at,reason:entry.reason||'superseded'},...(current.superseded||[])].slice(0,SUPERSEDED_LIMIT):[];
  state.facts[concept]={value,raw:clean(entry.raw||entry.value).slice(0,600),status,confidence:typeof entry.confidence==='number'?entry.confidence:1,
   source,channel,message_id:messageId,event_seq:seq,input_seq:inputSeq===Number.MAX_SAFE_INTEGER?seq:inputSeq,at,superseded};
  changed.push(concept);
 }
 if(changed.length)state.state_version=(Number(state.state_version)||0)+1;
 return {state,changed};
}

export const currentFact=(state:any,concept:string)=>{const fact=state?.facts?.[concept];return fact&&fact.status==='confirmed'?fact.value:'';};

// Concepts the visitor has settled: answered, declined or explicitly said they do not know.
export function settledConcepts(state:any){
 return new Set(Object.entries(state?.facts||{}).filter(([,fact]:any)=>['confirmed','declined','unknown'].includes(fact?.status)).map(([concept])=>concept));
}

// Question keys the selector must not ask: their concept is settled, whatever wording or key was used.
export function settledKeys(config:any,state:any){
 const settled=settledConcepts(state);
 return (config?.questions||[]).filter((question:any)=>settled.has(conceptFor(question))).map((question:any)=>question.key);
}

// A known-answer map that also counts equivalent questions, so conditions such as need:answered hold
// when the need was established through a differently keyed question.
export function knownWithConcepts(config:any,known:any,state:any){
 const result={...(known||{})};
 for(const question of config?.questions||[]){
  if(String(result[question.key]??'').trim())continue;
  const value=currentFact(state,conceptFor(question));
  if(value)result[question.key]=value;
 }
 return result;
}

export function recordQuestion(previous:any,{key,concept,wording,messageId='',channel='text',status='delivered',at=new Date().toISOString(),reason=''}:any){
 const state=readState({conversation_state:previous});
 const id='q'+(state.sequence+1);
 const seq=event(state,'question_'+status,{question_id:id,concept,key,message_id:messageId,channel,...(reason?{reason}:{})},at);
 state.questions=[...state.questions,{id,key,concept,wording:clean(wording).slice(0,400),status,channel,message_id:messageId,event_seq:seq,at,...(reason?{reason}:{})}].slice(-60);
 state.state_version=(Number(state.state_version)||0)+1;
 return {state,id};
}

export function setQuestionStatus(previous:any,concept:string,status:string,{at=new Date().toISOString(),messageId=''}:any={}){
 const state=readState({conversation_state:previous});
 if(!QUESTION_STATUSES.includes(status as any))return state;
 let touched=false;
 state.questions=state.questions.map((question:any)=>{
  if(question.concept!==concept||!['proposed','delivered','deferred','interrupted'].includes(question.status))return question;
  touched=true;return {...question,status,resolved_at:at,...(messageId?{resolved_by:messageId}:{})};
 });
 if(touched){event(state,'question_'+status,{concept,message_id:messageId},at);state.state_version=(Number(state.state_version)||0)+1;}
 return state;
}

// "I don't know" and "I'd rather not say" are answers about the question, not missing values.
export function nonAnswer(text:string){
 const value=String(text||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z\s]/g,' ').replace(/\s+/g,' ').trim();
 if(/^(?:sorry )?(?:(?:id|i would) )?(?:rather not|prefer not to) (?:say|give|share|tell|answer)\b|^(?:i )?(?:dont|do not) (?:want|wish) to (?:say|give|share|tell|answer)\b|^no comment$|^(?:skip|pass)(?: (?:that|this|it))?$/.test(value))return 'declined';
 if(/^(?:um |er |hmm )?(?:i )?(?:dont|do not) know(?: yet| really)?$|^(?:im |i am )?not sure(?: yet)?$|^no idea(?: yet)?$|^(?:i )?(?:havent|have not) decided(?: yet)?$|^unsure$/.test(value))return 'unknown';
 return null;
}

// A refusal of a specific contact route, independent of the question that is outstanding.
export function declinedContacts(text:string){
 const value=String(text||'').toLowerCase().replace(/[’']/g,'');
 const concepts:string[]=[];
 // The refusal must govern the phone wording directly: "do not phone me", "no calls", "rather not give my number".
 if(/\b(?:no|not|dont|do not|rather not|prefer not to|wont|will not)\s+(?:[a-z]+\s+){0,3}(?:phone|call|calls|ring|number|telephone|mobile)\b/.test(value))concepts.push('contact.phone');
 return concepts;
}

const EMAIL=/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE=/\+?\d[\d\s().-]{6,}\d/g;
// Field-level negation: "use new@x.test, not old@x.test", "not old@x.test but new@x.test",
// "old@x.test is wrong, it's new@x.test" or "instead of old@x.test". The rejected value is removed;
// the remaining value becomes current. The rest of the message is still used.
export function contactStatements(text:string){
 const source=String(text||'');
 const result:any[]=[];
 for(const [concept,pattern] of [['contact.email',EMAIL],['contact.phone',PHONE]] as const){
  const found=[...source.matchAll(new RegExp(pattern.source,'gi'))].map(match=>({value:match[0].replace(/[.,;]+$/,''),index:match.index!}));
  if(!found.length)continue;
  const rejected:string[]=[],accepted:string[]=[];
  for(const item of found){
   const before=source.slice(Math.max(0,item.index-24),item.index).toLowerCase().replace(/[’']/g,'');
   const after=source.slice(item.index+item.value.length,item.index+item.value.length+30).toLowerCase().replace(/[’']/g,'');
   const negated=/\b(?:not|instead of|rather than|replace|no longer|not the|scrap|ignore)\s*(?:the\s+|my\s+|that\s+)?(?:old\s+)?(?:one\s+)?$/.test(before)||/^\s*(?:is|was)\s+(?:wrong|incorrect|old|out of date)\b/.test(after);
   (negated?rejected:accepted).push(concept==='contact.phone'?item.value.replace(/\s+/g,' ').trim():item.value.toLowerCase());
  }
  const current=accepted.filter(value=>!rejected.includes(value)).at(-1);
  if(current||rejected.length)result.push({concept,value:current||'',rejected});
 }
 return result;
}

// P2-06: booking preferences the visitor has already given, for a request form started later.
export function currentBookingPreferences(state:any){
 return Object.fromEntries([['preferred','booking.preferred_time'],['meeting_format','booking.meeting_format']].map(([key,concept])=>[key,currentFact(state,concept)]).filter(([,value])=>value));
}
export function currentContacts(state:any){
 return Object.fromEntries([['name','contact.name'],['email','contact.email'],['phone','contact.phone']].map(([key,concept])=>[key,currentFact(state,concept)]).filter(([,value])=>value));
}

// The visitor's current statements for model context: latest values only, clearly labelled as
// visitor-supplied. Superseded values and contact details are excluded.
export function factsContext(state:any){
 return Object.fromEntries(Object.entries(state?.facts||{})
  .filter(([concept]:any)=>!concept.startsWith('contact.'))
  .map(([concept,fact]:any)=>[concept,fact.status==='confirmed'?fact.value:fact.status==='declined'?'(visitor declined to say)':fact.status==='unknown'?'(visitor does not know yet)':'(unconfirmed) '+fact.value]));
}

// v0.7 live (scope gap 2): what Live is told the visitor has already said. The values of contact details are not
// sent to the model, but which ones the visitor has given is, so Live does not ask for them again after a session
// reopens or a switch between typed chat and voice.
export function liveFactsContext(state:any){
 const given=Object.entries({name:'contact.name',email:'contact.email',phone:'contact.phone'}).filter(([,concept])=>currentFact(state,concept)).map(([label])=>label);
 return {...factsContext(state),...(given.length?{'contact details already given (do not ask again)':given.join(', ')}:{})};
}

export function stateUpdate(state:any){return {conversation_state:state};}

// True when every fact in the state was taken from the given message: nothing from an earlier message and nothing
// recalled from an earlier visit (source memory). Used to decide whether an answer may be kept for other visitors.
export const onlyFactsFrom=(state:any,messageId:string)=>Object.values(state?.facts||{}).every((fact:any)=>fact?.source!=='memory'&&!!messageId&&fact?.message_id===messageId);

// Form fields that map to shared concepts. Only values that changed in this turn are recorded.
const FORM_CONCEPTS:Record<string,string>={name:'contact.name',email:'contact.email',phone:'contact.phone',details:'service.need',preferred:'booking.preferred_time'};
export function formFactEntries(before:any={},after:any={}){
 return Object.entries(FORM_CONCEPTS).filter(([key])=>typeof after?.[key]==='string'&&after[key].trim()&&after[key]!==before?.[key])
  .map(([key,concept])=>({concept,value:after[key],raw:after[key],reason:before?.[key]?'visitor_correction':''}));
}
