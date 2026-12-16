// v0.10 visual flow designer: layout and plain-English editing for a business's Conversation Web. Pure functions, so
// the layout and every edit can be tested without a browser. The graph shape is unchanged (routes, nodes, edges), so
// the runtime, validation and publishing rules are exactly the same as before.

export const BOX={width:200,height:76,gapX:130,gapY:32,bandGap:28,labelWidth:170};

// Details a step can ask for, in the business's words. Codes stay internal.
export const CONCEPT_LABELS={
 'service.need':'What they are looking for','service.product':'Product or service','service.intended_use':'What it is for',
 'purchase.stage':'How ready they are to buy','purchase.timeframe':'When they need it','purchase.budget':'Budget',
 'contact.name':'Name','contact.email':'Email address','contact.phone':'Phone number','contact.company':'Business name',
 'booking.preferred_time':'Preferred appointment time','booking.meeting_format':'Type of appointment','handoff.notes':'Anything else for the team',
 'custom.size':'Size','memory.visitor_asked':'What the visitor asked about',
};
// Spec v3.2 D2: branches built from uploaded conversations follow what the visitor asked about, in plain words.
export const ASKED_ABOUT={pricing:'prices',service:'what is offered',comparison:'comparing options',concern:'a worry or problem',availability:'availability',appointment:'booking an appointment',
 correction:'a correction',topic_change:'something else',unknown_question:'an unusual question',regulated_advice:'advice the business cannot give',other:'something else'};
export function conceptLabel(concept){
 const key=String(concept||'');
 if(CONCEPT_LABELS[key])return CONCEPT_LABELS[key];
 const tail=key.split('.').slice(1).join(' ').replace(/_/g,' ').trim();
 return tail?tail[0].toUpperCase()+tail.slice(1):key;
}
// A business's own detail ("Wedding date") becomes a stable code (custom.wedding_date).
export function conceptFromLabel(label){
 const slug=String(label||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,60);
 if(!slug)return '';
 const known=Object.entries(CONCEPT_LABELS).find(([,text])=>text.toLowerCase()===String(label).trim().toLowerCase());
 return known?known[0]:'custom.'+(/^[a-z]/.test(slug)?slug:'d_'+slug);
}
export function conceptOptions(graph){
 const used=new Set(Object.keys(CONCEPT_LABELS));
 for(const node of graph?.nodes||[])for(const concept of [...(node.follow_up_concepts||[]),...(node.exit||[]).map(c=>c.fact)])if(concept&&!String(concept).startsWith('memory.'))used.add(concept);
 return [...used].map(value=>({value,label:conceptLabel(value)})).sort((a,b)=>a.label.localeCompare(b.label));
}

// A step's outcome works within How appointment requests are handled, the one business-wide setting with three options
// (booking options, 09/12/2026). The step offers the same three: Collect details for my team (the enquiry form, no times
// on this step), Offer times (only while Book into our diary is chosen) and Send my booking link (needs a saved booking
// link; not while Enquiry form only is chosen). Under Enquiry form only no step offers times or a link. A step that
// cannot do what it asks gets the enquiry form, so a visitor always has a way to book.
export const OUTCOME_LABELS={'':'Use my business-wide booking setting',callback_request:'Collect details for my team (enquiry form, no times on this step)',calendar:'Offer times (only while Book into our diary is chosen)',booking_link:'Send my booking link (needs your saved link; not under Enquiry form only)'};

// Plain English for a connection's conditions.
export function describeConditions(when){
 if((Array.isArray(when)?when:[]).some(c=>c?.fact===CHOOSE_CONCEPT))return CHOOSE_LABEL+': this branch is not taken until you do';
 const parts=(Array.isArray(when)?when:[]).map(c=>{
  const what=conceptLabel(c.fact);
  if(c.fact==='memory.visitor_asked'&&c.op==='eq')return 'the visitor asks about '+(ASKED_ABOUT[c.value]||String(c.value||'').replace(/_/g,' '));
  switch(c.op){case 'exists':return what+' is known';case 'missing':return what+' is not known yet';case 'declined':return 'they declined to give '+what.toLowerCase();
   case 'unknown':return 'they don’t know '+what.toLowerCase();case 'eq':return what+' is '+c.value;case 'neq':return what+' is not '+c.value;
   case 'in':return what+' is one of '+(c.value||[]).join(', ');case 'gt':return what+' is more than '+c.value;case 'lt':return what+' is less than '+c.value;default:return what;}
 });
 return parts.length?'If '+parts.join(' and '):'';
}

// Layout: each route is a horizontal band, steps placed left to right by distance from the route's first step.
// A step shared by several routes is drawn once, in the first route that reaches it.
// A position the business set by dragging a step (stored on the step as layout {x,y}).
export const savedPosition=node=>node?.layout&&Number.isFinite(node.layout.x)&&Number.isFinite(node.layout.y)?{x:Math.max(0,node.layout.x),y:Math.max(0,node.layout.y)}:null;
export function flowLayout(graph){
 const nodes=new Map((graph?.nodes||[]).map(node=>[node.id,node])),edges=graph?.edges||[];
 const placed=new Map(),bands=[];let top=0;
 for(const route of graph?.routes||[]){
  const columns=new Map(),queue=[[route.entry,0]],seen=new Set();
  while(queue.length){
   const [id,depth]=queue.shift();if(seen.has(id)||!nodes.has(id)||placed.has(id))continue;seen.add(id);
   const column=columns.get(depth)||[];column.push(id);columns.set(depth,column);
   for(const edge of edges.filter(e=>e.from===id).sort((a,b)=>b.priority-a.priority))queue.push([edge.to,depth+1]);
  }
  const rows=Math.max(1,...[...columns.values()].map(c=>c.length));
  const height=rows*BOX.height+(rows-1)*BOX.gapY;
  for(const [depth,ids] of columns)ids.forEach((id,row)=>{const saved=savedPosition(nodes.get(id));placed.set(id,{id,route:route.id,x:saved?saved.x:BOX.labelWidth+depth*(BOX.width+BOX.gapX),y:saved?saved.y:top+row*(BOX.height+BOX.gapY)});});
  // A band wraps its steps, including any the business has dragged elsewhere.
  const mine=[...placed.values()].filter(box=>box.route===route.id);
  const bandTop=Math.min(top,...mine.map(box=>box.y)),bandBottom=Math.max(top+height,...mine.map(box=>box.y+BOX.height));
  bands.push({route,y:bandTop,height:bandBottom-bandTop});
  top=Math.max(top+height,bandBottom)+BOX.bandGap;
 }
 // Steps no route reaches (still being built) go in a final band so they are never hidden.
 const loose=[...nodes.keys()].filter(id=>!placed.has(id));
 if(loose.length){loose.forEach((id,i)=>{const saved=savedPosition(nodes.get(id));placed.set(id,{id,route:'',x:saved?saved.x:BOX.labelWidth+i*(BOX.width+BOX.gapX),y:saved?saved.y:top});});bands.push({route:{id:'',label:'Not connected yet'},y:top,height:BOX.height});top+=BOX.height+BOX.bandGap;}
 const boxes=[...placed.values()].map(box=>({...box,node:nodes.get(box.id)}));
 const lines=edges.filter(e=>placed.has(e.from)&&placed.has(e.to)).map(edge=>{
  const a=placed.get(edge.from),b=placed.get(edge.to),back=b.x<=a.x;
  const x1=a.x+BOX.width,y1=a.y+BOX.height/2,x2=back?b.x+BOX.width/2:b.x,y2=back?b.y+BOX.height:b.y+BOX.height/2;
  const path=back?`M${x1},${y1} C${x1+40},${y1} ${x2},${y2+50} ${x2},${y2}`:`M${x1},${y1} C${(x1+x2)/2},${y1} ${(x1+x2)/2},${y2} ${x2},${y2}`;
  return {edge,path,label:describeConditions(edge.when),labelX:back?x2:(x1+x2)/2,labelY:back?y2+60:y2-4};
 });
 const width=Math.max(BOX.labelWidth+BOX.width,...boxes.map(b=>b.x+BOX.width))+40;
 return {boxes,lines,bands,width,height:Math.max(top,BOX.height,...boxes.map(b=>b.y+BOX.height+BOX.bandGap))};
}

const uniqueId=(taken,base)=>{let n=1,id=base;while(taken.has(id))id=base+'_'+(++n);return id;};
const nextPriority=(graph,from)=>Math.max(-10,...(graph.edges||[]).filter(e=>e.from===from).map(e=>e.priority))+10;

