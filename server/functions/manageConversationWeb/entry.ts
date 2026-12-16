// CH10: customer authoring and publication of the Conversation Web. Every change is checked against the draft
// revision the editor saw. Publication creates an immutable version with the exact graph, its digest, the
// approver and the evidence it relies on. Simulation never writes anything. Where a workspace turns on role
// separation, the person who last edited a draft cannot approve it.
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {activeSources} from '../../shared/website-workflow.ts';
import {list} from '../../shared/bd.ts';
import {validateGraph,LIMITS} from '../../shared/conversation-web.ts';
import {publicationBlockers,publishVersion,simulate,digest,stampOwnerVariants,ownerFigureNotes,newVariantTexts} from '../../shared/conversation-web-authoring.ts';
import {rememberDrafted,draftedTexts,systemDraftedTexts} from '../../shared/drafted-text.ts';
import {listImports,saveImport,draftGraph,saveDraftGraph} from '../../shared/transcript-store.ts';
import {tenantCapability} from '../../shared/capabilities.ts';
import {schedulePrewarm} from '../../shared/speech-prewarm.ts';
import {enqueueJob,publicJob} from '../../shared/jobs.ts';
import {instantReplies} from '../../shared/instant-replies.ts';
import {listProposals,lastAnalysis,previewFlow,simulateFlow,applyFlowProposals,markDrafted,changeProposal,activeReplyIds} from '../../shared/proposals.ts';
import {generateEvidence} from '../../shared/ai.ts';
import {wizardInput,knowledgeFor,wizardPrompt,normaliseDraft,WIZARD_SCHEMA} from '../../shared/flow-wizard.ts';
import {counterHit} from '../../runtime/coordination.ts';

const fail=(error:string,status:number,extra:any={})=>Response.json({error,...extra},{status});

// v0.14.1: Build with AI makes a model call, so each business may draft at most DRAFT_LIMIT flows a minute. Counted in
// the shared RateCounter (one limit across every serving process); if that cannot be reached the limit is still applied
// in this process's memory, so a database fault never switches it off.
const DRAFT_LIMIT={name:'rate:draftFlow',limit:10,windowMs:60_000};
const draftLocal=new Map<string,{start:number,count:number}>();
async function draftAllowed(workspaceId:string){
 const now=Date.now(),start=Math.floor(now/DRAFT_LIMIT.windowMs)*DRAFT_LIMIT.windowMs;
 const local=draftLocal.get(workspaceId);
 const counted=local&&local.start===start?local:{start,count:0};
 const inMemory=counted.count<DRAFT_LIMIT.limit;if(inMemory)counted.count++;
 if(draftLocal.size>10_000)draftLocal.clear();draftLocal.set(workspaceId,counted);
 const resetIn=Math.max(1,Math.ceil((start+DRAFT_LIMIT.windowMs-now)/1000));
 try{return {allowed:(await counterHit(DRAFT_LIMIT.name,workspaceId,{windowMs:DRAFT_LIMIT.windowMs,limit:DRAFT_LIMIT.limit,now})).allowed,resetIn};}
 catch{return {allowed:inMemory,resetIn};}
}

// Optional action-level roles: {editors:[], reviewers:[], publishers:[]} lists of email addresses.
function allowed(workspace:any,user:any,role:'editors'|'reviewers'|'publishers'){
 const roles=workspace.conversation_web_roles;
 if(user?.role==='admin'||!roles||!Array.isArray(roles[role]))return true;
 return roles[role].map((e:any)=>String(e).toLowerCase()).includes(String(user?.email||'').toLowerCase());
}

