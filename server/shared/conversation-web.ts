// CH08 Conversation Web runtime. A published, versioned graph of reusable nodes and conditional edges.
// Conditions are declarative data: there is no customer or model code. Every graph is validated deeply
// before use; an invalid graph is never published or run. Business wording comes only from approved
// response variants whose evidence is current, tenant-owned and contains every figure the wording states.
import {currentFact,readState} from './conversation-state.ts';
import {tenantCapability} from './capabilities.ts';
import {meaningWords} from './instant-match.ts';
import {closingProblem} from './closing-message.ts';

export const CAPABILITY='conversation_web_v1';
export const LIMITS={nodes:200,edges:600,routes:40,phrases:20,variants:8,conditions:12,text:800,quote:800,hops:8,stack:5};
export const OPERATORS=['eq','neq','in','exists','missing','gt','lt','declined','unknown'];
export const INTENTS=['pricing','service','comparison','concern','availability','appointment','correction','topic_change','unknown_question','regulated_advice','other'];
const ID=/^[a-z][a-z0-9_-]{0,63}$/;
const CONCEPT=/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;

const isObject=(value:any)=>!!value&&typeof value==='object'&&!Array.isArray(value);
// 2026.12.16v0.81 (Paul, 16/12/2026: "the owner's word is approved"): a response the business wrote or saved in the
// Conversation Web editor is approved by the business itself. The server marks it when the business saves it
// (conversation-web-authoring.ts stampOwnerVariants: source 'owner', who and when), never from what a browser sends.
// It is said as written, prices included, with no quote from knowledge needed. Wording that reached the draft without
// the business saving it in the editor (imports, adopted suggestions) keeps the knowledge checks below.
export const OWNER_SOURCE='owner';
export const ownerVariant=(variant:any)=>!!variant&&typeof variant==='object'&&variant.source===OWNER_SOURCE;
const strings=(value:any,limit:number,max=200)=>Array.isArray(value)&&value.length<=limit&&value.every(item=>typeof item==='string'&&item.trim().length>0&&item.length<=max);

function validCondition(condition:any,path:string,errors:string[]){
 if(!isObject(condition)){errors.push(path+' must be a condition object.');return;}
 if(!CONCEPT.test(String(condition.fact||'')))errors.push(path+' uses an invalid concept "'+String(condition.fact||'')+'".');
 if(!OPERATORS.includes(condition.op))errors.push(path+' uses an unsupported operator "'+String(condition.op||'')+'".');
 if(['eq','neq','gt','lt'].includes(condition.op)&&!['string','number'].includes(typeof condition.value))errors.push(path+' needs a text or number value.');
 if(condition.op==='in'&&!strings(condition.value,20))errors.push(path+' needs a list of up to 20 values.');
 const extra=Object.keys(condition).filter(key=>!['fact','op','value'].includes(key));
 if(extra.length)errors.push(path+' has unsupported fields: '+extra.join(', ')+'.');
}

