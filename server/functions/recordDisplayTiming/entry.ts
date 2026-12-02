// Responsiveness dashboard: the widget reports how long a reply took to appear on screen, measured in the visitor's
// browser from sending the message to drawing the reply. Stored on that reply's turn trace as client_displayed_ms.
// Accepted only for a reply in the caller's own conversation, proven by its session token, and only once per reply.
// Milliseconds only; nothing else is accepted.
import {createClientFromRequest} from '../../runtime/client.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {digestToken} from '../../shared/guardrails.ts';

export const MAX_DISPLAY_MS=120_000;
export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body:any=await req.json().catch(()=>({}));
  const displayed=Math.round(Number(body.displayedMs));
  if(!Number.isFinite(displayed)||displayed<0||displayed>MAX_DISPLAY_MS)return Response.json({error:'Invalid timing.'},{status:400});
  const workspace=await findWorkspaceByKey(client,body.key);
  if(!workspace)return Response.json({error:'Unavailable.'},{status:404});
  const conversation=await service.entities.Conversation.get(String(body.conversationId||'')).catch(()=>null);
  if(!conversation||conversation.workspace_id!==workspace.id||!body.sessionToken||conversation.session_digest!==await digestToken(String(body.sessionToken)))return Response.json({error:'Unavailable.'},{status:403});
  const message=await service.entities.Message.get(String(body.messageId||'')).catch(()=>null);
  if(!message||message.conversation_id!==conversation.id||message.role!=='agent'||!message.turn_trace)return Response.json({error:'Unavailable.'},{status:404});
  if(Number.isFinite(message.turn_trace?.timings?.client_displayed_ms))return Response.json({ok:true,recorded:false});
  await service.entities.Message.update(message.id,{turn_trace:{...message.turn_trace,timings:{...(message.turn_trace.timings||{}),client_displayed_ms:displayed}}});
  return Response.json({ok:true,recorded:true});
 }catch{return Response.json({error:'Timing could not be recorded.'},{status:500});}
}
