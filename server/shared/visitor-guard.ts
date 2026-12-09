// Server-side checks that run on every visitor turn before any knowledge lookup or model call (text and voice, since
// spoken turns reach the same handler). They are plain text checks, so a normal turn pays nothing measurable and a
// guarded turn is answered at once with fixed, approved wording:
//  REG-05  distress, minors, exploitation and accessibility needs: safe escalation, no selling, minimal record
//  REG-01  the workspace's sector policy pack: prohibited advice or actions are refused or escalated, deny by default
//  UX-06   "stop" and "no thanks": prompting ends, and in voice the microphone is switched off
// Every guarded turn writes one REG-06 audit event holding the category, never the visitor's words.
import {evaluatePolicy,redactCardNumbers,containsCardNumber} from './policy-packs.ts';
import {stopRequest,safeguardingSignal,STOP_REPLY,DECLINE_REPLY,SAFEGUARDING_REPLIES} from './visitor-safety.ts';
import {recordConversationAudit} from './conversation-audit.ts';
import {readState,recordFacts} from './conversation-state.ts';
import {finishTurn,isCurrentRevision,isAnonymised} from './conversation-turns.ts';

export type GuardDecision={kind:'safeguarding'|'policy'|'user_control',category:string,reply:string,answerStatus:string,stopVoice:boolean,
 policy:{id:string,version:string}|null,route:'escalate'|'refuse'|'stop',redactCard:boolean};

// lastAgentAsked: the assistant's previous message asked something (a pending question or an offer). A bare "no thanks"
// then answers that question, which the existing flow already handles, so it is not intercepted here.
export function guardDecision(workspace:any,conversation:any,text:string,{lastAgentAsked=false}:{lastAgentAsked?:boolean}={}):GuardDecision|null{
 // An active request form owns every answer, including "no", until it is finished or cancelled.
 if(conversation?.voice_form?.active===true)return null;
 const card=containsCardNumber(text);
 const signal=safeguardingSignal(text);
 if(signal)return {kind:'safeguarding',category:signal,reply:SAFEGUARDING_REPLIES[signal],answerStatus:'safe_escalation',stopVoice:false,policy:null,route:'escalate',redactCard:card};
 const policy=evaluatePolicy(workspace,text);
 if(policy)return {kind:'policy',category:policy.category.id,reply:policy.category.reply,answerStatus:policy.category.route==='escalate'?'policy_escalated':'policy_refused',stopVoice:false,
  policy:{id:policy.pack.id,version:policy.pack.version},route:policy.category.route,redactCard:card};
 const stop=stopRequest(text);
 if(stop==='stop')return {kind:'user_control',category:'stop',reply:STOP_REPLY,answerStatus:'visitor_stop',stopVoice:true,policy:null,route:'stop',redactCard:false};
 if(stop==='decline'&&!lastAgentAsked&&!conversation?.bd_pending_question?.key)return {kind:'user_control',category:'decline',reply:DECLINE_REPLY,answerStatus:'visitor_declined',stopVoice:false,policy:null,route:'stop',redactCard:false};
 return null;
}

// Commits a guarded turn the same way an instant reply is committed: the reply is saved, the turn is finished, and the
// visitor is put in answer-only mode so no qualification question or offer follows (REG-05 no commercial pressure,
// UX-06 stop honoured). A safeguarding or escalation turn also flags the conversation so a person is offered first.
export async function guardTurn({service,workspace,conversation,token,visitorMessage,turnKey,inputRevision,decision,channel='text',lock=(work:any)=>work()}:any){
 if(decision.redactCard){
  // The platform never holds a card number: the stored visitor message and preview are replaced before anything else.
  await service.entities.Message.update(visitorMessage.id,{content:redactCardNumbers(visitorMessage.content)}).catch(()=>{});
 }
 const reply=await service.entities.Message.create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:decision.reply,sources:[],grounded:false,
  answer_status:decision.answerStatus,turn_trace:{version:2,engine:'guard',channel,delivery:'guard',guard:{kind:decision.kind,category:decision.category},timings:{answer_ready_ms:0,total_ms:0}}});
 const response={conversationId:conversation.id,sessionToken:token,messageId:reply.id,answer:decision.reply,grounded:false,sources:[],answerStatus:decision.answerStatus,bd:null,
  offerPerson:decision.kind!=='user_control'||decision.category==='decline',stopVoice:decision.stopVoice,...(decision.policy?{policy:decision.policy}:{})};
 const at=new Date().toISOString(),inputSeq=Date.parse(visitorMessage.created_date)||Date.now();
 const recorded=await lock(async()=>{
  const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>conversation);if(isAnonymised(fresh))return false;
  const current=isCurrentRevision(fresh,inputRevision);
  const state=recordFacts(readState(fresh),[{concept:'engagement.mode',value:'answer_only',inputSeq,reason:'guard_'+decision.category}],{messageId:visitorMessage.id,channel}).state;
  await service.entities.Conversation.update(conversation.id,{message_count:(fresh.message_count||0)+2,conversation_state:state,bd_pending_question:null,
   ...(decision.redactCard?{preview:redactCardNumbers(String(fresh.preview||''))}:{}),
   ...(decision.kind==='safeguarding'?{safeguarding:{category:decision.category,at}}:{}),
   ...(decision.kind==='user_control'?{visitor_control:{request:decision.category,at}}:{}),
   ...(decision.route==='escalate'&&decision.kind==='policy'?{urgent_at:at,urgent_reason:decision.category}:{}),
   chat_turns:current?finishTurn(fresh.chat_turns,turnKey,{status:'completed',messageId:reply.id,response}):fresh.chat_turns});
 });
 // Deleted while this turn ran: the fixed reply is withdrawn too, so nothing is left on the counts-only record.
 if(recorded===false){await service.entities.Message.delete(reply.id).catch(()=>{});return response;}
 await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:decision.kind==='user_control'?'user_control':decision.kind,
  action:decision.route==='stop'?'prompting_stopped':decision.route==='escalate'?'safe_escalation_offered':'request_refused',reason:decision.category,
  outcome:decision.kind==='user_control'?'No further questions or offers; visitor can still ask anything or choose Talk to a person.':'Fixed approved reply; person offered; no qualification or selling.',
  policy:decision.policy,detail:decision.redactCard?'A card number was typed and removed from the stored message.':''}).catch(()=>null);
 return response;
}
