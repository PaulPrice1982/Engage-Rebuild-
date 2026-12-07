// Spec v3.2 D2: uploaded conversations become step-by-step Conversation Web journeys.
//
// Input is the redacted turns of one import (see transcript-import.ts), each carrying its conversation number, plus the
// conversation type of each conversation (a spreadsheet's "Scenario group" column, a "Type:" line in a text file, or,
// failing both, the kind of enquiry the visitor opened with).
//  - Each conversation type becomes ONE journey (a route) whose first step is how visitors open that kind of enquiry.
//  - Each visitor turn type becomes a step: what visitors say (example phrases), its purpose, and the details the
//    business asks for next (follow-up concepts, from the business's question in the reply).
//  - Arrows join each step to the next in the order the conversations happen. Where conversations of the same type go
//    different ways after a step, every common way is kept as a branch, with a condition taken from what the visitor
//    said (the kind of question they asked, or the detail they gave). The most common way has no condition and is
//    checked last.
//  - Conversations of the same type merge into one journey; turns of the same type merge into one step; a turn type
//    or a way forward seen in fewer than `rareShare` of that type's conversations (10% by default) is a rare
//    variation: its wording becomes an example on the nearest step and it never becomes a step or a branch.
//  - No fact is taken from the conversations. Business wording is never copied into a step; a step whose business
//    reply relied on a figure, a [PLACEHOLDER] or a promise that approved knowledge does not contain is marked with
//    needs_facts, so the business adds the fact to approved knowledge.
// Pure functions: the background job (journey-import.ts) does the reading, storage and draft merge.
import {classifyIntent,numbersIn,validateGraph,LIMITS as WEB_LIMITS} from './conversation-web.ts';
import {PLACEHOLDER,UNCONFIRMED_CLAIM} from './transcript-import.ts';

export const JOURNEY_DEFAULTS={rareShare:0.1,phrasesPerStep:WEB_LIMITS.phrases,asksPerStep:3,factsPerStep:5};
// The share of a type's conversations under which a variation is rare, from a percentage (1 to 50). Anything else is 10%.
export const rareShareFrom=(percent:any)=>{const n=Number(percent);return Number.isFinite(n)&&n>=1&&n<=50?n/100:JOURNEY_DEFAULTS.rareShare;};

// Details a turn can be about, in the order they are checked. `asked` reads the business's question before the visitor
// turn (what the visitor is answering); `said` reads the visitor's own words when nothing was asked.
const DETAILS:{key:string,concept:string,label:string,asked:RegExp,said:RegExp}[]=[
 {key:'contact',concept:'contact.email',label:'Gives their contact details',asked:/\b(?:your name|name and|e-?mail|phone|mobile|number (?:should|can|to)|contact (?:details|email|number)|best way to (?:reach|contact))\b/i,said:/\[(?:email|phone|name)\]|\bmy (?:name|email|number|phone)\b/i},
 {key:'booking-time',concept:'booking.preferred_time',label:'Says when they would like to come in',asked:/\b(?:come (?:in|and see|to see|to the)|visit|appointment|which days?|what days?|what time|time (?:suits|works)|when would you like to (?:come|book|visit)|book (?:a|an|in|you))\b/i,said:/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend|morning|afternoon|evening)s?\b/i},
 {key:'budget',concept:'purchase.budget',label:'Says what they want to spend',asked:/\b(?:budget|spend|spending|price range|afford|how much (?:were|are|would) you)\b/i,said:/£\s?\d|\b(?:budget|spend|afford|limit)\b/i},
 {key:'timeframe',concept:'purchase.timeframe',label:'Says when they need it',asked:/\b(?:what date|which date|the date|when is (?:the|your)|wedding date|when (?:are|do) you (?:getting|need|want|hope|plan)|what month|season|year in mind|how soon|timeline|deadline|when do you)\b/i,
  said:/\b(?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|winter|next (?:week|month|year)|in \w+ (?:weeks|months))\b|\b20\d\d\b/i},
 {key:'size',concept:'custom.size',label:'Gives their size',asked:/\bsizes?\b|\bmeasurements?\b/i,said:/\b(?:size|uk ?\d{1,2})\b/i},
 {key:'need',concept:'service.need',label:'Describes what they are looking for',asked:/\b(?:style|styles|look|looks|shape|silhouette|what (?:kind|type|sort)|looking for|colour|fabric|neckline|preferences?|have in mind|ideas?)\b/i,said:/\b(?:looking for|i (?:like|love|want|need)|interested in)\b/i},
];
const DETAIL=new Map(DETAILS.map(d=>[d.key,d]));
// The kind of question a visitor asked, in plain words, for step names and branch conditions.
export const INTENT_WORDS:Record<string,string>={pricing:'prices',service:'what is offered',comparison:'comparing options',concern:'a worry or problem',availability:'availability',appointment:'booking an appointment',
 correction:'a correction',topic_change:'something else',unknown_question:'an unusual question',regulated_advice:'advice the business cannot give',other:'something else'};
