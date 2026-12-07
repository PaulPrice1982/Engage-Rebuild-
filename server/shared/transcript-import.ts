// CH09 transcript-to-workflow pipeline. A transcript is untrusted example material, never business evidence.
// It is decoded and parsed locally, personal data is redacted before anything is stored or sent onwards, and
// the result is a reviewable change set with source-turn provenance. Transcript wording can teach a
// conversational pattern; it can never become an approved price, promise or fact. Nothing is published here.
import {createHash} from 'node:crypto';
import {classifyIntent,validateGraph,numbersIn,LIMITS as WEB_LIMITS} from './conversation-web.ts';
import {suspiciousQuestion} from './guardrails.ts';

export const LIMITS={bytes:2*1024*1024,characters:200_000,turns:2000,examplesPerRoute:20};
// A batch (several files, or one file holding many conversations) becomes ONE import, so a set of 100 scripts is
// reviewed together and never pushes earlier imports out of the store.
export const BATCH_LIMITS={files:200,bytes:8*1024*1024,characters:1_000_000,turns:6000,conversations:300};
// Lines that separate conversations in one file: ---, ===, a heading, or 'Conversation 12', 'Script 3', 'Scenario 4'.
const SEPARATOR=/^\s*(?:-{3,}|={3,}|\*{3,}|#{1,6}\s+.*|(?:conversation|script|scenario|dialogue|example|transcript)\s*(?:no\.?\s*)?#?\s*\d+\b.*)\s*$/i;
// Splits text into conversations. Text without separators is one conversation. A part needs at least two
// 'Speaker: words' lines to count, so headings and stray notes are dropped.
export function splitConversations(text:string){
 const parts:string[]=[];let current:string[]=[];
 const flush=()=>{const body=current.join('\n').trim();if(body&&body.split('\n').filter(line=>splitSpeaker(line)).length>=2)parts.push(body);current=[];};
 for(const line of String(text||'').split('\n')){if(SEPARATOR.test(line)&&!splitSpeaker(line)){flush();continue;}current.push(line);}
 flush();
 return parts.length?parts.slice(0,BATCH_LIMITS.conversations):[String(text||'')];
}
export const FORMATS=['txt','srt','vtt','docx','xlsx','xls','csv'];
export const RETENTION_DAYS=30;

export const checksum=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
export function formatOf(fileName:string){const ext=String(fileName||'').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]||'';return FORMATS.includes(ext)?ext:'';}

// Strict UTF-8: a file in another encoding is rejected rather than silently garbled.
export function decodeText(bytes:Uint8Array){
 if(bytes.length>LIMITS.bytes)throw Object.assign(Error('The transcript is larger than 2 MB.'),{status:413});
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Object.assign(Error('Save the transcript as UTF-8 text and try again.'),{status:400});}
 text=text.replace(/^﻿/,'').replace(/\r\n?/g,'\n');
 if(text.length>LIMITS.characters)throw Object.assign(Error('The transcript is longer than 200,000 characters.'),{status:413});
 return text;
}

const AGENT=/^(?:agent|assistant|advisor|adviser|staff|rep|representative|consultant|sales|support|reception|receptionist|team|host|business|bot|ai|stylist|boutique|shop|store|owner|manager)\b/i;
const VISITOR=/^(?:customer|visitor|caller|client|prospect|user|guest|buyer|patient|enquirer|lead|bride|groom|fianc[eé]e?|couple|shopper)\b/i;
// A business role anywhere in the label ("Bridal Consultant", "Senior Stylist") is the business speaking.
const AGENT_WORD=/\b(?:consultant|stylist|advisor|adviser|assistant|receptionist|staff|seamstress)\b/i;
// Generated scripts mark facts the business must supply as [PLACEHOLDERS]; they are gaps, never wording to reuse.
export const PLACEHOLDER=/\[[^\]\n]{2,60}\]/g;
// Promises with no figure in them, which the figure check cannot catch. Each needs the business to confirm it.
export const UNCONFIRMED_CLAIM=/\b(?:complimentary|free of charge|for free|at no (?:extra )?cost|included in the price|(?:is|are) included|guarantee[ds]?|always|never charge|unlimited|same[- ]day|next[- ]day|money[- ]back|full refund|price match)\b/i;
const seconds=(stamp:string)=>{const m=String(stamp).trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);if(!m)return null;return (Number(m[1]||0)*3600)+Number(m[2])*60+Number(m[3])+Number((m[4]||'0').padEnd(3,'0'))/1000;};

