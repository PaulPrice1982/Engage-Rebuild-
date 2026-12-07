// v0.7 Proactive messages: the chat frame reports an impression, open, reply or lead for one proactive message and its
// A/B variant. Public (the visitor is not signed in), so it accepts only: the widget key of an active assistant, a
// website origin allowed for that assistant, a message that belongs to that assistant, and a known event and variant.
// The API rate-limits this function per client address (server/app.ts). Only counts are stored; nothing about the
// visitor or the page is recorded.
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {widgetAccess} from '../../shared/guardrails.ts';
import {EVENTS,VARIANTS,recordProactiveEvent} from '../../shared/proactive.ts';
import {assistantOffReason} from '../../shared/kill-switch.ts';
import {featureEntitled} from '../../shared/entitlements.ts';

export default async function(req:Request,{lock=(key:string,work:any)=>atomic(key,work)}:any={}){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body:any=await req.json().catch(()=>({}));
  const event=String(body.event||''),variant=String(body.variant||'a'),messageId=String(body.messageId||'').slice(0,80);
  if(!(EVENTS as readonly string[]).includes(event)||!(VARIANTS as readonly string[]).includes(variant)||!messageId)return Response.json({error:'Unknown event.'},{status:400});
  const workspace=await findWorkspaceByKey(client,body.key);
  // REVIEW-STAFF 14: every switch (platform, Detent, the customer's own) and the customer's Proactive messages entitlement.
  if(!workspace||await assistantOffReason(service,workspace)||!featureEntitled(workspace,'proactive_v1'))return Response.json({error:'Unavailable.'},{status:403});
  if(!await widgetAccess(client,workspace,req,body.hostOrigin,body._pilotSession))return Response.json({error:'Unavailable.'},{status:403});
  const message=await service.entities.ProactiveMessage.get(messageId).catch(()=>null);
  if(!message||message.workspace_id!==workspace.id)return Response.json({error:'Unavailable.'},{status:404});
  const result=await recordProactiveEvent(service,{workspaceId:workspace.id,messageId:message.id,variant,event,lock});
  return result.error?Response.json({error:result.error},{status:result.status||400}):Response.json({ok:true});
 }catch{return Response.json({error:'The event could not be recorded.'},{status:500});}
}