// Deep structural and tenant validation. Returns plain-language errors naming the affected item.
export function validateGraph(graph:any,{sourceIds=new Set<string>()}:{sourceIds?:Set<string>}={}){
 const errors:string[]=[];
 if(!isObject(graph))return {valid:false,errors:['The Conversation Web must be an object.']};
 const nodes=Array.isArray(graph.nodes)?graph.nodes:[],edges=Array.isArray(graph.edges)?graph.edges:[],routes=Array.isArray(graph.routes)?graph.routes:[];
 if(!nodes.length)errors.push('Add at least one node.');
 if(nodes.length>LIMITS.nodes)errors.push('Use at most '+LIMITS.nodes+' nodes.');
 if(edges.length>LIMITS.edges)errors.push('Use at most '+LIMITS.edges+' connections.');
 if(routes.length>LIMITS.routes)errors.push('Use at most '+LIMITS.routes+' routes.');
 const ids=new Set<string>();
 for(const [index,node] of nodes.entries()){
  const name='Node '+(node?.id||'#'+(index+1));
  if(!isObject(node)){errors.push(name+' must be an object.');continue;}
  if(!ID.test(String(node.id||'')))errors.push(name+' needs a lowercase ID.');
  if(ids.has(node.id))errors.push(name+' is duplicated.');ids.add(node.id);
  if(typeof node.purpose!=='string'||!node.purpose.trim()||node.purpose.length>LIMITS.text)errors.push(name+' needs a purpose.');
  if(node.intents!==undefined&&(!Array.isArray(node.intents)||node.intents.some((i:any)=>!INTENTS.includes(i))))errors.push(name+' has an unknown intent.');
  if(node.phrases!==undefined&&!strings(node.phrases,LIMITS.phrases))errors.push(name+' has too many or invalid example phrases.');
  for(const key of ['required_concepts','follow_up_concepts'])if(node[key]!==undefined&&(!Array.isArray(node[key])||node[key].some((c:any)=>!CONCEPT.test(String(c)))))errors.push(name+' has an invalid '+key.replace('_',' ')+'.');
  // P2-06: exit conditions say when a step's purpose is already met, so it is passed through rather than run as a
  // script; memory updates record workflow progress separately from anything the visitor said.
  if(node.exit!==undefined){if(!Array.isArray(node.exit)||node.exit.length>LIMITS.conditions)errors.push(name+' exit conditions must be a list of up to '+LIMITS.conditions+'.');else node.exit.forEach((c:any,i:number)=>validCondition(c,name+' exit condition '+(i+1),errors));}
  // v0.10: where the business dragged the step on its flowchart (display only).
  if(node.layout!==undefined&&!(isObject(node.layout)&&Object.keys(node.layout).every(k=>k==='x'||k==='y')&&[node.layout.x,node.layout.y].every((v:any)=>Number.isFinite(v)&&v>=0&&v<=20000)))errors.push(name+' has an invalid position.');
  // v0.10: what a booking request at this step leads to (the business's flow); empty uses the business-wide setting.
  if(node.outcome!==undefined&&!['','calendar','callback_request','booking_link'].includes(node.outcome))errors.push(name+' has an unknown booking outcome.');
  // 6.1.1: the optional closing message said once after the visitor completes this step's form, booking or callback.
  if(node.closing_message!==undefined){const problem=closingProblem(node.closing_message);if(problem)errors.push(name+': '+problem);}
  if(node.memory!==undefined&&(!Array.isArray(node.memory)||node.memory.length>LIMITS.conditions||node.memory.some((m:any)=>!isObject(m)||!/^[a-z][a-z0-9_]{0,40}$/.test(String(m.key||''))||typeof m.value!=='string'||!m.value.trim()||m.value.length>80)))errors.push(name+' has invalid memory updates.');
  if(node.entry!==undefined){if(!Array.isArray(node.entry)||node.entry.length>LIMITS.conditions)errors.push(name+' entry conditions must be a list of up to '+LIMITS.conditions+'.');else node.entry.forEach((c:any,i:number)=>validCondition(c,name+' entry condition '+(i+1),errors));}
  const variants=node.variants===undefined?[]:node.variants;
  if(!Array.isArray(variants)||variants.length>LIMITS.variants){errors.push(name+' can have at most '+LIMITS.variants+' response variants.');continue;}
  for(const [vi,variant] of variants.entries()){
   const vname=name+' response '+(variant?.id||vi+1);
   if(!isObject(variant)||typeof variant.text!=='string'||!variant.text.trim()||variant.text.length>LIMITS.text){errors.push(vname+' needs wording of up to '+LIMITS.text+' characters.');continue;}
   if(variant.evidence!==undefined&&(!Array.isArray(variant.evidence)||variant.evidence.some((e:any)=>!isObject(e)||typeof e.source_id!=='string'||typeof e.quote!=='string'||!e.quote.trim()||e.quote.length>LIMITS.quote)))errors.push(vname+' has invalid evidence.');
   if(variant.source!==undefined&&variant.source!==OWNER_SOURCE)errors.push(vname+' has an unknown source.');
   // 2026.12.16v0.81: the business's own wording is approved by the business (ownerVariant), so a figure in it needs no
   // quote and a source it once cited does not block it. Wording from imports or suggestions keeps both checks.
   if(!ownerVariant(variant))for(const e of Array.isArray(variant.evidence)?variant.evidence:[])if(isObject(e)&&typeof e.source_id==='string'&&!sourceIds.has(e.source_id))errors.push(vname+' cites a source that is not approved for this business ("'+e.source_id+'").');
   if(variant.required_conditions!==undefined&&!strings(variant.required_conditions,10,300))errors.push(vname+' has invalid required conditions.');
   if(!ownerVariant(variant)&&numbersIn(variant.text).length&&!(variant.evidence||[]).length)errors.push(vname+' states a figure without approved evidence.');
  }
 }
 const edgeIds=new Set<string>();const outgoing=new Map<string,any[]>();
 for(const [index,edge] of edges.entries()){
  const name='Connection '+(edge?.id||'#'+(index+1));
  if(!isObject(edge)){errors.push(name+' must be an object.');continue;}
  if(!ID.test(String(edge.id||'')))errors.push(name+' needs a lowercase ID.');
  if(edgeIds.has(edge.id))errors.push(name+' is duplicated.');edgeIds.add(edge.id);
  if(!ids.has(edge.from))errors.push(name+' starts at a missing node "'+String(edge.from||'')+'".');
  if(!ids.has(edge.to))errors.push(name+' points to a missing node "'+String(edge.to||'')+'".');
  if(!Number.isInteger(edge.priority)||edge.priority<0||edge.priority>1000)errors.push(name+' needs a whole-number priority from 0 to 1000.');
  if(edge.when!==undefined){if(!Array.isArray(edge.when)||edge.when.length>LIMITS.conditions)errors.push(name+' conditions must be a list of up to '+LIMITS.conditions+'.');else edge.when.forEach((c:any,i:number)=>validCondition(c,name+' condition '+(i+1),errors));}
  if(edge.on!==undefined&&!['visitor_input','automatic'].includes(edge.on))errors.push(name+' must move on visitor input or automatically.');
  const list=outgoing.get(edge.from)||[];list.push(edge);outgoing.set(edge.from,list);
 }
 for(const [from,list] of outgoing){
  const seen=new Map<number,string>();
  for(const edge of list){if(seen.has(edge.priority))errors.push('Connections '+seen.get(edge.priority)+' and '+edge.id+' from node '+from+' share priority '+edge.priority+'; give each a different priority.');else seen.set(edge.priority,edge.id);}
 }
 const routeIds=new Set<string>();
 for(const [index,route] of routes.entries()){
  const name='Route '+(route?.id||'#'+(index+1));
  if(!isObject(route)||!ID.test(String(route.id||''))){errors.push(name+' needs a lowercase ID.');continue;}
  if(routeIds.has(route.id))errors.push(name+' is duplicated.');routeIds.add(route.id);
  if(typeof route.label!=='string'||!route.label.trim()||route.label.length>80)errors.push(name+' needs a label.');
  if(!ids.has(route.entry))errors.push(name+' starts at a missing node "'+String(route.entry||'')+'".');
 }
 if(!routes.length&&nodes.length)errors.push('Add at least one route with an entry node.');
 // Every node must be reachable from some route entry.
 const reachable=new Set<string>(),queue=routes.map((r:any)=>r?.entry).filter((id:any)=>ids.has(id));
 while(queue.length){const id=queue.shift();if(reachable.has(id))continue;reachable.add(id);for(const edge of outgoing.get(id)||[])if(ids.has(edge.to))queue.push(edge.to);}
 for(const node of nodes)if(isObject(node)&&ids.has(node.id)&&!reachable.has(node.id))errors.push('Node '+node.id+' cannot be reached from any route.');
 // A loop must cross a visitor turn; automatic-only cycles could spin without progress.
 const automatic=new Map<string,string[]>();for(const edge of edges)if(isObject(edge)&&edge.on!=='visitor_input'&&ids.has(edge.from)&&ids.has(edge.to)){const list=automatic.get(edge.from)||[];list.push(edge.to);automatic.set(edge.from,list);}
 const state=new Map<string,number>();const cycle=(id:string,path:string[]):string[]|null=>{state.set(id,1);for(const next of automatic.get(id)||[]){if(state.get(next)===1)return [...path,id,next];if(!state.get(next)){const found=cycle(next,[...path,id]);if(found)return found;}}state.set(id,2);return null;};
 for(const id of ids){if(!state.get(id)){const found=cycle(id,[]);if(found){errors.push('Nodes '+found.slice(found.indexOf(found.at(-1))).join(' → ')+' form a loop with no visitor turn. Make one connection wait for visitor input.');break;}}}
 return {valid:errors.length===0,errors:[...new Set(errors)].slice(0,100)};
}