// Generated scripts often use Markdown: **Customer:** or a bullet before the speaker. Formatting is removed first.
const plain=(line:string)=>String(line||'').replace(/^\s*(?:[-*•]|\d+[.)])\s+(?=\S)/,'').replace(/\*\*|__/g,'').replace(/^\s*\*([^*]+)\*\s*:/,'$1:');
function splitSpeaker(line:string){line=plain(line);const m=line.match(/^\s*(?:\[([0-9:.,]+)\]\s*)?([A-Za-z][A-Za-z .'-]{0,40}?)\s*:\s+(.+)$/);return m?{stamp:m[1]||'',label:m[2].trim(),text:m[3].trim()}:null;}

// Parse into turns with source references. Damaged timestamps and unclear speakers are flagged, never guessed.
// Several conversations, parsed separately so speakers are worked out per conversation, then joined. Turn ids stay
// unique and every turn carries its conversation number, so a question is never paired with a reply from the next.
export function parseConversations(texts:string[],format:string,{maxTurns=BATCH_LIMITS.turns,topics=[] as string[]}:{maxTurns?:number,topics?:string[]}={}){
 if(texts.length===1&&!topics[0])return parseTranscript(texts[0],format);
 const turns:any[]=[],flags:any[]=[];
 texts.forEach((text,index)=>{
  const parsed=parseTranscript(text,format),prefix='c'+(index+1);
  for(const turn of parsed.turns){if(turns.length>=maxTurns)break;turns.push({...turn,id:prefix+turn.id,conversation:index+1,...(topics[index]?{topic:String(topics[index]).slice(0,80)}:{})});}
  for(const flag of parsed.flags)flags.push({...flag,turn:flag.turn?prefix+flag.turn:'',conversation:index+1});
 });
 if(turns.length>=maxTurns)flags.push({turn:'',kind:'truncated'});
 return {turns,flags,conversations:texts.length};
}

export function parseTranscript(text:string,format:string){
 const raw:any[]=[],flags:any[]=[];
 if(format==='srt'||format==='vtt'){
  const blocks=text.replace(/^WEBVTT[^\n]*\n/,'').split(/\n\s*\n/);
  for(const block of blocks){
   const lines=block.split('\n').map(l=>l.trim()).filter(Boolean);if(!lines.length)continue;
   const timeIndex=lines.findIndex(l=>l.includes('-->'));
   const body=lines.slice(timeIndex+1).join(' ');if(!body)continue;
   let start=null,end=null,damaged=timeIndex<0;
   if(timeIndex>=0){const [a,b]=lines[timeIndex].split('-->').map(part=>part.trim().split(/\s+/)[0]);start=seconds(a);end=seconds(b);damaged=start===null||end===null||end<start;}
   const voice=body.match(/^<v\s+([^>]+)>\s*(.*)$/),split=voice?{label:voice[1].trim(),text:voice[2].replace(/<\/v>/g,'').trim()}:splitSpeaker(body);
   raw.push({label:split?.label||'',text:(split?.text||body).replace(/<[^>]+>/g,'').trim(),start,end,damaged});
  }
 }else{
  for(const line of text.split('\n')){
   if(!line.trim())continue;
   const split=splitSpeaker(line);
   if(split){const start=split.stamp?seconds(split.stamp):null;raw.push({label:split.label,text:split.text,start,end:null,damaged:!!split.stamp&&start===null});}
   else if(raw.length)raw[raw.length-1].text+=' '+line.trim();
   else raw.push({label:'',text:line.trim(),start:null,end:null,damaged:false});
  }
 }
 const labels=[...new Set(raw.map(t=>t.label).filter(Boolean))];
 const role=(label:string)=>{if(!label)return 'unknown';if(AGENT.test(label)||AGENT_WORD.test(label))return 'agent';if(VISITOR.test(label))return 'visitor';
  if(labels.length===2){const other=labels.find(l=>l!==label)!;if(AGENT.test(other))return 'visitor';if(VISITOR.test(other))return 'agent';}return 'unknown';};
 let previousStart=-1;
 const turns=raw.slice(0,LIMITS.turns).map((t,index)=>{
  const id='t'+(index+1),speaker=role(t.label);
  if(t.damaged||(t.start!==null&&t.start<previousStart))flags.push({turn:id,kind:'damaged_timestamp'});
  if(t.start!==null)previousStart=t.start;
  if(speaker==='unknown')flags.push({turn:id,kind:'ambiguous_speaker'});
  if(suspiciousQuestion(t.text))flags.push({turn:id,kind:'embedded_instruction'});
  return {id,speaker,label:t.label,text:t.text.slice(0,4000),start:t.start,end:t.end};
 });
 if(raw.length>LIMITS.turns)flags.push({turn:'',kind:'truncated'});
 const last=turns.at(-1);
 if(turns.length<2||(last?.speaker==='visitor'&&/\?\s*$/.test(last.text)))flags.push({turn:last?.id||'',kind:'incomplete_conversation'});
 return {turns,flags};
}

const PATTERNS:[string,RegExp,(m:string)=>boolean][]=[
 ['email',/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi,()=>true],
 ['card',/\b(?:\d[ -]?){13,19}\b/g,m=>luhn(m.replace(/\D/g,''))],
 ['phone',/(?:\+44\s?|\b0)\d(?:[\s-]?\d){8,10}\b/g,()=>true],
 ['postcode',/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/gi,()=>true],
 ['name',/\b(?:my name is|this is|i am|i'm|name's)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/g,()=>true],
];
function luhn(digits:string){if(digits.length<13)return false;let sum=0,alt=false;for(let i=digits.length-1;i>=0;i--){let n=Number(digits[i]);if(alt){n*=2;if(n>9)n-=9;}sum+=n;alt=!alt;}return sum%10===0;}

// Redact before storage. No reversible mapping is kept. The report counts what was removed, by kind and turn.
export function redactTurns(turns:any[]){
 const report:Record<string,number>={},byTurn:any[]=[];
 const redacted=turns.map(turn=>{
  let text=turn.text;const kinds:string[]=[];
  for(const [kind,pattern,accept] of PATTERNS){
   text=text.replace(pattern,(match:string,group?:string)=>{if(!accept(match))return match;report[kind]=(report[kind]||0)+1;kinds.push(kind);
    return kind==='name'&&typeof group==='string'?match.replace(group,'[name]'):'['+kind+']';});
  }
  if(kinds.length)byTurn.push({turn:turn.id,kinds:[...new Set(kinds)]});
  return {...turn,text,label:VISITOR.test(turn.label)||AGENT.test(turn.label)?turn.label:turn.speaker==='unknown'?'Speaker':turn.speaker==='agent'?'Agent':'Customer'};
 });
 return {turns:redacted,report,byTurn};
}

export const CONCEPTS:[string,RegExp][]=[
 ['purchase.budget',/\b(?:budget|spend|afford)\b|£\s?\d/i],['booking.preferred_time',/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week|morning|afternoon)\b/i],
 ['purchase.timeframe',/\b(?:when|how soon|timeline|start date|by (?:spring|summer|autumn|winter))\b/i],['service.need',/\b(?:need|looking for|want|interested in)\b/i],
];
const ROUTE_LABELS:Record<string,string>={pricing:'Pricing',service:'Service understanding',comparison:'Comparisons',concern:'Concerns and objections',availability:'Availability',appointment:'Appointments and handoff',correction:'Corrections',topic_change:'Topic changes',unknown_question:'Unknown questions',regulated_advice:'Regulated advice boundary',other:'Other questions'};

// Proposals from redacted turns. Each item carries source turns and a confidence used only to sort review.
// Agent wording is an example of tone; a figure it states that approved knowledge does not contain is a
// conflict that blocks that wording from ever becoming a response.
export function proposeChanges(turns:any[],{graph=null,approvedText=''}:any={}){
 const routes=new Map<string,any>(),gaps:any[]=[],conflicts:any[]=[];
 const topicCapacity=Math.max(0,WEB_LIMITS.routes-((graph?.routes||[]).length)-12);let topicRoutes=0;
 const nodesByIntent=new Map<string,any>();for(const node of graph?.nodes||[])for(const intent of node.intents||[])if(!nodesByIntent.has(intent))nodesByIntent.set(intent,node);
 const approvedFigures=new Set(numbersIn(approvedText).map(f=>f.replace(/[£$€%]/g,'')));
 // A figure the customer said earlier in the same conversation (their budget, date or size) and the consultant repeats
 // back is not a business claim, so it is not a conflict.
 const customerFigures=new Map<any,Set<string>>();
 const saidByCustomer=(turn:any,figure:string)=>customerFigures.get(turn.conversation??0)?.has(figure.replace(/[£$€%]/g,''))===true;
 turns.forEach((turn,index)=>{
  if(turn.speaker==='visitor'){const key=turn.conversation??0;const set=customerFigures.get(key)||new Set<string>();for(const f of numbersIn(turn.text))set.add(f.replace(/[£$€%]/g,''));customerFigures.set(key,set);}
  if(turn.speaker!=='visitor')return;
  const same=(t:any)=>(t.conversation??0)===(turn.conversation??0);
  const intent=classifyIntent(turn.text),reply=turns.slice(index+1).filter(same).find(t=>t.speaker!=='unknown');
  // A named topic (for example one row of an "instant replies" sheet) becomes its own step while route capacity
  // allows; beyond that it joins the broad step for its intent.
  const topic=String(turn.topic||'').trim().slice(0,80);
  let key=intent;
  if(topic){const named='topic:'+topic.toLowerCase();if(routes.has(named)||topicRoutes<topicCapacity){if(!routes.has(named))topicRoutes++;key=named;}}
  const entry=routes.get(key)||{intent,examples:[],responses:[],concepts:new Set<string>(),...(key!==intent?{topic}:{})};
  if(entry.examples.length<LIMITS.examplesPerRoute)entry.examples.push({turn:turn.id,text:turn.text.slice(0,200)});
  for(const [concept,pattern] of CONCEPTS)if(pattern.test(turn.text))entry.concepts.add(concept);
  if(reply?.speaker==='agent'){
   const placeholders=[...new Set(reply.text.match(PLACEHOLDER)||[])];
   const unsupported=numbersIn(reply.text.replace(PLACEHOLDER,' ')).filter(f=>!approvedFigures.has(f.replace(/[£$€%]/g,''))&&!saidByCustomer(turn,f));
   // The sentence and the customer's question travel with the item, so the business can confirm it in one place.
   if(unsupported.length)conflicts.push({turn:reply.id,figures:unsupported,kind:'figure_not_in_approved_knowledge',text:reply.text.slice(0,300),question:turn.text.slice(0,300)});
   const claim=reply.text.match(UNCONFIRMED_CLAIM);
   if(claim&&!unsupported.length)conflicts.push({turn:reply.id,figures:[],claim:claim[0],kind:'claim_needs_confirmation',text:reply.text.slice(0,300),question:turn.text.slice(0,300)});
   if(placeholders.length)gaps.push({turn:reply.id,kind:'fact_needed',placeholders,question:turn.text.slice(0,300),text:placeholders.join(', ')+' for: '+turn.text.slice(0,240)});
   entry.responses.push({turn:reply.id,text:reply.text.slice(0,500),blocked:unsupported.length>0||placeholders.length>0||!!claim});
  }else if(/\?\s*$/.test(turn.text))gaps.push({turn:turn.id,kind:'unanswered_question',text:turn.text.slice(0,300)});
  routes.set(key,entry);
 });
 const items:any[]=[];
 for(const entry of routes.values()){
  const slug=entry.topic?'reply-'+entry.topic.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,50):'';
  const existing=entry.topic?(graph?.nodes||[]).find((n:any)=>n.id===slug):nodesByIntent.get(entry.intent),id=(existing?'extend_':'add_')+(slug||entry.intent);
  items.push({id,kind:existing?'extend_node':'add_route',intent:entry.intent,label:entry.topic||ROUTE_LABELS[entry.intent]||'Other questions',node:existing?.id||slug||entry.intent.replace(/_/g,'-'),
   phrases:entry.examples.map((e:any)=>e.text),source_turns:[...entry.examples.map((e:any)=>e.turn),...entry.responses.map((r:any)=>r.turn)],
   example_responses:entry.responses.filter((r:any)=>!r.blocked).map((r:any)=>({turn:r.turn,text:r.text})),follow_up_concepts:[...entry.concepts],
   confidence:Math.min(0.95,0.4+entry.examples.length*0.1)});
 }
 for(const conflict of conflicts)items.push({...conflict,id:'conflict_'+conflict.turn,kind:'conflict',reason:conflict.kind,blocks_publication:true});
 for(const gap of gaps)items.push({id:'gap_'+gap.turn,...gap,reason:gap.kind,kind:'evidence_gap'});
 const tests=items.filter(i=>i.kind==='add_route'||i.kind==='extend_node').flatMap((i:any)=>i.phrases.slice(0,2).map((phrase:string)=>({say:phrase,expect_route:i.intent})));
 return {items:items.sort((a,b)=>(b.confidence||0)-(a.confidence||0)),tests};
}

// Apply accepted items to a draft graph. Published versions are never touched. Transcript wording is kept as
// non-authoritative examples on the node; it is never added as an approved response. The result is validated.
export function applyChangeSet(draft:any,items:any[],{sourceIds=new Set<string>()}={}){
 const graph=structuredClone(draft&&draft.nodes?draft:{routes:[],nodes:[],edges:[]});
 for(const item of items){
  if(item.kind==='conflict'||item.kind==='evidence_gap')continue;
  const node=graph.nodes.find((n:any)=>n.id===item.node);
  if(node){node.phrases=[...new Set([...(node.phrases||[]),...item.phrases])].slice(0,20);node.examples=[...(node.examples||[]),...item.example_responses].slice(-10);
   node.follow_up_concepts=[...new Set([...(node.follow_up_concepts||[]),...item.follow_up_concepts])];if(!(node.intents||[]).includes(item.intent))node.intents=[...(node.intents||[]),item.intent];continue;}
  graph.nodes.push({id:item.node,purpose:item.label+' (proposed from a transcript; review before publishing).',intents:[item.intent],phrases:item.phrases.slice(0,20),follow_up_concepts:item.follow_up_concepts,examples:item.example_responses.slice(0,10)});
  if(!graph.routes.some((r:any)=>r.entry===item.node))graph.routes.push({id:item.node,label:item.label,entry:item.node});
 }
 const check=validateGraph(graph,{sourceIds});
 return {graph,valid:check.valid,errors:check.errors};
}
