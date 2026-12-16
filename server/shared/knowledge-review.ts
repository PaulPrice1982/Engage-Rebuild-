import {authorizeWorkspace} from './access.ts';
import {allRows} from './daily-maintenance.ts';
import {approvedChunks,normaliseOrigin} from './guardrails.ts';
import {guidedHandoffEnabled} from './handoff.ts';
import {requestUser} from './pilot.ts';
import {activeSources,sourceContent} from './website-workflow.ts';
import {createWorkspaceSearchCache} from './knowledge-search.ts';

const getSearch=createWorkspaceSearchCache();

export function workspaceKnowledgeSearch(service,workspaceId){
 return getSearch(workspaceId,async()=>{
  const sources=await approvedWorkspaceSources(service,workspaceId);
  return {hasSources:sources.length>0,chunks:await workspaceKnowledgeChunks(service,workspaceId,sources)};
 },service.knowledgeSourceRevision);
}

export async function approvedWorkspaceSources(service,workspaceId) {
 const rows=await allRows(service.entities.KnowledgeSource,{workspace_id:workspaceId});
 return activeSources(rows.filter(source=>source.workspace_id===workspaceId));
}

export async function workspaceKnowledgeChunks(service,workspaceId,sources) {
 const inline=sources.filter(source=>source.content).map(source=>({
  id:source.id+'_answer',workspace_id:workspaceId,source_id:source.id,content:source.content,source_title:source.title,position:0,
 }));
 const sourceIds=sources.filter(source=>!source.content).map(source=>source.id);
 const chunks=[];
 for(let start=0;start<sourceIds.length;start+=500){
  chunks.push(...await allRows(service.entities.KnowledgeChunk,{workspace_id:workspaceId,source_id:{$in:sourceIds.slice(start,start+500)}}));
 }
 if(sourceIds.length>500)chunks.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 // 6.1.1 links with cards off: each chunk of a crawled website page carries that page's addresses (its canonical address
 // when it has one, and the address it was read from), so search_knowledge can offer the approved page when a visitor
 // asks for a link. Each address is checked against the business's own domains before the model sees it (live-brain.ts runTool).
 const pages=new Map(sources.filter(source=>source.type==='website').map(source=>[source.id,[source.page_meta?.canonical_url,source.source_url].filter(Boolean).map(String)]).filter(([,urls])=>urls.length));
 return approvedChunks(inline.concat(chunks),sources,workspaceId).map(chunk=>pages.has(chunk.source_id)&&!chunk.page_urls?{...chunk,page_urls:pages.get(chunk.source_id)}:chunk);
}

export async function reviewWorkspaceKnowledge(service,workspace) {
 const sources=await approvedWorkspaceSources(service,workspace.id);
 const chunks=await workspaceKnowledgeChunks(service,workspace.id,sources);
 const bySource=new Map();
 for(const chunk of chunks){
  const group=bySource.get(chunk.source_id)||[];
  group.push(chunk);
  bySource.set(chunk.source_id,group);
 }
 const groups=sources.map(source=>{
  const title=String(source.title||'Untitled source').trim()||'Untitled source';
  const text=sourceContent(bySource.get(source.id)||[]).trim();
  return {title,paragraphs:text?text.split(/\r?\n\s*\r?\n/).map(paragraph=>paragraph.trim()).filter(Boolean):[]};
 });
 groups.sort((a,b)=>a.title.localeCompare(b.title,'en-GB'));
 return {workspaceName:workspace.business_name,groups};
}

export async function knowledgeReviewTurn(req,body,client,workspaceId) {
 if(body.testHarness!==true||!guidedHandoffEnabled()||
    normaliseOrigin(req.headers.get('origin'))!==normaliseOrigin(process.env.PUBLIC_ORIGIN)||
    !/^(?:please[ ,]+)?review knowledge[.!?]*$/i.test(String(body.message||'').trim()))return null;
 const access=await authorizeWorkspace(client,await requestUser(client,req,body._pilotSession),workspaceId);
 if(access.error)return Response.json({error:access.error},{status:access.status});
 return Response.json({answer:'I’ll load the approved knowledge in the Knowledge review field.',knowledgeReview:true});
}
