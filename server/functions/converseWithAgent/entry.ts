import {appointmentHandling} from '../../shared/callback-schema.ts';
import {slotLabel} from '../../shared/calendar.ts';
import {handoverFields,teamHandover} from '../../shared/team-handover.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {entity,atomic} from '../../runtime/store.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {widgetAccess} from '../../shared/guardrails.ts';
import {hasApprovedHandoff} from '../../shared/approved-scope.ts';
import {validVoiceSession} from '../../shared/voice.ts';
import {knownAnswers} from '../../shared/bd.ts';
import {handoffConfig} from '../../shared/handoff.ts';
import {generateEvidence} from '../../shared/ai.ts';
import {calendarForm,voiceFormsEnabled,newVoiceForm,beginRequestedForm,editVoiceForm,prepareVoiceForm,preferredVoiceSlots,advanceVoiceForm,extractFormAnswer,formPayload,formQuestion,setAvailability,formDigest,formFields,holdsRequest,agrees} from '../../shared/voice-form.ts';
import {offerSlots,cancelVisitorBooking,resendVisitorConfirmation,visitorBooking,CANCEL_BOOKING_REQUEST,RESEND_CONFIRMATION_REQUEST} from '../../shared/callback-service.ts';
import {callbackSnapshot} from '../../shared/callback-config.ts';
import {knowledgeReviewTurn} from '../../shared/knowledge-review.ts';
import {readState,currentContacts,formFactEntries,recordFacts,currentBookingPreferences} from '../../shared/conversation-state.ts';
import {beginAttempt,settleAttempt,outcomeFor} from '../../shared/action-attempts.ts';
import {answerCacheOptions} from '../../shared/answer-cache.ts';
import {withUsageContext,setUsageConversation} from '../../shared/usage.ts';
import chatWithAgent from '../chatWithAgent/entry.ts';
import manageCallbacks from '../manageCallbacks/entry.ts';
import manageLeadRequest from '../manageLeadRequest/entry.ts';
import {answeredResponse} from '../../shared/conversation-turns.ts';
import {readLiveForm,requestFormFor,withoutFormQuestions,formFieldQuestions,formFieldFor,formPrefillFor,asksToSayDetails} from '../../shared/live-form.ts';
import {liveEngineEnabled} from '../../shared/live-switch.ts';
import {VOICE_FORM_LINE,VOICE_FORM_ALOUD} from '../../shared/form-details.ts';
import {unheardQuestionPatch} from '../../shared/voice-delivery.ts';
import {deliverClosing,voiceClosingReply,serverSpeaksReply} from '../../shared/closing-message.ts';

