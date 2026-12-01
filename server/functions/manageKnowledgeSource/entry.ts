import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { asList } from '../../shared/guardrails.ts';
import {createHash} from 'node:crypto';
import {allRows} from '../../shared/daily-maintenance.ts';
import {approveSource,sourceContent} from '../../shared/website-workflow.ts';
import {speakabilityIssues} from '../../shared/speakability.ts';
import {invalidateAnswerCache} from '../../shared/answer-cache.ts';
// Recommendation 1: the speech cache (and its database and provider clients) loads only when knowledge changes.
// Fast first words: any knowledge change also clears the workspace's cached answers straight away.
const refreshSpeech=(service:any,workspace:any)=>{invalidateAnswerCache(workspace);void import('../../shared/speech-prewarm.ts').then(module=>module.schedulePrewarm(service,workspace)).catch(()=>console.error('Speech prewarm failed.'));};
const bulkActions={
  approveMany:source=>source.status==='ready'&&!source.archived&&source.approved!==true,
  archiveMany:source=>!source.archived,
  restoreMany:source=>source.archived===true,
  deleteMany:()=>true,
};

async function deleteSources(service,workspaceId,sources) {
  const ids=sources.map(source=>source.id);
  const selected=new Set(ids);
  const scope={workspace_id:workspaceId};
  const remaining=await allRows(service.entities.KnowledgeSource,{...scope,replaces_source_id:{$in:ids}});
  for(const source of remaining){
    if(!selected.has(source.id))await service.entities.KnowledgeSource.update(source.id,{replaces_source_id:''});
  }
  await service.entities.KnowledgeChunk.deleteMany({...scope,source_id:{$in:ids}});
  await service.entities.KnowledgeSource.deleteMany({...scope,id:{$in:ids}});
  const uris=[...new Set(sources.map(source=>source.file_uri).filter(uri=>/^local-private:[a-f0-9]{48}\.(docx|pdf)$/i.test(uri||'')))];
  if(!uris.length)return;
  const references=await allRows(service.entities.KnowledgeSource,{file_uri:{$in:uris}});
  const referenced=new Set(references.map(source=>source.file_uri));
  const fileKeys=uris.filter(uri=>!referenced.has(uri)).map(uri=>uri.slice('local-private:'.length));
  if(fileKeys.length)await service.entities.CustomerErasure.create({
    tenant_key:createHash('sha256').update(workspaceId).digest('hex'),status:'pending_files',
    scheduled_at:new Date().toISOString(),file_keys:fileKeys,
  });
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44,req);
    if(!user) return Response.json({error:'Sign in to manage knowledge.'},{status:401});
    const body = await req.json();
    const service = base44.asServiceRole;

    if(Object.hasOwn(bulkActions,body.action)) {
      const auth=await authorizeWorkspace(base44,user,body.workspaceId);
      if(auth.error)return Response.json({error:auth.error},{status:auth.status});
      const ids=[...new Set((Array.isArray(body.sourceIds)?body.sourceIds:[]).filter(id=>typeof id==='string').map(id=>id.trim()).filter(Boolean))];
      if(!ids.length)return Response.json({error:'Select at least one knowledge source.'},{status:400});
      if(body.action==='deleteMany'&&body.confirmed!==true)return Response.json({error:'Confirm permanent deletion first.'},{status:400});
      const workspaceId=auth.workspace.id;
      const records=await allRows(service.entities.KnowledgeSource,{workspace_id:workspaceId,id:{$in:ids}});
      const eligible=records.filter(bulkActions[body.action]);
      if(!eligible.length)return Response.json({error:'None of the selected sources can be changed by this action.'},{status:400});
      if(body.action==='approveMany'){
        const results=await Promise.allSettled(eligible.map(source=>approveSource(service,source,user.email)));
        const failed=results.filter(result=>result.status==='rejected').length;
        // Recommendation 1: pre-recorded approved wording follows what is approved now.
        if(failed<eligible.length)refreshSpeech(service,auth.workspace);
        return Response.json({ok:failed===0,approved:eligible.length-failed,failed,skipped:ids.length-eligible.length});
      }
      if(body.action==='deleteMany')await deleteSources(service,workspaceId,eligible);
      else{
        const archived=body.action==='archiveMany';
        await service.entities.KnowledgeSource.updateMany({workspace_id:workspaceId,id:{$in:eligible.map(source=>source.id)}},{archived,approved:false});
      }
      refreshSpeech(service,auth.workspace);
      return Response.json({ok:true,updated:eligible.length,skipped:ids.length-eligible.length});
    }

    const source = await service.entities.KnowledgeSource.get(String(body.sourceId || '')).catch(()=>null);
    if(!source) return Response.json({error:'Source not found.'},{status:404});
    const auth = await authorizeWorkspace(base44,user,source.workspace_id);
    if(auth.error) return Response.json({error:auth.error},{status:auth.status});
    if(body.action === 'review') {
      const chunks = asList(await service.entities.KnowledgeChunk.filter({workspace_id:source.workspace_id,source_id:source.id},{sort:'position',limit:400}));
      // The review shows exactly the readable text the agent receives, including legacy HTML imports.
      let previousContent='';
      if(source.replaces_source_id){const previous=await service.entities.KnowledgeSource.get(source.replaces_source_id);if(previous.workspace_id===source.workspace_id)previousContent=sourceContent(asList(await service.entities.KnowledgeChunk.filter({workspace_id:source.workspace_id,source_id:previous.id},'position',400)));}
      // Hard-to-speak wording is advisory: it is listed for the reviewer and never blocks approval.
      const content=sourceContent(chunks);
      return Response.json({source,content,previousContent,speakability:speakabilityIssues(content)});
    }
    if(!['approve','withdraw','archive','restore'].includes(body.action)) return Response.json({error:'Unknown action.'},{status:400});
    if(body.action === 'approve' && (source.status !== 'ready' || source.archived)) return Response.json({error:'Only readable, unarchived sources can be approved.'},{status:400});
    const changes = body.action === 'approve' ? {approved:true,approved_by:user.email,approved_at:new Date().toISOString()} :
      body.action === 'archive' ? {approved:false,archived:true} :
      body.action === 'restore' ? {approved:false,archived:false} : {approved:false};
    if(body.action==='approve')await approveSource(service,source,user.email);
    else await service.entities.KnowledgeSource.update(source.id,changes);
    // Recommendation 1: approving, withdrawing, archiving or restoring knowledge refreshes the pre-recorded wording;
    // withdrawn wording is removed from the speech cache.
    refreshSpeech(service,auth.workspace);
    return Response.json({ok:true,source:{...source,...changes}});
  } catch { return Response.json({error:'Knowledge could not be updated. Please try again.'},{status:500}); }
}