// Add a step after an existing one (the visitor's next message moves the conversation on).
export function addStepAfter(graph,fromId,purpose='New step'){
 const taken=new Set((graph.nodes||[]).map(n=>n.id)),edgeIds=new Set((graph.edges||[]).map(e=>e.id));
 const id=uniqueId(taken,'step_'+((graph.nodes||[]).length+1));
 const node={id,purpose,phrases:[],follow_up_concepts:[],variants:[]};
 const edges=[...(graph.edges||[])];
 if(fromId)edges.push({id:uniqueId(edgeIds,'to_'+id),from:fromId,to:id,priority:Math.min(1000,nextPriority(graph,fromId)),on:'visitor_input'});
 return {graph:{...graph,nodes:[...(graph.nodes||[]),node],edges},id};
}
// Add a new route ("When a visitor asks about …") with its first step.
export function addRoute(graph,label='New conversation'){
 const routes=graph.routes||[],taken=new Set(routes.map(r=>r.id));
 const {graph:withStep,id}=addStepAfter(graph,null,'Start: '+label);
 const routeId=uniqueId(taken,'route_'+(routes.length+1));
 return {graph:{...withStep,routes:[...routes,{id:routeId,label:String(label).slice(0,80),entry:id}]},id};
}
// Remove a step and keep the flow joined up: whatever led into it now leads to whatever came after it.
export function removeStep(graph,id){
 const incoming=(graph.edges||[]).filter(e=>e.to===id&&e.from!==id),outgoing=(graph.edges||[]).filter(e=>e.from===id&&e.to!==id);
 let edges=(graph.edges||[]).filter(e=>e.from!==id&&e.to!==id);
 const edgeIds=new Set(edges.map(e=>e.id));
 for(const into of incoming)for(const out of outgoing){
  if(edges.some(e=>e.from===into.from&&e.to===out.to))continue;
  const priority=Math.min(1000,Math.max(-10,...edges.filter(e=>e.from===into.from).map(e=>e.priority))+10);
  const edgeId=uniqueId(edgeIds,into.id);edgeIds.add(edgeId);
  edges.push({...into,id:edgeId,to:out.to,priority});
 }
 const next=outgoing[0]?.to||'';
 const routes=(graph.routes||[]).flatMap(route=>route.entry!==id?[route]:next?[{...route,entry:next}]:[]);
 return {...graph,nodes:(graph.nodes||[]).filter(n=>n.id!==id),edges,routes};
}
export function renameRoute(graph,routeId,label){return {...graph,routes:(graph.routes||[]).map(r=>r.id===routeId?{...r,label:String(label).slice(0,80)}:r)};}
// The steps a test conversation visited, in order, for highlighting on the flowchart.
export const testedPath=simulation=>[...new Set((simulation?.steps||[]).map(step=>step.node).filter(Boolean))];

// ---- Drag and drop, and branch editing (v0.10) ----
const roundTo=(value,step=4)=>Math.round(value/step)*step;
export function setStepPosition(graph,id,x,y){
 return {...graph,nodes:(graph.nodes||[]).map(node=>node.id===id?{...node,layout:{x:Math.max(0,roundTo(x)),y:Math.max(0,roundTo(y))}}:node)};
}
export function clearPositions(graph){return {...graph,nodes:(graph.nodes||[]).map(({layout:_layout,...node})=>node)};}

// Connect one step to another (dragged from the first onto the second). Returns the graph and the new connection's
// id, or the existing one if they are already connected. A step is never connected to itself.
export function addConnection(graph,from,to){
 if(!from||!to||from===to)return {graph,id:''};
 const existing=(graph.edges||[]).find(e=>e.from===from&&e.to===to);
 if(existing)return {graph,id:existing.id};
 const id=uniqueId(new Set((graph.edges||[]).map(e=>e.id)),('to_'+to).slice(0,60));
 return {graph:{...graph,edges:[...(graph.edges||[]),{id,from,to,priority:Math.min(1000,nextPriority(graph,from)),on:'visitor_input'}]},id};
}
export const removeConnection=(graph,id)=>({...graph,edges:(graph.edges||[]).filter(e=>e.id!==id)});
export function updateConnection(graph,id,patch){
 return {...graph,edges:(graph.edges||[]).map(edge=>{
  if(edge.id!==id)return edge;
  const next={...edge,...patch};
  if(Array.isArray(next.when)&&!next.when.length)delete next.when;
  return next;
 })};
}
// The paths leaving a step, in the order they are checked (highest priority first).
export const pathsFrom=(graph,from)=>(graph.edges||[]).filter(e=>e.from===from).sort((a,b)=>b.priority-a.priority);
// Move a path earlier (-1) or later (+1) in the order it is checked, by swapping priorities with its neighbour.
export function movePath(graph,id,direction){
 const edge=(graph.edges||[]).find(e=>e.id===id);if(!edge)return graph;
 const order=pathsFrom(graph,edge.from),index=order.findIndex(e=>e.id===id),other=order[index+(direction<0?-1:1)];
 if(!other)return graph;
 return {...graph,edges:graph.edges.map(e=>e.id===edge.id?{...e,priority:other.priority}:e.id===other.id?{...e,priority:edge.priority}:e)};
}

// Branch conditions in plain English, for the editor.
export const CONDITION_OPERATORS=[
 {value:'exists',label:'is known',needsValue:false},{value:'missing',label:'is not known yet',needsValue:false},
 {value:'eq',label:'is',needsValue:true},{value:'neq',label:'is not',needsValue:true},{value:'in',label:'is one of',needsValue:true,list:true},
 {value:'gt',label:'is more than',needsValue:true,number:true},{value:'lt',label:'is less than',needsValue:true,number:true},
 {value:'declined',label:'they would rather not say',needsValue:false},{value:'unknown',label:'they don’t know',needsValue:false},
];
// Builds a valid condition from the editor's fields, or null while it is incomplete.
export function makeCondition(fact,op,raw=''){
 const spec=CONDITION_OPERATORS.find(item=>item.value===op);
 if(!fact||!spec)return null;
 if(!spec.needsValue)return {fact,op};
 const text=String(raw??'').trim();if(!text)return null;
 if(spec.list){const values=text.split(',').map(v=>v.trim()).filter(Boolean).slice(0,20);return values.length?{fact,op,value:values}:null;}
 if(spec.number){const number=Number(text.replace(/[£,\s]/g,''));return Number.isFinite(number)?{fact,op,value:number}:null;}
 return {fact,op,value:text.slice(0,200)};
}
export const conditionValueText=condition=>Array.isArray(condition?.value)?condition.value.join(', '):condition?.value===undefined?'':String(condition.value);

// ---- v0.7 Visio-style flowchart ----
// Paul's brief: build a conversation the way you would draw a process in Visio. Start (a pill per kind of enquiry),
// each step a rectangle saying what the assistant says or asks, a decision diamond wherever a step has more than one way
// out, each connector labelled with the visitor's answer, and End pills for outcomes. The diamond is only a view of the
// step's outgoing connections: nothing new is stored, so the graph, its validation and the runtime are unchanged.
export const SHAPES={step:{w:228,h:104},decision:{w:168,h:88},terminator:{w:188,h:46},note:{w:228,h:84}};
const GAP={inner:28,labelDown:60,labelRight:132,cross:96,group:72,lane:14,margin:24,startGap:34};
export const END_LABELS={calendar:'Book appointment',callback_request:'Team calls back',booking_link:'Booking link','':'Ends'};
const lowerFirst=text=>text?text[0].toLowerCase()+text.slice(1):text;
const conditionsOf=edge=>Array.isArray(edge?.when)?edge.when:[];

// Word-wrap for SVG text (SVG has no wrapping of its own). Long words are cut; the last line gets an ellipsis.
export function wrapText(text,perLine,maxLines){
 const words=String(text||'').replace(/\s+/g,' ').trim().split(' ').filter(Boolean),lines=[];let line='';
 for(let word of words){
  while(word.length>perLine){if(line){lines.push(line);line='';}lines.push(word.slice(0,perLine-1)+'-');word=word.slice(perLine-1);}
  if(!line)line=word;else if((line+' '+word).length<=perLine)line+=' '+word;else{lines.push(line);line=word;}
 }
 if(line)lines.push(line);
 if(lines.length<=maxLines)return lines;
 const kept=lines.slice(0,maxLines);const last=kept[maxLines-1];
 kept[maxLines-1]=(last.length>=perLine?last.slice(0,perLine-1):last).replace(/[\s.,;:]+$/,'')+'…';
 return kept;
}

// The visitor's answer on a connector, in a few plain words ("Asks about prices", "Gives budget").
export function answerLabel(edge){
 const parts=conditionsOf(edge).map(c=>{
  const what=conceptLabel(c.fact),value=Array.isArray(c.value)?c.value.join(' or '):c.value;
  if(c.fact===CHOOSE_CONCEPT)return CHOOSE_LABEL;
  if(c.fact==='memory.visitor_asked'&&c.op==='eq')return 'Asks about '+(ASKED_ABOUT[c.value]||String(c.value||'').replace(/_/g,' '));
  switch(c.op){case 'exists':return 'Gives '+lowerFirst(what);case 'missing':return what+' not known yet';case 'declined':return 'Would rather not give '+lowerFirst(what);
   case 'unknown':return 'Does not know '+lowerFirst(what);case 'eq':case 'in':return what+' is '+value;case 'neq':return what+' is not '+value;
   case 'gt':return what+' over '+value;case 'lt':return what+' under '+value;default:return what;}
 });
 return parts.map((part,i)=>i?lowerFirst(part):part).join(' and ');
}

// A diamond's caption: the question the step asked, in a few words. "What did they say?" is the fallback.
// A new branch from a step that asks nothing starts on this placeholder detail, read as "Choose what to ask" until the
// business picks one. It is an ordinary detail code (valid, and never known, so the branch is not taken until then).
export const CHOOSE_CONCEPT='custom.choose_what_to_ask',CHOOSE_LABEL='Choose what to ask';
export const branchFact=node=>node?.follow_up_concepts?.[0]||CHOOSE_CONCEPT;
export const CONCEPT_QUESTIONS={[CHOOSE_CONCEPT]:CHOOSE_LABEL+'?','service.need':'What are they looking for?','service.product':'Which product or service?','service.intended_use':'What is it for?',
 'purchase.stage':'How ready to buy?','purchase.timeframe':'When do they need it?','purchase.budget':'Budget given?','contact.name':'Name given?',
 'contact.email':'Email given?','contact.phone':'Phone given?','contact.company':'Business name given?','booking.preferred_time':'When would they like to come in?',
 'booking.meeting_format':'Which type of appointment?','handoff.notes':'Anything else?','custom.size':'Size given?'};