// memory.<key> reads workflow memory written by memory updates; every other name reads a visitor fact.
const factValue=(state:any,concept:string)=>{if(concept.startsWith('memory.')){const value=state?.web_memory?.[concept.slice(7)];return value===undefined?null:{value:String(value),status:'confirmed'};}const fact=state?.facts?.[concept];return fact?{value:String(fact.value??''),status:fact.status}:null;};
export function conditionHolds(condition:any,state:any){
 const fact=factValue(state,condition.fact),value=fact?.status==='confirmed'?fact.value:'';
 switch(condition.op){
  case 'exists':return !!value;
  case 'missing':return !value&&!['declined','unknown'].includes(fact?.status);
  case 'declined':return fact?.status==='declined';
  case 'unknown':return fact?.status==='unknown';
  case 'eq':return !!value&&value.toLowerCase()===String(condition.value).toLowerCase();
  case 'neq':return !!value&&value.toLowerCase()!==String(condition.value).toLowerCase();
  case 'in':return !!value&&condition.value.map((v:string)=>v.toLowerCase()).includes(value.toLowerCase());
  case 'gt':case 'lt':{const a=Number(String(value).replace(/[^0-9.-]/g,'')),b=Number(condition.value);if(!value||!Number.isFinite(a)||!Number.isFinite(b))return false;return condition.op==='gt'?a>b:a<b;}
  default:return false;
 }
}
export const allHold=(conditions:any[]|undefined,state:any)=>(conditions||[]).every(condition=>conditionHolds(condition,state));

