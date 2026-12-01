import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {decryptConversation} from '../../shared/conversation-archive.mjs';
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const body=await req.json(),service=client.asServiceRole,workspaceId=String(body.workspaceId||'');
 if(!workspaceId)return Response.json({error:'Choose a customer.'},{status:400});
 if(body.action==='list'){const rows=await service.entities.ConversationArchive.filter({workspace_id:workspaceId},'-archived_at',200);return Response.json({items:rows.map(row=>({id:row.id,conversationId:row.conversation_id,archivedAt:row.archived_at,expiresAt:row.expires_at}))});}
 if(body.action==='read'){
  const purpose=String(body.purpose||'').trim();if(purpose.length<10||purpose.length>1000)return Response.json({error:'Record why access to the archive is necessary (10–1,000 characters).'},{status:400});
  const row=await service.entities.ConversationArchive.get(String(body.archiveId||'')).catch(()=>null),workspace=await service.entities.Workspace.get(workspaceId).catch(()=>null);if(!row||row.workspace_id!==workspaceId||(Date.parse(row.expires_at)<=Date.now()&&workspace?.legal_hold!==true))return Response.json({error:'Archive not available.'},{status:404});
  const payload=decryptConversation(row);await service.entities.ArchiveAccessAudit.create({workspace_id:workspaceId,archive_id:row.id,actor:user.email,purpose});return Response.json({payload});
 }
 return Response.json({error:'Unknown archive action.'},{status:400});
}catch{return Response.json({error:'The encrypted archive could not be accessed.'},{status:500});}}