// A step with two or more ways out gets a diamond: the question being decided and each branch's answer, in the order
// the runtime checks them (highest priority first; the first that matches wins). A branch with no conditions is the
// Otherwise path when it is checked last; anywhere else it is always taken and the branches after it are never used.
export function decisionFor(graph,nodeId){
 const paths=pathsFrom(graph,nodeId);
 if(paths.length<2)return null;
 const conditional=paths.filter(edge=>conditionsOf(edge).length);
 const only=conditional.length===1&&conditionsOf(conditional[0]).length===1?conditionsOf(conditional[0])[0]:null;
 const yesNo=Boolean(only&&['exists','missing'].includes(only.op)&&paths.length===2&&!conditionsOf(paths[1]).length&&only.fact!=='memory.visitor_asked'&&only.fact!==CHOOSE_CONCEPT);
 const facts=[...new Set(conditional.flatMap(edge=>conditionsOf(edge).map(c=>c.fact)))];
 const asked=(graph.nodes||[]).find(node=>node.id===nodeId)?.follow_up_concepts?.[0];
 const question=yesNo?(CONCEPT_QUESTIONS[only.fact]?.endsWith(' given?')?CONCEPT_QUESTIONS[only.fact]:'Know '+lowerFirst(conceptLabel(only.fact))+'?')
  :conditional.length&&facts.every(fact=>fact==='memory.visitor_asked')?'What did they ask about?'
  :facts.length===1?CONCEPT_QUESTIONS[facts[0]]||conceptLabel(facts[0])+' given?'
  :asked?CONCEPT_QUESTIONS[asked]||conceptLabel(asked)+'?':'What did they say?';
 const branches=paths.map((edge,index)=>{
  const plain=!conditionsOf(edge).length,last=index===paths.length-1;
  const label=yesNo?((plain?'No':'Yes')===(only.op==='exists'?'Yes':'No')?'Yes':'No'):plain?(last?'Otherwise':'Always'):answerLabel(edge);
  return {edge,label,otherwise:plain&&last,shadows:plain&&!last,detail:plain?(last?'When none of the answers above applies':'Always taken, so the paths after it are never used'):describeConditions(edge.when)};
 });
 return {question,branches,hasOtherwise:branches.some(branch=>branch.otherwise)};
}

// 2026.12.16v0.7.1: a step made from an uploaded instant-reply row (id reply-...) with no response of its own uses the
// row's suggested response as its preferred response once published, while approved knowledge supports it
// (server/shared/web-answer.ts preferredResponse). This is that wording, or '' for every other step.
export function importedResponse(node){
 if((node?.variants||[]).length||!String(node?.id||'').startsWith('reply-'))return '';
 return (node?.examples||[]).map(example=>String(example?.text||'').trim()).find(Boolean)||'';
}

// What a step's rectangle says: the step's name, what the assistant says or asks, and the details it collects.
export function stepSummary(node){
 const asks=(node?.follow_up_concepts||[]).map(conceptLabel);
 // 2026.12.16v0.7: a step made from an uploaded instant-reply row (id reply-...) says its suggested response, as it runs.
 const said=(node?.variants||[]).map(variant=>String(variant?.text||'').trim()).find(Boolean)||importedResponse(node);
 const assistant=said?'Says “'+said+'”':asks.length?'Asks for '+asks.map(lowerFirst).join(', then '):'Answers from your approved knowledge';
 return {title:String(node?.purpose||'').trim()||'Untitled step',assistant:'Assistant: '+assistant,collects:asks.length?'Collects: '+asks.join(', '):'',needs:Array.isArray(node?.needs_facts)&&node.needs_facts.length>0,outcome:node?.outcome||''};
}

// Only the steps one kind of enquiry reaches, for showing (and exporting) a single conversation.
export function routeSubgraph(graph,routeId){
 const route=(graph?.routes||[]).find(item=>item.id===routeId);
 if(!route)return graph;
 const reach=new Set(),queue=[route.entry];
 while(queue.length){const id=queue.shift();if(reach.has(id))continue;reach.add(id);for(const edge of graph.edges||[])if(edge.from===id)queue.push(edge.to);}
 return {...graph,routes:[route],nodes:(graph.nodes||[]).filter(node=>reach.has(node.id)),edges:(graph.edges||[]).filter(edge=>reach.has(edge.from)&&reach.has(edge.to))};
}

// The busiest way out of a step: most uploaded conversations took it; failing that the Otherwise path; then the one
// checked last. That path is drawn straight down the middle, with the other branches to the sides.
function mainPath(paths,eligible){
 let best=null,score=null;
 for(const edge of paths){
  if(!eligible(edge.to))continue;
  const s=[Number(edge.journey?.conversations)||0,conditionsOf(edge).length?0:1,-edge.priority];
  if(!score||s[0]>score[0]||(s[0]===score[0]&&(s[1]>score[1]||(s[1]===score[1]&&s[2]>score[2])))){best=edge;score=s;}
 }
 return best;
}

// ---- Instant replies in the flowchart ----
// A step is linked to an instant reply by the reply's suggestion (linked_reply_ids) or by an alias matching the reply's
// question, the same two ways the assistant finds the step (flowEntryFor in server/shared/answer-first.ts). Replies
// linked to no step can be asked at any point.
export const normaliseQuestion=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/['’`]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ').slice(0,600);
export const activeReply=reply=>['confirmed','edited'].includes(reply?.status)&&Boolean(String(reply?.answer||'').trim());
export function replyLinks(graph,replies){
 const known=Array.isArray(replies),list=known?replies:[],byNode=new Map(),linked=new Set();
 const entries=new Set((graph?.routes||[]).map(route=>route.entry));
 for(const node of graph?.nodes||[]){
  const items=[];
  for(const id of Array.isArray(node.linked_reply_ids)?node.linked_reply_ids:[]){
   const reply=list.find(r=>r.proposal_id&&r.proposal_id===id)||null;
   items.push({key:'id:'+id,via:'id',id,reply,question:reply?.question||'',answer:reply?.answer||'',active:known?activeReply(reply):true,leadsOn:entries.has(node.id)});
   if(reply)linked.add(reply);
  }
  for(const alias of Array.isArray(node.aliases)?node.aliases:[]){
   const key=normaliseQuestion(alias),reply=list.find(r=>normaliseQuestion(r.question)===key&&!items.some(item=>item.reply===r));
   if(!reply)continue;
   items.push({key:'alias:'+key,via:'alias',alias,reply,question:reply.question,answer:reply.answer,active:activeReply(reply),leadsOn:entries.has(node.id)});linked.add(reply);
  }
  if(items.length)byNode.set(node.id,items);
 }
 return {byNode,anytime:list.filter(reply=>activeReply(reply)&&!linked.has(reply))};
}
// Link or unlink an instant reply and a step. A reply from a Suggested quick reply is linked by its suggestion; any
// other reply by its question as one of the step's aliases. Both are fields the graph already has.
export function linkReply(graph,nodeId,reply){
 return {...graph,nodes:(graph.nodes||[]).map(node=>{
  if(node.id!==nodeId||!reply)return node;
  if(reply.proposal_id)return {...node,linked_reply_ids:[...new Set([...(node.linked_reply_ids||[]),reply.proposal_id])].slice(0,20)};
  const key=normaliseQuestion(reply.question);
  return (node.aliases||[]).some(alias=>normaliseQuestion(alias)===key)?node:{...node,aliases:[...(node.aliases||[]),reply.question]};
 })};
}
export function unlinkReply(graph,nodeId,item){
 return {...graph,nodes:(graph.nodes||[]).map(node=>{
  if(node.id!==nodeId||!item)return node;
  if(item.via==='id'){const ids=(node.linked_reply_ids||[]).filter(id=>id!==item.id);const {linked_reply_ids:_ids,...rest}=node;return ids.length?{...node,linked_reply_ids:ids}:rest;}
  const key=normaliseQuestion(item.alias||item.question);const aliases=(node.aliases||[]).filter(alias=>normaliseQuestion(alias)!==key);const {aliases:_aliases,...rest}=node;return aliases.length?{...node,aliases}:rest;
 })};
}
// The note beside a step: each linked reply as "Visitor asks: ... → Instant reply" (two at most, then a count).
export function noteLines(list){
 const lines=[];
 for(const item of list.slice(0,2)){
  lines.push({text:wrapText('Visitor asks: '+(item.question?'“'+item.question+'”':'a linked instant reply'),38,1)[0],role:'text'});
  lines.push({text:item.active?'→ Instant reply':'→ Instant reply no longer active',role:item.active?'muted':'needs'});
 }
 if(list.length>2)lines.push({text:'+ '+(list.length-2)+' more instant repl'+(list.length===3?'y':'ies'),role:'muted'});
 return lines;
}

