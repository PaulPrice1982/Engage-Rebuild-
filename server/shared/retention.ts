import {createHash} from 'node:crypto';
import {allRows,DAY_MS} from './daily-maintenance.ts';
import {archiveExpiry,encryptConversation} from './conversation-archive.mjs';
import {billableReplyCount} from './billing.ts';
import {recordStaffAudit} from './staff-audit.ts';
// v0.7 fix-staff (review finding 4): the staff audit log is Detent's own, platform-wide hash chain. Deleting one
// customer's rows would break verification for every customer, and lose the record of who archived the customer and
// why, so a purge never deletes them, whatever the caller lists. The purge itself is audited first, in the same lock.
export const KEPT_ON_PURGE=['StaffAuditEvent'];
// eraseSpeech removes the tenant's pre-recorded approved wording (recommendation 1) and eraseAnswers its cached
// answers (fast first words) before its records are deleted.
export async function applyRetention({service,lock,now=new Date(),tenantEntities,eraseFiles,beforePurge=async()=>{},eraseSpeech=async(_workspaceId:string)=>{},eraseAnswers=async(_workspaceId:string)=>{},processTranscripts=true}){
 const workspaces=await allRows(service.entities.Workspace,{}),report={anonymised:0,purged:0,filesPending:0,failed:0};
 for(const ws of workspaces){try{
  if(ws.customer_state==='archived'&&ws.legal_hold!==true&&Date.parse(ws.purge_after||'')<=now.getTime()){
   await lock(ws.id,async()=>{
    const current=await service.entities.Workspace.get(ws.id);
    if(current.customer_state!=='archived'||current.legal_hold===true||Date.parse(current.purge_after||'')>now.getTime())return;
    const sources=await allRows(service.entities.KnowledgeSource,{workspace_id:ws.id});
    const fileKeys=[...new Set(sources.map(source=>String(source.file_uri||'')).filter(uri=>uri.startsWith('local-private:')).map(uri=>uri.slice(14)))];
    const tenantKey=createHash('sha256').update(ws.id).digest('hex');
    if(typeof service.entities.StaffAuditEvent?.create==='function'&&typeof service.entities.StaffAuditEvent?.list==='function')await recordStaffAudit(service,{workspaceId:ws.id,actor:'system',action:'customer.purged',
     before:{customer_state:current.customer_state,archived_at:current.archived_at||null,purge_after:current.purge_after||null},after:{tenant_key:tenantKey,erased:true},reason:'Archived customer erased after the 30-day period. Staff audit entries are kept.'});
    await beforePurge(tenantKey);
    await service.entities.CustomerErasure.create({tenant_key:tenantKey,status:'pending_files',scheduled_at:current.purge_after,file_keys:fileKeys});
    await eraseSpeech(ws.id);
    await eraseAnswers(ws.id);
    for(const name of tenantEntities.filter((entity:string)=>!KEPT_ON_PURGE.includes(entity)))await service.entities[name].deleteMany({workspace_id:ws.id});
    await service.entities.Workspace.delete(ws.id);report.purged++;
   });
   continue;
  }
  if(!processTranscripts||ws.retention_enabled===false)continue;
  const days=Math.min(30,Math.max(1,Number(ws.conversation_retention_days)||30));
  const cutoff=new Date(now.getTime()-days*DAY_MS).toISOString();
  const expired=await allRows(service.entities.Conversation,{workspace_id:ws.id,updated_date:{$lt:cutoff},anonymised:{$ne:true}});
  for(const conversation of expired)await lock(ws.id,async()=>{
   const currentWorkspace=await service.entities.Workspace.get(ws.id);
   if(currentWorkspace.retention_enabled===false)return;
   const currentCutoff=now.getTime()-Math.min(30,Math.max(1,Number(currentWorkspace.conversation_retention_days)||30))*DAY_MS;
   const current=await service.entities.Conversation.get(conversation.id).catch(()=>null);
   if(!current||current.anonymised||Date.parse(current.updated_date)>=currentCutoff)return;
   const messages=await allRows(service.entities.Message,{workspace_id:ws.id,conversation_id:current.id});
   const visitors=messages.filter(row=>row.role==='visitor'),answers=messages.filter(row=>row.role==='agent'&&!row.clarification);
   const expires=archiveExpiry(current.updated_date);
   if(Date.parse(expires)>now.getTime()||currentWorkspace.legal_hold===true){
    const existing=await service.entities.ConversationArchive.filter({workspace_id:ws.id,conversation_id:current.id},'id',1);
    if(!existing.length){const metadata={workspace_id:ws.id,conversation_id:current.id,expires_at:expires};await service.entities.ConversationArchive.create({...metadata,archived_at:now.toISOString(),ciphertext:encryptConversation({conversation:current,messages},metadata),encryption_version:'aes-256-gcm-v1'});}
   }
   // Review finding 9: billable_reply_count is what billing counted; test_harness and voice_used are kept so a later
   // recalculation neither bills a test conversation nor reads a voice conversation as text.
   const usage=service.entities.AgentUsage?.filter?await allRows(service.entities.AgentUsage,{workspace_id:ws.id,conversation_id:current.id}).catch(()=>[]):[];
   await service.entities.Conversation.replace(current.id,{workspace_id:ws.id,anonymised:true,last_activity_at:current.updated_date,message_count:messages.length,visitor_message_count:visitors.length,agent_reply_count:answers.length,billable_reply_count:billableReplyCount(current,messages,usage),...(current.test_harness===true?{test_harness:true}:{}),...(current.voice_used===true?{voice_used:true}:{}),grounded_answer_count:answers.filter(row=>row.grounded===true).length,engaged:visitors.length>=2,expires_at:now.toISOString()});
   await service.entities.Message.deleteMany({workspace_id:ws.id,conversation_id:current.id});
   report.anonymised++;
  });
  await lock(ws.id,async()=>{
   const current=await service.entities.Workspace.get(ws.id);
   if(current.legal_hold!==true){
    // Remove copied transcript evidence as well as primary messages.
    for(const insight of await allRows(service.entities.LearningInsight,{workspace_id:ws.id,created_date:{$lt:cutoff}}))if(insight.evidence?.length)await service.entities.LearningInsight.update(insight.id,{evidence:[],rationale:''});
    await service.entities.ConversationArchive.deleteMany({workspace_id:ws.id,expires_at:{$lte:now.toISOString()}});
    // CH14: redacted transcript imports expire after 30 days; the editor already hides them, this removes them.
    await service.entities.TranscriptImport.deleteMany({workspace_id:ws.id,expires_at:{$lte:now.toISOString()}});
    await service.entities.Conversation.deleteMany({workspace_id:ws.id,anonymised:true,last_activity_at:{$lte:new Date(now.getTime()-90*DAY_MS).toISOString()}});
   }
   await service.entities.Workspace.update(ws.id,{retention_checked_at:now.toISOString(),retention_error:''});
  });
 }catch{report.failed++;await service.entities.Workspace.update(ws.id,{retention_error:'Retention processing failed. Existing records are retained for retry; staff review is required.'}).catch(()=>{});}
 }
 // Database deletion and a durable file-cleanup record commit before physical cleanup.
 for(const job of await allRows(service.entities.CustomerErasure,{status:'pending_files'})){
  try{await eraseFiles(job.file_keys||[]);await service.entities.CustomerErasure.update(job.id,{status:'complete',file_keys:[],completed_at:now.toISOString(),error:''});}
  catch{report.filesPending++;await service.entities.CustomerErasure.update(job.id,{error:'Private-file cleanup needs retry. Customer database data has been erased.'});}
 }
 return report;
}
