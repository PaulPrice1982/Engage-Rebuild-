// CH06: atomic text/voice handover for one conversation. Access is checked before anything changes. Old
// audio stops at once; speech already given is settled (bounded wait); the switch is recorded on the
// shared record; the response acknowledges the state the new channel continues from. A settle timeout
// leaves a recoverable "switching" state and the same conversation, never a new one.
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {findLiveVoice} from '../../runtime/live-voice.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {widgetAccess} from '../../shared/guardrails.ts';
import {validVoiceSession} from '../../shared/voice.ts';
import {CHANNELS,SWITCH_SETTLE_MS,pendingOperation,recordSwitch} from '../../shared/mode-switch.ts';
import resumeConversation from '../resumeConversation/entry.ts';

// v0.7 limits: the settle wait is bounded and awaited by the request, so its timer keeps the process running (an
// unreferenced timer let a waiting request hang when nothing else was pending).
const sleep=(ms:number)=>new Promise(resolve=>{setTimeout(resolve,ms);});

export default async function(req:Request,{settleMs=SWITCH_SETTLE_MS}:any={}){
 try{
  const body=await req.json().catch(()=>({})),client=createClientFromRequest(req),service=client.asServiceRole;
  if(!CHANNELS.includes(body.to))return Response.json({error:'Choose text or voice.'},{status:400});
  const workspace=await findWorkspaceByKey(client,body.key);
  if(!workspace||workspace.status!=='active'||!await widgetAccess(client,workspace,req,body.hostOrigin,body._pilotSession))return Response.json({error:'This assistant is unavailable.'},{status:403});
  const conversation=await validVoiceSession(client,workspace,body.conversationId,body.sessionToken);
  if(!conversation)return Response.json({error:'This chat session has expired. Start a new conversation.'},{status:403});
  const to=body.to,from=to==='text'?'voice':'text',requestedAt=new Date().toISOString();
  // A lease is only honoured for this workspace and this conversation.
  const entry=body.lease&&typeof body.lease==='object'?findLiveVoice(String(body.lease.id||''),String(body.lease.secret||''),workspace.id,conversation.id):null;
  let status='completed',outputGeneration=0;
  if(entry&&!entry.closed){
   entry.speech?.interrupt?.();entry.audio=[];outputGeneration=entry.speech?.generation||0;entry.notify?.();
   const settled=Promise.resolve().then(()=>entry.controller?.flush?.()).then(()=>entry.controller?.drain?.()).then(()=>true,()=>true);
   if(!await Promise.race([settled,sleep(settleMs).then(()=>false)]))status='switching';
   entry.close();
  }
  await atomic('conversation:'+conversation.id,async()=>{
   const fresh=await service.entities.Conversation.get(conversation.id);
   await service.entities.Conversation.update(conversation.id,{active_channel:to,
    channel_switch:{from,to,status,requested_at:requestedAt,...(status==='completed'?{acknowledged_at:new Date().toISOString()}:{})},
    conversation_state:recordSwitch(fresh.conversation_state,{from,to,status,outputGeneration})});
  });
  const restored=await resumeConversation(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({key:body.key,hostOrigin:body.hostOrigin,_pilotSession:body._pilotSession,conversationId:conversation.id,sessionToken:body.sessionToken})}));
  const data=restored.ok?await restored.json():{messages:[],bd:null,confirmation:''};
  const current=await service.entities.Conversation.get(conversation.id);
  return Response.json({...data,handover:{from,to,status,recoverable:status!=='completed',outputGeneration,
   stateVersion:Number(current.conversation_state?.state_version)||0,inputRevision:Number(current.input_revision)||0,pendingOperation:pendingOperation(current)}});
 }catch{return Response.json({error:'The conversation could not switch mode. Your messages are saved; try again.'},{status:500});}
}
