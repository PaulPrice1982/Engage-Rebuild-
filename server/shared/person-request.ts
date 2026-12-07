// UX-06 and LEAD-05: the single decision point for "the visitor asked for a person". The widget's Talk to a person
// option (and nothing a model writes) calls this. Today it opens the callback or booking route: the conversation is
// marked as an explicit person request, which lets the visitor arrange a callback even before a specific service has
// been verified, and the request is audited. A later live-handover route (a person joining the chat in opening hours)
// should be wired in here, so there is one place that decides how a person request is served.
import {recordConversationAudit} from './conversation-audit.ts';

export const PERSON_REQUEST_ROUTE='callback_or_booking';
export const PERSON_REQUEST_MESSAGE='You can arrange for a member of the team to contact you. Add your details and choose a time, or ask the team to arrange one.';

export async function visitorAskedForPerson(service:any,workspace:any,conversation:any,{channel='text'}:{channel?:string}={}){
 const at=new Date().toISOString();
 const updated=await service.entities.Conversation.update(conversation.id,{person_requested_at:conversation.person_requested_at||at,person_request_channel:channel,
  bd_handoff:'accepted',bd_state:conversation.bd_state==='requested'?'requested':'details_required'});
 await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:'person_request',action:'person_requested',reason:'visitor_choice',
  outcome:'Callback or booking route offered ('+PERSON_REQUEST_ROUTE+').',actor:'visitor'}).catch(()=>null);
 return {conversation:updated,route:PERSON_REQUEST_ROUTE,message:PERSON_REQUEST_MESSAGE};
}

// An explicit person request authorises the callback route without a verified service (approved-scope.ts).
export const personRequested=(conversation:any)=>!!conversation?.person_requested_at&&!conversation?.voice_form?.pausedBusiness;