// Content words only: stopwords and filler ("the", "you", "what", "do") are removed and plurals and common synonyms
// joined, the same reduction instant replies use (instant-match.ts), so "a" or "you" can never carry a match.
const tokens=(text:string)=>meaningWords(text);
export const ROUTE_ENTRY={sharedWords:2,sharedWithIntent:1};
// Which route a visitor message enters. Intent (validated against the fixed list) decides first; example
// phrases break ties by shared words. The choice is deterministic for the same input.
// 2026.12.02 audit: a route with example phrases is entered only when the message shares at least two content words
// with one of them, or one content word and a matching intent. A route with no example phrases is entered by its
// intent alone, as before, since it has no wording to share.
export function selectRoute(graph:any,{message='',intent='',intents=[] as string[],state=null}:any={}){
 const wanted=[intent,...intents].filter(item=>item&&INTENTS.includes(item));
 const nodes=new Map(graph.nodes.map((node:any)=>[node.id,node]));const words=tokens(message);
 let best:any=null;
 for(const route of graph.routes){
  const entry:any=nodes.get(route.entry);if(!entry||!allHold(entry.entry,state))continue;
  // The first intent in the message counts fully; a later one in the same message still counts, slightly less.
  const position=wanted.findIndex(item=>(entry.intents||[]).includes(item));
  const intentMatch=position<0?0:position===0?1:0.75;
  const phrases=(Array.isArray(entry.phrases)?entry.phrases:[]).filter((phrase:any)=>String(phrase||'').trim());
  let shared=0,overlap=0,whole=false;
  for(const phrase of phrases){
   const p=tokens(phrase);let common=0;for(const w of p)if(words.has(w))common++;
   shared=Math.max(shared,common);overlap=Math.max(overlap,p.size?common/p.size:0);
   // 2026.12.16v0.7: a phrase with one content word ("Do you do alterations?") could never be entered by its words,
   // since it can share at most one. Every content word of a phrase being in the message now counts too.
   if(p.size>0&&common===p.size)whole=true;
  }
  const enters=phrases.length?shared>=ROUTE_ENTRY.sharedWords||whole||(shared>=ROUTE_ENTRY.sharedWithIntent&&intentMatch>0):intentMatch>0;
  if(!enters)continue;
  const score=intentMatch*2+overlap;
  if(score>0&&(!best||score>best.score))best={route,score};
 }
 return best?.route||null;
}

// Follow edges from a node. Highest priority first; first edge whose conditions hold wins. Automatic edges
// continue; a visitor-input edge stops traversal until the next turn. Bounded to LIMITS.hops.
export function advance(graph:any,nodeId:string,state:any,{visitorInput=false}={}){
 const nodes=new Map(graph.nodes.map((node:any)=>[node.id,node]));let current=nodeId,hops=0,input=visitorInput;const path=[current];
 while(hops<LIMITS.hops){
  const here:any=nodes.get(current),satisfied=Array.isArray(here?.exit)&&here.exit.length>0&&allHold(here.exit,state);
  const options=graph.edges.filter((edge:any)=>edge.from===current&&(input||satisfied||edge.on!=='visitor_input')).sort((a:any,b:any)=>b.priority-a.priority);
  const edge=options.find((option:any)=>allHold(option.when,state)&&allHold((nodes.get(option.to) as any)?.entry,state));
  if(!edge)break;
  current=edge.to;path.push(current);hops++;
  if(edge.on==='visitor_input'&&!satisfied)input=false;
 }
 return {node:nodes.get(current),path,bounded:hops>=LIMITS.hops};
}