const INTENT_LABELS:Record<string,string>={pricing:'Asks about prices',service:'Asks what is offered',comparison:'Compares options',concern:'Raises a worry',availability:'Asks about availability',appointment:'Asks to book',
 correction:'Corrects something they said',topic_change:'Changes the subject',unknown_question:'Asks an unusual question',regulated_advice:'Asks for advice the business cannot give',other:'Replies to the question'};

const clean=(text:any,max=200)=>String(text||'').replace(/\s+/g,' ').trim().slice(0,max);
export const slug=(text:string,max=40)=>{const value=String(text||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,max).replace(/-+$/,'');return /^[a-z]/.test(value)?value:'j-'+(value||'conversation');};
const lastQuestion=(text:string)=>{const parts=String(text||'').split(/(?<=[.!?])\s+/);return [...parts].reverse().find(part=>/\?\s*$/.test(part))||'';};

// Conversation types written as a "Type:", "Category:" or "Group:" line in a text or Word file. The line is removed from
// the conversation so it is not read as a speaker.
const TYPE_LINE=/^\s*(?:\*\*)?(?:conversation type|enquiry type|scenario group|type|category|group|journey)(?:\*\*)?\s*:\s*(?:\*\*)?(.+?)(?:\*\*)?\s*$/im;
export function typeFromText(text:string){
 const match=String(text||'').match(TYPE_LINE);
 return match?{type:clean(match[1],80),text:String(text).replace(TYPE_LINE,'').replace(/^\s*\n/,'')}:{type:'',text:String(text||'')};
}
// "01 Timing and readiness" is shown as "Timing and readiness".
export const typeLabel=(type:string)=>clean(String(type||'').replace(/^\s*(?:\d+[.):-]?|[A-Z]\d*[.):-])\s+(?=\S)/,''),80);

// What one visitor turn is: a detail they give (or are answering a question about), or the kind of question they ask.
export function turnType(visitor:string,previousBusiness:string){
 const question=lastQuestion(previousBusiness);
 // A visitor who asks their own question instead of answering is asking about something else (a real branch).
 const own=classifyIntent(visitor);
 if(/\?\s*$/.test(String(visitor||''))&&!['other','service'].includes(own))return {key:'ask-'+own.replace(/_/g,'-'),intent:own};
 for(const detail of DETAILS)if(question&&detail.asked.test(question))return {key:detail.key,detail:detail.key};
 for(const detail of DETAILS)if(detail.said.test(visitor))return {key:detail.key,detail:detail.key};
 return {key:'ask-'+own.replace(/_/g,'-'),intent:own};
}
// The details a business reply asks for next (follow-up concepts), from its question sentences.
export function asksFor(reply:string){
 const questions=String(reply||'').split(/(?<=[.!?])\s+/).filter(part=>/\?\s*$/.test(part)).join(' ');
 const found:string[]=[];
 for(const detail of DETAILS)if(detail.asked.test(questions)){if(detail.key==='contact'){for(const [pattern,concept] of [[/\bname\b/i,'contact.name'],[/e-?mail/i,'contact.email'],[/phone|mobile|number/i,'contact.phone']] as const)if(pattern.test(questions))found.push(concept);}else found.push(detail.concept);}
 return [...new Set(found)];
}
// What a business reply needed that only approved knowledge may supply. Nothing from the reply is kept as a fact.
export function missingFacts(reply:string,{approvedFigures,visitorFigures}:{approvedFigures:Set<string>,visitorFigures:Set<string>}){
 const notes:string[]=[];
 for(const placeholder of new Set(String(reply||'').match(PLACEHOLDER)||[]))notes.push('A fact the business must supply: '+placeholder);
 const figures=numbersIn(String(reply||'').replace(PLACEHOLDER,' ')).map(f=>f.replace(/[£$€%]/g,'')).filter(f=>!approvedFigures.has(f)&&!visitorFigures.has(f));
 if(figures.length)notes.push('A price or figure that is not in your approved knowledge');
 const claim=String(reply||'').match(UNCONFIRMED_CLAIM);
 if(claim&&!figures.length)notes.push('A promise to confirm ("'+claim[0]+'")');
 return notes;
}

