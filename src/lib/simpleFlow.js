// Build 6.1 (Paul's feedback 16/12/2026): the simple flow editor. Every flow is read as
//   Trigger (what the visitor says, a few example phrasings)
//   -> Preferred response (what the assistant says first)
//   -> optional follow-on steps (each a short response or question, optionally with a next step such as offering
//      an appointment).
// This is another reading of the SAME saved Conversation Web graph ({routes,nodes,edges}); nothing new is stored and
// the runtime is unchanged:
//   route.label                      the flow's name
//   route.entry node .phrases        the trigger phrasings (route matching reads these, as before)
//   entry node .variants[0].text     the preferred response (the approved wording the runtime says)
//   entry node .outcome              the preferred response's next step (calendar, callback_request, booking_link)
//   follow-on step i                 the i-th node after the entry, joined by one plain visitor_input edge each;
//                                    its .variants[0].text is what it says or asks, its .outcome its next step
// Every other field on a node (intents, follow_up_concepts, exit, linked replies, examples, further variants, layout)
// is kept exactly as it was. Flows with branches, conditions or shared steps (built in the flowchart or imported from
// uploaded conversations) are still read: their trigger and preferred response can be edited here and their later
// steps stay as they are, edited under More options. Pure functions, so they are tested without a browser.
import {addRoute,wrapText,importedResponse} from './conversationFlow.js';
import {closingProblem} from './closingMessage.js';

export const SIMPLE_LIMITS={triggers:20,trigger:200,text:800,steps:8,name:80};
// The next step a response can lead to. Values are the node outcomes the runtime already reads.
export const NEXT_ACTIONS=[
 {value:'',label:'Nothing more: wait for the visitor'},
 {value:'calendar',label:'Offer an appointment'},
 {value:'callback_request',label:'Arrange a callback'},
 {value:'booking_link',label:'Send my booking link'},
];
export const actionLabel=value=>(NEXT_ACTIONS.find(item=>item.value===(value||''))||NEXT_ACTIONS[0]).label;
const ACTION_VALUES=new Set(NEXT_ACTIONS.map(item=>item.value));
export const numbersIn=text=>[...String(text||'').matchAll(/[£$€]?\s?\d[\d,]*(?:\.\d+)?%?/g)].map(m=>m[0].replace(/\s+/g,'').replace(/,/g,'')).filter(v=>/\d/.test(v));

const uniqueId=(taken,base)=>{let n=1,id=base;while(taken.has(id))id=base+'_'+(++n);return id;};
const conditionsOf=edge=>Array.isArray(edge?.when)?edge.when:[];
const firstText=node=>String((node?.variants||[])[0]?.text??'');
const firstEvidence=node=>Array.isArray((node?.variants||[])[0]?.evidence)?node.variants[0].evidence:[];
const derivedPurpose=text=>wrapText(text,60,1)[0]||'';
const TEMPLATE=new Set(['','New step','New first step','Follow-on step']);

// The steps after the entry, when the flow is a straight line: each step has at most one way on, with no condition,
// is reached only from the step before it and by no other flow, and has no entry conditions of its own. Otherwise
// null, and the flow is "branched".
function chainFrom(graph,entry){
 const nodes=new Map((graph?.nodes||[]).map(node=>[node.id,node])),edges=graph?.edges||[];
 const otherEntries=new Set((graph?.routes||[]).map(route=>route.entry).filter(id=>id!==entry));
 const chain=[];const seen=new Set([entry]);let current=entry;
 for(;;){
  const out=edges.filter(edge=>edge.from===current);
  if(!out.length)return chain;
  if(out.length>1||conditionsOf(out[0]).length)return null;
  const next=out[0].to;
  if(!nodes.has(next)||seen.has(next)||otherEntries.has(next))return null;
  if(edges.filter(edge=>edge.to===next).length>1)return null;
  if(Array.isArray(nodes.get(next).entry)&&nodes.get(next).entry.length)return null;
  seen.add(next);chain.push(next);current=next;
 }
}

