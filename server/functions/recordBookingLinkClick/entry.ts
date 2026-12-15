// v0.10: the widget reports that the visitor opened the business's booking link. Recorded once on the conversation as
// an outcome (the dashboard and Detent Memory count it). Accepted only for the caller's own conversation, proven by its
// session token, and only when that conversation was offered the link. Nothing else is accepted.
// A conversation that was ever offered the link (booking_link_offered_at, recorded by chatWithAgent) keeps that
// right: a later turn moving bd_state on (a side question, another answer) does not make a real click unrecordable.
import {createClientFromRequest} from '../../runtime/client.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {digestToken} from '../../shared/guardrails.ts';
import {messageLinks} from '../../shared/next-step-messages.ts';

// Build six: a link in a next-step message (event next_step_link_clicked). Accepted only when that message was sent in
// this conversation and the address is one of its links. Each click is kept (the last 50) for the next-step report, and
// the first is the conversation's positive outcome for Detent Memory (next_step_link_clicked_at).
export async function recordNextStepClick(service:any,conversation:any,body:any,now=new Date().toISOString()){
 const id=String(body?.nextStepId||''),messageId=String(body?.messageId||''),url=String(body?.url||'').slice(0,2000);
 const sent=Array.isArray(conversation?.next_step_state?.sent)?conversation.next_step_state.sent:[];
 if(!id||!url||!sent.some((s:any)=>String(s?.id)===id))return {status:409,body:{error:'No such next-step message was sent.'}};
 const message=messageId?await service.entities.Message.get(messageId).catch(()=>null):null;
 if(!message||message.conversation_id!==conversation.id||String(message.next_step?.id||'')!==id||!messageLinks(message.content).includes(url))return {status:409,body:{error:'That link is not in the message.'}};
 const clicks=[...(Array.isArray(conversation.next_step_clicks)?conversation.next_step_clicks:[]),{id,version:Number(message.next_step?.version)||1,url,at:now}].slice(-50);
 await service.entities.Conversation.update(conversation.id,{next_step_clicks:clicks,...(conversation.next_step_link_clicked_at?{}:{next_step_link_clicked_at:now})});
 return {status:200,body:{ok:true,recorded:true,event:'next_step_link_clicked'}};
}

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body:any=await req.json().catch(()=>({}));
  const workspace=await findWorkspaceByKey(client,body.key);
  if(!workspace)return Response.json({error:'Unavailable.'},{status:404});
  const conversation=await service.entities.Conversation.get(String(body.conversationId||'')).catch(()=>null);
  if(!conversation||conversation.workspace_id!==workspace.id||!body.sessionToken||conversation.session_digest!==await digestToken(String(body.sessionToken)))return Response.json({error:'Unavailable.'},{status:403});
  if(body.event==='next_step_link_clicked'){const result=await recordNextStepClick(service,conversation,body);return Response.json(result.body,{status:result.status});}
  if(conversation.bd_state!=='link_offered'&&!conversation.booking_link_offered_at&&!conversation.booking_link_clicked_at)return Response.json({error:'No booking link was offered.'},{status:409});
  if(conversation.booking_link_clicked_at)return Response.json({ok:true,recorded:false});
  await service.entities.Conversation.update(conversation.id,{booking_link_clicked_at:new Date().toISOString()});
  return Response.json({ok:true,recorded:true});
 }catch{return Response.json({error:'The booking click could not be recorded.'},{status:500});}
}
