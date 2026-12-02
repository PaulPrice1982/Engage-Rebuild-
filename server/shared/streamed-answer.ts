// Speed plan step 2, wired (docs/STREAMING_ANSWERS.md). Off by default (v0.12); STREAM_ANSWERS=on turns it on, and
// streaming_answers_off (workspace) keeps it off for one business. With it off nothing here runs.
//
// For a new, plain factual answer, chatWithAgent streams the main answer call (ai-stream.ts) and feeds the growing
// draft_answer into sentence-release.ts. Every complete sentence is checked before it is released, using the same
// functions the full answer uses: renderApprovedReply (the draft rules and the LLM verifier, on everything released
// so far plus the new sentence, against the evidence the model selected; from v0.9 a plain low-risk sentence is checked
// locally, see risk-check.ts), validateEvidence, and the price, VAT and
// conditions check (checkPriceClaims with the same product resolution). A check that needs the whole answer makes the
// sentence wait: the gate fields (domain, supported, request_understood, needs_clarification and evidence) are asked
// for before draft_answer, so they are complete before the first sentence can be checked. The first sentence that
// fails stops release; the full answer path then runs exactly as today and its reply replaces anything that differs.
import {tenantCapability} from './capabilities.ts';
import {createSentenceRelease,remainderAfter} from './sentence-release.ts';
import {amountsIn,checkPriceClaims,priceFacts,resolveProduct} from './commercial-facts.ts';

export const STREAMING_ANSWERS_CAPABILITY='streaming_answers_v1';
// Typed chat shows only the first sentence early (speed step 1 protocol); voice speaks up to three before the rest of
// the reply arrives. The cap also bounds the extra verifier calls a turn can make.
export const STREAM_UNIT_LIMIT:Record<'text'|'voice',number>={text:1,voice:3};
// Asked for before draft_answer when streaming, so release can be gated on them.
export const STREAM_GATE_FIELDS=['domain','request_understood','needs_clarification','clarification_kind','supported','evidence'];

// v0.12: off by default again. On the live bridal demo, v0.9's default-on streaming (1) made the model decide whether it
// could answer before writing the answer, which produced "I don't have that information" for answerable questions, and
// (2) sent early sentences to the exact-wording voice instead of the one-voice renderer, so two voices were heard. It
// runs only with STREAM_ANSWERS=on, and a workspace can still opt out with streaming_answers_off.
export function streamingAnswersEnabled(workspace:any,env:any=process.env){
 return String(env?.STREAM_ANSWERS||'').trim().toLowerCase()==='on'&&workspace?.streaming_answers_off!==true;
}
export const streamingCapabilityListed=(workspace:any,env:any=process.env)=>tenantCapability(workspace,STREAMING_ANSWERS_CAPABILITY,env);

// The same answer schema with the gate fields first. Only the property order changes; the model writes structured
// output in schema order, so draft_answer starts after the fields release depends on.
export function streamingSchema(schema:any){
 const properties=schema?.properties||{};
 const order=[...STREAM_GATE_FIELDS.filter(key=>key in properties),...Object.keys(properties).filter(key=>!STREAM_GATE_FIELDS.includes(key))];
 return {...schema,properties:Object.fromEntries(order.map(key=>[key,properties[key]]))};
}

// The complete root members written before `key` in a partial JSON object, or null when they cannot be read.
export function rootMembersBefore(raw:string,key:string){
 let depth=0,inString=false,escape=false,expectKey=false,start=-1;
 for(let i=0;i<raw.length;i++){
  const ch=raw[i];
  if(inString){
   if(escape){escape=false;continue;}
   if(ch==='\\'){escape=true;continue;}
   if(ch!=='"')continue;
   inString=false;
   if(start<0)continue;
   let name='';try{name=JSON.parse(raw.slice(start,i+1));}catch{return null;}
   if(name===key){
    const head=raw.slice(0,start).trimEnd().replace(/,$/,'');
    try{const parsed=JSON.parse(head+'}');return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;}catch{return null;}
   }
   start=-1;continue;
  }
  if(ch==='"'){inString=true;start=depth===1&&expectKey?i:-1;}
  else if(ch==='{'||ch==='['){depth++;if(depth===1)expectKey=ch==='{';}
  else if(ch==='}'||ch===']')depth--;
  else if(depth===1&&ch===':')expectKey=false;
  else if(depth===1&&ch===',')expectKey=true;
 }
 return null;
}

// The gate the full path applies before an answer can be grounded: related, understood, no clarification, supported,
// with evidence selected.
export function streamGateOpen(members:any){
 return !!members&&members.domain==='related'&&members.supported===true&&members.request_understood!==false&&members.needs_clarification!==true&&
  Array.isArray(members.evidence)&&members.evidence.length>0;
}