// The approved knowledge as one text, for the notes on figures in the business's own wording.
const approvedText=(ev:{sources:any[],chunks:any[]})=>[...ev.sources.map((s:any)=>String(s.content||'')),...ev.chunks.map((c:any)=>String(c.content||''))].join('\n');
async function evidence(service:any,workspaceId:string){
 const sources=activeSources(await service.entities.KnowledgeSource.filter({workspace_id:workspaceId},'-created_date',500));
 const ids=sources.map((s:any)=>s.id);
 const chunks=ids.length?await service.entities.KnowledgeChunk.filter({workspace_id:workspaceId,source_id:{$in:ids}},'position',5000):[];
 return {sources,chunks,sourceIds:new Set<string>(ids)};
}

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body=await req.json().catch(()=>({}));
  const user=await requestUser(client,req),auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return fail(auth.error,auth.status);
  const workspace=auth.workspace,email=String(user?.email||''),separation=workspace.conversation_web_separation===true;
  if(!tenantCapability(workspace,'conversation_web_v1'))return fail('The Conversation Web is not enabled for this business.',404);
  // Build 6.1 Build with AI: one flow drafted from the business's description and approved knowledge, for review. The
  // model call runs outside the draft lock and nothing is written: the business saves the reviewed flow with 'save'.
  if(body.action==='draft_flow'){
   if(!allowed(workspace,user,'editors'))return fail('You do not have permission to edit the Conversation Web.',403);
   const checked=wizardInput(body);if('error' in checked)return fail(String(checked.error),400);
   const rate=await draftAllowed(String(workspace.id));
   if(!rate.allowed)return new Response(JSON.stringify({error:'You have drafted '+DRAFT_LIMIT.limit+' flows in the last minute. Wait a minute, then try again. Nothing was saved.',rateLimited:true}),{status:429,headers:{'content-type':'application/json','retry-after':String(rate.resetIn)}});
   const ev=await evidence(service,workspace.id);
   const bySource=ev.sources.map((s:any)=>({id:s.id,title:String(s.title||'Approved knowledge'),text:[String(s.content||''),...ev.chunks.filter((c:any)=>c.source_id===s.id).map((c:any)=>String(c.content||''))].join('\n').trim()}));
   const knowledge=knowledgeFor(bySource,checked.input.situation);
   let raw:any;
   try{
    raw=await generateEvidence(service,workspace,{add_context_from_internet:false,prompt:wizardPrompt({businessName:String(workspace.business_name||''),sector:String(workspace.sector||workspace.business_sector||''),input:checked.input,knowledge}),response_json_schema:WIZARD_SCHEMA,max_output_tokens:1600,timeoutMs:60_000});
    if(typeof raw==='string')raw=JSON.parse(raw);
   }catch{return fail('The flow could not be drafted just now. Nothing was saved. Try again in a minute, or build the flow yourself with Add a conversation.',502);}
   const drafted=normaliseDraft(raw,{knowledge,sources:ev.sources,chunks:ev.chunks,goal:checked.input.goal});
   if(!drafted.flow.response.text&&!drafted.flow.triggers.length)return fail('The flow could not be drafted from that description. Nothing was saved. Add a little more detail and try again.',502);
   // 2026.12.16v0.86: the server remembers (as digests) what it drafted, so that saving this wording unchanged does not
   // make it the business's own (drafted-text.ts). The draft itself is still not saved.
   await rememberDrafted(String(workspace.id),draftedTexts(drafted.flow));
   return Response.json({...drafted,knowledge:knowledge.length,saved:false});
  }
  return await atomic('conversation-web-draft:'+workspace.id,async()=>{
   const {record,imports}=await listImports(service,workspace,email);
   const {graph,revision}=draftGraph(record);
   const versions=list(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:{$in:['published','retired']}},'-version',50));
   const published=versions.find((v:any)=>v.status==='published')||null;
   const ev=await evidence(service,workspace.id);
   const state=()=>({graph,revision,live:published?.conversation_web||null,validation:graph?validateGraph(graph,{sourceIds:ev.sourceIds}):{valid:false,errors:[]},approval:record.conversation_web_approval||null,editedBy:record.conversation_web_edited_by||'',separation,
    blockers:publicationBlockers({graph,sourceIds:ev.sourceIds,imports,published,separation,approval:record.conversation_web_approval,revision,editor:record.conversation_web_edited_by||'',publisher:email,replies:instantReplies(workspace)}),
    // 2026.12.16v0.81: figures in the business's own wording that approved knowledge does not contain. Shown as a note
    // to check; they never stop saving or publishing.
    notes:graph?ownerFigureNotes(graph,approvedText(ev)):[],
    history:versions.map((v:any)=>({version:v.version,status:v.status,published_at:v.published_at||'',published_by:v.published_by||'',hasWeb:!!v.conversation_web,publication:v.conversation_web_publication||null})),
    imports:imports.map((job:any)=>({id:job.id,file_name:job.file_name,status:job.status,conversations:job.conversations||1,generated:job.generated===true,created_at:job.created_at,flags:job.flags,redaction:job.redaction,proposal:job.proposal,merged_items:job.merged_items||[],resolved_items:job.resolved_items||[],answered_items:job.answered_items||[]})),
    sources:ev.sources.map((s:any)=>({id:s.id,title:s.title||'Approved knowledge'})),
    // v0.7 Visio view: the instant replies, so the flowchart can show which steps they lead into (read only).
    replies:instantReplies(workspace).map((r:any)=>({question:r.question,answer:r.answer,status:r.status,...(r.proposal_id?{proposal_id:r.proposal_id}:{})}))});
   const expect=()=>Number.isInteger(body.expectedRevision)&&body.expectedRevision===revision;
   const stale=()=>fail('Someone else changed this draft. Reload it and try again.',409,{revision});
   if(body.action==='get')return Response.json(state());
   // Spec v3.1 FLOW-01 to FLOW-04: Suggested flows. Preview and simulation never write; approval goes into the draft only.
   if(body.action==='generate'){
    const {job,duplicate}=await enqueueJob({workspace,user,type:'conversation_analysis',requestId:String(body.requestId||'').slice(0,80)});
    return Response.json({job,duplicate});
   }
   if(body.action==='flow_proposals'){
    const [list,last]=await Promise.all([listProposals(service,workspace,{type:'flow',q:body.q,status:body.status,sort:body.sort,page:body.page,pageSize:body.pageSize}),lastAnalysis(service,workspace.id)]);
    return Response.json({...list,job:publicJob(last.active),lastRun:last.finished?{finished_at:last.finished.finished_at,result:last.finished.result||null}:null});
   }
   if(body.action==='preview_proposal'||(body.action==='simulate'&&body.proposalId)){
    const proposal=await service.entities.ConversationProposal.get(String(body.proposalId||'')).catch(()=>null);
    if(!proposal||proposal.workspace_id!==workspace.id||proposal.type!=='flow')return fail('This suggestion no longer exists. Refresh the list.',404);
    if(body.action==='preview_proposal')return Response.json({...previewFlow(graph,proposal,{...ev,activeReplyIds:activeReplyIds(workspace)}),revision});
    return Response.json(simulateFlow(graph,proposal,{...ev,activeReplyIds:activeReplyIds(workspace)},body.messages));
   }
   if(body.action==='apply_proposals'){
    if(!allowed(workspace,user,'editors'))return fail('You do not have permission to edit the Conversation Web.',403);
    if(!expect())return stale();
    const result=await applyFlowProposals(service,workspace,{record,graph,revision,ids:body.ids,actor:email,known:{...ev,activeReplyIds:activeReplyIds(workspace)},saveDraftGraph});
    return Response.json({results:result.results,drafted:result.drafted,revision:result.revision,validation:result.graph?validateGraph(result.graph,{sourceIds:ev.sourceIds}):null});
   }
   if(['dismiss_proposal','restore_proposal','snooze_proposal','unsnooze_proposal'].includes(body.action)){
    const action=({dismiss_proposal:'dismiss',restore_proposal:'restore',snooze_proposal:'snooze',unsnooze_proposal:'unsnooze'} as const)[body.action as 'dismiss_proposal'];
    const result:any=await changeProposal(service,workspace,{id:body.id,action,expectedRevision:body.expectedRevision,actor:email,days:Number(body.days)||undefined});
    return result.error?fail(result.error,result.status):Response.json(result);
   }
   if(body.action==='simulate'){
    const target=body.useDraft===false?published?.conversation_web:graph;
    if(!target)return fail('There is nothing to simulate yet.',400);
    return Response.json(simulate(target,body.messages,{sources:ev.sources,chunks:ev.chunks}));
   }
   if(body.action==='save'){
    if(!allowed(workspace,user,'editors'))return fail('You do not have permission to edit the Conversation Web.',403);
    if(!expect())return stale();
    if(!body.graph||typeof body.graph!=='object'||JSON.stringify(body.graph).length>500_000||(body.graph.nodes||[]).length>LIMITS.nodes)return fail('The Conversation Web is too large or not readable.',400);
    // 2026.12.16v0.81: wording the business typed or changed in this save is marked as its own (approved, said as
    // written); unchanged wording keeps the provenance it had. 2026.12.16v0.86: wording the system drafted (Build with
    // AI, a gap suggestion or a suggested flow) saved exactly as drafted is not marked, so it keeps the knowledge checks.
    const systemDrafted=await systemDraftedTexts(service,String(workspace.id),newVariantTexts(graph,body.graph));
    const next=stampOwnerVariants(graph,body.graph,{by:email,at:new Date().toISOString(),systemDrafted});
    await saveDraftGraph(service,record,next,revision+1);
    // Any edit invalidates an earlier approval.
    await service.entities.BDConfigVersion.update(record.id,{conversation_web_edited_by:email,conversation_web_approval:null});
    const drafted=await markDrafted(service,workspace,body.fromProposalIds,{revision:revision+1,actor:email});
    return Response.json({saved:true,drafted,revision:revision+1,validation:validateGraph(next,{sourceIds:ev.sourceIds})});
   }
   if(body.action==='approve'){
    if(!allowed(workspace,user,'reviewers'))return fail('You do not have permission to approve the Conversation Web.',403);
    if(!expect())return stale();
    if(!graph)return fail('There is no draft to approve.',400);
    if(separation&&email===record.conversation_web_edited_by)return fail('Ask someone other than the last editor to approve this draft.',403);
    const approval={revision,digest:digest(graph),by:email,at:new Date().toISOString()};
    await service.entities.BDConfigVersion.update(record.id,{conversation_web_approval:approval});
    return Response.json({approved:true,approval});
   }
   // Upload and go: a fact the business has supplied (added as approved knowledge by the checklist) is recorded against
   // the import, so the checklist does not ask for it again. It does not resolve conflicts; those keep resolveConflict.
   if(body.action==='answerItem'){
    if(!allowed(workspace,user,'reviewers'))return fail('You do not have permission to update this import.',403);
    const job=imports.find((item:any)=>item.id===body.importId);if(!job)return fail('That import has expired or does not exist.',404);
    if(!job.proposal.items.some((item:any)=>item.id===body.itemId&&item.kind==='evidence_gap'))return fail('That is not a question in this import.',400);
    await saveImport(service,record,{...job,answered_items:[...new Set([...(job.answered_items||[]),String(body.itemId)])]});
    return Response.json({answered:true});
   }
   if(body.action==='resolveConflict'){
    if(!allowed(workspace,user,'reviewers'))return fail('You do not have permission to resolve conflicts.',403);
    const job=imports.find((item:any)=>item.id===body.importId);if(!job)return fail('That import has expired or does not exist.',404);
    if(!job.proposal.items.some((item:any)=>item.id===body.itemId&&item.kind==='conflict'))return fail('That is not a conflict in this import.',400);
    await saveImport(service,record,{...job,resolved_items:[...new Set([...(job.resolved_items||[]),String(body.itemId)])],resolved_by:email});
    return Response.json({resolved:true});
   }
   if(body.action==='publish'){
    if(!allowed(workspace,user,'publishers'))return fail('You do not have permission to publish the Conversation Web.',403);
    if(!expect())return stale();
    const blockers=publicationBlockers({graph,sourceIds:ev.sourceIds,imports,published,separation,approval:record.conversation_web_approval,revision,editor:record.conversation_web_edited_by||'',publisher:email,replies:instantReplies(workspace)});
    if(blockers.length)return fail('Resolve these before publishing.',400,{blockers});
    const approval=separation?record.conversation_web_approval:{revision,digest:digest(graph),by:email,at:new Date().toISOString()};
    const publication={draft_revision:revision,digest:digest(graph),published_by:email,approved_by:approval.by,approved_at:approval.at,
     evidence:[...new Set((graph.nodes||[]).flatMap((n:any)=>(n.variants||[]).flatMap((v:any)=>(v.evidence||[]).map((e:any)=>e.source_id))))]};
    const version=await publishVersion(service,workspace,email,{graph,publication});
    // Recommendation 1: refresh pre-recorded approved wording in the background once this publication commits.
    schedulePrewarm(service,workspace);
    return Response.json({published:true,version,publication});
   }
   if(body.action==='withdraw'){
    if(!allowed(workspace,user,'publishers'))return fail('You do not have permission to withdraw the Conversation Web.',403);
    if(!published?.conversation_web)return fail('No Conversation Web is live.',400);
    const version=await publishVersion(service,workspace,email,{graph:null,publication:{withdrawn:true,published_by:email,at:new Date().toISOString()}});
    schedulePrewarm(service,workspace);
    return Response.json({withdrawn:true,version});
   }
   if(body.action==='rollback'){
    if(!allowed(workspace,user,'publishers'))return fail('You do not have permission to restore a version.',403);
    const target=versions.find((v:any)=>v.version===Number(body.version));
    if(!target?.conversation_web)return fail('That version has no Conversation Web to restore.',404);
    const check=validateGraph(target.conversation_web,{sourceIds:ev.sourceIds});
    if(!check.valid)return fail('That version no longer passes publication checks, for example because approved knowledge it used was withdrawn.',400,{blockers:check.errors});
    const version=await publishVersion(service,workspace,email,{graph:target.conversation_web,publication:{...(target.conversation_web_publication||{}),restored_from:target.version,published_by:email,at:new Date().toISOString()}});
    schedulePrewarm(service,workspace);
    return Response.json({restored:true,version});
   }
   return fail('Unknown Conversation Web action.',400);
  });
 }catch(error:any){return fail(error?.status?error.message:'The Conversation Web could not be updated. Nothing was published.',error?.status||500);}
}