// Layout maths. Positions are worked out on two axes, along the flow (m) and across it (c), then turned into x and y:
// top to bottom is x=c, y=m; left to right is x=m, y=c. Each kind of enquiry is a tree of steps built from its main
// path. A branch to a step drawn elsewhere runs down its own lane in the gap beside that step and enters it from the
// side; a branch back to an earlier step (a loop) runs round the outside of the conversation, dashed. Every side branch
// leaves the diamond at its own point, ordered so the lines do not cross, with its answer written along its own line.
/** @param {any} graph @param {{direction?:string,replies?:any[]}} [options] */
export function visioLayout(graph,{direction='down',replies=undefined}={}){
 const across=direction==='right';
 const size=kind=>{const s=SHAPES[kind==='start'||kind==='end'?'terminator':kind];return across?{M:s.w,C:s.h,w:s.w,h:s.h}:{M:s.h,C:s.w,w:s.w,h:s.h};};
 const step=size('step'),diamond=size('decision'),term=size('terminator'),note=size('note');
 const unit=Math.max(step.C,diamond.C,term.C,note.C)+GAP.cross,half=unit/2;
 const labelRoom=across?GAP.labelRight:GAP.labelDown;
 const pitch=step.M+GAP.inner+diamond.M+labelRoom;
 const base=term.M+GAP.startGap+step.M/2;
 const stepAt=rank=>base+rank*pitch,diamondAt=rank=>stepAt(rank)+step.M/2+GAP.inner+diamond.M/2,endAt=rank=>stepAt(rank)-step.M/2+term.M/2;
 const nodes=new Map((graph?.nodes||[]).map(node=>[node.id,node])),edges=(graph?.edges||[]).filter(edge=>nodes.has(edge.from)&&nodes.has(edge.to));
 const out=new Map();for(const edge of [...edges].sort((a,b)=>b.priority-a.priority)){const list=out.get(edge.from)||[];list.push(edge);out.set(edge.from,list);}
 const links=replyLinks(graph,replies);
 const placed=new Map();
 // One tree per root: the main path first, then every other step it reaches, breadth first.
 const grow=(rootId,group)=>{
  const tree=new Map(),order=[];
  const add=(id,parent,rank)=>{const t={id,kind:'step',parent,rank,group,children:[]};tree.set(id,t);order.push(t);placed.set(id,t);if(parent)parent.children.push(t);return t;};
  let previous=null,id=rootId;
  while(id&&nodes.has(id)&&!placed.has(id)){previous=add(id,previous,previous?previous.rank+1:0);id=mainPath(out.get(id)||[],to=>!placed.has(to))?.to;}
  for(let i=0;i<order.length;i++){const t=order[i];for(const edge of out.get(t.id)||[])if(!placed.has(edge.to))add(edge.to,t,t.rank+1);}
  for(const t of order){
   const node=nodes.get(t.id),exits=out.get(t.id)||[];
   // End pills: a step with no way out ends there (or books); a step that books and goes on gets its outcome to the side.
   if(!exits.length)t.children.push({id:'end:'+t.id,kind:'end',owner:t.id,outcome:node.outcome||'',rank:t.rank+1,children:[]});
   else if(node.outcome)t.children.push({id:'end:'+t.id,kind:'end',owner:t.id,outcome:node.outcome,side:true,rank:t.rank+1,children:[]});
  }
  // The child on the main path sits straight below; the others alternate right then left, keeping their check order.
  const measure=t=>{
   t.children.forEach(measure);
   const mainEdge=mainPath(out.get(t.id)||[],to=>t.children.some(c=>c.id===to&&c.parent===t));
   t.main=mainEdge?t.children.find(c=>c.id===mainEdge.to):t.children.find(c=>c.kind==='end'&&!c.side)||null;
   const others=t.children.filter(c=>c!==t.main),right=[],left=[];
   let alternate=0;for(const c of others){if(c.side)right.push(c);else (alternate++%2===0?right:left).push(c);}
   let rc=t.main?t.main.ext[1]:half,lc=t.main?t.main.ext[0]:-half;
   if(t.main)t.main.off=0;
   for(const c of right){c.off=rc-c.ext[0];rc=c.off+c.ext[1];}
   for(const c of left){c.off=lc-c.ext[1];lc=c.off+c.ext[0];}
   t.ext=[Math.min(-half,lc),Math.max(half,rc)];
  };
  const root=tree.get(rootId);measure(root);
  return root;
 };
 const position=(t,c)=>{t.c=c;for(const child of t.children)position(child,c+child.off);};
 const groups=[];let cursor=0;
 for(const route of graph?.routes||[]){
  if(!nodes.has(route.entry)||placed.has(route.entry))continue;
  const group={route,roots:[],from:cursor,to:cursor};const root=grow(route.entry,group);position(root,cursor-root.ext[0]);
  group.roots.push(root);group.to=cursor+root.ext[1]-root.ext[0];groups.push(group);cursor=group.to+GAP.group;
 }
 if([...nodes.keys()].some(id=>!placed.has(id))){
  const group={route:{id:'',label:'Not connected yet'},roots:[],from:cursor,to:cursor,loose:true};
  for(const id of nodes.keys()){if(placed.has(id))continue;const root=grow(id,group);position(root,cursor-root.ext[0]);group.roots.push(root);cursor+=root.ext[1]-root.ext[0];}
  group.to=cursor;groups.push(group);cursor+=GAP.group;
 }
 const all=[];const walk=t=>{all.push(t);t.children.forEach(walk);};for(const group of groups)group.roots.forEach(walk);
 // Instant replies linked to a step: a note level with it, in the nearest free column to its right.
 const used=new Set(all.map(t=>t.rank+':'+Math.round(t.c)));
 for(const t of [...all])if(t.kind==='step'&&links.byNode.get(t.id)?.length){
  let c=t.c+unit;while(used.has(t.rank+':'+Math.round(c)))c+=unit;used.add(t.rank+':'+Math.round(c));
  const item={id:'note:'+t.id,kind:'note',owner:t.id,rank:t.rank,c,children:[]};t.children.push(item);all.push(item);
  t.group.to=Math.max(t.group.to,c+half);
 }
 const stepTree=new Map(all.filter(t=>t.kind==='step').map(t=>[t.id,t]));
 // Loops run round the outside, beyond the furthest shape of their conversation.
 for(const group of groups){const list=[];const w=t=>{list.push(t.c);t.children.forEach(w);};group.roots.forEach(w);group.outside=Math.max(...list)+half;}
 const toXY=(m,c)=>across?[m,c]:[c,m];
 const shapes=[],connectors=[];
 const shape=(key,kind,m,c,extra)=>{const s=size(kind);const [x,y]=toXY(m,c);const item={key,kind,cx:x,cy:y,x:x-s.w/2,y:y-s.h/2,w:s.w,h:s.h,...extra};shapes.push(item);return item;};
 for(const group of groups)if(!group.loose){const root=group.roots[0];shape('start:'+group.route.id,'start',term.M/2,root.c,{id:group.route.id,route:group.route,label:'Start: '+group.route.label,lines:wrapText('Start: '+group.route.label,26,2)});}
 const decisions=new Map();
 for(const t of all){
  if(t.kind==='end'){shape(t.id,'end',endAt(t.rank),t.c,{id:t.owner,outcome:t.outcome,label:END_LABELS[t.outcome]||END_LABELS[''],lines:[END_LABELS[t.outcome]||END_LABELS['']]});continue;}
  if(t.kind==='note'){const list=links.byNode.get(t.owner)||[];shape(t.id,'note',stepAt(t.rank),t.c,{id:t.owner,replies:list,lines:noteLines(list)});continue;}
  const node=nodes.get(t.id),summary=stepSummary(node);
  const typeKey=inferStepType(node,graph);
  shape(t.id,'step',stepAt(t.rank),t.c,{id:t.id,node,summary,stepType:typeKey,lines:[{text:stepType(typeKey)?.label||'',role:'type'},...wrapText(summary.title,36,1).map(text=>({text,role:'title'})),...wrapText(summary.assistant,34,summary.collects||summary.needs?3:4).map(text=>({text,role:'assistant'})),
   ...(summary.needs||summary.collects?[{text:summary.needs?'Needs a fact':wrapText(summary.collects,40,1)[0],role:summary.needs?'needs':'collects',full:summary.collects}]:[])]});
  const decision=decisionFor(graph,t.id);
  if(decision){decisions.set(t.id,decision);shape('decision:'+t.id,'decision',diamondAt(t.rank),t.c,{id:t.id,decision,lines:wrapText(decision.question,16,3)});}
 }
 const pathOf=points=>points.map(([x,y],i)=>(i?'L':'M')+Math.round(x)+','+Math.round(y)).join(' ');
 const connector=(key,kind,pts,extra={})=>{const points=pts.map(([m,c])=>toXY(m,c)).filter((p,i,list)=>!i||p[0]!==list[i-1][0]||p[1]!==list[i-1][1]);const item={key,kind,points,path:pathOf(points),label:null,...extra};connectors.push(item);return item;};
 // A label along a straight run that starts at (m,c) and goes across by `length` towards `side`. Top to bottom it sits
 // just above the line; left to right the run is upright, so the words run up beside it.
 const charWidth=5.8;
 const alongLabel=(text,m,c,side,length)=>{
  if(!text)return null;const room=Math.max(6,Math.floor((length-14)/charWidth)),line=wrapText(text,room,1)[0];
  if(!across)return {text,lines:[line],x:c+side*7,y:m-5,anchor:side<0?'end':'start'};
  return side<0?{text,lines:[line],x:m-5,y:c-7,anchor:'start',rotate:true}:{text,lines:[line],x:m-5,y:c+length-7,anchor:'start',rotate:true};
 };
 const fits=(text,length)=>!text||String(text).length*charWidth<=length-14;
 // When the run across is too short for the answer, it is written along the branch's own lane instead: lanes are
 // spaced so the words never sit on another line.
 const laneLabel=(text,m,laneC,toM)=>{
  if(!text)return null;const length=Math.abs(toM-m),down=toM>m,line=wrapText(text,Math.max(6,Math.floor((length-24)/charWidth)),1)[0];
  if(across)return {text,lines:[line],x:m+(down?10:-10),y:laneC-5,anchor:down?'start':'end'};
  return down?{text,lines:[line],x:laneC-3,y:m+12,anchor:'end',rotate:true}:{text,lines:[line],x:laneC-3,y:m-12,anchor:'start',rotate:true};
 };
 // A label beside the start of a run along the flow (the main path straight down, or a single way out).
 const downLabel=(text,m,c)=>{if(!text)return null;const lines=wrapText(text,across?20:22,3);return across?{text,lines,x:m+8,y:c-8-(lines.length-1)*12,anchor:'start'}:{text,lines,x:c+8,y:m+16,anchor:'start'};};
 for(const group of groups)if(!group.loose){const root=group.roots[0];connector('start:'+group.route.id,'start',[[term.M,root.c],[stepAt(0)-step.M/2,root.c]],{to:root.id});}
 // First pass: what each branch is and where its lane is.
 const lanes=new Map(),outsideLanes=new Map(),routed=[];
 // Lanes fill the gap from the middle outwards, never closer than 8px to a shape; a crowded gap gets lanes in between.
 const LANE_OFFSETS=(()=>{const limit=GAP.cross/2-8,list=[0];for(let d=GAP.lane;d<=limit;d+=GAP.lane)list.push(d,-d);for(let d=GAP.lane/2;d<=limit;d+=GAP.lane)list.push(d,-d);return list;})();
 const laneIn=gap=>{const k=lanes.get(gap)||0;lanes.set(gap,k+1);return gap+LANE_OFFSETS[k%LANE_OFFSETS.length];};
 for(const t of stepTree.values()){
  const decision=decisions.get(t.id),bottom=stepAt(t.rank)+step.M/2;
  if(decision)connector('into:'+t.id,'into',[[bottom,t.c],[diamondAt(t.rank)-diamond.M/2,t.c]],{from:t.id,to:'decision:'+t.id});
  for(const child of t.children){
   if(child.kind==='note'){const sm=stepAt(t.rank)-step.M/4;connector(child.id,'note',[[sm,t.c+step.C/2],[sm,child.c-note.C/2]],{from:t.id,to:child.id});continue;}
   if(child.kind!=='end')continue;
   if(child.side){const sm=stepAt(t.rank)+step.M/4;const run=Math.abs(child.c-t.c)-step.C/2;connector(child.id,'end',[[sm,t.c+step.C/2],[sm,child.c],[endAt(child.rank)-term.M/2,child.c]],{from:t.id,to:child.id,label:alongLabel('Wants to book',sm,t.c+step.C/2,1,run)});}
   else connector(child.id,'end',[[bottom,t.c],[endAt(child.rank)-term.M/2,child.c]],{from:t.id,to:child.id});
  }
  for(const edge of out.get(t.id)||[]){
   const target=stepTree.get(edge.to);if(!target)continue;
   const branch=decision?.branches.find(b=>b.edge.id===edge.id)||null,text=branch?branch.label:answerLabel(edge);
   const item={edge,t,target,branch,text,main:Boolean(t.main&&t.main.id===edge.to&&target.parent===t)};
   if(target.parent===t&&target.c===t.c)item.kind='straight';
   else if(target.parent===t){item.kind='child';item.side=Math.sign(target.c-t.c);item.reach=Math.abs(target.c-t.c);}
   else if(target.rank>t.rank){item.kind='lane';const side=target.c<t.c?1:target.c>t.c?-1:-1;item.entrySide=side;item.laneC=laneIn(target.c+side*half);item.side=Math.sign(item.laneC-t.c)||-1;item.reach=Math.abs(item.laneC-t.c);}
   else{item.kind='loop';item.entrySide=1;item.side=1;const k=outsideLanes.get(t.group)||0;outsideLanes.set(t.group,k+1);item.laneC=t.group.outside+GAP.lane*(k+1);item.reach=Math.abs(item.laneC-t.c);}
   routed.push(item);
  }
 }
 // Second pass: where each branch leaves its diamond. Loops take the top points (nearest lane first); the rest go
 // furthest first, so no branch crosses another on the way out.
 const bySide=new Map();for(const item of routed)if(decisions.has(item.t.id)&&(item.kind==='child'||item.kind==='lane'||item.kind==='loop')){const key=item.t.id+':'+item.side;bySide.set(key,[...(bySide.get(key)||[]),item]);}
 for(const list of bySide.values()){
  list.sort((a,b)=>(a.kind==='loop'?0:1)-(b.kind==='loop'?0:1)||(a.kind==='loop'?a.reach-b.reach:b.reach-a.reach));
  const spacing=list.length>4?13:18,dm=diamondAt(list[0].t.rank);
  list.forEach((item,i)=>{const m=dm+(i-(list.length-1)/2)*spacing,inset=Math.min(0.95,Math.abs(m-dm)/(diamond.M/2));item.exit=[m,item.t.c+item.side*(diamond.C/2)*(1-inset)];});
 }
 // Where lanes enter their target: spread along its side, nearest lane highest for branches coming down, lowest for loops.
 const byEntry=new Map();for(const item of routed)if(item.kind==='lane'||item.kind==='loop'){const key=item.target.id+':'+item.entrySide;byEntry.set(key,[...(byEntry.get(key)||[]),item]);}
 for(const list of byEntry.values()){
  list.sort((a,b)=>Math.abs(a.laneC-a.target.c)*(a.kind==='loop'?-1:1)-Math.abs(b.laneC-b.target.c)*(b.kind==='loop'?-1:1));
  const spacing=Math.min(14,(step.M-16)/Math.max(1,list.length)),tm=stepAt(list[0].target.rank);
  list.forEach((item,i)=>{item.entry=[tm+(i-(list.length-1)/2)*spacing,item.target.c+item.entrySide*step.C/2];});
 }
 for(const item of routed){
  const {edge,t,target,text}=item,common={edge,from:t.id,to:edge.to,branch:item.branch,main:item.main,loop:item.kind==='loop'};
  const bottom=stepAt(t.rank)+step.M/2,tTop=stepAt(target.rank)-step.M/2,decided=decisions.has(t.id);
  const exitBottom=decided?diamondAt(t.rank)+diamond.M/2:bottom;
  if(item.kind==='straight'){connector(edge.id,'edge',[[exitBottom,t.c],[tTop,target.c]],{...common,label:downLabel(text,exitBottom,t.c)});continue;}
  const corner=t.c+item.side*(diamond.C/2);
  if(item.kind==='child'&&decided){const [m,c]=item.exit;connector(edge.id,'edge',[[m,c],[m,target.c],[tTop,target.c]],{...common,label:alongLabel(text,m,corner,item.side,Math.abs(target.c-corner))});continue;}
  if(item.kind==='child'){const mid=(bottom+tTop)/2;connector(edge.id,'edge',[[bottom,t.c],[mid,t.c],[mid,target.c],[tTop,target.c]],{...common,label:downLabel(text,bottom,t.c)});continue;}
  if(decided){const [m,c]=item.exit;const run=Math.abs(item.laneC-corner);
   connector(edge.id,'edge',[[m,c],[m,item.laneC],[item.entry[0],item.laneC],item.entry],{...common,label:fits(text,run)?alongLabel(text,m,corner,item.side,run):laneLabel(text,m,item.laneC,item.entry[0])});continue;}
  // A single way out that is not straight down: from the bottom for a lane, from the side for a loop.
  if(item.kind==='loop'){const sm=stepAt(t.rank)+step.M/4,run=Math.abs(item.laneC-t.c)-step.C/2;connector(edge.id,'edge',[[sm,t.c+step.C/2],[sm,item.laneC],[item.entry[0],item.laneC],item.entry],{...common,label:fits(text,run)?alongLabel(text,sm,t.c+step.C/2,1,run):laneLabel(text,sm,item.laneC,item.entry[0])});continue;}
  const drop=bottom+GAP.inner/2;connector(edge.id,'edge',[[bottom,t.c],[drop,t.c],[drop,item.laneC],[item.entry[0],item.laneC],item.entry],{...common,label:downLabel(text,bottom,t.c)});
 }
 // Crowded journeys: a label that another branch's line runs through moves to a clearer spot on its own connector
 // (above or below one of its runs across, or beside one of its runs down), never off its own line. Routing is
 // unchanged; a label with nothing through it stays where it is.
 placeLabels(connectors,shapes);
 // Group panels (one per kind of enquiry) and the overall size, with a margin all round.
 const deepest=group=>{const list=[];const w=t=>{list.push(t.kind==='end'?endAt(t.rank)+term.M/2:t.kind==='note'?stepAt(t.rank)+note.M/2:stepAt(t.rank)+step.M/2+(decisions.has(t.id)?GAP.inner+diamond.M:0));t.children.forEach(w);};group.roots.forEach(w);return Math.max(...list);};
 const panels=groups.map(group=>{const outerLanes=(outsideLanes.get(group)||0)*GAP.lane;
  const [x1,y1]=toXY(-GAP.margin/2,group.from-GAP.group/4),[x2,y2]=toXY(deepest(group)+GAP.margin+labelRoom/3,group.to+GAP.group/4+outerLanes);
  return {key:'group:'+(group.route.id||'loose'),label:group.route.label,loose:Boolean(group.loose),x:Math.min(x1,x2),y:Math.min(y1,y2),w:Math.abs(x2-x1),h:Math.abs(y2-y1)};});
 const labelBox=label=>{const w=Math.max(...label.lines.map(line=>line.length))*6,h=(label.lines.length-1)*12+16;
  if(label.rotate)return label.anchor==='end'?{x1:label.x-12,x2:label.x+4,y1:label.y,y2:label.y+w}:{x1:label.x-12,x2:label.x+4,y1:label.y-w,y2:label.y};
  const x1=label.anchor==='end'?label.x-w:label.anchor==='middle'?label.x-w/2:label.x;return {x1,x2:x1+w,y1:label.y-12,y2:label.y-12+h};};
 const labelBoxes=connectors.filter(c=>c.label).map(c=>labelBox(c.label));
 const xs=[...shapes.flatMap(s=>[s.x,s.x+s.w]),...connectors.flatMap(c=>c.points.map(p=>p[0])),...panels.flatMap(p=>[p.x,p.x+p.w]),...labelBoxes.flatMap(b=>[b.x1,b.x2])];
 const ys=[...shapes.flatMap(s=>[s.y,s.y+s.h]),...connectors.flatMap(c=>c.points.map(p=>p[1])),...panels.flatMap(p=>[p.y,p.y+p.h]),...labelBoxes.flatMap(b=>[b.y1,b.y2])];
 const shiftX=GAP.margin-Math.min(0,...xs),shiftY=GAP.margin-Math.min(0,...ys);
 for(const s of shapes){s.x+=shiftX;s.y+=shiftY;s.cx+=shiftX;s.cy+=shiftY;}
 for(const c of connectors){c.points=c.points.map(([x,y])=>[x+shiftX,y+shiftY]);c.path=pathOf(c.points);if(c.label)c.label={...c.label,x:c.label.x+shiftX,y:c.label.y+shiftY};}
 for(const p of panels){p.x+=shiftX;p.y+=shiftY;}
 const width=Math.ceil(Math.max(0,...xs)+shiftX+GAP.margin),height=Math.ceil(Math.max(0,...ys)+shiftY+GAP.margin);
 return {direction:across?'right':'down',width,height,shapes,connectors,panels,anytime:links.anytime,empty:!shapes.length};
}