type Turn={id:string,speaker:string,text:string,conversation?:number};
// One conversation as the ordered list of its visitor turns, each with its type and what the business asked next.
export function visitorSteps(turns:Turn[],{approvedFigures=new Set<string>()}:{approvedFigures?:Set<string>}={}){
 const steps:any[]=[];const visitorFigures=new Set<string>();let previous='';
 turns.forEach((turn,index)=>{
  if(turn.speaker==='agent'){previous=turn.text;return;}
  if(turn.speaker!=='visitor')return;
  for(const figure of numbersIn(turn.text))visitorFigures.add(figure.replace(/[£$€%]/g,''));
  const reply=turns.slice(index+1).find(t=>t.speaker!=='unknown');
  const business=reply?.speaker==='agent'?reply.text:'';
  let type:any=steps.length?turnType(turn.text,previous):{key:'opening',intent:classifyIntent(turn.text)};
  // A reply that is neither a detail nor a question of its own ("Yes, that would be lovely") means something only in
  // context, so it is the step "replies after" the step before it, never merged with replies elsewhere in the journey.
  if(type.key==='ask-other'){const anchor=String(steps.at(-1)?.key||'opening').replace(/^reply-/,'');type={key:'reply-'+anchor,intent:'other',after:anchor};}
  // Two turns in a row of the same type (a detail given in two messages) are one step.
  const last=steps.at(-1);
  if(last&&last.key===type.key){last.phrases.push(clean(turn.text));last.turns.push(turn.id);continue_(last,business,visitorFigures,approvedFigures);}
  else{const step={...type,phrases:[clean(turn.text)],turns:[turn.id],intent:type.intent||classifyIntent(turn.text),asks:[] as string[],needs:[] as string[]};continue_(step,business,visitorFigures,approvedFigures);steps.push(step);}
  previous=business||previous;
 });
 return steps;
}
function continue_(step:any,business:string,visitorFigures:Set<string>,approvedFigures:Set<string>){
 if(!business)return;
 step.asks=[...new Set([...step.asks,...asksFor(business)])];
 step.needs=[...new Set([...step.needs,...missingFacts(business,{approvedFigures,visitorFigures})])];
}

