// UX-06 and LEAD-05: the single decision point for "the visitor asked for a person". The widget's Talk to a person
// option (and nothing a model writes) calls this. Inside opening hours, with live handover switched on and a team
// member Available, a person is asked to join the chat (server/shared/live-handover.ts, through handoff-turn.ts). In
// every other case it opens the callback or booking route as before: the conversation is marked as an explicit person
// request, which lets the visitor arrange a callback even before a specific service has been verified. Both are audited.
import {recordConversationAudit} from './conversation-audit.ts';
import {liveOffer,liveStart} from './handoff-turn.ts';

export const PERSON_REQUEST_ROUTE='callback_or_booking';
export const LIVE_PERSON_ROUTE='live_handover';
export const PERSON_REQUEST_MESSAGE='You can arrange for a member of the team to contact you. Add your details and choose a time, or ask the team to arrange one.';

export async function visitorAskedForPerson(service:any,workspace:any,conversation:any,{channel='text',now=new Date()}:{channel?:string,now?:Date}={}){
 const at=now.toISOString();
 // A live person first. Any failure in this optional step falls back to the callback route below.
 const live=await liveOffer({workspace,conversation,channel,now}).then(offer=>offer.kind==='offer'?liveStart({workspace,conversation,channel,reason:'person_request',now}):null).catch(()=>null);
 if(live?.kind==='waiting'){
  const updated=await service.entities.Conversation.update(conversation.id,{person_requested_at:conversation.person_requested_at||at,person_request_channel:channel});
  await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:'person_request',action:'person_requested',reason:'visitor_choice',
   outcome:'A team member was asked to join the chat ('+LIVE_PERSON_ROUTE+').',actor:'visitor'}).catch(()=>null);
  return {conversation:updated,route:LIVE_PERSON_ROUTE,message:live.message,handover:{id:live.handover.id,status:'waiting',deadlineAt:live.handover.deadline_at,switchToText:!!live.switchToText}};
 }
 const updated=await service.entities.Conversation.update(conversation.id,{person_requested_at:conversation.person_requested_at||at,person_request_channel:channel,
  bd_handoff:'accepted',bd_state:conversation.bd_state==='requested'?'requested':'details_required'});
 await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:'person_request',action:'person_requested',reason:'visitor_choice',
  outcome:'Callback or booking route offered ('+PERSON_REQUEST_ROUTE+').',actor:'visitor'}).catch(()=>null);
 // v0.7 handover (review B1): nobody could join, so the request is handed over to the team even if the visitor never
 // completes the form (safeguarding replies point visitors at this button). Recorded and emailed in the background
 // after the person-request delay; a form sent in the meantime covers it, so the team gets one email, not two.
 await import('./handover.ts').then(({recordPersonRequest})=>{void recordPersonRequest({workspace,conversationId:conversation.id,channel,
  reason:live?.decision?.reason||(live?'nobody_available':'person_request_button')});}).catch(()=>null);
 return {conversation:updated,route:PERSON_REQUEST_ROUTE,message:PERSON_REQUEST_MESSAGE};
}

// An explicit person request authorises the callback route without a verified service (approved-scope.ts).
export const personRequested=(conversation:any)=>!!conversation?.person_requested_at&&!conversation?.voice_form?.pausedBusiness;