const LABEL_CHAR=5.8;
const labelArea=label=>{const w=Math.max(...label.lines.map(line=>line.length))*LABEL_CHAR,h=12*label.lines.length;
 if(label.rotate)return label.anchor==='end'?{x0:label.x-11,x1:label.x+2,y0:label.y,y1:label.y+w}:{x0:label.x-11,x1:label.x+2,y0:label.y-w,y1:label.y};
 const x0=label.anchor==='end'?label.x-w:label.anchor==='middle'?label.x-w/2:label.x;return {x0,x1:x0+w,y0:label.y-10,y1:label.y-10+h};};
const segmentThrough=(box,[x1,y1],[x2,y2])=>x1===x2?x1>box.x0&&x1<box.x1&&Math.max(y1,y2)>box.y0&&Math.min(y1,y2)<box.y1:y1>box.y0&&y1<box.y1&&Math.max(x1,x2)>box.x0&&Math.min(x1,x2)<box.x1;
const boxesMeet=(a,b)=>a.x0<b.x1&&b.x0<a.x1&&a.y0<b.y1&&b.y0<a.y1;
function placeLabels(connectors,shapes){
 const shapeBoxes=shapes.map(shape=>({x0:shape.x,x1:shape.x+shape.w,y0:shape.y,y1:shape.y+shape.h}));
 const placed=[];
 const cost=(label,own)=>{const box=labelArea(label);let n=0;
  for(const other of connectors){if(other===own)continue;for(let i=1;i<other.points.length;i++)if(segmentThrough(box,other.points[i-1],other.points[i])){n+=4;break;}}
  for(const other of placed)if(boxesMeet(box,other))n+=3;
  for(const shape of shapeBoxes)if(boxesMeet(box,shape))n+=5;
  return n;};
 for(const c of connectors){
  if(!c.label)continue;
  let best=c.label,score=cost(c.label,c);
  if(score>0){
   const line=c.label.lines.length===1?c.label.lines[0]:c.label.text,width=String(line).length*LABEL_CHAR;
   for(let i=1;i<c.points.length&&score>0;i++){
    const [x1,y1]=c.points[i-1],[x2,y2]=c.points[i],length=Math.hypot(x2-x1,y2-y1);if(length<width+20)continue;
    const options=y1===y2?[{x:Math.min(x1,x2)+8,y:y1-5,anchor:'start'},{x:Math.min(x1,x2)+8,y:y1+13,anchor:'start'},{x:Math.max(x1,x2)-8,y:y1-5,anchor:'end'},{x:Math.max(x1,x2)-8,y:y1+13,anchor:'end'}]
     :[{x:x1-3,y:Math.max(y1,y2)-14,anchor:'start',rotate:true},{x:x1+13,y:Math.max(y1,y2)-14,anchor:'start',rotate:true},{x:x1-3,y:Math.min(y1,y2)+14,anchor:'end',rotate:true},{x:x1+13,y:Math.min(y1,y2)+14,anchor:'end',rotate:true}];
    for(const option of options){const label={text:c.label.text,lines:[String(line)],...option};const next=cost(label,c);if(next<score){best=label;score=next;}}
   }
  }
  c.label=best;placed.push(labelArea(best));
 }
}