// Builds one journey from the conversations of one type. Returns the route, its steps and arrows, and each
// conversation's path through the journey (the step of each of its visitor turns, for review and tests).
export function buildJourney(type:string,conversations:any[][],{rareShare=JOURNEY_DEFAULTS.rareShare,prefix=''}:{rareShare?:number,prefix?:string}={}){
 const label=typeLabel(type)||'Conversations';
 const base=prefix||slug(label,40);
 const total=conversations.length;
 const rare=(count:number)=>total>0&&count/total<rareShare;
 // How many conversations contain each turn type.
 const seen=new Map<string,number>();
 for(const steps of conversations)for(const key of new Set(steps.map((s:any)=>s.key)))seen.set(key,(seen.get(key)||0)+1);
 const kept=new Set([...seen].filter(([key,count])=>key==='opening'||!rare(count)).map(([key])=>key));
 // A rare turn type becomes an example on the nearest step before it (or the opening).
 const paths=conversations.map(steps=>{
  const path:any[]=[];
  for(const step of steps){
   if(kept.has(step.key)){if(path.at(-1)?.key===step.key){path.at(-1).merged.push(step);continue;}path.push({key:step.key,merged:[step],rare:[]});}
   else (path.at(-1)||(path.push({key:'opening',merged:[],rare:[]}),path[0])).rare.push(step);
  }
  return path;
 });
 // Arrows: every way forward between kept steps, counted once per conversation.
 const ways=new Map<string,number>();
 for(const path of paths){const pairs=new Set<string>();for(let i=1;i<path.length;i++)pairs.add(path[i-1].key+'>'+path[i].key);for(const pair of pairs)ways.set(pair,(ways.get(pair)||0)+1);}
 const common=[...ways].filter(([,count])=>!rare(count));
 // A step only reached by rare ways still needs one way in: its most common way in from a reachable step.
 const arrows=new Map(common);
 const reach=()=>{const out=new Set(['opening']),queue=['opening'];while(queue.length){const from=queue.shift()!;for(const pair of arrows.keys()){const [a,b]=pair.split('>');if(a===from&&!out.has(b)){out.add(b);queue.push(b);}}}return out;};
 for(let guard=0;guard<kept.size;guard++){
  const reachable=reach(),missing=[...kept].filter(key=>!reachable.has(key));if(!missing.length)break;
  const best=[...ways].filter(([pair])=>{const [a,b]=pair.split('>');return reachable.has(a)&&missing.includes(b);}).sort((x,y)=>y[1]-x[1])[0];
  if(!best){for(const key of missing)kept.delete(key);break;}
  arrows.set(best[0],best[1]);
 }
 // Steps, in the order conversations first meet them.
 const order:string[]=[];for(const path of paths)for(const entry of path)if(kept.has(entry.key)&&!order.includes(entry.key))order.push(entry.key);
 if(!order.includes('opening'))order.unshift('opening');
 const ids=new Map<string,string>();for(const key of order){let id=(base+'-'+key).slice(0,60).replace(/-+$/,'');while([...ids.values()].includes(id))id=id.slice(0,58)+'-'+ids.size;ids.set(key,id);}
 const nodes=order.map(key=>{
  const entries=paths.flatMap(path=>path.filter(entry=>entry.key===key));
  const turns=entries.flatMap(entry=>entry.merged),rareTurns=entries.flatMap(entry=>entry.rare);
  const count=(list:string[])=>{const tally=new Map<string,number>();for(const item of list)tally.set(item,(tally.get(item)||0)+1);return [...tally].sort((a,b)=>b[1]-a[1]).map(([item])=>item);};
  const phrases=[...new Set(turns.flatMap((t:any)=>t.phrases).filter((p:string)=>p.length>=2))];
  const variations=[...new Set(rareTurns.flatMap((t:any)=>t.phrases).filter((p:string)=>p.length>=2&&!phrases.includes(p)))];
  // Short, varied phrases first, so the step's examples show the range of what visitors say.
  const picked=[...phrases.sort((a,b)=>a.length-b.length).slice(0,Math.max(1,JOURNEY_DEFAULTS.phrasesPerStep-Math.min(5,variations.length))),...variations.slice(0,5)].slice(0,JOURNEY_DEFAULTS.phrasesPerStep).map(p=>p.slice(0,200));
  const asks=count(turns.flatMap((t:any)=>t.asks)).slice(0,JOURNEY_DEFAULTS.asksPerStep);
  const needs=count(turns.flatMap((t:any)=>t.needs)).slice(0,JOURNEY_DEFAULTS.factsPerStep);
  const intents=count(turns.map((t:any)=>t.intent)).filter(i=>i!=='other').slice(0,2);
  const conversationsSeen=paths.filter(path=>path.some(entry=>entry.key===key)).length;
  const detail=DETAIL.get(key),name=key==='opening'?'Opens an enquiry about '+label.toLowerCase():detail?detail.label:key.startsWith('reply-')?replyLabel(key.slice(6),label):INTENT_LABELS[key.replace(/^ask-/,'').replace(/-/g,'_')]||'Replies to the question';
  return {id:ids.get(key)!,purpose:name+'.',
   intents:intents.length?intents:['other'],phrases:picked.length?picked:[label],follow_up_concepts:asks,
   ...(needs.length?{needs_facts:needs}:{}),
   journey:{type:label,key,conversations:conversationsSeen,of:total,variations:variations.length}};
 });
 // Arrows from each step: the most common way has no condition and is checked last; every other way is a branch
 // with a condition from what the visitor said at the step it leads to.
 const edges:any[]=[];
 for(const from of order){
  const out=[...arrows].filter(([pair])=>pair.split('>')[0]===from&&kept.has(pair.split('>')[1])).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  out.forEach(([pair,count],index)=>{
   const to=pair.split('>')[1],condition=index===0?null:branchCondition(to,nodes.find(n=>n.journey.key===to));
   edges.push({id:(ids.get(from)!+'-to-'+(order.indexOf(to)+1)).slice(0,64),from:ids.get(from),to:ids.get(to),priority:index===0?0:Math.max(1,100-index),on:'visitor_input',
    ...(condition?{when:[condition]}:{}),journey:{conversations:count,of:total}});
  });
 }
 const route={id:base,label:label.slice(0,80),entry:ids.get('opening')!};
 return {route,nodes,edges,conversations:total,paths:paths.map(path=>path.map(entry=>ids.get(entry.key)).filter(Boolean))};
}
// "Replies after saying what they want to spend".
function replyLabel(anchor:string,type:string){
 const detail=DETAIL.get(anchor);
 const before=anchor==='opening'?'opening the enquiry':detail?detail.label.replace(/^(?:Gives|Says|Describes)/,m=>({Gives:'giving',Says:'saying',Describes:'describing'} as any)[m]).replace(/\btheir\b/,'their'):INTENT_LABELS[anchor.replace(/^ask-/,'').replace(/-/g,'_')]?.replace(/^Asks/,'asking').replace(/^Compares/,'comparing').replace(/^Raises/,'raising').replace(/^Corrects/,'correcting').replace(/^Changes/,'changing')||'the step before';
 return 'Answers a follow-up question after '+(before.charAt(0).toLowerCase()+before.slice(1));
}
// The condition for a branch, taken from what visitors said at the step it leads to.
function branchCondition(key:string,node:any){
 const detail=DETAIL.get(key);
 if(detail)return {fact:detail.key==='contact'?'contact.email':detail.concept,op:'exists'};
 const intent=key.startsWith('ask-')?key.slice(4).replace(/-/g,'_'):key.startsWith('reply-')?'other':(node?.intents||[])[0]||'other';
 return {fact:'memory.visitor_asked',op:'eq',value:intent};
}