// The flow behind one conversation (route), by its entry step. Returns null when there is no such route.
export function readFlow(graph,entry){
 const route=(graph?.routes||[]).find(item=>item.entry===entry);
 const nodes=new Map((graph?.nodes||[]).map(node=>[node.id,node]));
 const first=nodes.get(entry);
 if(!route||!first)return null;
 const chain=chainFrom(graph,entry);
 const step=id=>{const node=nodes.get(id);return {nodeId:id,text:firstText(node),action:node?.outcome||'',evidence:firstEvidence(node),purpose:String(node?.purpose||''),
  asks:(node?.follow_up_concepts||[]).length>0,closing:String(node?.closing_message||'')};};
 return {routeId:route.id,entry,name:String(route.label||''),triggers:Array.isArray(first.phrases)?[...first.phrases]:[],
  // 2026.12.16v0.7.1: an uploaded instant-reply row's suggested response is shown as the preferred response, because
  // that is what the assistant says once published (imported marks it, so the editor can say where it came from).
  response:{text:firstText(first)||importedResponse(first),evidence:firstEvidence(first),...(!firstText(first)&&importedResponse(first)?{imported:true}:{})},action:first.outcome||'',closing:String(first.closing_message||''),
  examples:importedResponse(first)?[]:(first.examples||[]).map(example=>String(example?.text||'')).filter(Boolean).slice(0,3),
  steps:chain?chain.map(step):[],branched:!chain,laterSteps:chain?0:reachable(graph,entry).length-1};
}
function reachable(graph,entry){
 const seen=[],queue=[entry];
 while(queue.length){const id=queue.shift();if(seen.includes(id))continue;seen.push(id);for(const edge of graph?.edges||[])if(edge.from===id)queue.push(edge.to);}
 return seen;
}

// Put a response's wording on a node: the first variant's text changes and everything else on it is kept. An empty
// response removes that first variant (the assistant then answers from approved knowledge, as before).
function withWording(node,text,evidence){
 const variants=Array.isArray(node.variants)?node.variants:[];
 const wording=String(text??'');
 const first=variants[0]||{id:'v1'};
 // 2026.12.16v0.7.2: clearing an uploaded instant-reply row's suggested response removes it. The row's wording is kept
 // as examples, and the runtime uses those as the preferred response while no response of its own exists, so they are
 // dropped; the assistant then answers from approved knowledge, as the editor says.
 if(!wording.trim()&&!variants.length&&importedResponse(node)){const rest={...node};delete rest.examples;return rest;}
 // Unchanged wording and evidence leave the node exactly as it was (an old flow saved through here is not rewritten).
 if(wording===firstText(node)&&(evidence===undefined||JSON.stringify(evidence)===JSON.stringify(firstEvidence(node))))return node;
 // An imported row's suggested response shown unchanged stays as it was imported (it is not rewritten into a response).
 if(!variants.length&&wording&&wording===importedResponse(node)&&(evidence===undefined||!evidence.length))return node;
 if(!wording.trim())return {...node,variants:variants.slice(1)};
 const ids=new Set(variants.slice(1).map(v=>v?.id));
 // v0.14.1: new wording with no evidence given drops the old evidence: a quote backed the old wording, not the new one.
 const keptEvidence=evidence!==undefined?evidence:wording===firstText(node)&&Array.isArray(first.evidence)?first.evidence:[];
 return {...node,variants:[{...first,id:first.id&&!ids.has(first.id)?first.id:uniqueId(ids,'v1'),text:wording.slice(0,SIMPLE_LIMITS.text),evidence:keptEvidence},...variants.slice(1)]};
}
function withAction(node,action){
 const value=ACTION_VALUES.has(action||'')?action||'':node.outcome||'';
 if(value===(node.outcome||''))return node;
 const next={...node};if(value)next.outcome=value;else delete next.outcome;return next;
}
// 6.1.1: the step's optional closing message (node.closing_message), said once after the visitor completes its form,
// booking or callback. Blank removes it; unchanged leaves the node exactly as it was.
function withClosing(node,closing){
 if(closing===undefined)return node;
 const value=String(closing??'');
 if(value===String(node.closing_message??''))return node;
 const next={...node};if(value.trim())next.closing_message=value;else delete next.closing_message;return next;
}
const cleanTriggers=list=>[...new Set((Array.isArray(list)?list:[]).map(item=>String(item||'').trim().slice(0,SIMPLE_LIMITS.trigger)).filter(Boolean))].slice(0,SIMPLE_LIMITS.triggers);