// Text inside a shape, positioned relative to the shape's top left. Shared by the screen and the exported image.
export function shapeText(shape){
 if(shape.kind==='step'){
  const rows=[];let y=13;
  for(const line of shape.lines){
   if(line.role==='type'){rows.push({text:line.text.toUpperCase(),x:10,y,size:8.5,weight:700,role:'type'});y+=14;}
   else if(line.role==='title'){rows.push({text:line.text,x:10,y,size:10,weight:400,role:'muted'});y+=16;}
   else if(line.role==='assistant'){rows.push({text:line.text,x:10,y,size:11,weight:600,role:'text'});y+=14;}
   else rows.push({text:line.text,x:10,y:shape.h-10,size:10,weight:line.role==='needs'?600:400,role:line.role==='needs'?'needs':'muted'});
  }
  return rows;
 }
 if(shape.kind==='note')return shape.lines.map((line,i)=>({text:line.text,x:10,y:18+i*14,size:10.5,weight:line.role==='text'?600:400,role:line.role}));
 const lines=shape.lines||[],lineHeight=shape.kind==='decision'?12:13,size=shape.kind==='decision'?10.5:11.5;
 return lines.map((text,i)=>({text,x:shape.w/2,y:shape.h/2-(lines.length-1)*lineHeight/2+i*lineHeight+4,size,weight:600,role:'text',anchor:'middle'}));
}
// SVG outlines: rounded rectangle for a step, pill for Start and End, diamond for a decision. By step type: a page
// with a turned-down corner for Information, a form with a header rule for Take their details, and rounder corners for
// the steps that end the conversation.
export function shapeOutline(shape){
 if(shape.kind==='step'&&shape.stepType==='information')return {tag:'path',d:`M0,0 H${shape.w-12} L${shape.w},12 V${shape.h} H0 Z M${shape.w-12},0 V12 H${shape.w}`};
 if(shape.kind==='step'&&shape.stepType==='details')return {tag:'path',d:`M0,0 H${shape.w} V${shape.h} H0 Z M0,19 H${shape.w}`};
 if(shape.kind==='step'&&stepType(shape.stepType)?.ends)return {tag:'rect',width:shape.w,height:shape.h,rx:16};
 if(shape.kind==='note')return {tag:'path',d:`M0,0 H${shape.w-14} L${shape.w},14 V${shape.h} H0 Z M${shape.w-14},0 V14 H${shape.w}`};
 if(shape.kind==='decision')return {tag:'polygon',points:`${shape.w/2},0 ${shape.w},${shape.h/2} ${shape.w/2},${shape.h} 0,${shape.h/2}`};
 return {tag:'rect',width:shape.w,height:shape.h,rx:shape.kind==='step'?6:shape.h/2};
}

// A standalone SVG of the flowchart (fixed colours, no page styles), for Export as image and Print.
export const escapeXml=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export const EXPORT_COLOURS={background:'#ffffff',panel:'#f6f7f9',panelLine:'#d9dde3',text:'#111827',muted:'#4b5563',line:'#4b5563',step:'#ffffff',stepLine:'#334155',
 decision:'#fff7e6',decisionLine:'#b45309',note:'#fefce8',noteLine:'#a16207',start:'#e8f1ff',startLine:'#1d4ed8',end:'#ecfdf5',endLine:'#047857',needs:'#b45309'};
export const LEGEND={needs:'Dashed orange outline, Needs a fact: in your example conversations the reply at this step relied on a fact your approved knowledge does not have yet. Add it under Knowledge, or the assistant will not state it.',
 loop:'Dashed arrow: the conversation goes back to an earlier step.',note:'Folded note: an instant reply linked to this step.'};