// Every journey in one import. `types` gives each conversation's type (by conversation number, from 1); conversations
// without one are grouped by the kind of enquiry they open with.
export function buildJourneys(turns:Turn[],{types=[] as string[],rareShare=JOURNEY_DEFAULTS.rareShare,approvedText='',existing=null as any}:{types?:string[],rareShare?:number,approvedText?:string,existing?:any}={}){
 const approvedFigures=new Set(numbersIn(approvedText).map(f=>f.replace(/[£$€%]/g,'')));
 const byConversation=new Map<number,Turn[]>();
 for(const turn of turns){const key=Number(turn.conversation)||1;const list=byConversation.get(key)||[];list.push(turn);byConversation.set(key,list);}
 const groups=new Map<string,any[][]>();
 for(const [number,list] of [...byConversation].sort((a,b)=>a[0]-b[0])){
  const steps=visitorSteps(list,{approvedFigures});if(!steps.length)continue;
  const type=typeLabel(types[number-1]||'')||'Enquiries about '+INTENT_WORDS[steps[0].intent==='other'?'service':steps[0].intent];
  const group=groups.get(type)||[];group.push(steps);groups.set(type,group);
 }
 const used=new Set<string>((existing?.routes||[]).map((r:any)=>r.id));
 const journeys:any[]=[];
 for(const [type,conversations] of groups){
  // The same type as a journey already in the draft keeps its id, so a later upload merges into it.
  const label=typeLabel(type),same=(existing?.routes||[]).find((r:any)=>String(r.label||'').toLowerCase()===label.toLowerCase());
  let prefix=same?same.id:slug(label,40);
  if(!same){let n=2;const base=prefix;while(used.has(prefix)||journeys.some(j=>j.route.id===prefix))prefix=(base.slice(0,36)+'-'+n++);}
  used.add(prefix);
  journeys.push(buildJourney(type,conversations,{rareShare,prefix}));
 }
 return journeys;
}