const chatTurns=new Map();
async function runChatTurn(key,work){
 if(!key)return work();
 const turn=(chatTurns.get(key)||Promise.resolve()).catch(()=>{}).then(work);
 chatTurns.set(key,turn);
 try{return await turn;}finally{if(chatTurns.get(key)===turn)chatTurns.delete(key);}
}
const requestFor=(req:Request,body:any)=>new Request(req.url,{method:'POST',headers:req.headers,signal:req.signal,body:JSON.stringify(body)});
function responseFor(form:any,answer:string,conversation:any,token:string,messageId=''){
 const payload=formPayload(form),saved=form.phase==='complete';return {answer,messageId,conversationId:conversation.id,sessionToken:token,sources:[],grounded:false,answerStatus:'request_form',bd:{state:saved?'requested':payload.active?'details_required':'answering',detailsRequired:payload.active,qualifiedForHandoff:true,requestType:form.kind,calendar:{live:false},question:null,requestSaved:saved,voiceForm:payload}};
}
export async function eligibleForm(service:any,workspace:any,conversation:any,recovering=false,channel?:'text'|'voice'){
 if(!recovering&&(conversation.lead_id||conversation.callback_request_ids?.length))return null;
 if((!recovering&&conversation.bd_state!=='details_required')||(conversation.bd_handoff!=='accepted'&&conversation.bd_booking_requested!==true))return null;
 if(!await hasApprovedHandoff(service,workspace,conversation))return null;
 const config=await handoffConfig(service,workspace,conversation);if(!config)return null;
 const known=(await knownAnswers(service,workspace.id,conversation.id)).map;
 const savedCallback=conversation.callback_config||await callbackSnapshot(workspace.id);
 // Under the customer's "Enquiry form only" choice (or while its diary is unavailable) the voice form offers no times.
 const callback={...savedCallback,time_format:workspace.time_format,...(config.behaviour?.goal==='qualify_only'||appointmentHandling(workspace,savedCallback)!=='diary'?{provider:'manual',host_account_id:''}:{})};
 callback.team_handover=teamHandover(config.meta.team_handover);callback.fields=[...callback.fields,...handoverFields(callback.team_handover).filter(field=>!callback.fields.some(existing=>existing.key===field.key))];
 // v0.7 booking reliability (M3): with team calendars, times are offered from the routed person's own diary and hours
 // (the route is pinned to the conversation, so the submit books the same person); unchanged when none are set.
 if(callback.provider!=='manual'){const routed=await import('../../shared/team-calendars.ts').then(m=>m.routedCallbackConfig(workspace,conversation,callback,known)).catch(()=>null);if(routed)Object.assign(callback,routed);}
 const knownNeed=config.questions.filter(question=>question.enabled!==false&&(question.key==='need'||question.topic==='Intent')).map(question=>known[question.key]).find(value=>typeof value==='string'&&value.trim());
 const history=recovering?[]:(await service.entities.Message.filter({workspace_id:workspace.id,conversation_id:conversation.id,role:'visitor'},'-created_date',16)).reverse();
 const subject=String(history.find(message=>message.id===conversation.approved_handoff_subject_message_id)?.content||'').trim();
 const reusableSubject=subject.length<=180&&!/[@\d]|\b(?:my name|my e.mail|my phone|not|never|don.t|cancel)\b/i.test(subject)?subject:'';
 const need=String(knownNeed||reusableSubject);
 const form={...newVoiceForm(conversation.guided_request_type==='appointment'?'appointment':'callback',callback,need),scopeKey:conversation.approved_handoff_scope_key};
 return recovering?form:beginRequestedForm(await prepareVoiceForm(form,history,request=>generateEvidence(service,workspace,request,channel),need,{...currentContacts(readState(conversation)),...currentBookingPreferences(readState(conversation))}));
}
// RC2.1: the older engine (LIVE_ENGINE=off, or no OpenAI key) obeys the form rule Live voice follows ("never ask what
// the form asks"), with Live's own shared form logic (shared/live-form.ts), not a copy of it. When a turn puts the
// request form on screen, the conversation records the form and its fields as Live does. While it is open, a spoken
// reply never asks aloud for one of its fields: such a sentence is taken out and the correction line said instead, and
// a qualification question about a field is not asked (and not counted as asked). Live records and corrects its own
// forms, so this changes nothing while Live is on. Plain string work and one conversation read: no model call.
async function obeyFormRule(response:Response,channel:'text'|'voice'):Promise<Response>{
 if(liveEngineEnabled()||!answeredResponse(response))return response;
 const data=await response.json().catch(()=>null);if(!data||typeof data!=='object')return response;
 const id=String(data.conversationId||''),bd=data.bd||null;if(!id)return Response.json(data);
 const opens=!!bd?.detailsRequired&&bd.qualifiedForHandoff!==false&&!bd.voiceForm&&!bd.bookingLink?.url&&!(bd.calendar?.live&&bd.state==='finding_time');
 let form:any=null,opened=false,dropped='',state:any=null;
 await atomic('conversation:'+id,async()=>{
  const fresh=await entity('Conversation').get(id).catch(()=>null);if(!fresh)return;
  form=readLiveForm(fresh).form;state=readState(fresh);const patch:any={};
  if(opens&&form?.status!=='open'){
   const config=fresh.callback_config||await callbackSnapshot(fresh.workspace_id).catch(()=>null);
   form=requestFormFor({kind:bd.requestType||fresh.guided_request_type,enquiry:bd.enquiryOnly===true||(bd.requestType==='appointment'&&!bd.bookable),channel,callbackConfig:config});
   patch.live_form=form;opened=true;
  }
  const question=bd?.question;
  if(channel==='voice'&&form?.status==='open'&&question?.wording&&(formFieldQuestions(question.wording,form).length||formFieldFor(form,{concept:String(question.concept||''),label:String(question.label||'')}))){
   dropped=String(question.key||'question');if(question.key)Object.assign(patch,unheardQuestionPatch({...fresh,...patch},String(question.key)));}
  if(Object.keys(patch).length)await entity('Conversation').update(id,patch);
 });
 if(channel!=='voice'||form?.status!=='open')return Response.json(data);
 const corrected=withoutFormQuestions(data.answer,form);let answer=corrected.text;
 if(opened&&!/\b(?:form|below)\b/i.test(answer))answer=[answer.trim(),VOICE_FORM_LINE].filter(Boolean).join(' ');
 // RC2.1 audit M-RC21-2: when the form opens, the caller is always told once how to give the details aloud instead.
 else if(opened&&!answer.includes(VOICE_FORM_ALOUD))answer=[answer.trim(),VOICE_FORM_ALOUD].filter(Boolean).join(' ');
 if(answer!==String(data.answer??'')){data.answer=answer;if(data.messageId)await Promise.resolve().then(()=>entity('Message').update(data.messageId,{content:answer})).catch(()=>null);}
 if(corrected.removed.length)data.formQuestionReplaced=corrected.removed.length;
 if(dropped){if(data.questionMessageId)await Promise.resolve().then(()=>entity('Message').delete(data.questionMessageId)).catch(()=>null);data.bd={...data.bd,question:null};data.questionMessageId='';}
 if(data.bd?.detailsRequired)data.bd={...data.bd,prefill:formPrefillFor(form,state)};
 return Response.json(data);
}
export async function conversationTurn(req:Request,control:any={}){
 // v0.7 limits: typed turns that arrive here get the same admission as /chatWithAgent: the shared abuse limits and usage
 // counters (control.admission from server/app.ts; without it chatWithAgent fell back to reading up to 1,000 message rows
 // a turn and never applied the per-visitor limit), per-conversation admission locks, and conversation commit locks.
 const chatControl={admit:(work:any,key?:string)=>key?atomic(key,work):work(),lock:(key:string,work:any)=>atomic(key,work),...(control.admission?{admission:control.admission}:{})};
 if(!voiceFormsEnabled()){const peek:any=await req.clone().json().catch(()=>({}));return obeyFormRule(await chatWithAgent(req,{...chatControl,...answerCacheOptions(),...(control.onAnswerReady?{onAnswerReady:control.onAnswerReady}:{})}),peek?.inputMode==='voice'?'voice':'text');}
 try{
  const body=await req.json(),client=createClientFromRequest(req),service=client.asServiceRole,workspace=await findWorkspaceByKey(client,body.key);
  if(!workspace||workspace.status!=='active'||!await widgetAccess(client,workspace,req,body.hostOrigin,body._pilotSession))fail(403,'Assistant unavailable.');
  const channel=body.inputMode==='voice'?'voice':'text';
  const generateTurn=(service,workspace,request)=>generateEvidence(service,workspace,request,channel,control.signal);
  const text=String(body.message||'').trim();if(text.length<1||text.length>1200)fail(400,'Use a message between 1 and 1,200 characters.');
  let conversation=body.conversationId?await validVoiceSession(client,workspace,body.conversationId,body.sessionToken):null;
  if(conversation)setUsageConversation(conversation.id);
  const startRevision=Number(conversation?.input_revision)||0;
  if(body.conversationId&&!conversation)fail(403,'This chat session has expired. Start a new conversation.');
  const review=await knowledgeReviewTurn(req,body,client,workspace.id);
  if(review)return review;
  const isCurrent=()=>!control.isCurrent||control.isCurrent();
  const assertAccess=async()=>{if(!isCurrent())fail(409,'Please repeat your latest answer.');const current=await findWorkspaceByKey(client,body.key);if(!current||current.status!=='active'||!await widgetAccess(client,current,req,body.hostOrigin,body._pilotSession)||!await validVoiceSession(client,current,conversation.id,body.sessionToken))fail(403,'This chat session has expired.');};
  const answerConversation=()=>runChatTurn(conversation?.id,()=>chatWithAgent(requestFor(req,body),{...chatControl,signal:control.signal,onAnswerReady:control.onAnswerReady,...answerCacheOptions()}));
  // AT49 and AT47: the visitor's own booking can be cancelled, after an explicit yes, or its confirmation email resent.
  // Only the verified session's own request is touched, and only the actual outcome is reported.
  const bookingTurn=await (async()=>{
   const activeForm=conversation?.voice_form&&!['complete','cancelled'].includes(conversation.voice_form.phase);
   if(!conversation||activeForm||!(conversation.callback_request_ids?.length||conversation.lead_id))return null;
   const pending=conversation.pending_cancellation&&Date.parse(conversation.pending_cancellation.until)>Date.now()?conversation.pending_cancellation:null;
   const reply=async(answer:string,extra:any={})=>{
    await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'visitor',content:text,sources:[],grounded:false});
    const message=await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:answer,sources:[],grounded:false});
    return Response.json({answer,messageId:message.id,conversationId:conversation.id,sessionToken:body.sessionToken,sources:[],grounded:false,answerStatus:'booking_action',bd:null,...extra});
   };
   if(pending&&agrees(text)){
    await assertAccess();let attemptId='';
    await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);const begun=beginAttempt(fresh.action_attempts,{action:'cancel_booking',reviewDigest:String(pending.request_id),idempotencyKey:'cancel:'+pending.request_id});attemptId=begun.attempt.id;await entity('Conversation').update(conversation.id,{pending_cancellation:null,action_attempts:begun.attempts});});
    let result:any;try{result=await cancelVisitorBooking(workspace,conversation);}catch{result={outcome:'unverified',message:'I couldn’t confirm whether the cancellation went through. The team will check and confirm with you.'};}
    // v0.7 handover L5: the team that was emailed this booking gets a short cancellation update (background, once).
    if(result.outcome==='cancelled'&&result.row?.id)void import('../../shared/handover.ts').then(m=>m.queueCancellationNotice({workspaceId:workspace.id,id:result.row.id,by:'visitor'})).catch(()=>null);
    const status=result.outcome==='cancelled'?'succeeded':result.outcome==='unverified'?'unknown':'failed';
    await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);await entity('Conversation').update(conversation.id,{action_attempts:settleAttempt(fresh.action_attempts,attemptId,{status,receipt:{outcome:result.outcome}})});});
    return reply(result.message,{actionResult:{action:'cancel_booking',status:result.outcome}});
   }
   if(pending)await entity('Conversation').update(conversation.id,{pending_cancellation:null});
   if(CANCEL_BOOKING_REQUEST.test(text)){
    const row=await visitorBooking(workspace,conversation);
    if(!row||row.status==='Cancelled'){const result=await cancelVisitorBooking(workspace,conversation);return reply(result.message,{actionResult:{action:'cancel_booking',status:result.outcome}});}
    await entity('Conversation').update(conversation.id,{pending_cancellation:{request_id:row.id,until:new Date(Date.now()+300000).toISOString()}});
    const label=row.appointment_kind==='appointment'?'appointment':'callback',when=row.start?' on '+slotLabel(row.start,row.timezone,row.config?.time_format):'';
    return reply('Do you want me to cancel your '+label+when+'? Say yes to cancel it, or anything else to keep it.');
   }
   if(RESEND_CONFIRMATION_REQUEST.test(text)){await assertAccess();const result=await resendVisitorConfirmation(workspace,conversation);return reply(result.message,{actionResult:{action:'confirmation_email',status:result.outcome}});}
   return null;
  })();
  if(bookingTurn)return bookingTurn;
  const businessReply=async(form:any)=>{
   await assertAccess();const response=await answerConversation();if(!answeredResponse(response))return response;const data=await response.json(),paused=data.answerStatus==='clarification';
   await atomic('voice-form:'+conversation.id,async()=>{await assertAccess();const fresh=await entity('Conversation').get(conversation.id);if(fresh.voice_form?.version!==form.version)fail(409,'The request changed. Please repeat your latest answer.');form=fresh.approved_handoff_scope_key===form.scopeKey?{...fresh.voice_form,pausedBusiness:paused,version:fresh.voice_form.version+1}:null;await entity('Conversation').update(conversation.id,{voice_form:form});});
   if(!form)return Response.json(data);
   const bd=responseFor(form,data.answer,conversation,body.sessionToken).bd;if(paused)bd.voiceForm={...bd.voiceForm,question:data.answer,choices:[]};return Response.json({...data,bd});
  };
  // P2-06: availability is a reusable step, so a form that starts with a known preference checks times at once.
  const checkAvailability=async(start:any)=>{let form=start,answer='';
   await assertAccess();let available;
   try{available=await offerSlots(form.config,form.preferenceHint?{from:new Date().toISOString(),to:new Date(Date.now()+form.config.horizon_days*86400000).toISOString()}:null);if(form.preferenceHint)available.slots=await preferredVoiceSlots(available.slots||[],form.preferenceHint,request=>generateTurn(service,workspace,request),form.config.timezone);}catch{available={slots:[],reason:'The team will arrange a callback time with you.'};}
   await atomic('voice-form:'+conversation.id,async()=>{await assertAccess();const fresh=await entity('Conversation').get(conversation.id);if(fresh.voice_form.version!==form.version||fresh.voice_form.phase!=='availability')fail(409,'The request changed. Please repeat your latest answer.');form=setAvailability(form,available.slots||[]);if(!form.preferenceFirst&&!form.slots.length&&form.preferenceHint){form.values.preferred=form.preferenceHint;form.answered=[...new Set([...form.answered,'preferred'])];form.phase='review';form.reviewIndex=0;form.reviewHash=formDigest(form);}await entity('Conversation').update(conversation.id,{voice_form:form,callback_offers:form.slots,callback_offers_until:new Date(Date.now()+600000).toISOString()});});answer=formQuestion(form);
   return {form,answer};
  };
  if(conversation?.voice_form&&!['complete','cancelled'].includes(conversation.voice_form.phase)){
   const activeForm=conversation.voice_form;
   // CH04: only a new request identity replaces the draft. Lapsed or changed evidence keeps the draft; the
   // submission step revalidates the service and holds the action until it is re-established.
   if(!activeForm.scopeKey||activeForm.scopeKey!==conversation.approved_handoff_scope_key){
    await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);if(fresh.voice_form?.version!==activeForm.version)fail(409,'The request changed. Please repeat your latest answer.');conversation=await entity('Conversation').update(conversation.id,{voice_form:null});});
   }else if((activeForm.pausedBusiness||/\b(?:book|schedule|arrange|call me|call ?back|speak to|talk to)\b.{0,55}\b(?:about|regarding|concerning|for)\b/i.test(text))&&!/^(cancel|stop|never ?mind)\b/i.test(text)&&!holdsRequest(text)){
    if(body.formVersion!==undefined&&Number(body.formVersion)!==activeForm.version)fail(409,'The request details changed. Refresh to continue.');return await businessReply(activeForm);
   }
  }
  // Existing qualified sessions can resume spoken collection without revisiting qualification.
  // Spec v3.2 D3: the conversational (one question at a time) form starts only in a voice call. A typed conversation
  // gets the on-screen form instead; a form already started in a call can still be answered by typing.
  // RC2.1: in a call too the on-screen form is pointed to and its fields are not asked aloud (obeyFormRule). The spoken
  // form starts only when the visitor asks to give their details aloud ("can I just tell you?", "I can't see the form");
  // that choice is kept for the rest of the conversation, so a form opened later is spoken too.
  const spoken=channel==='voice',asked=spoken&&asksToSayDetails(text);
  const rememberAloud=async()=>{if(asked&&conversation&&conversation.voice_details_aloud!==true){await entity('Conversation').update(conversation.id,{voice_details_aloud:true});conversation={...conversation,voice_details_aloud:true};}};
  await rememberAloud();
  const saysDetails=spoken&&(asked||conversation?.voice_details_aloud===true);
  if(saysDetails&&conversation&&!conversation.voice_form){const initial=await eligibleForm(service,workspace,conversation,false,channel);if(initial){await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);if(!fresh.voice_form)await entity('Conversation').update(conversation.id,{voice_form:initial});});conversation=await entity('Conversation').get(conversation.id);}}
  if(!conversation?.voice_form||conversation.voice_form.phase==='cancelled'||conversation.voice_form.phase==='complete'){
   // Completed requests return to ordinary questions; they never submit again on another yes.
   const result=await answerConversation();if(!answeredResponse(result))return result;const data=await result.json();
   if(saysDetails&&data.bd?.detailsRequired&&data.bd.qualifiedForHandoff){
    body.sessionToken=data.sessionToken||body.sessionToken;conversation=await validVoiceSession(client,workspace,data.conversationId,body.sessionToken);if(conversation)setUsageConversation(conversation.id);
    await rememberAloud();
    const initial=conversation&&await eligibleForm(service,workspace,conversation,false,channel);
    if(initial){await assertAccess();await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);if(!fresh.voice_form||['cancelled','complete'].includes(fresh.voice_form.phase))await entity('Conversation').update(conversation.id,{voice_form:initial});});
     let form=(await entity('Conversation').get(conversation.id)).voice_form;
     let question=formQuestion(form);
     // P2-06: a preference given before the form existed goes straight to checking times.
     if(form.phase==='availability')({form,answer:question}=await checkAvailability(form));
     // A visitor can ask for information and a person in the same turn.
     const opening=form.kind==='callback'?'I can help you arrange a callback here.':calendarForm(form)?'I can help you book an appointment here.':'I can help you request an appointment here.';
     const answer=(data.grounded?data.answer:opening)+'\n\n'+question;
     const sources=data.grounded?data.sources:[];
     const testTrace=data.testTrace?{...data.testTrace,bd:{...data.testTrace.bd,action:'request_details',question,objective:'Request details',requestType:form.kind}}:undefined;
     const fields={content:answer,sources,grounded:data.grounded===true,...(testTrace?{test_trace:testTrace}:{})};
     const message=data.messageId?await entity('Message').update(data.messageId,fields):await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',...fields});
     return Response.json({...responseFor(form,answer,conversation,body.sessionToken,message.id),sources,grounded:fields.grounded,...(testTrace?{testTrace}:{})});}
   }
   return obeyFormRule(Response.json(data),channel);
  }
  let operation:any;
  await atomic('voice-form:'+conversation.id,async()=>{
   await assertAccess();const fresh=await entity('Conversation').get(conversation.id),form=fresh.voice_form;
   if(form.phase==='complete'){operation={form,answer:formQuestion(form),effect:''};return;}
   if(body.formVersion!==undefined&&Number(body.formVersion)!==form.version)fail(409,'The request details changed. Refresh the conversation to continue.');
   if(body.turnId&&form.seen?.includes(String(body.turnId))){operation={form,answer:formQuestion(form),effect:form.phase==='submitting'?'submit':''};return;}
   // v0.7 limits: no customer-wide or conversation-length stop here (the second copy of the limits is gone; typed turns
   // are admitted by chatWithAgent with shared/chat-admission.ts). A single request form stuck past 120 answers is a loop.
   if(form.turns>=120)fail(429,'This request could not be completed here. Please leave your details and the team will contact you.');
   try{if(body.fieldEdits!==undefined){operation=editVoiceForm(form,body.fieldEdits);if(operation.errors)throw Object.assign(new HttpError(400,'Check the edited details.'),{fields:operation.errors});}else operation=await advanceVoiceForm(form,text,context=>extractFormAnswer(service,workspace,context,generateTurn));}catch(error){if(error instanceof HttpError)throw error;operation={form:{...form,version:form.version+1,turns:form.turns+1},answer:'I could not catch that answer. '+formQuestion(form),effect:''};}await assertAccess();
   // P2-04: in voice, a "yes" only sends the request if the read-back for this exact version was heard in full.
   const delivery=control.reviewDelivery||fresh.review_delivery;
   if(operation.effect==='submit'&&channel==='voice'&&form.phase!=='submitting'&&delivery&&delivery.version===form.version&&delivery.status!=='played')
    operation={form:{...form,version:form.version+1,turns:(form.turns||0)+1},answer:'Before I send anything, here are the details again. '+formQuestion(form),effect:''};
   operation.form.seen=[...(form.seen||[]),...(body.turnId?[String(body.turnId).slice(0,160)]:[])].slice(-120);
   const visitor=operation.effect==='business'?null:await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'visitor',content:text,sources:[],grounded:false});operation.visitorId=visitor?.id;
   // Values the visitor supplied or corrected in the form become the conversation's current facts, so a
   // later typed or spoken turn reads them instead of asking again.
   const facts=recordFacts(fresh.conversation_state,formFactEntries(form.values,operation.form.values),{messageId:operation.visitorId||'',channel:body.fieldEdits!==undefined?'form':channel});
   await entity('Conversation').update(conversation.id,{voice_form:operation.form,...(facts.changed.length?{conversation_state:facts.state}:{}),message_count:(fresh.message_count||0)+(operation.effect==='business'?0:1),...(operation.form.phase==='cancelled'?{bd_state:'answering',bd_handoff:'declined',bd_booking_requested:false}: {})});
  });
  let {form,answer,effect}=operation;
  if(effect==='business'&&operation.continueForm){
   // P2-06: answer the question, then continue the request from its next step with the preferences already kept.
   await assertAccess();const response=await answerConversation();if(!answeredResponse(response))return response;const data=await response.json();
   let next=form,followUp=formQuestion(form);
   if(form.phase==='availability')({form:next,answer:followUp}=await checkAvailability(form));
   const message=await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:followUp,sources:[],grounded:false});
   return Response.json({...data,answer:[data.answer,followUp].filter(Boolean).join(' '),followUpMessageId:message.id,bd:responseFor(next,followUp,conversation,body.sessionToken,message.id).bd});
  }
  if(effect==='business'){
   return await businessReply(form);
  }
  if(effect==='availability'){({form,answer}=await checkAvailability(form));}
  if(effect==='submit'){
   const checkConfirmation=async()=>{
    if(!isCurrent()){
     await atomic('voice-form:'+conversation.id,async()=>{
      const fresh=await entity('Conversation').get(conversation.id);
      if(fresh.voice_form?.phase!=='submitting'||fresh.voice_form.version!==form.version)return;
      const reset=form.singleReview&&control.settleConfirmation?{...form,phase:'review',consent:false}:{...form,phase:'confirm'};
      reset.reviewHash=formDigest(reset);
      await entity('Conversation').update(conversation.id,{voice_form:reset});
     });
     fail(409,'Please repeat your latest answer.');
    }
   };
   if(control.settleConfirmation)await new Promise(resolve=>setTimeout(resolve,900));
   await checkConfirmation();
   try{await assertAccess();}catch(error){await checkConfirmation();throw error;}
   const current=await entity('Conversation').get(conversation.id);
   if(current.voice_form.phase==='complete')return Response.json({...responseFor(current.voice_form,formQuestion(current.voice_form),conversation,body.sessionToken),actionResult:{status:'succeeded'}});
   if(current.voice_form.phase!=='submitting'||form.reviewHash!==formDigest(form)||!form.consent)fail(409,'Please review and confirm your details again.');
   const qualified=await eligibleForm(service,workspace,current,true);
   if(!qualified||qualified.scopeKey!==form.scopeKey){
    // The service can no longer be confirmed from approved information: send nothing, keep every detail.
    await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);form={...fresh.voice_form,phase:'confirm',evidenceHold:true,version:fresh.voice_form.version+1};await entity('Conversation').update(conversation.id,{voice_form:form});});
    const held='I can\u2019t confirm that service from the business\u2019s current approved information, so I have not sent this request. Your details are kept. You can ask about the service again, or contact the team directly.';
    const message=await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:held,sources:[],grounded:false});
    return Response.json(responseFor(form,held,conversation,body.sessionToken,message.id));
   }
   try{await assertAccess();}catch(error){await checkConfirmation();throw error;}
   await checkConfirmation();
   const values=form.values,payload={key:body.key,hostOrigin:body.hostOrigin,_pilotSession:body._pilotSession,conversationId:conversation.id,sessionToken:body.sessionToken,action:'submit',name:values.name,email:values.email,phone:values.phone,details:values.details||'',preferredTime:values.preferred||'',confirmed:true,consent:true,marketingOptIn:false,closingLater:true};
   // Record the attempt before it runs; settle it with the actual outcome. The provider's own idempotency
   // (callback key, one lead per conversation) still prevents a duplicate when an unknown result is retried.
   const action=calendarForm(form)?'callback_booking':'lead_request';let attemptId='';
   // P2-04: the commit re-checks, under the same lock that records the attempt, that the accepted details, their
   // confirmation version and the conversation's input revision are exactly what the visitor confirmed.
   let changed=false;
   await atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);
    const stored=fresh.voice_form;if(!isCurrent()||stored?.phase!=='submitting'||stored.version!==form.version||!stored.consent||formDigest(stored)!==form.reviewHash||(Number(fresh.input_revision)||0)!==startRevision){
     changed=true;
     // Nothing is sent. A form still waiting to send goes back to its read-back, so the visitor confirms afresh.
     if(stored?.phase==='submitting'&&stored.version===form.version){const reset={...stored,phase:stored.singleReview?'review':'confirm',consent:stored.singleReview?false:stored.consent,version:stored.version+1};reset.reviewHash=formDigest(reset);await entity('Conversation').update(conversation.id,{voice_form:reset});}
     return;}
    const begun=beginAttempt(fresh.action_attempts,{action,reviewDigest:form.reviewHash,idempotencyKey:calendarForm(form)?form.idempotencyKey:'conversation:'+conversation.id});attemptId=begun.attempt.id;if(!begun.alreadySucceeded)await entity('Conversation').update(conversation.id,{action_attempts:begun.attempts});});
   if(changed){await checkConfirmation();fail(409,'Please review and confirm your details again.');}
   const settle=async(status:string,httpStatus:number|null,receipt:any=null)=>atomic('voice-form:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);await entity('Conversation').update(conversation.id,{action_attempts:settleAttempt(fresh.action_attempts,attemptId,{status,httpStatus,receipt})});});
   let response:Response;
   try{response=calendarForm(form)?await manageCallbacks(requestFor(req,{...payload,answers:Object.fromEntries(form.config.fields.filter(f=>formFields(form).some(field=>field.key===f.key)).map(f=>[f.key,values[f.key]])),start:form.start,idempotencyKey:form.idempotencyKey})):await atomic('team-handover:'+workspace.id,()=>manageLeadRequest(requestFor(req,{...payload,source:'bd',requestType:'booking',extra:Object.fromEntries(form.config.fields.filter(f=>f.key.startsWith('handover_')).map(f=>[f.key,values[f.key]])),preferredTime:values.preferred||'',timezone:form.config.timezone})));}catch(error){await settle('unknown',null).catch(()=>{});throw error;}
   const result=await response.json().catch(()=>({}));
   await settle(outcomeFor(response.status),response.status,response.ok?{request_id:String(result.requestId||result.id||''),status:String(result.status||'requested'),pending:result.pending===true}:null);
   await atomic('voice-form:'+conversation.id,async()=>{
    const fresh=await entity('Conversation').get(conversation.id);form=fresh.voice_form;
    if(response.ok){form={...form,phase:'complete',receipt:{requestId:result.requestId||result.id,status:result.status||'requested',pending:result.pending===true,message:result.message}};answer=result.message;}
    else if(response.status===400){const key=Object.keys(result.fields||{})[0]||'name';form={...form,phase:'field',reviewHash:'',answered:form.answered.filter(item=>item!==key)};answer='Please correct the highlighted detail. '+formQuestion(form);}
    else if(response.status===409){form={...form,phase:calendarForm(form)?'availability':'review',reviewHash:'',start:''};answer='That time is no longer confirmed. Please ask me to check the times again.';}
    else{form={...form,phase:'confirm'};answer='I could not confirm whether your request was saved. Say confirm to check the same request again; I will not create a duplicate callback.';}
    await entity('Conversation').update(conversation.id,{voice_form:form});
   });
  }
  const prior=effect==='submit'&&calendarForm(form)&&form.phase==='complete'?(await entity('Message').filter({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:answer},'-created_date',1))[0]:null;
  const message=prior||await entity('Message').create({workspace_id:workspace.id,conversation_id:conversation.id,role:'agent',content:answer||formQuestion(form),sources:[],grounded:false});
  // 6.1.1: the business's optional closing message, once, after the saved request's confirmation (never on a failure).
  const closing=effect==='submit'&&form.phase==='complete'&&form.receipt?.requestId&&form.receipt?.pending!==true?await deliverClosing(service,{workspace,conversation,kind:calendarForm(form)?'callback':'lead',id:form.receipt.requestId,channel}):null;
  // P2-04: a submission reply says so, so a voice session that cut it off can still tell the visitor the outcome.
  return Response.json(voiceClosingReply({...responseFor(form,answer||formQuestion(form),conversation,body.sessionToken,message.id),...(effect==='submit'?{actionResult:{status:form.phase==='complete'?'succeeded':'unresolved'}}:{})},closing,{serverSpeaks:channel==='voice'&&serverSpeaksReply(control)}));
 }catch(error){const status=error instanceof HttpError?error.status:502;
  // Booking options fix (09/12/2026): a failed turn was answered 502 and never logged. The server log gets the error's
  // class, message and stack only: never the visitor's words, the request body or the conversation.
  if(status>=500)logTurnFailure(error);
  return Response.json({error:status<500?error.message:'The assistant could not complete this request turn. Please repeat or type your answer.',...(status===400&&error.fields?{fields:error.fields}:{})},{status});}
}
// The server-side record of a failed turn: error class, message and stack. Nothing the visitor said is included.
export function logTurnFailure(error:any){
 const name=String(error?.constructor?.name||error?.name||'Error'),message=String(error?.message??error).slice(0,500),stack=String(error?.stack||'').slice(0,4000);
 console.error(JSON.stringify({event:'converse_turn_failed',name,message,stack}));
}
// v0.7 billing: usage records written during the turn carry the conversation id (server/shared/usage.ts).
export default function converseWithAgent(req:Request,control:any={}){return withUsageContext({},()=>conversationTurn(req,control));}
