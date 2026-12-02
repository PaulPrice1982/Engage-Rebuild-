// v0.10: the widget reports that the visitor opened the business's booking link. Recorded once on the conversation as
// an outcome (the dashboard and Detent Memory count it). Accepted only for the caller's own conversation, proven by its
// session token, and only when that conversation was offered the link. Nothing else is accepted.
// A conversation that was ever offered the link (booking_link_offered_at, recorded by chatWithAgent) keeps that
// right: a later turn moving bd_state on (a side question, another answer) does not make a real click unrecordable.
import {createClientFromRequest} from '../../runtime/client.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {digestToken} from '../../shared/guardrails.ts';

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body:any=await req.json().catch(()=>({}));
  const workspace=await findWorkspaceByKey(client,body.key);
  if(!workspace)return Response.json({error:'Unavailable.'},{status:404});
  const conversation=await service.entities.Conversation.get(String(body.conversationId||'')).catch(()=>null);
  if(!conversation||conversation.workspace_id!==workspace.id||!body.sessionToken||conversation.session_digest!==await digestToken(String(body.sessionToken)))return Response.json({error:'Unavailable.'},{status:403});
  if(conversation.bd_state!=='link_offered'&&!conversation.booking_link_offered_at&&!conversation.booking_link_clicked_at)return Response.json({error:'No booking link was offered.'},{status:409});
  if(conversation.booking_link_clicked_at)return Response.json({ok:true,recorded:false});
  await service.entities.Conversation.update(conversation.id,{booking_link_clicked_at:new Date().toISOString()});
  return Response.json({ok:true,recorded:true});
 }catch{return Response.json({error:'The booking click could not be recorded.'},{status:500});}
}
