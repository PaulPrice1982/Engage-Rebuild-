// Recommendation 8: the visitor's own "Forget me" action. The memory token held on the visitor's device is the
// credential: only conversations in this workspace carrying its digest are cleared, and the real count is reported.
import {createClientFromRequest} from '../../runtime/client.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {digestToken,widgetAccess} from '../../shared/guardrails.ts';
import {memoryDigest,forgetMemory,FORGET_CONFIRMED,FORGET_NOTHING} from '../../shared/visitor-memory.ts';

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),service=base44.asServiceRole,body=await req.json().catch(()=>({}));
  if(body.action!=='forget')return Response.json({error:'Unknown action.'},{status:400});
  const workspace=await findWorkspaceByKey(base44,body.key);
  if(!workspace||workspace.status!=='active'||!await widgetAccess(base44,workspace,req,body.hostOrigin,body._pilotSession))return Response.json({error:'Assistant unavailable.'},{status:403});
  const digest=await memoryDigest(body.memoryToken);
  // The current conversation is included only when its own session token proves the caller holds it.
  let currentId='';
  if(body.conversationId&&body.sessionToken){
   const conversation=await service.entities.Conversation.get(String(body.conversationId)).catch(()=>null);
   if(conversation&&conversation.workspace_id===workspace.id&&conversation.session_digest===await digestToken(String(body.sessionToken)))currentId=conversation.id;
  }
  if(!digest&&!currentId)return Response.json({forgotten:true,cleared:0,message:FORGET_NOTHING});
  const current=currentId?await service.entities.Conversation.get(currentId).catch(()=>null):null;
  const {cleared}=await forgetMemory(service,workspace.id,digest||current?.memory_digest||'',{currentId});
  return Response.json({forgotten:true,cleared,message:cleared>0?FORGET_CONFIRMED:FORGET_NOTHING});
 }catch{return Response.json({error:'Your memory could not be cleared right now. Please try again.'},{status:500});}
}
