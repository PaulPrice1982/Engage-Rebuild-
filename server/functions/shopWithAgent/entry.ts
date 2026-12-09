// Commerce v0.7: the widget's shop actions (product cards, basket edits, delivery details, the order summary and its
// Place order button, payment hand-off and order status). The visitor proves the conversation with its session token,
// exactly as for chat, and every action runs through the same validated tools as the model's proposals (commerce/tools.ts)
// against the same single basket.
import {createClientFromRequest} from '../../runtime/client.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {widgetAccess,digestToken} from '../../shared/guardrails.ts';
import {commerceAvailable} from '../../shared/commerce/settings.ts';
import {commerceEnv} from '../../shared/commerce/env.ts';
import {runTool,orderView} from '../../shared/commerce/tools.ts';
import {getBasket,basketView} from '../../shared/commerce/basket.ts';
import {nextStep,expireOrder,paymentSucceeded} from '../../shared/commerce/orders.ts';
import {annotate} from '../../shared/commerce/state-machine.ts';

const STATUS_CHECK_MS=20_000;
export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body:any=await req.json().catch(()=>({}));
  const workspace=await findWorkspaceByKey(client,body.key);
  if(!workspace)return Response.json({error:'This assistant is unavailable.'},{status:404});
  if(workspace.status!=='active')return Response.json({error:'This assistant is paused.'},{status:403});
  if(!await widgetAccess(client,workspace,req,body.hostOrigin,body._pilotSession))return Response.json({error:'This website is not enabled for this assistant.'},{status:403});
  if(!commerceAvailable(workspace))return Response.json({error:'Shopping is not available for this assistant.'},{status:404});
  const conversation=await service.entities.Conversation.get(String(body.conversationId||'')).catch(()=>null);
  if(!conversation||conversation.workspace_id!==workspace.id||!body.sessionToken||conversation.session_digest!==await digestToken(String(body.sessionToken))||Date.parse(conversation.expires_at)<=Date.now())
   return Response.json({error:'This chat session has expired. Start a new conversation.'},{status:403});
  let env;try{env=await commerceEnv(service,workspace.id);}catch{return Response.json({error:'The shop is not available right now. You can still ask the assistant about products.'},{status:503});}
  const session={env,workspaceId:workspace.id,conversationId:conversation.id,channel:body.inputMode==='voice'?'voice' as const:'text' as const,origin:'widget' as const};
  const state=async()=>{
   const basket=await getBasket(env,workspace.id,conversation.id);
   let order=basket?.current_order_id?await service.entities.CommerceOrder.get(basket.current_order_id).catch(()=>null):null;
   if(!order){const last=(await service.entities.CommerceOrder.filter({workspace_id:workspace.id,conversation_id:conversation.id},'-created_date',1))[0];if(last&&['paid','complete'].includes(last.state))order=last;}
   if(order&&['reserved','payment_failed'].includes(order.state)&&Date.parse(order.reservation_expires_at)<=Date.now())order=await expireOrder(env,order.id).catch(()=>order);
   // POST-04 and "payment succeeds but webhook delayed": while a payment page is open, the provider is asked directly
   // now and then, so a visitor who comes back sees the true state without waiting for the webhook.
   if(order&&order.state==='reserved'&&order.payment_status==='awaiting'&&order.payment_session_id&&env.connectors.payments&&(!order.last_status_check_at||Date.now()-Date.parse(order.last_status_check_at)>STATUS_CHECK_MS)){
    await annotate(env,order.id,{event:'status_checked',source:'system',patch:{last_status_check_at:new Date().toISOString()}}).catch(()=>{});
    const status=await env.connectors.payments.getStatus(order.payment_session_id).catch(()=>null);
    if(status?.status==='paid')order=await paymentSucceeded(env,order.id,{session_id:status.session_id,transaction_id:status.transaction_id,amount_minor:status.amount_minor,currency:status.currency,source:'status-check',key:'status:'+status.session_id+':paid',paid_at:status.paid_at}).catch(()=>order);
    else order=await service.entities.CommerceOrder.get(order.id);
   }
   return {enabled:true,purchases_enabled:!!env.settings.purchases_enabled,payment_mode:env.settings.payment_mode,basket:basketView(basket),order:orderView(order),next:order?nextStep(env,order):null};
  };
  if(body.action==='state')return Response.json({commerce:await state()});
  if(body.action==='tool'){
   const result=await runTool(session,String(body.tool||''),body.args??{});
   const commerce=await state();
   if(result.next)commerce.next={...commerce.next,...result.next};
   if(result.ok&&result.data?.products)Object.assign(commerce,{products:result.data.products});
   return Response.json({result:{ok:result.ok,tool:result.tool,code:result.code||'',message:result.message||'',data:result.data||null},commerce},{status:result.ok?200:result.code==='stale'||result.code==='consent_stale'||result.code==='quote_expired'?409:200});
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch(error){
  console.error(JSON.stringify({event:'shop_action_failed',message:error instanceof Error?error.message.slice(0,120):'unknown'}));
  return Response.json({error:'The shop could not complete that just now. Nothing has been charged.'},{status:500});
 }
}
