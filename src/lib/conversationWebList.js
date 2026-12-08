// Rows for the Conversation Web list page: one row per conversation (route) in the draft, with a plain status taken
// from the real draft and live graphs. Pure functions, so the list can be tested without a browser.
//   Live           the route is published and the draft has not changed it
//   Draft          the route is published but the draft has changes that are not live yet
//   Not published  the route exists only in the draft
export const ROUTE_STATUSES=['Live','Draft','Not published'];

// The steps a route reaches from its first step, in the order the conversation meets them.
export function routeSteps(graph,entry){
 const nodes=new Set((graph?.nodes||[]).map(node=>node.id)),edges=graph?.edges||[];
 const seen=[],queue=[entry];
 while(queue.length){
  const id=queue.shift();
  if(!nodes.has(id)||seen.includes(id))continue;
  seen.push(id);
  for(const edge of edges.filter(item=>item.from===id).sort((a,b)=>(b.priority||0)-(a.priority||0)))queue.push(edge.to);
 }
 return seen;
}

// Everything that decides how a route behaves. Box positions on the flowchart are left out: moving a box is not a change
// a visitor would notice.
function signature(graph,route){
 const ids=routeSteps(graph,route.entry),inRoute=new Set(ids),byId=new Map((graph?.nodes||[]).map(node=>[node.id,node]));
 const nodes=ids.map(id=>{const {layout:_layout,...rest}=byId.get(id)||{};return rest;});
 const edges=(graph?.edges||[]).filter(edge=>inRoute.has(edge.from)).map(edge=>JSON.stringify(edge)).sort();
 return JSON.stringify({label:route.label||'',entry:route.entry,nodes,edges});
}

export function routeStatus(route,draft,live){
 const published=(live?.routes||[]).find(item=>item.id===route.id);
 if(!published)return 'Not published';
 return signature(live,published)===signature(draft,route)?'Live':'Draft';
}

export function routeRows(draft,live){
 const byId=new Map((draft?.nodes||[]).map(node=>[node.id,node]));
 return (draft?.routes||[]).map(route=>{
  const first=byId.get(route.entry),phrase=String((first?.phrases||[])[0]||'').trim(),steps=routeSteps(draft,route.entry).length;
  const opening=phrase?'Starts when a visitor says "'+phrase+'"':String(first?.purpose||'').trim()||'No first step yet';
  return {id:route.id,label:String(route.label||'').trim()||'Untitled conversation',entry:route.entry,phrase,steps,
   description:opening+' · '+steps+' step'+(steps===1?'':'s'),status:routeStatus(route,draft,live),
   text:[route.label,...routeSteps(draft,route.entry).flatMap(id=>[byId.get(id)?.purpose,...(byId.get(id)?.phrases||[])])].join(' ').toLowerCase()};
 });
}

export const filterRows=(rows,query,status)=>{
 const q=String(query||'').trim().toLowerCase();
 return rows.filter(row=>(status==='all'||!status||row.status===status)&&(!q||row.text.includes(q)));
};

// True when the workspace has nothing in the Conversation Web yet: no draft steps and nothing live.
export const hasNoConversations=view=>!(view?.graph?.nodes||[]).length&&!(view?.graph?.routes||[]).length&&!view?.live;

// The name typed in Add a conversation: required, at most 80 characters (the route label limit), and not the same as a
// conversation already in the draft, so two rows can always be told apart. Returns the problem in plain words, or ''.
export function checkConversationName(label,rows=[]){
 const name=String(label||'').trim();
 if(name.length<2)return 'Type a name for this kind of enquiry, for example "Wedding dress appointments".';
 if(name.length>80)return 'Keep the name to 80 characters or fewer.';
 if(rows.some(row=>String(row.label||'').trim().toLowerCase()===name.toLowerCase()))return 'You already have a conversation called "'+name+'". Open it from the list, or choose another name.';
 return '';
}

// The conversation a suggested flow added: the route whose first step is one of the steps the server reports as added.
export function routeForAdded(graph,added=[]){
 const ids=new Set(added);
 return (graph?.routes||[]).find(route=>ids.has(route.entry))||null;
}