// P2-05 price facts for this turn's passages (shared by the full answer and each streamed sentence).
export function turnPriceFacts(passages:any[],ranked:any[],sourceRows:any[]){
 return priceFacts(passages.map(item=>{const sourceId=ranked.find(chunk=>chunk.id===item.chunk_id)?.source_id||'';const row=sourceRows.find(source=>source.id===sourceId);return {quote:item.quote,sourceId,sourceVersion:row?.updated_date||'',updatedAt:row?.updated_date||''};}));
}
// P2-05: a price must belong to the product asked about and carry its price type, VAT, charging basis, exclusions and
// eligibility. Returns the product resolution, the amounts quoted and any problems.
export function priceReview(text:string,message:string,facts:any[],maxAgeDays:number){
 const resolution=resolveProduct(message,facts),requested=resolution.status==='match'?resolution.fact:null;
 const quoted=new Set(amountsIn(text).map(item=>item.amount));
 const partial=resolution.status==='ambiguous'&&!resolution.candidates.every((fact:any)=>fact.amounts.some((item:any)=>quoted.has(item.amount)));
 const problems=partial?[{code:'ambiguous_product'}]:checkPriceClaims(text,facts,{requested,maxAgeDays});
 return {resolution,quoted,problems};
}

const normalise=(text:string)=>String(text||'').replace(/\s+/g,' ').trim();

// The per-sentence checker. Every dependency is the one the full answer path uses, passed in by chatWithAgent.
export function streamedUnitCheck({message,passages,ranked,history,render,validate,format,loadSourceRows,maxAgeDays}:{
 message:string;passages:any[];ranked:any[];history:any[];
 render:(input:any)=>Promise<any>; // renderApprovedReply with the turn's guardrails and verifier already applied
 validate:(result:any,chunks:any[])=>any[]; // validateEvidence
 format:(text:string)=>string; // the display formatting the full answer gets
 loadSourceRows:()=>Promise<any[]>;
 maxAgeDays:number;
}){
 let sourceRows:Promise<any[]>|null=null;
 return async(unit:string,{released,members}:{released:readonly string[];members:any})=>{
  if(!streamGateOpen(members))return {ok:false,reason:'gate'};
  const chosen=members.evidence.map((item:any)=>passages.find(p=>p.excerpt_id===item?.excerpt_id));
  const evidence=validate({...members,evidence:chosen},ranked);
  if(!evidence.length)return {ok:false,reason:'evidence'};
  const draft=[...released,unit].join(' ');
  // The whole released text so far is checked, so the draft rules (figures, copying, length) and the verifier see
  // each new sentence in the context it will be read or heard in.
  const rendered=await render({message,draft,alternative:'',evidence,recoveryEvidence:[],nextQuestion:'',leadConversation:false,history});
  if(!rendered?.answer||rendered.method==='quotation'||rendered.recoveryIndexes||normalise(rendered.answer)!==normalise(draft))return {ok:false,reason:'unverified'};
  const shown=format(draft);
  if(amountsIn(shown).length){
   sourceRows??=loadSourceRows().catch(()=>[]);
   const {problems}=priceReview(shown,message,turnPriceFacts(passages,ranked,await sourceRows),maxAgeDays);
   if(problems.length)return {ok:false,reason:'price'};
  }
  return {ok:true,sources:[...new Set(evidence.map((item:any)=>item.source).filter(Boolean))]};
 };
}

// One streamed answer. hooks() go to streamEvidence; onUnit(unit,index) delivers a released sentence and returns the
// words as spoken (plain text), so the remainder of the final answer can be worked out without repeating anything.
export function createStreamedAnswer({channel,check,onUnit,signal,field='draft_answer'}:{
 channel:'text'|'voice';
 check:(unit:string,context:{released:readonly string[];members:any})=>Promise<{ok:boolean;reason?:string}>|{ok:boolean;reason?:string};
 onUnit:(unit:string,index:number)=>string;
 signal?:AbortSignal;
 field?:string;
}){
 const limit=STREAM_UNIT_LIMIT[channel]||1;
 let raw='',members:any=null,complete=false;
 const spoken:string[]=[];
 const release=createSentenceRelease({signal,
  check:async(unit,context)=>{
   // Once the stream has ended the full answer path owns the reply; nothing more is released early.
   if(complete)return {ok:false,reason:'complete'};
   if(context.index>=limit)return {ok:false,reason:'unit_limit'};
   const verdict=await check(unit,{released:context.released,members});
   return complete?{ok:false,reason:'complete'}:verdict;
  },
  onRelease:(unit,info)=>{const text=onUnit(unit,info.index);if(text)spoken.push(text);},
 });
 return {
  hooks:{
   fields:[field],
   // Raw output arrives before the field listener sees it, so the members before the field can be read.
   onChunk:(chunk:string)=>{raw+=chunk;},
   onField:(name:string,text:string,done:boolean)=>{
    if(name!==field)return;
    if(members===null)members=rootMembersBefore(raw,field)||{};
    if(done)void release.finish(text);else void release.update(text);
   },
   onFallback:()=>release.halt('fallback'),
  },
  complete(){complete=true;},
  halt:(reason:string)=>release.halt(reason),
  settled:()=>release.settled(),
  count:()=>spoken.length,
  spokenText:()=>spoken.join(' '),
  // What is left of the final spoken answer after the released sentences: '' when nothing is left, null when the
  // final answer does not begin with them (the final reply then replaces the early words).
  remainder:(finalSpoken:string)=>remainderAfter(spoken.join(' '),finalSpoken),
  stats:()=>release.stats(),
 };
}