export const ANYTIME_HELP='Can be asked at any point. After one of these the assistant answers instantly, then returns to the step the visitor was on.';
// The any-point instant replies are listed by question only, in columns, under the flowchart (anytime:false leaves
// them out, for Print, which puts them on a page of their own).
export function flowchartSvg(layout,{title='',anytime:withReplies=true}={}){
 const c=EXPORT_COLOURS,anytime=withReplies?layout.anytime||[]:[];
 const legend=[LEGEND.needs,LEGEND.loop,LEGEND.note].flatMap(text=>wrapText(text,Math.max(60,Math.floor((layout.width-48)/6)),3));
 const columns=Math.max(1,Math.floor((layout.width-72)/300)),perColumn=Math.ceil(anytime.length/columns);
 const listLines=anytime.map(reply=>'• '+wrapText(reply.question,48,1)[0]);
 const top=(title?34:8)+legend.length*14+8,bottom=anytime.length?44+perColumn*15:0,width=layout.width,height=layout.height+top+bottom;
 const fill={step:[c.step,c.stepLine],decision:[c.decision,c.decisionLine],start:[c.start,c.startLine],end:[c.end,c.endLine],note:[c.note,c.noteLine]};
 const parts=[`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, Helvetica, sans-serif">`,
  `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${c.line}"/></marker></defs>`,
  `<rect width="${width}" height="${height}" fill="${c.background}"/>`];
 if(title)parts.push(`<text x="24" y="26" font-size="16" font-weight="700" fill="${c.text}">${escapeXml(title)}</text>`);
 legend.forEach((line,i)=>parts.push(`<text x="24" y="${(title?34:8)+12+i*14}" font-size="10.5" fill="${c.muted}">${escapeXml(line)}</text>`));
 parts.push(`<g transform="translate(0,${top})">`);
 for(const panel of layout.panels)parts.push(`<rect x="${panel.x}" y="${panel.y}" width="${panel.w}" height="${panel.h}" rx="12" fill="${c.panel}" stroke="${c.panelLine}"${panel.loose?' stroke-dasharray="4 4"':''}/>`+(panel.loose?`<text x="${panel.x+12}" y="${panel.y+18}" font-size="11" fill="${c.muted}">${escapeXml(panel.label)}</text>`:''));
 for(const line of layout.connectors){
  const dash=line.loop?' stroke-dasharray="6 4"':line.kind==='note'?' stroke-dasharray="2 3"':'';
  parts.push(`<path d="${line.path}" fill="none" stroke="${c.line}" stroke-width="1.5"${dash}${line.kind==='note'?'':' marker-end="url(#arrow)"'}/>`);
  const label=line.label;
  if(label)parts.push(`<text x="${label.x}" y="${label.y}" font-size="10.5" fill="${c.text}" text-anchor="${label.anchor}"${label.rotate?` transform="rotate(-90 ${label.x} ${label.y})"`:''} paint-order="stroke" stroke="${c.background}" stroke-width="4" stroke-linejoin="round">`+label.lines.map((text,i)=>`<tspan x="${label.x}" dy="${i?12:0}">${escapeXml(text)}</tspan>`).join('')+'</text>');
 }
 for(const shape of layout.shapes){
  const outline=shapeOutline(shape),[bg,border]=fill[shape.kind];const needs=shape.kind==='step'&&shape.summary?.needs;
  const attrs=outline.tag==='polygon'?`points="${outline.points}"`:outline.tag==='path'?`d="${outline.d}"`:`width="${outline.width}" height="${outline.height}" rx="${outline.rx}"`;
  parts.push(`<g transform="translate(${shape.x},${shape.y})"><${outline.tag} ${attrs} fill="${bg}" stroke="${needs?c.needs:border}" stroke-width="1.5"${needs?' stroke-dasharray="5 3"':''}/>`+
   shapeText(shape).map(row=>`<text x="${row.x}" y="${row.y}" font-size="${row.size}" font-weight="${row.weight}" fill="${row.role==='muted'?c.muted:row.role==='needs'?c.needs:row.role==='type'?c.startLine:c.text}"${row.role==='type'?' letter-spacing="0.6"':''}${row.anchor?` text-anchor="${row.anchor}"`:''}>${escapeXml(row.text)}</text>`).join('')+'</g>');
 }
 parts.push('</g>');
 if(anytime.length){
  const y0=layout.height+top+8;
  parts.push(`<rect x="24" y="${y0}" width="${Math.max(200,width-48)}" height="${bottom-16}" rx="10" fill="${c.note}" stroke="${c.noteLine}"/>`,
   `<text x="36" y="${y0+18}" font-size="12" font-weight="700" fill="${c.text}">Instant replies: ${escapeXml(ANYTIME_HELP)}</text>`,
   ...listLines.map((text,i)=>`<text x="${36+Math.floor(i/perColumn)*300}" y="${y0+36+(i%perColumn)*15}" font-size="10.5" fill="${c.text}">${escapeXml(text)}</text>`));
 }
 parts.push('</svg>');
 return parts.join('');
}

// ---- Editing in flowchart terms. Every change goes through the graph functions above, so validation is unchanged. ----
// Put the paths leaving a step in this order (first is checked first). Only the order changes, never the paths.
export function setPathOrder(graph,from,ids){
 const siblings=pathsFrom(graph,from);
 const order=[...ids.filter(id=>siblings.some(edge=>edge.id===id)),...siblings.map(edge=>edge.id).filter(id=>!ids.includes(id))];
 const step=Math.max(1,Math.min(10,Math.floor(1000/Math.max(1,order.length))));
 const priority=new Map(order.map((id,i)=>[id,(order.length-1-i)*step]));
 return {...graph,edges:(graph.edges||[]).map(edge=>edge.from===from&&priority.has(edge.id)?{...edge,priority:priority.get(edge.id)}:edge)};
}
// Move a path to the end so it is checked last: with no conditions it becomes the Otherwise path.
export function makeLastPath(graph,id){
 const edge=(graph.edges||[]).find(e=>e.id===id);if(!edge)return graph;
 return setPathOrder(graph,edge.from,[...pathsFrom(graph,edge.from).map(e=>e.id).filter(other=>other!==id),id]);
}
// A new branch from a step that already has a way out: a new step, checked before the others, with a condition to
// fill in (so it never silently takes over from the Otherwise path).
export function addBranch(graph,from,purpose='New step'){
 const node=(graph.nodes||[]).find(n=>n.id===from);
 const hadPaths=pathsFrom(graph,from).length>0;
 const {graph:withStep,id}=addStepAfter(graph,from,purpose);
 const edge=(withStep.edges||[]).find(e=>e.from===from&&e.to===id);
 if(!edge||!hadPaths)return {graph:withStep,id,edgeId:edge?.id||''};
 return {graph:updateConnection(withStep,edge.id,{when:[{fact:branchFact(node),op:'exists'}]}),id,edgeId:edge.id};
}
// Connect two steps by dragging. As with a new branch, a step that already has a way out gets the new path with a
// condition to fill in.
export function connectSteps(graph,from,to){
 const had=pathsFrom(graph,from).length>0,{graph:next,id}=addConnection(graph,from,to);
 if(!id||next===graph||!had)return {graph:next,id};
 const node=(graph.nodes||[]).find(n=>n.id===from);
 return {graph:updateConnection(next,id,{when:[{fact:branchFact(node),op:'exists'}]}),id};
}
// A new first step for a kind of enquiry (added after the Start pill); the old first step follows it.
export function insertStepAtStart(graph,routeId,purpose='New first step'){
 const route=(graph.routes||[]).find(r=>r.id===routeId);if(!route)return {graph,id:''};
 const {graph:withStep,id}=addStepAfter(graph,null,purpose);
 const {graph:joined}=addConnection(withStep,id,route.entry);
 return {graph:{...joined,routes:joined.routes.map(r=>r.id===routeId?{...r,entry:id}:r)},id};
}
// The order and conditions the runtime follows, for checking that an edit changed only what it meant to.
export const routingSignature=graph=>JSON.stringify([...(graph?.nodes||[])].map(node=>node.id).sort().map(id=>[id,pathsFrom(graph,id).map(edge=>[edge.to,edge.on||'visitor_input',conditionsOf(edge)])]));

