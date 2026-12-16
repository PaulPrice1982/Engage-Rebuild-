// CH10 view helpers for the Conversation Web editor. Pure functions so the layout logic is testable without a browser.

// Routes as trees: each route starts at its entry node and follows connections, highest priority first.
// A node reached by more than one route is shown under each and marked as shared.
export function routeTree(graph){
 if(!graph?.nodes)return [];
 const nodes=new Map(graph.nodes.map(node=>[node.id,node])),usage=nodeUsage(graph);
 return (graph.routes||[]).map(route=>{
  const rows=[],seen=new Set(),walk=(id,depth,via)=>{
   const node=nodes.get(id);if(!node)return;
   const repeat=seen.has(id);rows.push({id,depth,purpose:node.purpose,via,shared:(usage.get(id)||[]).length>1,repeat});
   if(repeat||depth>12)return;seen.add(id);
   for(const edge of (graph.edges||[]).filter(e=>e.from===id).sort((a,b)=>b.priority-a.priority))walk(edge.to,depth+1,edge);
  };
  walk(route.entry,0,null);
  return {route,rows};
 });
}

export function nodeUsage(graph){
 const usage=new Map();
 for(const route of graph?.routes||[]){
  const seen=new Set(),queue=[route.entry];
  while(queue.length){const id=queue.shift();if(seen.has(id))continue;seen.add(id);usage.set(id,[...(usage.get(id)||[]),route.id]);for(const edge of graph.edges||[])if(edge.from===id)queue.push(edge.to);}
 }
 return usage;
}

// A short, business-readable comparison of the draft with the live version.
export function describeChange(live,draft){
 const before=new Map((live?.nodes||[]).map(node=>[node.id,node])),after=new Map((draft?.nodes||[]).map(node=>[node.id,node]));
 const added=[...after.keys()].filter(id=>!before.has(id)),removed=[...before.keys()].filter(id=>!after.has(id));
 const changed=[...after.keys()].filter(id=>before.has(id)&&JSON.stringify(before.get(id))!==JSON.stringify(after.get(id)));
 const routes=(draft?.routes||[]).length-(live?.routes||[]).length,connections=(draft?.edges||[]).length-(live?.edges||[]).length;
 const lines=[];
 if(added.length)lines.push(added.length+' new step'+(added.length===1?'':'s')+': '+added.join(', '));
 if(removed.length)lines.push(removed.length+' removed step'+(removed.length===1?'':'s')+': '+removed.join(', '));
 if(changed.length)lines.push(changed.length+' changed step'+(changed.length===1?'':'s')+': '+changed.join(', '));
 if(routes)lines.push((routes>0?'+':'')+routes+' route'+(Math.abs(routes)===1?'':'s'));
 if(connections)lines.push((connections>0?'+':'')+connections+' connection'+(Math.abs(connections)===1?'':'s'));
 return lines.length?lines:['No differences from the live version.'];
}

export const linesToList=text=>String(text||'').split('\n').map(line=>line.trim()).filter(Boolean);
export const listToLines=list=>(Array.isArray(list)?list:[]).join('\n');

// Replace one node in a graph without mutating the original.
export function withNode(graph,id,patch){return {...graph,nodes:(graph.nodes||[]).map(node=>node.id===id?{...node,...patch}:node)};}

// Spec v3.2 D2: waits for a background job (journeys built from uploaded conversations) to finish, reporting progress.
// invoke is base44.functions.invoke; the wait gives up after about ten minutes and the job carries on in the background.
export const JOB_DONE=['completed','partially_failed','failed','cancelled'];
export async function waitForJob(invoke,workspaceId,jobId,{onProgress=null,intervalMs=1500,maxPolls=400,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 for(let poll=0;poll<maxPolls;poll++){
  const {data}=await invoke('manageJobs',{action:'get',workspaceId,jobId});
  const job=data?.job;
  if(job){if(typeof onProgress==='function')onProgress(job);if(JOB_DONE.includes(job.status))return job;}
  await sleep(intervalMs);
 }
 return null;
}
// v0.7 uploads: a request id for one upload, so a resent or double-clicked request returns the same job.
export function newRequestId(){
 return (globalThis.crypto?.randomUUID?.()||String(Date.now())+Math.random().toString(16).slice(2)).replace(/-/g,'');
}
// What a finished journey job did, in one sentence.
export function journeySummary(job){
 if(!job)return 'Your conversations are still being turned into journeys. They will appear in your Conversation Web list when ready.';
 if(job.status!=='completed')return job.error||'The conversations could not be turned into journeys. Nothing was changed; try again.';
 const result=job.result||{},journeys=result.journeys||[],skipped=result.skipped||[];
 const steps=journeys.reduce((n,j)=>n+(j.steps||0),0),conversations=result.counts?.conversations||0;
 const text=conversations+' conversation'+(conversations===1?'':'s')+' read. '+(journeys.length?journeys.length+' journey'+(journeys.length===1?'':'s')+' with '+steps+' step'+(steps===1?'':'s')+' added to your draft as Not published. Open each one in the Conversation Web list to check it, then publish.':'No journeys were added.');
 return skipped.length?text+' '+skipped.length+' left out: '+skipped[0].reason:text;
}
export async function fileToBase64(file){
 const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
 for(let i=0;i<bytes.length;i+=16000)binary+=String.fromCharCode(...bytes.subarray(i,i+16000));
 return btoa(binary);
}