// Follow-up concepts this node may ask next, minus anything already settled.
export function allowedFollowUps(node:any,state:any){
 const facts=state?.facts||{};
 return (node?.follow_up_concepts||[]).filter((concept:string)=>!['confirmed','declined','unknown'].includes(facts[concept]?.status));
}

// Side questions suspend the active route; the stack is bounded and resumes the most recent route.
export function suspendRoute(stack:any[],entry:{route:string,node:string}){return [...(Array.isArray(stack)?stack:[]).filter(item=>item.route!==entry.route),entry].slice(-LIMITS.stack);}
export function resumeRoute(stack:any[]){const list=Array.isArray(stack)?stack:[];return {resume:list.at(-1)||null,stack:list.slice(0,-1)};}

// --- Approved response variants -------------------------------------------------------------------------
export function numbersIn(text:string){return [...String(text||'').matchAll(/[£$€]?\s?\d[\d,]*(?:\.\d+)?%?/g)].map(match=>match[0].replace(/\s+/g,'').replace(/,/g,'')).filter(value=>/\d/.test(value));}

// One validator for a customer-edited variant and a model proposal. Evidence must come from this tenant's
// active approved sources and appear in them verbatim; every figure in the wording must appear in the
// evidence; required conditions must be stated in the wording.
export function validateVariant(variant:any,{sources=[] as any[],chunks=[] as any[]}={}){
 const reasons:string[]=[];
 // 2026.12.16v0.81: the business's own wording needs no evidence; its required conditions are still checked.
 if(ownerVariant(variant)){
  for(const condition of variant?.required_conditions||[])if(!String(variant.text).toLowerCase().includes(String(condition).toLowerCase()))reasons.push('missing_condition:'+condition);
  return {valid:reasons.length===0,reasons};
 }
 const active=new Map(sources.filter(s=>s.approved===true&&!s.archived&&s.status==='ready').map(s=>[s.id,s]));
 const evidence=Array.isArray(variant?.evidence)?variant.evidence:[];
 for(const item of evidence){
  if(!active.has(item.source_id)){reasons.push('source_inactive');continue;}
  const text=chunks.filter(c=>c.source_id===item.source_id).map(c=>String(c.content||'')).join('\n')+'\n'+String((active.get(item.source_id) as any)?.content||'');
  if(!text.includes(String(item.quote)))reasons.push('quote_not_in_source');
 }
 const quoted=numbersIn(evidence.map((e:any)=>e.quote).join(' '));
 for(const figure of numbersIn(variant?.text))if(!quoted.some(q=>q.replace(/[£$€%]/g,'')===figure.replace(/[£$€%]/g,'')))reasons.push('unsupported_figure:'+figure);
 for(const condition of variant?.required_conditions||[])if(!String(variant.text).toLowerCase().includes(String(condition).toLowerCase()))reasons.push('missing_condition:'+condition);
 if(numbersIn(variant?.text).length&&!evidence.length)reasons.push('no_evidence');
 return {valid:reasons.length===0,reasons:[...new Set(reasons)]};
}

// Pick a valid variant for this turn. Rotation varies tone across turns; it never changes the approved meaning.
export function selectVariant(node:any,{sources,chunks,turn=0}:any){
 const valid=(node?.variants||[]).filter((variant:any)=>validateVariant(variant,{sources,chunks}).valid);
 return valid.length?valid[Math.abs(Number(turn)||0)%valid.length]:null;
}

// Existing published supporting answers become variants backed by their enquiry-bank knowledge record.
export function variantsFromSupportingAnswers(config:any,workspaceId:string){
 if(!config||config.version<1||config.meta?.workspace_id!==workspaceId)return [];
 return (config.questions||[]).filter((q:any)=>q.enabled!==false&&String(q.supporting_answer||'').trim()).map((q:any)=>{
  const text=String(q.supporting_answer).trim().slice(0,800);
  return {id:'bank_'+q.key,node_hint:q.key,text,evidence:[{source_id:'bank_'+config.version+'_'+q.key,quote:text}]};
 });
}