// ---- Step types (Paul: "where they add a step, there isn't a step type"). A type is a template over the step fields
// that already exist (purpose, follow-up concepts, wording, outcome, exit conditions, required details, linked instant
// replies) and a reading of them, so imported journeys get types too. Nothing new is stored: the graph, its validation
// and the runtime are unchanged. A Decision is not a step: it adds branches to the step before it. ----
const CONCEPT_CODE=/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
export const CONTACT_CONCEPTS=['contact.name','contact.email','contact.phone'];
export const STEP_TYPES=[
 {key:'question',name:'Ask a question',label:'Question',shape:'process',explain:'The assistant asks for one detail and records the answer.'},
 {key:'information',name:'Give information',label:'Information',shape:'document',explain:'The assistant explains something, in your approved wording.'},
 {key:'decision',name:'Decision',label:'Decision',shape:'decision',explain:'Sends the conversation different ways, depending on what the visitor says.'},
 {key:'appointment',name:'Offer an appointment',label:'Appointment',shape:'terminator',outcome:'calendar',ends:true,purpose:'Offer an appointment',explain:'Offers real times from your calendar.'},
 {key:'callback',name:'Arrange a callback',label:'Callback',shape:'terminator',outcome:'callback_request',ends:true,purpose:'Arrange a callback',explain:'Your team calls the visitor back to arrange a time.'},
 {key:'booking_link',name:'Send booking link',label:'Booking link',shape:'terminator',outcome:'booking_link',ends:true,purpose:'Send the booking link',explain:'A Book button opens your own booking page.'},
 {key:'details',name:'Take their details',label:'Details form',shape:'form',outcome:'callback_request',ends:true,purpose:'Take their details',explain:'The form on screen collects name, email and phone for your team.'},
 {key:'reply',name:'Instant reply',label:'Instant reply',shape:'note',explain:'Links one of your instant replies to this point in the conversation.'},
 {key:'end',name:'End conversation',label:'End',shape:'terminator',ends:true,purpose:'End the conversation',explain:'The conversation ends here, with no booking.'},
];
export const stepType=key=>STEP_TYPES.find(type=>type.key===key)||null;
export const DETAILS_FORM_HELP='In a typed chat the form on screen collects the visitor’s name, email and phone, so the assistant will not ask for them in the chat. Your team then contacts them.';
const wordingOf=node=>(node?.variants||[]).some(variant=>String(variant?.text||'').trim());
const linkedOf=node=>(node?.linked_reply_ids||[]).length>0||(node?.aliases||[]).length>0;
// The type a step's fields amount to. Outcomes first (they decide how the conversation ends), then a question, then
// a linked instant reply on a step that says nothing of its own, then wording; a step with no way out ends there.
export function inferStepType(node,graph){
 const outcome=node?.outcome||'';
 if(outcome==='calendar')return 'appointment';
 if(outcome==='booking_link')return 'booking_link';
 if(outcome==='callback_request')return (node.required_concepts||[]).some(concept=>CONTACT_CONCEPTS.includes(concept))?'details':'callback';
 if((node?.follow_up_concepts||[]).length)return 'question';
 if(linkedOf(node)&&!wordingOf(node))return 'reply';
 if(wordingOf(node))return 'information';
 if(graph&&node&&!pathsFrom(graph,node.id).length)return 'end';
 return 'information';
}
export const stepTypeLabel=(node,graph)=>stepType(inferStepType(node,graph))?.label||'';
const TEMPLATE_PURPOSES=new Set(['','New step','New first step',...STEP_TYPES.map(type=>type.purpose).filter(Boolean)]);
const purposeFor=(key,{concept,reply,text})=>key==='question'?'Ask for '+lowerFirst(conceptLabel(concept)):key==='information'?wrapText(text,60,1)[0]||'Give information':key==='reply'?('Instant reply: '+String(reply?.question||'').trim()).slice(0,200):stepType(key)?.purpose||'New step';
// Change a step to a type, keeping its name and wording where they fit. Returns {graph,error}; on an error the graph is
// unchanged. options: concept (Question), question (what the assistant asks), text and evidence (Information), reply.
export function setStepType(graph,nodeId,key,options={}){
 const type=stepType(key),node=(graph?.nodes||[]).find(item=>item.id===nodeId);
 if(!node)return {graph,error:'Choose a step first.'};
 if(!type||key==='decision')return {graph,error:'A decision is not a step of its own: it adds branches to the step before it.'};
 const asked=new Set(node.follow_up_concepts||[]),text=String(options.text||'').trim(),question=String(options.question||'').trim();
 const concept=key==='question'?String(options.concept||node.follow_up_concepts?.[0]||''):'';
 if(key==='question'&&!CONCEPT_CODE.test(concept))return {graph,error:'Choose what the answer is recorded as.'};
 if(key==='information'&&!text&&!wordingOf(node))return {graph,error:'Add what the assistant explains.'};
 if(key==='reply'&&!options.reply&&!linkedOf(node))return {graph,error:'Choose the instant reply to link.'};
 let next={...node,outcome:type.outcome||'',follow_up_concepts:[],required_concepts:(node.required_concepts||[]).filter(item=>!CONTACT_CONCEPTS.includes(item)),
  exit:(node.exit||[]).filter(condition=>!asked.has(condition?.fact))};
 if(key==='question'){
  next.follow_up_concepts=[concept];
  next.exit=[...next.exit,{fact:concept,op:'exists'}];// passed through when the visitor has already said it
  if(question)next.variants=[{id:'ask',text:question,evidence:[]}];
 }
 if(key==='information'&&text)next.variants=[{id:'explain',text,evidence:Array.isArray(options.evidence)?options.evidence:[]}];
 if(key==='details')next.required_concepts=[...next.required_concepts,...CONTACT_CONCEPTS];
 if(key==='reply')next.variants=[];// the instant reply's answer is what the visitor sees
 if(key==='end')next.variants=[];// a step with wording of its own reads as Give information
 if(!next.required_concepts.length)delete next.required_concepts;
 if(!next.exit.length)delete next.exit;
 if(TEMPLATE_PURPOSES.has(String(node.purpose||'').trim())||String(node.purpose||'').startsWith('Ask for ')||String(node.purpose||'').startsWith('Instant reply: '))
  next.purpose=purposeFor(key,{concept,reply:options.reply,text:text||question});
 let result={...graph,nodes:(graph.nodes||[]).map(item=>item.id===nodeId?next:item)};
 // End conversation: no way out and no outcome. Its paths go (the step editor says so before the change).
 if(key==='end')result={...result,edges:(result.edges||[]).filter(edge=>edge.from!==nodeId)};
 if(key==='reply'&&options.reply)result=linkReply(result,nodeId,options.reply);
 return {graph:result,error:''};
}
// Shown before a step is added after one that ends the conversation.
export function followWarning(graph,nodeId){
 const node=(graph?.nodes||[]).find(item=>item.id===nodeId);if(!node)return '';
 const key=inferStepType(node,graph),type=stepType(key);
 if(!type?.ends)return '';
 const name='“'+(String(node.purpose||'').trim()||'This step')+'”';
 return key==='end'?name+' ends the conversation. A step after it means the conversation carries on instead of ending there.'
  :name+' ends the conversation'+(String(node.purpose||'').trim()===type.purpose?'':' ('+type.name+')')+'. A step after it is only reached if the visitor carries on talking afterwards.';
}
// A Decision adds branches to a step (never a node of its own): a step with no way out gets an Otherwise path and one
// answer to fill in; a step with a way out gets one more answer, checked first. The branches go to new steps, which can
// be pointed at existing ones in the decision editor.
export function addDecision(graph,from){
 if(!(graph?.nodes||[]).some(node=>node.id===from))return {graph,from:'',added:[]};
 let next=graph;const added=[];
 if(!pathsFrom(next,from).length){const made=addStepAfter(next,from,'Otherwise');next=made.graph;added.push(made.id);}
 const made=addBranch(next,from,'New step');added.push(made.id);
 return {graph:made.graph,from,added};
}
// Add a step of a type after a shape: after a Start pill it becomes the first step; after a step with a way out it is a
// new branch with a condition to fill in; otherwise it simply follows. Returns {graph,id,error} or, for a Decision,
// {graph,decision:from}.
export function addTypedStep(graph,target,key,options={}){
 if(!target)return {graph,id:'',error:'Choose a shape first.'};
 if(key==='decision'){
  if(target.kind==='start')return {graph,id:'',error:'A decision comes after a step. Add a step first.'};
  // On a path, the decision is made at the step the path leaves.
  const source=target.kind==='edge'?(graph.edges||[]).find(item=>item.id===target.id)?.from:target.id;
  const {graph:next,from}=addDecision(graph,source);return from?{graph:next,id:'',decision:from,error:''}:{graph,id:'',error:'Choose a step first.'};
 }
 if(!stepType(key))return {graph,id:'',error:'Choose a step type.'};
 let made;
 if(target.kind==='start')made=insertStepAtStart(graph,target.id,'New step');
 else if(target.kind==='edge'){
  const edge=(graph.edges||[]).find(item=>item.id===target.id);if(!edge)return {graph,id:'',error:'That path no longer exists.'};
  const {graph:withStep,id}=addStepAfter(graph,null,'New step'),edgeIds=new Set((withStep.edges||[]).map(item=>item.id));
  const onward=key==='end'?[]:[{id:uniqueId(edgeIds,'to_'+edge.to),from:id,to:edge.to,priority:0,on:'visitor_input'}];
  made={graph:{...withStep,edges:[...withStep.edges.map(item=>item.id===edge.id?{...item,to:id}:item),...onward]},id};
 }
 else made=pathsFrom(graph,target.id).length?addBranch(graph,target.id,'New step'):addStepAfter(graph,target.id,'New step');
 const typed=setStepType(made.graph,made.id,key,options);
 if(typed.error)return {graph,id:'',error:typed.error};
 return {graph:typed.graph,id:made.id,error:''};
}
// A branch can go to a new step as well as an existing one.
export function pointToNewStep(graph,edgeId,purpose='New step'){
 const edge=(graph?.edges||[]).find(item=>item.id===edgeId);if(!edge)return {graph,id:''};
 const {graph:withStep,id}=addStepAfter(graph,null,purpose);
 return {graph:updateConnection(withStep,edgeId,{to:id}),id};
}

// ---- RC2.1 accessibility (M6 follow-up): the flowchart as a plain list, for keyboard and screen-reader users. Each
// kind of enquiry lists its steps in the order the visitor meets them (first step, then each way out in the order the
// runtime checks them). A step reached by several conversations is listed once, under the first, as on the chart; steps
// no conversation reaches are listed last. Each step gives its type, its name, what the assistant says or asks, and
// where each answer leads. Nothing is stored: it is another reading of the same graph. ----
export function stepList(graph){
 const nodes=new Map((graph?.nodes||[]).map(node=>[node.id,node])),seen=new Set(),groups=[];
 const titleOf=id=>stepSummary(nodes.get(id)).title;
 const item=(id,number)=>{
  const node=nodes.get(id),summary=stepSummary(node),decision=decisionFor(graph,id),paths=pathsFrom(graph,id);
  const leads=decision?decision.branches.map(branch=>({label:branch.label,to:branch.edge.to,toTitle:titleOf(branch.edge.to),detail:branch.detail}))
   :paths.map(edge=>({label:conditionsOf(edge).length?answerLabel(edge):'Next',to:edge.to,toTitle:titleOf(edge.to),detail:describeConditions(edge.when)}));
  return {id,number,type:stepTypeLabel(node,graph)||'Step',title:summary.title,says:summary.assistant.replace(/^Assistant: /,''),collects:summary.collects,
   needs:summary.needs,question:decision?decision.question:'',leads,ends:!paths.length};
 };
 for(const route of graph?.routes||[]){
  const steps=[],queue=[route.entry];
  while(queue.length){const id=queue.shift();if(!nodes.has(id)||seen.has(id))continue;seen.add(id);steps.push(item(id,steps.length+1));for(const edge of pathsFrom(graph,id))queue.push(edge.to);}
  groups.push({key:route.id,label:String(route.label||'').trim()||'Untitled conversation',steps});
 }
 const loose=[...nodes.keys()].filter(id=>!seen.has(id));
 if(loose.length)groups.push({key:'',label:'Not reached from any conversation',steps:loose.map((id,i)=>item(id,i+1))});
 return groups;
}