// Write a flow back into the graph. Only the route, its entry step and (for a straight-line flow) its follow-on steps
// change; every other route, step and connection is untouched. Steps removed here are removed with their connections;
// new steps get new ids. Returns the new graph.
export function writeFlow(graph,flow){
 const base={routes:[],nodes:[],edges:[],...graph};
 const route=base.routes.find(item=>item.id===flow.routeId)||base.routes.find(item=>item.entry===flow.entry);
 if(!route)return base;
 const entry=route.entry,before=readFlow(base,entry);
 const name=String(flow.name??route.label).slice(0,SIMPLE_LIMITS.name);
 let nodes=base.nodes.map(node=>{
  if(node.id!==entry)return node;
  const triggers=cleanTriggers(flow.triggers??node.phrases);
  let next=JSON.stringify(triggers)===JSON.stringify(node.phrases||[])?node:{...node,phrases:triggers};
  if(flow.response)next=withWording(next,flow.response.text,flow.response.evidence);
  if(flow.action!==undefined)next=withAction(next,flow.action);
  next=withClosing(next,flow.closing);
  if(!String(next.purpose||'').trim())next={...next,purpose:('Start: '+(name.trim()||'New conversation')).slice(0,200)};
  return next;
 });
 let edges=base.edges;
 const routes=base.routes.map(item=>item.id===route.id?{...item,label:name}:item);
 if(before&&!before.branched&&Array.isArray(flow.steps)){
  const oldChain=before.steps.map(step=>step.nodeId);
  const wanted=flow.steps.slice(0,SIMPLE_LIMITS.steps);
  const taken=new Set(nodes.map(node=>node.id));
  const ids=[];
  for(const step of wanted){
   const existing=step.nodeId&&oldChain.includes(step.nodeId)?nodes.find(node=>node.id===step.nodeId):null;
   const id=existing?existing.id:uniqueId(taken,'step_'+(taken.size+1));taken.add(id);ids.push(id);
   const oldText=existing?firstText(existing):'';
   let node=existing||{id,purpose:'Follow-on step',phrases:[],follow_up_concepts:[],variants:[]};
   // A step keeps its own wording when the simple editor leaves it alone: a question step built in the flowchart
   // (no wording, a detail to ask for) is not given an empty variant.
   const evidenceChanged=step.evidence!==undefined&&existing&&JSON.stringify(step.evidence)!==JSON.stringify(firstEvidence(existing));
   if(step.text!==undefined&&(String(step.text)!==oldText||!existing||evidenceChanged))node=withWording(node,step.text,step.evidence);
   node=withAction(node,step.action);
   node=withClosing(node,step.closing);
   const purpose=String(node.purpose||'').trim();
   if((!existing||String(step.text??'')!==oldText)&&(TEMPLATE.has(purpose)||(oldText&&purpose===derivedPurpose(oldText))))node={...node,purpose:derivedPurpose(step.text)||'Follow-on step'};
   if(existing)nodes=nodes.map(item=>item.id===id?node:item);else nodes=[...nodes,node];
  }
  const removed=new Set(oldChain.filter(id=>!ids.includes(id)));
  nodes=nodes.filter(node=>!removed.has(node.id));
  // The chain's connections are rebuilt in the new order. A connection that already joined the same two steps is
  // kept as it was (its id, priority and when it moves on); new ones move on after the visitor replies.
  const inChain=new Set([entry,...oldChain]);
  const previous=edges.filter(edge=>inChain.has(edge.from));
  const others=edges.filter(edge=>!inChain.has(edge.from)&&!removed.has(edge.to));
  const edgeIds=new Set(others.map(edge=>edge.id)),chainEdges=[];
  const order=[entry,...ids];
  for(let i=0;i<order.length-1;i++){
   const kept=previous.find(edge=>edge.from===order[i]&&edge.to===order[i+1]&&!edgeIds.has(edge.id));
   const edge=kept||{id:uniqueId(edgeIds,('to_'+order[i+1]).slice(0,60)),from:order[i],to:order[i+1],priority:0,on:'visitor_input'};
   edgeIds.add(edge.id);chainEdges.push(edge);
  }
  // The same connections as before keep their place in the list, so an untouched flow saves exactly as it was.
  const same=chainEdges.length===previous.length&&chainEdges.every(edge=>previous.includes(edge));
  if(!same||others.length+previous.length!==edges.length)edges=[...others,...chainEdges];
 }
 return {...base,routes,nodes,edges};
}

