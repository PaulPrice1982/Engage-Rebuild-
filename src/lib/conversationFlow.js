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
};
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

export const OUTCOME_LABELS={'':'Use my business-wide booking setting',calendar:'Offer times from my calendar',callback_request:'Collect details for my team',booking_link:'Send my booking link'};

// Plain English for a connection's conditions.
export function describeConditions(when){
 const parts=(Array.isArray(when)?when:[]).map(c=>{
  const what=conceptLabel(c.fact);
  switch(c.op){case 'exists':return what+' is known';case 'missing':return what+' is not known yet';case 'declined':return 'they declined to give '+what.toLowerCase();
   case 'unknown':return 'they don’t know '+what.toLowerCase();case 'eq':return what+' is '+c.value;case 'neq':return what+' is not '+c.value;
   case 'in':return what+' is one of '+(c.value||[]).join(', ');case 'gt':return what+' is more than '+c.value;case 'lt':return what+' is less than '+c.value;default:return what;}
 });
 return parts.length?'If '+parts.join(' and '):'';
}

// Layout: each route is a horizontal band, steps placed left to right by distance from the route's first step.
// A step shared by several routes is drawn once, in the first route that reaches it.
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
  for(const [depth,ids] of columns)ids.forEach((id,row)=>placed.set(id,{id,route:route.id,x:BOX.labelWidth+depth*(BOX.width+BOX.gapX),y:top+row*(BOX.height+BOX.gapY)}));
  bands.push({route,y:top,height});
  top+=height+BOX.bandGap;
 }
 // Steps no route reaches (still being built) go in a final band so they are never hidden.
 const loose=[...nodes.keys()].filter(id=>!placed.has(id));
 if(loose.length){loose.forEach((id,i)=>placed.set(id,{id,route:'',x:BOX.labelWidth+i*(BOX.width+BOX.gapX),y:top}));bands.push({route:{id:'',label:'Not connected yet'},y:top,height:BOX.height});top+=BOX.height+BOX.bandGap;}
 const boxes=[...placed.values()].map(box=>({...box,node:nodes.get(box.id)}));
 const lines=edges.filter(e=>placed.has(e.from)&&placed.has(e.to)).map(edge=>{
  const a=placed.get(edge.from),b=placed.get(edge.to),back=b.x<=a.x;
  const x1=a.x+BOX.width,y1=a.y+BOX.height/2,x2=back?b.x+BOX.width/2:b.x,y2=back?b.y+BOX.height:b.y+BOX.height/2;
  const path=back?`M${x1},${y1} C${x1+40},${y1} ${x2},${y2+50} ${x2},${y2}`:`M${x1},${y1} C${(x1+x2)/2},${y1} ${(x1+x2)/2},${y2} ${x2},${y2}`;
  return {edge,path,label:describeConditions(edge.when),labelX:back?x2:(x1+x2)/2,labelY:back?y2+60:y2-4};
 });
 const width=Math.max(BOX.labelWidth+BOX.width,...boxes.map(b=>b.x+BOX.width))+40;
 return {boxes,lines,bands,width,height:Math.max(top,BOX.height)};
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