// Adds journeys to a draft graph. A journey of a type already in the draft merges into it: steps with the same id
// gain the new example phrases and details; new steps and arrows are added; the business's own wording, positions and
// responses are kept. A journey that would take the draft over the Conversation Web limits is left out and reported.
export function mergeJourneys(draft:any,journeys:any[]){
 const graph=structuredClone(draft&&Array.isArray(draft.nodes)?draft:{routes:[],nodes:[],edges:[]});
 graph.routes||=[];graph.edges||=[];
 const added:any[]=[],skipped:any[]=[];
 for(const journey of journeys){
  const check=validateGraph({routes:[journey.route],nodes:journey.nodes,edges:journey.edges});
  if(!check.valid){skipped.push({label:journey.route.label,reason:check.errors[0]});continue;}
  const newNodes=journey.nodes.filter((n:any)=>!graph.nodes.some((m:any)=>m.id===n.id));
  const newEdges=journey.edges.filter((e:any)=>!graph.edges.some((m:any)=>m.from===e.from&&m.to===e.to));
  const newRoute=!graph.routes.some((r:any)=>r.id===journey.route.id);
  if(graph.nodes.length+newNodes.length>WEB_LIMITS.nodes||graph.edges.length+newEdges.length>WEB_LIMITS.edges||graph.routes.length+(newRoute?1:0)>WEB_LIMITS.routes){
   skipped.push({label:journey.route.label,reason:'Your Conversation Web is full (at most '+WEB_LIMITS.routes+' conversations, '+WEB_LIMITS.nodes+' steps and '+WEB_LIMITS.edges+' arrows).'});continue;
  }
  for(const node of journey.nodes){
   const existing=graph.nodes.find((m:any)=>m.id===node.id);
   if(!existing){graph.nodes.push(node);continue;}
   existing.phrases=[...new Set([...(existing.phrases||[]),...node.phrases])].slice(0,WEB_LIMITS.phrases);
   existing.follow_up_concepts=[...new Set([...(existing.follow_up_concepts||[]),...node.follow_up_concepts])].slice(0,6);
   if(node.needs_facts)existing.needs_facts=[...new Set([...(existing.needs_facts||[]),...node.needs_facts])].slice(0,JOURNEY_DEFAULTS.factsPerStep);
   existing.journey=node.journey;
  }
  for(const edge of newEdges){
   const taken=new Set(graph.edges.filter((m:any)=>m.from===edge.from).map((m:any)=>m.priority));
   let priority=edge.priority;while(taken.has(priority))priority++;
   let id=edge.id;for(let n=2;graph.edges.some((m:any)=>m.id===id);n++)id=edge.id.slice(0,60)+'-'+n;
   graph.edges.push({...edge,id,priority:Math.min(1000,priority)});
  }
  if(newRoute)graph.routes.push(journey.route);
  added.push({id:journey.route.id,label:journey.route.label,steps:journey.nodes.length,arrows:journey.edges.length,conversations:journey.conversations,merged:!newRoute,
   branches:journey.edges.filter((e:any)=>e.when).length,needs_facts:journey.nodes.filter((n:any)=>n.needs_facts).length});
 }
 return {graph,added,skipped};
}