// Runtime state for the active route, kept on the shared conversation record.
export function webPosition(conversation:any){
 const raw=readState(conversation) as any;const web=raw.web||{};
 return {version:Number(web.version)||0,route:String(web.route||''),node:String(web.node||''),stack:Array.isArray(web.stack)?web.stack:[]};
}
// Spec v3.1 FLOW-04: a stored position never points at a step the graph no longer has. A conversation is pinned to the
// version it started on, so this only matters if a record is edited by hand or a pinned version is replaced; the
// visitor then restarts the route at its entry step, or leaves the route if that is gone too.
export function guardPosition(graph:any,position:any){
 const ids=new Set((graph?.nodes||[]).map((n:any)=>n.id));
 if(!position?.node||ids.has(position.node))return position;
 const route=(graph?.routes||[]).find((r:any)=>r.id===position.route&&ids.has(r.entry));
 return route?{...position,node:route.entry,stack:(position.stack||[]).filter((s:any)=>ids.has(s?.node))}:{...position,route:'',node:'',stack:(position.stack||[]).filter((s:any)=>ids.has(s?.node))};
}
export function setWebPosition(state:any,position:any){return {...state,web:{version:position.version,route:position.route,node:position.node,stack:position.stack||[]},state_version:(Number(state.state_version)||0)+1};}

export const webEnabled=(workspace:any,config:any)=>tenantCapability(workspace,CAPABILITY)&&isObject(config?.meta?.conversation_web);
export {currentFact};

// Deterministic first-pass intent from the visitor's words. A model may propose an intent later; this list
// is the only set the runtime accepts.
export function classifyIntent(message:string){
 const text=String(message||'').toLowerCase();
 if(/\b(?:actually|instead|i meant|correction|change (?:that|it|my))\b/.test(text))return 'correction';
 if(/\b(?:legal|lawyer|solicitor|medical|diagnos|tax advice|financial advice|should i (?:sue|sign|invest))\b/.test(text))return 'regulated_advice';
 if(/\b(?:how much|price|prices|cost|costs|fee|fees|quote|budget|£)\b/.test(text))return 'pricing';
 if(/\b(?:book|booking|appointment|arrange|call me|call back|callback|speak to)\b/.test(text))return 'appointment';
 if(/\b(?:available|availability|free on|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week|tomorrow)\b/.test(text))return 'availability';
 if(/\b(?:compare|comparison|difference|better|which (?:one|option))\b/.test(text))return 'comparison';
 if(/\b(?:worried|concern|concerned|problem|issue|risk)\b/.test(text))return 'concern';
 if(/\b(?:before that|by the way|also|another question)\b/.test(text))return 'topic_change';
 if(/\b(?:do you|can you|help with|offer|provide)\b/.test(text))return 'service';
 return 'other';
}

// P2-06 every intent in one message, in the order the rules find them, without duplicates.
export function classifyIntents(message:string){
 const parts=String(message||'').split(/(?<=[.!?])\s+|\s+(?:and also|also|and then|but)\s+/i).filter(part=>part.trim());
 // In the order the visitor said them; the whole message is a fallback when no part has a recognisable intent.
 const found:string[]=[];for(const part of [...parts,message]){const intent=classifyIntent(part);if(intent!=='other'&&!found.includes(intent))found.push(intent);}
 return found.length?found:['other'];
}
// Record a node's memory updates in workflow memory (never as visitor facts).
export function applyMemory(state:any,node:any){
 const updates=Array.isArray(node?.memory)?node.memory:[];if(!updates.length)return state;
 return {...state,web_memory:{...(state?.web_memory||{}),...Object.fromEntries(updates.map((m:any)=>[m.key,m.value]))},state_version:(Number(state?.state_version)||0)+1};
}
// Spec v3.2 D2: what the visitor's latest message asks about, kept in workflow memory as memory.visitor_asked so a
// branch built from uploaded conversations ("if the visitor asks about prices") can be followed. Set before advance().
export function noteVisitorAsked(state:any,message:string){
 return {...state,web_memory:{...(state?.web_memory||{}),visitor_asked:classifyIntent(message)},state_version:(Number(state?.state_version)||0)+1};
}
// A finished side route hands back to the most recent suspended route.
export const finished=(graph:any,nodeId:string)=>!graph.edges.some((edge:any)=>edge.from===nodeId);