// A new flow (from the editor's Add a conversation, or from the Build with AI wizard) added to the graph as its own
// route. Returns {graph,entry}.
export function addFlow(graph,flow){
 const {graph:withRoute,id}=addRoute({routes:[],nodes:[],edges:[],...graph},String(flow?.name||'New conversation').trim()||'New conversation');
 const route=withRoute.routes.find(item=>item.entry===id);
 const steps=(flow?.steps||[]).map(step=>({text:step.text,action:step.action,evidence:step.evidence,closing:step.closing}));
 return {graph:writeFlow(withRoute,{...flow,routeId:route.id,entry:id,steps}),entry:id};
}

// What stops a flow being saved, in plain words. A new flow needs a name, at least one trigger phrase and a preferred
// response; an existing flow only needs its name (older flows may answer from approved knowledge with no wording).
// v0.14.1: `saved` is the same flow as last saved (readFlow of the saved graph). Only follow-on steps that are new or
// whose wording changed since then are checked, so a step built in the flowchart with no wording (for example one that
// only offers an appointment) that the business has not touched never blocks saving. Without `saved`, a new flow
// checks every step and an existing flow checks only steps not yet saved (no nodeId).
export function flowProblems(flow,{isNew=false,saved=null}={}){
 const problems=[];
 const name=String(flow?.name||'').trim();
 if(name.length<2)problems.push('Give the flow a name, for example "Bringing guests to an appointment".');
 if(isNew&&!cleanTriggers(flow?.triggers).length)problems.push('Add at least one thing a visitor might say.');
 if(isNew&&!String(flow?.response?.text||'').trim())problems.push('Add the preferred response.');
 const savedText=new Map((saved?.steps||[]).map(step=>[step.nodeId,String(step.text||'')]));
 const touched=step=>isNew||!step.nodeId||(saved?!savedText.has(step.nodeId)||savedText.get(step.nodeId)!==String(step.text||''):false);
 if((flow?.steps||[]).some(step=>touched(step)&&!String(step.text||'').trim()&&!step.asks))problems.push('Each follow-on step needs wording, or remove the empty step.');
 const closing=[flow?.closing,...(flow?.steps||[]).map(step=>step.closing)].map(closingProblem).find(Boolean);
 if(closing)problems.push(closing);
 return problems;
}
// 2026.12.16v0.84 (Paul: the owner's word is approved): a response that states a figure is said exactly as written, so
// the editor only asks the business to check it. No source or quote is needed (the server notes any figure that is not
// in approved knowledge under Worth a check). evidence is kept in the signature for older callers.
// 2026.12.16v0.86: wording drafted for the business (Build with AI, a suggestion) and left unchanged is not its own, so
// the note says so too.
export function figureNote(text,evidence){
 void evidence;
 const figures=[...new Set(numbersIn(text))];if(!figures.length)return '';
 return 'This mentions '+figures.join(', ')+'. Wording you write or change is said exactly as written, prices included, so check '+(figures.length===1?'it is':'they are')+' right. Wording drafted for you and left unchanged is used only while your approved knowledge backs '+(figures.length===1?'that figure':'those figures')+'.';
}
