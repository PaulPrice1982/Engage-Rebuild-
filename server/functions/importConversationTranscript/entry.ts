// CH09: quarantined transcript import. Only an authorised workspace owner, administrator or Detent admin can
// import. The original file is never stored: only its checksum and the redacted turns. The workspace's
// automatic knowledge approval setting has no effect here, and nothing becomes live: proposals are merged
// only into the draft Conversation Web, against the draft revision the reviewer saw.
import mammoth from 'mammoth';
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {formatOf,decodeText,checksum,parseTranscript,redactTurns,proposeChanges,applyChangeSet,LIMITS} from '../../shared/transcript-import.ts';
import {listImports,saveImport,deleteImport,draftGraph,saveDraftGraph,expiry} from '../../shared/transcript-store.ts';
import {activeSources} from '../../shared/website-workflow.ts';
import {tenantCapability} from '../../shared/capabilities.ts';

const fail=(error:string,status:number)=>Response.json({error},{status});
const summary=(job:any)=>({id:job.id,revision:job.revision,status:job.status,file_name:job.file_name,format:job.format,purpose:job.purpose,checksum:job.checksum,created_at:job.created_at,created_by:job.created_by,expires_at:job.expires_at,
 flags:job.flags,redaction:job.redaction,turns:job.turns,proposal:job.proposal,merged_items:job.merged_items||[]});

async function approvedContext(service:any,workspaceId:string){
 const sources=activeSources(await service.entities.KnowledgeSource.filter({workspace_id:workspaceId},'-created_date',500));
 const ids=sources.map((s:any)=>s.id);
 const chunks=ids.length?await service.entities.KnowledgeChunk.filter({workspace_id:workspaceId,source_id:{$in:ids}},'position',5000):[];
 return {sourceIds:new Set<string>(ids),text:chunks.map((c:any)=>String(c.content||'')).join('\n')};
}

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body=await req.json().catch(()=>({}));
  const user=await requestUser(client,req),auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return fail(auth.error,auth.status);
  const workspace=auth.workspace,email=String(user?.email||'');
  if(!tenantCapability(workspace,'conversation_web_v1'))return fail('The Conversation Web is not enabled for this business.',404);
  return await atomic('conversation-web-draft:'+workspace.id,async()=>{
   const {record,imports}=await listImports(service,workspace,email);
   if(body.action==='list')return Response.json({imports:imports.map(summary),draft:draftGraph(record)});
   if(body.action==='get'){const job=imports.find(item=>item.id===body.importId);return job?Response.json({import:summary(job),draft:draftGraph(record)}):fail('That import has expired or does not exist.',404);}
   if(body.action==='delete'){await deleteImport(service,record,String(body.importId||''));return Response.json({deleted:true});}
   if(body.action==='import'){
    const format=formatOf(body.fileName);if(!format)return fail('Upload a .txt, .srt, .vtt or .docx transcript.',400);
    const encoded=String(body.contentBase64||'');if(!encoded||encoded.length>Math.ceil(LIMITS.bytes*4/3)+8)return fail('The transcript is empty or larger than 2 MB.',413);
    const bytes=Buffer.from(encoded,'base64');if(bytes.length>LIMITS.bytes)return fail('The transcript is larger than 2 MB.',413);
    const digest=checksum(bytes);
    // The same file is the same job unless a new revision is asked for explicitly.
    const previous=imports.filter(item=>item.checksum===digest).sort((a,b)=>b.revision-a.revision)[0];
    if(previous&&body.newRevision!==true)return Response.json({import:summary(previous),duplicate:true,draft:draftGraph(record)});
    let text:string;
    try{text=format==='docx'?String((await mammoth.extractRawText({buffer:bytes})).value||''):decodeText(new Uint8Array(bytes));}
    catch(error:any){return fail(error?.status?error.message:'The transcript could not be read. Check the file and try again.',error?.status||400);}
    if(text.length>LIMITS.characters)return fail('The transcript is longer than 200,000 characters.',413);
    const parsed=parseTranscript(text,format==='docx'?'txt':format);
    if(!parsed.turns.length)return fail('No conversation turns were found. Use one "Speaker: words" line per turn.',400);
    const redacted=redactTurns(parsed.turns);
    const approved=await approvedContext(service,workspace.id);
    const proposal=proposeChanges(redacted.turns,{graph:draftGraph(record).graph,approvedText:approved.text});
    const job={id:'import-'+digest.slice(0,12)+'-'+((previous?.revision||0)+1),revision:(previous?.revision||0)+1,status:'proposed',file_name:String(body.fileName).slice(0,120),format,
     purpose:String(body.purpose||'workflow_design').slice(0,80),checksum:digest,created_at:new Date().toISOString(),created_by:email,expires_at:expiry(),
     flags:parsed.flags,redaction:{counts:redacted.report,turns:redacted.byTurn},turns:redacted.turns,proposal,merged_items:[]};
    await saveImport(service,record,job);
    return Response.json({import:summary(job),draft:draftGraph(record)});
   }
   if(body.action==='merge'){
    const job=imports.find(item=>item.id===body.importId);if(!job)return fail('That import has expired or does not exist.',404);
    const current=draftGraph(record);
    if(!Number.isInteger(body.expectedRevision)||body.expectedRevision!==current.revision)return fail('The draft Conversation Web changed since you reviewed it. Reload and review the change set again.',409);
    const ids=new Set((Array.isArray(body.itemIds)?body.itemIds:[]).map(String));
    const accepted=job.proposal.items.filter((item:any)=>ids.has(item.id)&&!job.merged_items.includes(item.id));
    if(!accepted.length)return fail('Choose at least one proposed change that has not been merged.',400);
    const approved=await approvedContext(service,workspace.id);
    const result=applyChangeSet(current.graph,accepted,{sourceIds:approved.sourceIds});
    if(!result.valid)return Response.json({error:'The merged draft would not be valid.',errors:result.errors},{status:422});
    await saveDraftGraph(service,record,result.graph,current.revision+1);
    await saveImport(service,{...record,transcript_imports:imports},{...job,status:'merged',merged_items:[...job.merged_items,...accepted.map((item:any)=>item.id)]});
    return Response.json({merged:accepted.map((item:any)=>item.id),draft:{graph:result.graph,revision:current.revision+1}});
   }
   return fail('Unknown transcript action.',400);
  });
 }catch{return fail('The transcript could not be imported. Nothing was published; try again.',500);}
}
