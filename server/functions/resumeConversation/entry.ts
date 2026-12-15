import {actionSummary,UNCERTAIN_ACTION_MESSAGE} from '../../shared/action-attempts.ts';
import {handoffRequestType} from '../../shared/request-type.mjs';
import {formPayload} from '../../shared/voice-form.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { findWorkspaceByKey } from '../../shared/access.ts';
import { digestToken, widgetAccess } from '../../shared/guardrails.ts';
import { activeConfig, knownAnswers, list, nextQuestion as selectNextQuestion, bdQuestionPayload, DEFAULT_CONFIRMATION } from '../../shared/bd.ts';
import {pendingQuestion,restoredQuestion} from '../../shared/pending-question.ts';
import {guidedHandoffEnabled,handoffConfig,handoffQualification} from '../../shared/handoff.ts';
import {hasApprovedHandoff} from '../../shared/approved-scope.ts';

const MESSAGE_PAGE=200;
export default async function(req) {
  try {
    const base44=createClientFromRequest(req), service=base44.asServiceRole;
    const body=await req.json().catch(()=>({}));
    const workspace=await findWorkspaceByKey(base44,body.key);
    if(!workspace || workspace.status!=='active' || !await widgetAccess(base44,workspace,req,body.hostOrigin,body._pilotSession))return Response.json({error:'Session unavailable.'},{status:403});
    const conversation=await service.entities.Conversation.get(String(body.conversationId||'')).catch(()=>null);
    if(!conversation || conversation.workspace_id!==workspace.id || conversation.session_digest!==await digestToken(String(body.sessionToken||'')) ||
      (conversation.access_version||'')!==(workspace.access_version||'') || !Number.isFinite(Date.parse(conversation.expires_at)) || Date.parse(conversation.expires_at)<=Date.now())
      return Response.json({error:'This chat session has expired. Start a new conversation.'},{status:403});
    // CH04: return the latest window, newest last, with a cursor for older history. A long request form can
    // create more than 200 messages; returning the oldest 200 hid the current question and outcome.
    const before=typeof body.before==='string'&&Number.isFinite(Date.parse(body.before))?body.before:'';
    const page=list(await service.entities.Message.filter({workspace_id:workspace.id,conversation_id:conversation.id,...(before?{created_date:{$lt:before}}:{})},'-created_date',MESSAGE_PAGE+1));
    const hasOlder=page.length>MESSAGE_PAGE;
    // Messages saved in the same millisecond (a spoken turn and its reply) keep visitor-then-reply order; ties were broken
    // by random id, so a reply could show above the question it answers.
    const turnOrder=(row:any)=>row.role==='visitor'?0:1;
    const messages=page.slice(0,MESSAGE_PAGE).reverse().sort((a:any,b:any)=>String(a.created_date||'').localeCompare(String(b.created_date||''))||turnOrder(a)-turnOrder(b)).map(row=>({id:row.id,role:row.role,content:row.content,...(Array.isArray(row.cards)&&row.cards.length?{cards:row.cards}:{}),...(row.next_step?.id?{nextStep:{messageId:row.id,id:row.next_step.id,name:row.next_step.name||'',version:row.next_step.version||1}}:{}),created_date:row.created_date}));
    const history={hasOlder,before:hasOlder?messages[0]?.created_date||'':'',stateVersion:Number(conversation.conversation_state?.state_version)||0,inputRevision:Number(conversation.input_revision)||0};
    if(before)return Response.json({messages,history});
    const guided=guidedHandoffEnabled(),config=guided?await handoffConfig(service,workspace,conversation):await activeConfig(service,workspace.id,conversation.bd_version||0);
    const approved=await hasApprovedHandoff(service,workspace,conversation);
    let bd=null, confirmation='';
    if(conversation.callback_request_ids?.length&&!conversation.callback_confirmation)confirmation='Your callback request is saved. The team will check its status and follow up; no callback time is confirmed yet.';
    if(conversation.callback_request_ids?.length)bd={state:'requested',requestSaved:true,detailsRequired:false,calendarReady:false,calendar:{live:false},question:null};
    if(conversation.lead_id) {
      // Only a lead belonging to this exact visitor session may be shown.
      const lead=await service.entities.LeadRequest.get(conversation.lead_id).catch(()=>null);
      if(lead?.workspace_id===workspace.id && lead.conversation_id===conversation.id) {
        confirmation=guided&&conversation.guided_request_type==='appointment'?'Your appointment request has been saved. The team will confirm a time.':DEFAULT_CONFIRMATION;
        bd={state:'requested',version:config?.version||0,requestSaved:true,detailsRequired:false,calendarReady:false,calendar:{live:false},question:null};
      }
    }
    if(config && !bd && approved) {
      const known=(await knownAnswers(service,workspace.id,conversation.id)).map;
      const requesting=conversation.bd_booking_requested===true || conversation.bd_handoff==='accepted';
      const qualified=guided&&handoffQualification(config,conversation.bd_lead_qualified===true,requesting);
      // Restore the question the visitor was actually shown. Only when none is outstanding does the selector
      // choose, and then it honours the persisted ledger of questions already asked.
      const restored=guided?null:restoredQuestion(config,pendingQuestion(conversation,known),{bookingRequested:requesting});
      const askedKeys=Array.isArray(conversation.bd_asked_keys)?conversation.bd_asked_keys:[];
      const question=guided?null:restored||selectNextQuestion(config,known,{bookingRequested:requesting,handoffDeclined:conversation.bd_handoff==='declined',askedKeys});
      const detailsRequired=requesting&&!question&&(!guided||qualified)&&conversation.bd_handoff!=='declined';
      bd={state:detailsRequired?'details_required':question?'qualifying':'answering',version:config.version,
        mode:'callback_request',calendarReady:false,calendar:{live:false},question:bdQuestionPayload(question),
        collectedFields:config.questions.filter(item=>item.enabled!==false&&item.collect_in_form).map(item=>({key:item.key,label:item.label||item.key,answer_type:item.answer_type,choices:item.choices||[],required:item.required_mode!=='optional'})),detailsRequired,qualifiedForHandoff:qualified,requestType:handoffRequestType(config,conversation),answers:known,handoff:conversation.bd_handoff||'',
        hostName:config.meta.host_name||'',service:config.meta.service_label||'specialist callback',
        callMinutes:Number(config.meta.call_minutes)||20,confirmationText:DEFAULT_CONFIRMATION,questionRestored:!!restored};
    }
    if(approved&&conversation.voice_form?.scopeKey===conversation.approved_handoff_scope_key&&conversation.voice_form?.scopeKey&&!['complete','cancelled'].includes(conversation.voice_form.phase)){const form=formPayload(conversation.voice_form);bd={...(bd||{}),state:'details_required',detailsRequired:true,qualifiedForHandoff:true,question:null,requestType:form.kind,voiceForm:form};}
    // P2-07: bookings in flight are reported, so a reconnecting device reconciles instead of starting again.
    const actions=actionSummary(conversation.action_attempts);
    if(actions.some(item=>item.status==='uncertain')&&!confirmation)confirmation=UNCERTAIN_ACTION_MESSAGE;
    return Response.json({messages,bd,confirmation,history,actions});
  } catch { return Response.json({error:'The saved conversation could not be restored. Try again.'},{status:500}); }
}
