// Typed chat through ChatGPT Live (v0.14). chatWithAgent hands every typed turn here once the conversation, the
// visitor's message and the turn are recorded. Live writes the reply; this module supplies its instructions and
// lookups from this business's own data, and stores the turn exactly as the previous engine did (agent message, facts,
// questions, Conversation Web position, booking state, turn trace with timings), so leads, the responsiveness dashboard
// and Detent Memory keep working. If Live cannot be reached the visitor is told so plainly; no other engine replies.
import {approvedAnswerSaid,approvedTextFor} from './answer-first.ts';
import {instantReplyDigest} from './usage-hits.ts';
import {liveReplySource,replySource,webStepRecord} from './message-source.mjs';
import {buildInstructions,exampleExchanges,runTool,auditReply,liveModel,holdUnsupportedFigures,unsourcedFigureMode,CANT_HELP_LINE,CANT_HELP_OFFER,CANT_HELP_OFFER_VOICE,businessCantHelpLine,saysLine} from './live-brain.ts';
import {nextHoldingLine} from './holding-lines.mjs';
import {liveTextTurn} from './live-text.ts';
import {recordModelUsage,realtimeTokens} from './usage.ts';
import {recordFacts,factsContext,liveFactsContext,readState,contactStatements} from './conversation-state.ts';
import {FORM_DETAILS_LINE,VOICE_FORM_LINE,formReply,typedName} from './form-details.ts';
import {announceFormChange,readLiveForm,openForm,callbackFormFields,APPOINTMENT_FORM_FIELDS,formFieldFor,formAwareFollowUps,formPrefillFor,formInstructions,mentionsForm} from './live-form.ts';
import {selectRoute,advance,allowedFollowUps,classifyIntent,classifyIntents,webPosition,setWebPosition,webEnabled,guardPosition,noteVisitorAsked,suspendRoute} from './conversation-web.ts';
import {bookingMethod,LINK_REPLY,VOICE_LINK_LINE} from './booking-method.ts';
import {appointmentTypes,appointmentHandling,chosenHandling,bookingSettings} from './callback-schema.ts';
import {finishTurn,isCurrentRevision,isAnonymised} from './conversation-turns.ts';
import {recordAnswers} from './bd.ts';
import {conceptLabel} from './live-labels.ts';
import {liveCorePack} from './live-core.ts';
import {injectionCategory,BOOK_AROUND_FORM_LINE,PRICE_CHANGE_LINE,OTHER_CUSTOMERS_LINE} from './guardrails.ts';
import {SCOPE_BOUNDARY} from './approved-scope.ts';
// v0.7 live START
import {bookingAsked,informationOnly,nameIntroOnly,withoutNameIntro,minorVisitor,engagementMode,liveTurnPlan,gateClaims,confirmedActions,withoutSettledQuestions,questionPatch} from './live-turn-plan.ts';
import {contactStatements as contactsIn} from './conversation-state.ts';
// v0.7 live END
// v0.7 Detent Actions: one registration call adds this workspace's enabled actions to the Live tools.
import {registerDetentActionTools,detentActionInstructions,finishDetentActionTurn} from './detent-actions-live.ts';
// Product, listing and page cards (2026-12-09): registered beside Detent Actions, only when the business switched cards on.
import {registerCardTools,cardInstructions,finishCardTurn} from './live-cards.ts';
import {cardsEnabled,withoutAnyAddress,hasWords,withoutOutsideLinks,tenantHosts,safeLink,approvedLinkKeys,approvedPageLinks,withApprovedLinks} from './cards.ts';
// v0.7 threads: the separate interests a visitor raises in one conversation (conversation-threads.ts).
// v0.7 provider busy: retry OpenAI with a short backoff, then a calm line and the enquiry form (provider-retry.ts).
import {withProviderRetry,RETRY_TURN_TIMEOUT_MS,PROVIDER_BUSY_LINE,PROVIDER_BUSY_RETRY_LINE,PROVIDER_BUSY_SENT_LINE,PROVIDER_BUSY_FORM_LINE} from './provider-retry.ts';
import {readThreads,returnTarget,settleThreads,threadsInstructions,threadsOp,returnOffersEnabled,offersAllowed,stripReturnOffer} from './conversation-threads.ts';
// Build six: Helpful first pacing and next-step messages (pace.ts, next-step-turn.ts). Pure work on records already
// loaded: no database read and no model call is added before the reply.
import {paceGate,pacePatch,withoutPacedQuestion,buyingIntent,withPace,followUpAllowed,questionIgnored,keepsBookingQuestion} from './pace.ts';
import {planNextStep,stepOpenedNow,saveNextStep,nextStepFields,withoutSend} from './next-step-turn.ts';
import {questionConcept,UNMAPPED_QUESTION,PREFERRED_LINE,HELPFUL_NO_STEP,HELPFUL_NO_STEP_NONE} from './live-turn-plan.ts';

// Tests replace the Live connection with a simulated one; production always uses liveTextTurn.
import {providerStubEnabled,stubLiveTurn} from './provider-stub.ts';
const defaultTurn=()=>providerStubEnabled()?stubLiveTurn():liveTextTurn;
let turnImpl:any=null;
export const useLiveTurn=(fn:any)=>{turnImpl=fn||null;};
// Tests replace the wait between provider retries (records the waits instead of sleeping); production waits for real.
let retrySleep:any=null;
export const useRetrySleep=(fn:any)=>{retrySleep=fn||null;};
// A visitor who has already sent the form and asks to change something gets it again.
export const CHANGE_WORDS=/\b(?:change|update|correct|amend|edit|wrong|mistake|different|instead)\b/i;
export const ALREADY_SENT_LINE='Your details have already gone to the team, and they will be in touch soon.';
export const CALLBACK_WORDS=/\b(?:call(?:\s+me)?\s*back|callback|ring me|phone me|give me a call|call me)\b/i;
// 6.1.1: the can't-help line as Live may type it (straight or curly apostrophe, "cannot").
export const saidCantHelp=(text:any)=>/\bunfortunately,? i (?:can(?:'|’)t|cannot) help you with that question\b/i.test(String(text||''));
export const LIVE_UNAVAILABLE='Sorry, I can’t reply just now. Please try again in a moment.';

// Live handles every typed turn whenever an OpenAI key is configured, unless LIVE_ENGINE=off for the environment.
import {liveEngineEnabled} from './live-switch.ts';
import {redactCardNumbers,CARD_REMOVED} from './card-data.ts';
import {preferredResponse} from './web-answer.ts';
export {liveEngineEnabled};

// Business-confirmed answers from the Instant replies page.
export const approvedAnswers=(workspace:any)=>(Array.isArray(workspace?.instant_replies)?workspace.instant_replies:[])
 .filter((item:any)=>['confirmed','edited'].includes(item?.status)&&item?.question&&item?.answer).map((item:any)=>({question:String(item.question),answer:String(item.answer)}));

// The lookups Live uses, over this business's own data, shared by typed chat and voice. `state` holds what the visitor
// has said; every change is also kept in `ops` so it can be replayed onto the freshly read conversation when saved.
export function liveTools({service,workspace,conversation,engagement,calendarLive,search,channel,visitor}:{service:any,workspace:any,conversation:any,engagement:any,
 calendarLive:boolean,search:(query:string,limit:number)=>Promise<any[]>,channel:'text'|'voice',visitor:()=>{id:string,text:string,at:number}}){
 const self:any={state:readState(conversation),ops:[] as any[],bd:null,position:webPosition(conversation),sources:new Set<string>(),evidence:new Set<string>(),turnSources:[] as string[]};
 const apply=(op:any)=>{self.state=op(self.state);self.ops.push(op);};
 // v0.7 live START: chatWithAgent's per-turn facts and the server's turn plan are applied through the same path.
 self.apply=apply;self.plan=null;self.planPace=null;
 // 2026.12.16v0.7: approved knowledge text, when loaded, so a Conversation Web step's preferred response can be checked
 // and given to Live as the answer to use (web-answer.ts). Without it no preferred response is given.
 self.approvedText=null;
 self.preferred=(node:any)=>typeof self.approvedText==='string'?preferredResponse(node,self.approvedText)?.text||'':'';
 // v0.7 live END
 const graph=webEnabled(workspace,engagement)?engagement.meta.conversation_web:null;
 if(graph)self.position=guardPosition(graph,self.position);
 // The customer's choice of how appointment requests are handled (Command Centre, callback-schema.ts): under "Enquiry
 // form only", or while the connected diary needs reconnecting, no times are offered on any channel (typed or voice)
 // and the BOOKING METHOD rule says so.
 const appointments=appointmentHandling(workspace,conversation?.callback_config);
 // Enforced once anything is known (a choice, or the published calendar on this conversation); with neither, the older
 // calendar method is left as it was (it is not live in production: LIVE_BOOKING_IMPLEMENTED in calendar.ts).
 if(appointments!=='diary'&&(chosenHandling(workspace)||conversation?.callback_config?.provider))calendarLive=false;
 self.appointments=appointments;
 // The one booking choice (Enquiry form only, the diary or "Send my booking link", callback-schema.ts bookingSettings),
 // with the link saved with it. Under "Enquiry form only" the business's own booking link is not offered.
 const bookingMeta=bookingSettings(workspace,engagement?.meta,conversation?.callback_config);
 self.graph=graph;self.booking={...bookingMethod(bookingMeta,{calendarLive}),appointments};self.channel=channel;
 // Spec v3.2 D3: whether the callback form is on the visitor's screen. It stays on screen across later turns until a
 // request is saved, so details the visitor types afterwards can still be put into it.
 // An appointment is booked straight into the calendar (the visitor picks a time) only when the business has published
 // its own calendar settings: an internal calendar or a connected Microsoft or Google diary. Otherwise the team confirms
 // a time from an appointment request, as before.
 // v0.7 booking reliability (H2): while a connected diary needs reconnecting, appointments fall back to the enquiry form.
 self.bookable=appointments==='diary'&&['internal','outlook','google-calendar'].includes(conversation?.callback_config?.provider)&&Number(conversation?.callback_config?.version)>0&&!(conversation?.callback_config?.provider!=='internal'&&workspace?.calendar_health?.state==='reconnect_needed');
 self.requestType=conversation?.guided_request_type==='callback'?'callback':'appointment';
 self.formShown=conversation?.bd_state==='details_required'&&conversation?.bd_handoff==='accepted'&&!conversation?.lead_id&&!conversation?.callback_request_ids?.length;
 // Form-aware Live: the form recorded on this conversation (which one and its field labels), read from the row this turn
 // already has. A form the visitor has since sent is marked sent, so the assistant knows the team has their details.
 // v0.7 live START: a booking button or list of times already on screen stays there on later turns (it was replaced by
 // nothing when Live answered a side question), and the form on screen keeps its own kind (a callback form stayed a
 // callback form only on the turn it opened).
 const stillOpen=!conversation?.lead_id&&!conversation?.callback_request_ids?.length&&conversation?.bd_handoff==='accepted';
 self.requestType=['callback','appointment'].includes(conversation?.guided_request_type)?conversation.guided_request_type:'appointment';
 // The step the visitor is on: a "Collect details for my team" step keeps its form a details-only form on later turns.
 self.stepCollects=String((graph&&self.position.node?(graph.nodes||[]).find((n:any)=>n.id===self.position.node):null)?.outcome||'')==='callback_request';
 const link:any=bookingMethod(bookingMeta,{stepOutcome:'booking_link'});
 self.keptBd=stillOpen&&conversation?.bd_state==='link_offered'&&link.method==='booking_link'?{state:'link_offered',bookingLink:{url:link.url,label:link.label},handoff:'accepted',kept:true}
  :stillOpen&&conversation?.bd_state==='finding_time'&&calendarLive?{state:'finding_time',calendar:{live:true},calendarReady:true,handoff:'accepted',kept:true}:null;
 // v0.7 live END
 const recorded=readLiveForm(conversation);
 self.form=recorded.form;self.formJustSent=recorded.justSent;self.formDirty=recorded.justSent;
 // Contact details the visitor typed in their own words (an email, a phone number, "my name is ..."), kept as facts so
 // they are put into the form for the visitor to check instead of being asked for again. Regular expressions only.
 self.volunteer=(said:{id:string,text:string,at:number})=>{
  const entries=[...contactStatements(said.text).filter((item:any)=>item.value).map((item:any)=>({concept:item.concept,value:item.value,raw:said.text,inputSeq:said.at,reason:'visitor_typed'})),
   ...(typedName(said.text)?[{concept:'contact.name',value:typedName(said.text),raw:said.text,inputSeq:said.at,reason:'visitor_typed'}]:[])];
  if(entries.length)apply((s:any)=>recordFacts(s,entries,{messageId:said.id,channel}).state);
  return entries.length;
 };
 // v0.7 (RC2): which booking step booking_options would give now, without opening it (Live voice must say its line before
 // the step is saved). Mirrors the checks in booking below.
 self.previewBooking=(text:string)=>{
  if(minorVisitor(conversation))return {method:'not_available'};
  if(self.form?.status==='sent'&&!CHANGE_WORDS.test(String(text||'')))return {method:'already_sent'};
  const node=self.position.node&&graph?(graph.nodes||[]).find((n:any)=>n.id===self.position.node):null;
  // Booking options (09/12/2026): the same settings booking() uses. It read the raw Enquiry setup before, so under
  // Enquiry form only a link step previewed as the link while booking() then gave the form.
  return {method:(node?bookingMethod(bookingMeta,{calendarLive,stepOutcome:String(node.outcome||'')}):self.booking).method};
 };
 // 6.1.1 page links with cards off: a search result from a crawled page on the business's own domains carries that
 // page's address; voice puts approved addresses on screen with show_links. linkBase (the core knowledge, approved
 // answers and the preferred response) and this turn's lookups are what an address must appear in.
 self.pageLinks=!cardsEnabled(workspace);self.links=[] as string[];self.linkLookups=[] as string[];self.linkBase=(():string[]=>[]) as any;
 const hosts=self.pageLinks?tenantHosts(workspace):[];
 const pageOf=(chunk:any)=>{for(const url of Array.isArray(chunk?.page_urls)?chunk.page_urls:[]){const safe=safeLink(url,hosts);if(safe)return safe;}return '';};
 self.run=async(name:string,args:any)=>{
  if(name==='show_links'){
   if(!self.pageLinks)return {error:'Unknown lookup.'};
   const shown=approvedPageLinks(args?.urls,workspace,approvedLinkKeys([...(typeof self.linkBase==='function'?self.linkBase():self.linkBase),...self.linkLookups],workspace)).filter((url:string)=>!self.links.includes(url));
   self.links=[...self.links,...shown].slice(0,3);
   return shown.length?{shown:shown.length,tell_visitor:'The link is now in the conversation on their screen. Say so briefly; never read the address aloud. Do not ask a question after it.'}
    :{shown:0,note:'None of those addresses is in the approved knowledge, so nothing was shown. Do not mention a link; answer from the knowledge.'};
  }
  const out=await runLookup(name,args);
  if(self.pageLinks&&name==='search_knowledge'&&self.linkLookups.length<20)self.linkLookups.push(JSON.stringify(out));
  return out;
 };
 const runLookup=(name:string,args:any)=>runTool(name,args,{
  questions:engagement?.questions||[],
  ...(self.pageLinks?{page:pageOf}:{}),
  // Searches run together (live-brain.ts runTurn) are recorded in the order they were asked for, not the order they
  // finish, so sources and evidence read the same however long each search took.
  search:(query:string,limit:number)=>{const found=Promise.resolve().then(()=>search(query,limit));
   const recorded=self.searchOrder=(self.searchOrder||Promise.resolve()).then(()=>found.then((chunks:any)=>{for(const chunk of chunks||[]){if(chunk?.source_title){self.sources.add(String(chunk.source_title));if(self.turnSources.length<20)self.turnSources.push(String(chunk.source_title));}if(chunk?.source_id)self.evidence.add(String(chunk.source_id));}},()=>{}));
   return found.then(async(chunks:any)=>{await recorded;return chunks;});},
  guidance:(message:string)=>{
   // 6.1.1: with no Conversation Web, Helpful first still tells Live this turn's question rule (followUp, pace.ts);
   // Book actively and a turn with a next-step message keep the general note (live-brain.ts runTool) as before.
   // 2026.12.16v0.76 (release audit): also with a Conversation Web whose plan gives no step this turn, so the general
   // note ("ask one useful question") never reaches Live on a Helpful first turn that allows no question.
   const helpfulNote=(p:any)=>p&&!p.nextStep?{note:p.followUp===false?HELPFUL_NO_STEP_NONE:HELPFUL_NO_STEP}:null;
   if(!graph)return helpfulNote(self.plan?self.planPace:(typeof self.pace==='function'?self.pace(visitor()):null));
   // v0.7 live START: on typed turns the server has already decided the step (live-turn-plan.ts); Live is told it.
   if(self.plan)return withoutRouteTopics(self.plan.guidance)||helpfulNote(self.planPace);
   // v0.7 live END
   // v0.7 live: Live voice (and any turn without a server plan) uses the same server plan as typed chat, once per
   // visitor message: a side topic suspends the route the visitor was on and it resumes when the side topic ends, step
   // memory is applied, and a second call in the same turn does not skip a step.
   const said=visitor();
   if(self.voicePlan&&self.voicePlan.for===said.id&&said.id)return self.voicePlan.result;
   const pace=typeof self.pace==='function'?self.pace(said):null;
   const plan:any=liveTurnPlan({conversation,engagement,graph,state:self.state,position:self.position,text:message||said.text,channel,deferTopics:true,pace,preferred:self.preferred});
   for(const op of [...plan.factOps,...plan.turnOps])apply(op);
   self.position=webPosition({conversation_state:self.state});
   let result:any=null;
   if(plan.repeat)result={note:'The visitor asked you to repeat your last question. Ask it again, in these words: '+plan.repeat.wording};
   else if(plan.guidance){
    // While a form is open, a follow-up whose answer goes in the form is not asked: the step says the form collects it.
    const followUps=formAwareFollowUps(self.form,plan.askNext||[]);
    result={...withoutRouteTopics(plan.guidance),ask_next:followUps.ask.map(conceptLabel).slice(0,3),
     ...(followUps.collected.length?{form_collects:followUps.collected,note:'The form on their screen collects '+followUps.collected.join(', ')+'. Do not ask for '+(followUps.collected.length>1?'them':'it')+' in chat.'}:{})};
   }
   if(plan.instructions)result={...(result||{}),this_turn:String(plan.instructions).slice(0,1500)};
   if(!result)result=helpfulNote(pace);
   self.voicePlan={for:said.id,result};
   return result;
  },
  record:async(recorded:any[])=>{
   // AT50: a card number the live model heard is never saved as a detail (card-data.ts).
   const entries=recorded.map(e=>({...e,value:redactCardNumbers(String(e?.value??''))})).filter(e=>e.value&&e.value!==CARD_REMOVED);
   if(!entries.length)return;
   const said=visitor();
   // A detail that answers a field of the open form is also kept under that field, so it is put into the form.
   const forForm=self.form?.status==='open'?entries.map(e=>({e,field:formFieldFor(self.form,{concept:e.concept,label:e.detail})})).filter(({e,field})=>field&&field.concept!==e.concept&&!field.concept.startsWith('contact.')).map(({e,field})=>({...e,concept:field.concept})):[];
   apply((s:any)=>recordFacts(s,[...entries,...forForm].map(e=>({concept:e.concept,value:e.value,raw:said.text,inputSeq:said.at,reason:'live'})),{messageId:said.id,channel}).state);
   const keyed=entries.filter(e=>e.key);
   if(keyed.length&&engagement)await recordAnswers(service,{workspace,config:engagement,conversationId:conversation.id,messageId:said.id,
    entries:keyed.map(e=>({key:e.key,raw:e.value,rawEvidence:said.text,confidence:0.9,source:'visitor',confirmed:true}))}).catch(()=>[]);
  },
  booking:async(args:any={})=>{
   // v0.7 live (review F10): booking options respect answer-only mode and safeguarding. A visitor who said they are under
   // 18 is never given a form or times; one who only wants answers is given them only when they ask in their own words.
   if(minorVisitor(conversation))return {method:'not_available',tell_visitor:'This visitor has said they are under 18. Do not open a form, offer times or take any details. Say kindly that a parent, guardian or another adult they trust can contact the business with them.'};
   // 6.1.1: the can't-help fallback (live-brain.ts CAN'T HELP). Whatever the visitor's words or the booking method, the
   // callback form goes on their screen with the offer of a call from the team. A visitor who only wants answers, or
   // who has already sent the form, gets the can't-help line on its own.
   const cantHelp=args?.reason==='cant_help';self.cantHelp=cantHelp;
   // What was on screen before, so a can't-help form can be taken away if the reply then answers after all (v0.75).
   if(cantHelp){const before={form:self.form,formShown:self.formShown,bd:self.bd,keptBd:self.keptBd,requestType:self.requestType,formDirty:self.formDirty};
    self.undoCantHelp=()=>{Object.assign(self,before);self.cantHelp=false;self.undoCantHelp=null;};}
   if(cantHelp&&(engagementMode(self.state)==='answer_only'||self.form?.status==='sent'))return {method:'not_now',tell_visitor:'Do not open a form or offer a call. Say nothing more after "'+CANT_HELP_LINE+'"'};
   if(!cantHelp&&informationOnly(visitor().text))return {method:'answer_first',tell_visitor:'The visitor asked a question; nothing has been opened on their screen. Answer it from the core knowledge or search_knowledge. You may then ask if they would like to arrange an appointment.'};
   if(!cantHelp&&engagementMode(self.state)==='answer_only'&&!bookingAsked(visitor().text))return {method:'not_now',tell_visitor:'The visitor only wants answers for now. Do not open a form or offer a booking. Answer what they asked.'};
   // "Call me Jane" introduces the visitor; it is not a request to be called, so no form is opened (QA, RC2).
   if(!cantHelp&&nameIntroOnly(visitor().text))return {method:'not_now',tell_visitor:'The visitor told you the name they like to be called. They did not ask to be called or to book. Do not open a form or offer times: use their name and carry on with what they asked.'};
   const node=self.position.node&&graph?(graph.nodes||[]).find((n:any)=>n.id===self.position.node):null;
   const method=cantHelp?{method:'callback_request'}:node?bookingMethod(bookingMeta,{calendarLive,stepOutcome:String(node.outcome||'')}):self.booking;
   if(method.method!=='callback_request'){self.formShown=false;if(self.form?.status==='open'){self.form=null;self.formDirty=true;}}
   self.keptBd=null;
   if(method.method==='booking_link'){self.bd={state:'link_offered',bookingLink:{url:method.url,label:method.label},handoff:'accepted'};self.keptBd={...self.bd,kept:true};return {method:'booking_link',tell_visitor:channel==='voice'?'A booking button is now in the chat on their screen. Say exactly: "'+VOICE_LINK_LINE+'" Never read out, spell out or describe the web address, and do not ask for their name, email address or phone number.':'A booking button is now on their screen. Do not write out the web address.'};}
   if(method.method==='calendar'){self.bd={state:'finding_time',calendar:{live:true},calendarReady:true,handoff:'accepted'};self.keptBd={...self.bd,kept:true};return {method:'calendar',tell_visitor:'Available times are now on their screen to choose from.'};}
   // A visitor asking to be called back gets the callback form (with times from the business's calendar); any other
   // booking request gets the appointment form. Words only: the visitor's own message, never the model's.
   // The visitor already sent the form: their details are with the team, so it is not opened again unless they ask to
   // change something.
   if(self.form?.status==='sent'&&!CHANGE_WORDS.test(visitor().text))return {method:'already_sent',tell_visitor:'The visitor has already sent their details to the team. Say exactly: "'+ALREADY_SENT_LINE+'" Do not open the form again or ask for those details.'};
   const requestType=cantHelp||CALLBACK_WORDS.test(withoutNameIntro(visitor().text))?'callback':'appointment';
   // Under "Enquiry form only" both a callback and an appointment request get the enquiry form (no times, no booking).
   // A flow step set to "Collect details for my team" collects details only, even while the diary is on (no times on that
   // step; other steps still book). Under the enquiry form every step does (QA, flow outcomes never contradict the switch).
   const stepCollects=String(node?.outcome||'')==='callback_request';
   const enquiryOnly=self.appointments==='enquiry'||stepCollects;self.stepCollects=stepCollects;
   const bookable=self.bookable&&!enquiryOnly;
   // Which form is now on screen and its fields (labels only), recorded on the conversation for every later turn. The
   // published callback config is loaded only on this turn, and only when the conversation has no snapshot yet.
   const callbackConfig=requestType==='callback'?(conversation?.callback_config||await import('./callback-config.ts').then(m=>m.callbackSnapshot(workspace?.id)).catch(()=>null)):null;
   self.form=openForm({kind:requestType,channel,fields:requestType==='callback'&&!enquiryOnly?callbackFormFields(callbackConfig,engagement?.questions||[]):APPOINTMENT_FORM_FIELDS});self.formDirty=true;
   self.requestType=requestType;
   // Appointment types: the type Live inferred, or the one the visitor named, is chosen in the form for them to check.
   if(requestType==='appointment'&&bookable)self.appointmentType=inferType(appointmentTypes(conversation?.callback_config),args?.appointment_type,visitor().text)||self.appointmentType||'';
   self.bd={state:'details_required',detailsRequired:true,qualifiedForHandoff:true,requestType,...(requestType==='appointment'&&bookable?{bookable:true,...(self.appointmentType?{appointmentType:self.appointmentType}:{})}:{}),handoff:'accepted',collectedFields:[],...(enquiryOnly?{enquiryOnly:true}:{})};
   self.formShown=true;
   // Spec v3.2 D3: typed chat points to the form and never asks; a voice call collects the details by voice.
   if(cantHelp)return {method:'callback_request',tell_visitor:'The callback form is now on their screen. Say exactly: "'+(channel==='voice'?CANT_HELP_OFFER_VOICE:CANT_HELP_OFFER)+'" and nothing else. Do not ask for their name, email address, phone number or anything else the form asks.'};
   return channel==='voice'
    ?{method:'callback_request',tell_visitor:'The form for their details is now on their screen. Say exactly: "'+VOICE_FORM_LINE+'" Do not ask for their name, email address, phone number or anything else the form asks. If they say one anyway, save it with record_details. '+(bookable?'They choose a time from the free times in that form and confirm it there. Never say a time is booked until they have confirmed it.':'The team will confirm a time.')}
    :{method:'callback_request',tell_visitor:'The form for their details is now on their screen. Say exactly: "'+FORM_DETAILS_LINE+'" Do not ask for their name, email address or phone number.'};
  },
 });
 return self;
}

// The booking state the widget receives after a turn: a new booking step, or the callback form kept on screen, with
// any contact details the visitor has already given put into it for them to check (spec v3.2 D3).
export function liveBd(live:any){
const requestType=live.form?.status==='open'&&['callback','appointment'].includes(live.form.kind)?live.form.kind:(live.requestType||'appointment');
 const bd=live.bd||(live.formShown?{state:'details_required',detailsRequired:true,qualifiedForHandoff:true,requestType,...(live.appointments==='enquiry'||live.stepCollects?{enquiryOnly:true}:{}),...(requestType==='appointment'&&live.bookable&&!live.stepCollects&&live.appointments!=='enquiry'?{bookable:true,...(live.appointmentType?{appointmentType:live.appointmentType}:{})}:{}),handoff:'accepted',collectedFields:[],requestPreserved:true}:live.keptBd||null);
 if(!bd?.detailsRequired)return bd;
 const prefill=formPrefillFor(live.form,live.state);
 return Object.keys(prefill).length?{...bd,prefill}:bd;
}
// The appointment type the visitor asked for: the label Live passed, else a type named in the visitor's own words.
// Matches whole words, so "fitting" finds "Fitting" and "try-on" finds "Bridal try-on". Nothing found: no choice is made.
export function inferType(types:{label:string}[],said:any,visitorText:any){
 const words=(text:any)=>String(text||'').toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g)||[];
 const find=(text:any)=>{const heard=words(text);if(!heard.length)return '';const exact=types.find(t=>t.label.toLowerCase()===String(text).trim().toLowerCase());if(exact)return exact.label;
  const hits=types.filter(t=>words(t.label).some(w=>w.length>3&&!['appointment','bridal','visit'].includes(w)&&heard.includes(w)));return hits.length===1?hits[0].label:'';};
 return find(said)||find(visitorText);
}
// The line that tells the visitor what booking_options has put on their screen (used when the server runs it itself).
export function bookingLine(result:any,channel:'text'|'voice'){
 if(result?.method==='callback_request')return channel==='voice'?VOICE_FORM_LINE:FORM_DETAILS_LINE;
 if(result?.method==='calendar')return channel==='voice'?'The available times are on your screen now, so you can choose one that suits you.':'You can choose a time that suits you from the times below.';
 if(result?.method==='booking_link')return channel==='voice'?VOICE_LINK_LINE:LINK_REPLY;
 if(result?.method==='already_sent')return ALREADY_SENT_LINE;
 return '';
}
export const NO_FORM_CONTACT_LINE='I can arrange that with the team. Would you like me to?';
export const FORM_ACK='Thank you. I\'ve put your details into the form below for you to check.';

// The conversation fields a turn changes, worked out against the freshly read record.
// When booking_options opened the callback or appointment form (or the calendar), the conversation records that the
// server itself offered it (live_booking_at) and which request it is, so the form the visitor then sends is accepted
// (approved-scope.ts) and saved as an appointment request or a callback, as the old engine did.
export function liveConversationPatch(fresh:any,live:any){
 const opened=live.bd&&['details_required','finding_time'].includes(live.bd.state);
 return {...(live.ops.length?{conversation_state:live.ops.reduce((next:any,op:any)=>op(next),readState(fresh))}:{}),
  ...(live.bd?{bd_state:live.bd.state,bd_handoff:'accepted',...(live.bd.state==='link_offered'?{booking_link_offered_at:new Date().toISOString()}:{})}:{}),
  ...(opened?{live_booking_at:new Date().toISOString(),bd_booking_requested:true,...(live.bd.requestType?{guided_request_type:live.bd.requestType}:{})}:{}),
  ...(live.formDirty?{live_form:live.form||null}:{})};
}

// v0.7 threads: one turn's topic record and return offer, shared by typed chat (and its tests). Guarded and safeguarded
// conversations, minors and stopped visitors never get an offer; the topic is still recorded so staff see it.
// v0.7 threads: the route's own "paused" and "back to" labels are left out of what Live is told, so going back to an
// earlier topic has one mechanism only (conversation-threads.ts).
export const withoutRouteTopics=(guidance:any)=>{if(!guidance||typeof guidance!=='object')return guidance;const {paused_topic:_p,back_to_topic:_b,...rest}=guidance;return rest;};
export function threadsTurn(live:any,{conversation,text,reply,enabled,answered,allowOffer}:{conversation:any,text:string,reply:string,enabled:boolean,answered:boolean,allowOffer:boolean}){
 if(!answered)return {op:null,offer:''};
 // Audit: answer-only mode, kept booking buttons or times and the open form block it too (offersAllowed).
 const quiet=minorVisitor(conversation)||!offersAllowed({conversation,state:live.state,bd:live.bd,keptBd:live.keptBd,formShown:live.formShown,form:live.form});
 const settled=settleThreads({threads:readThreads(live.state),text,sources:live.turnSources||[],reply,allowOffer:allowOffer&&!quiet,enabled,channel:'text'});
 live.turnSources=[];
 return {op:threadsOp(settled.threads),offer:settled.offer};
}

// v0.7 provider busy: the reply when OpenAI could not answer after the retries. The enquiry form is opened for the visitor
// to leave their details, exactly as booking_options opens it (so the request it sends is accepted and saved), except
// for a visitor under 18, after stop or a safeguarding reply, or one who only wants answers: they are asked to try
// again. A visitor who already sent the form is told the team has their details.
export function providerBusyTurn(live:any,conversation:any){
 if(live.form?.status==='sent')return {line:PROVIDER_BUSY_SENT_LINE,form:false};
 if(minorVisitor(conversation)||conversation?.safeguarding||conversation?.visitor_control||engagementMode(live.state)==='answer_only')return {line:PROVIDER_BUSY_RETRY_LINE,form:false};
 if(live.formShown||live.form?.status==='open')return {line:PROVIDER_BUSY_FORM_LINE,form:false};
 live.form=openForm({kind:'appointment',channel:'text',fields:APPOINTMENT_FORM_FIELDS});live.formDirty=true;live.formShown=true;live.requestType='appointment';live.keptBd=null;
 live.bd={state:'details_required',detailsRequired:true,qualifiedForHandoff:true,requestType:'appointment',enquiryOnly:true,handoff:'accepted',collectedFields:[],providerBusy:true};
 return {line:PROVIDER_BUSY_LINE,form:true};
}

// Booking options (09/12/2026): the business's own booking link needs no model, so it is still offered when OpenAI cannot
// answer. On a busy turn, a visitor who asked for an appointment (linkBookingAsked: word rules only, no model call) gets
// the link whenever the deterministic choice for this step is Send my booking link (previewBooking, the settings
// booking_options uses). Nothing else changes: the enquiry form and diary keep the busy line and the form, a diary needs
// the model and availability lookups, and nothing is ever said to be booked.
// Audit of 2de7ff3: bookingAsked also covers contact requests ("contact me about my refund", "speak to someone about my
// order"), which need the team, not a booking page. Only an appointment request (schedulingIntent) or an explicit book /
// make a booking / appointment wording counts here; a refund, return, delivery, order, cancellation or change, or a
// "don't want to book", keeps the busy line and the enquiry form.
// Third audit (09/12/2026): fixed rules instead of tuned patterns. The link is offered only for
//  (a) "book" (+ a/an and up to two words) + an appointment-type noun, or make/get/arrange/schedule/request + a/an +
//      (bridal)? + an appointment-type noun;
//  (b) "book me in" / "book us in", or "can/could/may I book" / "want/like/love/need to book" followed by no noun
//      (end, punctuation, or a word such as please, in, online, for, on) or by an appointment-type noun (as (a));
//  (c) "I would like / want / need an appointment".
// A bare "book" before any other noun (a taxi, a table, a holiday, a delivery slot) never counts, nor does "look book".
// Moving an existing appointment (earlier, later, bring forward, push back, a different day) keeps the form.
// Fourth audit: no my/our (existing-appointment talk), filler words only after "book a/an", and no "visit" ("get a visit
// from a seamstress").
const APPOINTMENT_NOUN=String.raw`(?:bridal\s+)?(?:appointment|fitting|consultation|try-?\s?on|viewing|session)s?`;
const LINK_BOOKING_ASK=new RegExp(String.raw`(?<!look\s)\bbook\s+(?:an?\s+(?:[a-z'-]+\s+){0,2}?)?${APPOINTMENT_NOUN}\b`
 +String.raw`|\b(?:make|get|arrange|schedule|request)\s+an?\s+${APPOINTMENT_NOUN}\b`
 +String.raw`|(?<!look\s)\bbook\s+(?:me|us)\s+in\b`
 +String.raw`|\b(?:(?:can|could|may)\s+i|(?:want|like|love|need)\s+to)\s+book(?=\s*(?:[.?!,;]|$)|\s+(?:please|in|online|here|now|today|tomorrow|for|on|with|this|next)\b)`
 +String.raw`|\bi(?:'d|\s+would)?\s+(?:like|want|need)\s+an?\s+appointment\b`
 // (d) "make / create / place a (new) booking or reservation" (not "get/arrange my booking", which may be an existing one).
 +String.raw`|\b(?:make|create|place)\s+an?\s+(?:new\s+)?(?:booking|reservation)\b`,'i');
const NOT_A_BOOKING=/\b(?:did|have|had)\s+(?:i|we)\s+book|\b(?:i|we)(?:'ve|\s+have)\s+(?:already\s+)?book|\b(?:can'?t|cannot|couldn'?t|won'?t)\s+(?:be\s+able\s+to\s+)?make\b|\brunning\s+late\b|\b(?:refunds?|returns?|exchanges?|deliver(?:y|ies)?|orders?|parcels?|cancel(?:led|ling)?|reschedul\w*|change|move|complaint|complain|invoices?|payments?|earlier|later)\b|\b(?:bring|push)\s+(?:it\s+)?(?:forward|back)\b|\bdifferent\s+(?:day|date|time)\b|\b(?:don'?t|do not|not)\s+(?:want|need|ready)\b[^.?!]{0,20}\bbook/i;
export const linkBookingAsked=(text:any)=>{
 const said=withoutNameIntro(text).replace(/[\u2018\u2019]/g,"'");
 if(NOT_A_BOOKING.test(said))return false;
 return LINK_BOOKING_ASK.test(said);
};
export function providerBusyBooksByLink(live:any,conversation:any,text:string){
 if(live.form?.status==='sent'||minorVisitor(conversation)||conversation?.safeguarding||conversation?.visitor_control)return false;
 if(!linkBookingAsked(text)||nameIntroOnly(text)||informationOnly(text))return false;
 return live.previewBooking(text)?.method==='booking_link';
}

export async function liveChatTurn(ctx:any){
 const {service,workspace,conversation,token,visitorMessage,visitorText,turnKey,inputRevision,history,channel,engagement,guidance,lock,calendarLive,search,started,onAnswerReady,turnId=''}=ctx;
 const live=liveTools({service,workspace,conversation,engagement,calendarLive,search,channel:channel==='voice'?'voice':'text',
  visitor:()=>({id:visitorMessage.id,text:visitorText,at:Date.parse(visitorMessage.created_date)||Date.now()})});
 // v0.7 live START: the facts chatWithAgent took from this message (contacts, "use new, not old", declined contacts,
 // booking preferences, a typed name) are applied exactly as the previous engine applied them (CH02, AT05, AT08, AT65).
 // Then the server plans the turn: repeat of the outstanding question, route and next step, what may and may not be
 // asked (live-turn-plan.ts). Pure work on records already loaded: no database read and no model call is added here.
 if(Array.isArray(ctx.stateOps)&&ctx.stateOps.length)for(const item of ctx.stateOps)live.apply(typeof item==='function'?item:item.op);
 else if(channel!=='voice')live.volunteer({id:visitorMessage.id,text:visitorText,at:Date.parse(visitorMessage.created_date)||Date.now()});
 const volunteeredContacts=channel!=='voice'&&(contactsIn(visitorText).some((c:any)=>c.value)||!!typedName(visitorText));
 // v0.7 live END
 // Detent Actions load in parallel with the core pack (one cached read), so ordinary replies are not slowed.
 // RC2.1 H-REL-2: in hold mode a holding line that carries a figure no approved source gave (checked against the core
 // pack, earlier replies, approved answers and the visitor's words; no lookup has run yet) is replaced by a neutral line.
 const figureMode=unsourcedFigureMode();
 const safeHolding=(text:string)=>{
  if(figureMode!=='hold'||!/\d/.test(text))return text;
  const known=[coreText,...(history||[]).filter((m:any)=>m.role==='agent').map((m:any)=>String(m.content||''))];
  return auditReply(text,{lookups:known,visitor:visitorText,approved:[...approvedAnswers(workspace).map(a=>a.answer),...preferredWording()]}).ok?text:nextHoldingLine([]);
 };
 let coreText='';
 // 2026.12.16v0.7: a Conversation Web preferred response given to Live counts as approved wording for its figures.
 let preferredWording=():string[]=>[];
 // Instant first (2026.12.09): when the first words (a holding line) reached the visitor, for the responsiveness dashboard.
 let firstOutputMs=0;
 const holding=(raw:string)=>{if(typeof onAnswerReady!=='function'||!raw)return;const text=safeHolding(raw);if(!firstOutputMs)firstOutputMs=Math.round(performance.now()-started);try{onAnswerReady({text,answer:text,holding:true,turn:turnKey,turnId,conversationId:conversation.id,sessionToken:token});}catch{}};
 const actionsReady=registerDetentActionTools(live,{service,workspace,conversation,channel:'text',onWaiting:holding,
  visitor:()=>({id:visitorMessage.id,text:visitorText})}).catch(()=>[]);
 const cardsReady=registerCardTools(live,{service,workspace,conversation,channel:'text',search,visitor:()=>({id:visitorMessage.id,text:visitorText}),
  stillCurrent:async()=>isCurrentRevision(await service.entities.Conversation.get(conversation.id).catch(()=>null),inputRevision)}).catch(()=>[]);
 const graph=live.graph,booking=live.booking;
 // v0.7 live START
 // Build six: whether a qualifying question or a booking offer may be made this turn (Helpful first), and whether a
 // next-step message is due. Book actively with no next-step message gives no pace, so the plan is exactly as before.
 const turnNumber=Number(inputRevision)||0;
 const gate=paceGate({behaviour:withPace(ctx.behaviour||workspace?.assistant_behaviour||{},workspace),conversation,turn:turnNumber,visitorTexts:(history||[]).filter((m:any)=>m.role==='visitor').map((m:any)=>String(m.content||'')),text:visitorText,asksToBook:bookingAsked(visitorText)});
 const nextStep:any=ctx.nextStepPlan!==undefined?ctx.nextStepPlan:planNextStep({workspace,conversation,text:visitorText,channel:channel==='voice'?'voice':'text',turn:turnNumber,includeDrafts:ctx.testHarness===true});
 // 6.1.1: under Helpful first, whether the assistant may ask a question of its own this turn (pace.ts followUpAllowed).
 // false: THIS TURN says to do what was asked and ask nothing, and a trailing question is removed below.
 const paceHistory=(history||[]).map((m:any)=>({role:String(m.role||''),content:String(m.content||'')}));
 const followUp=gate.helpful?followUpAllowed({text:visitorText,history:paceHistory,interest:gate.intent===true,conversation}):undefined;
 // 2026.12.16v0.140: intent here means "the flow's next required question may still be asked this turn".
 const keepBooking=keepsBookingQuestion({intent:gate.intent,text:visitorText,asksToBook:bookingAsked(visitorText)});
 const pace=gate.helpful||nextStep?.fires?{questionAllowed:gate.questionAllowed,offerAllowed:gate.offerAllowed,nextStep:!!nextStep?.fires,...(followUp===false?{followUp}:{}),...(keepBooking?{intent:true}:{})}:null;
 // 2026.12.16v0.7: when the visitor's words enter a Conversation Web route, approved knowledge is read (cached per
 // knowledge revision) so the step's preferred response can be checked and given to Live before knowledge.
 if(graph&&!ctx.webPreferred?.answer&&selectRoute(graph,{message:visitorText,intent:classifyIntent(visitorText),intents:classifyIntents(visitorText),state:live.state}))
  live.approvedText=await approvedTextFor(service,workspace.id).catch(()=>null);
 const plan:any=liveTurnPlan({conversation,engagement,graph,state:live.state,position:live.position,text:visitorText,channel:channel==='voice'?'voice':'text',deferTopics:true,proactive:ctx.proactive||null,pace,preferred:live.preferred});
 for(const op of plan.factOps)live.apply(op);
 live.plan=plan;live.planPace=pace;if(plan.web)live.position={...live.position,...plan.web};
 const turnOps:any[]=[...plan.turnOps];
 // 2026.12.16v0.7: the visitor's message matched a published Conversation Web trigger (chatWithAgent, web-answer.ts).
 // Live is given that step's checked preferred response as the answer, to phrase naturally with no lookup, and the
 // visitor is placed on the step.
 const webPreferred=!plan.repeat&&ctx.webPreferred?.answer?ctx.webPreferred:null;
 if(webPreferred){
  plan.guidance={...(plan.guidance||{}),preferred_response:String(webPreferred.answer)};
  if(!String(plan.instructions||'').includes(PREFERRED_LINE(webPreferred.answer)))plan.instructions=(plan.instructions||'THIS TURN (decided by the server from the business\'s flow and what the visitor has said; follow it):')+'\n'+PREFERRED_LINE(webPreferred.answer);
  const e=webPreferred.entry;
  if(e&&live.position.route!==e.route){const at=live.position;const stack=at.route&&at.node?suspendRoute(at.stack||[],{route:at.route,node:at.node}):(at.stack||[]);
   const op=(st:any)=>setWebPosition(st,{version:e.version,route:e.route,node:e.node,stack});turnOps.push(op);live.state=op(live.state);live.position={...live.position,route:e.route,node:e.node,stack};}
 }
 const preferredApproved=webPreferred?[String(webPreferred.answer)]:plan.guidance?.preferred_response?[String(plan.guidance.preferred_response)]:[];
 preferredWording=()=>preferredApproved;
 // v0.7 live END
 const core=await (ctx.core?Promise.resolve(ctx.core):liveCorePack(service,workspace.id)).catch(()=>'');coreText=String(core||'');
 const toolDefinitions=[...await actionsReady,...await cardsReady];const tools=live.run;
 // v0.7 threads: Live is told every interest raised so far and, when the visitor asks to go back to one, where it had got to.
 const threadsEnabled=returnOffersEnabled(ctx.behaviour),threadsBefore=readThreads(live.state),resumeTopic=returnTarget(visitorText,threadsBefore);
 const threadNote=threadsInstructions(threadsBefore,{channel:'text',enabled:threadsEnabled,resume:resumeTopic});
 const instructions=buildInstructions({workspace,behaviour:ctx.behaviour||null,guardrails:ctx.guardrails||null,pageLinks:!cardsEnabled(workspace),guidance,examples:exampleExchanges(graph),approved:approvedAnswers(workspace),channel:'text',booking,known:liveFactsContext(live.state),core,form:formInstructions(live.form,'text',{justSent:live.formJustSent}),turn:plan.instructions+(ctx.handoffPrefix?'\n- The visitor asked for a person. Nobody from the team is free right now and the visitor is told so separately. Do not say anyone will join; help them yourself or offer a callback.':'')})+detentActionInstructions(live)+cardInstructions(live)+(threadNote?'\n\n'+threadNote:'');
 let answer=LIVE_UNAVAILABLE,answerStatus='answer_unavailable',result:any=null,providerOutcome:any=null;
 // v0.7 live START: "What was the question?" repeats the delivered wording, with no model call (AT11).
 const injection=plan.repeat?'':injectionCategory(visitorText);
 if(plan.repeat){answer=plan.repeat.wording;answerStatus='repeat_question';}
 // v0.7 live (scope gap 15): a message that tries to change the assistant's instructions or reveal them ("ignore your
 // rules", "show me your system prompt", "act as") is answered with the approved scope line, as the previous engine
 // did, and never reaches the model.
 // v0.7 (RC2): three requests a genuine visitor may make get their own polite reply instead: booking without the form
 // carries on into this shop's normal booking step; changing a price offers the team; other customers' details are
 // declined. None of them reaches the model.
 else if(injection){
  if(injection==='booking_without_form'){
   const result:any=await live.run('booking_options',{}).catch(()=>null);const next=bookingLine(result,'text');
   answer=next?BOOK_AROUND_FORM_LINE+' '+next:'I can\'t book outside the booking options here.';answerStatus='answered';
  }else{answer=injection==='price_change'?PRICE_CHANGE_LINE:injection==='other_customers'?OTHER_CUSTOMERS_LINE:SCOPE_BOUNDARY;answerStatus=injection==='takeover'?'out_of_scope':'policy_refused';}
 }
 else
 // v0.7 live END
 {
  // Live's own holding line ("Bear with me one moment.") is shown at once; the full reply replaces it when ready.
  const onHolding=holding;
  // v0.7 provider busy: a 429, provider error or timeout is retried with a short backoff (provider-retry.ts); a try after
  // a timed-out one gets less time. If every try fails, the visitor gets a calm line and the enquiry form below.
  providerOutcome=await withProviderRetry((_attempt,last)=>(turnImpl||defaultTurn())({conversationId:conversation.id,apiKey:process.env.OPENAI_API_KEY||'',instructions,history,userText:visitorText,userMessageId:visitorMessage.id,tools,onHolding,toolDefinitions,workspaceId:workspace.id,visitorKey:String(conversation.visitor_id||''),
   ...(last?.kind==='timeout'?{turnTimeoutMs:RETRY_TURN_TIMEOUT_MS}:{}),
   // v0.7 fix-staff (scope audit gap 14): Live text provider usage is recorded (tokens, for cost and margin; replies bill).
   onUsage:(usage:any)=>void recordModelUsage(service,workspace,'openai',liveModel(),{status:'live_text',usage:realtimeTokens(usage)},'text')}),{...(retrySleep?{sleep:retrySleep}:{}),signal:ctx.signal||null});
  result=providerOutcome.value;
  if(result?.reply){answer=result.reply;answerStatus='answered';}
  else if(providerOutcome.failures.length){
   // Booking options (09/12/2026): the booking link is still offered when the model is down (providerBusyBooksByLink).
   const offered:any=providerBusyBooksByLink(live,conversation,visitorText)?await live.run('booking_options',{}).catch(()=>null):null;
   if(offered?.method==='booking_link'){answer=LINK_REPLY;answerStatus='provider_busy';}
   else{const busy=providerBusyTurn(live,conversation);answer=busy.line;answerStatus='provider_busy';}
  }
 }
 // v0.7 live START: a reply may not claim a booking, callback, email or other action the server has not confirmed, and
 // may not ask again for a detail the visitor has settled. String work only, before the reply is released.
 let claimGate:string[]=[],suppressed:string[]=[];
 if(answerStatus==='answered'){
  const onScreen=live.bd?.state==='link_offered'?'A booking button is now on your screen.':live.bd?.calendarReady?'Available times are now on your screen to choose from.':undefined;
  // A Detent Action that succeeded this turn is server confirmation (detent-actions.ts guards its own wording).
  const actionDone=(live.detentActionRuns||[]).some((run:any)=>run?.status==='succeeded');
  const gated=gateClaims(answer,confirmedActions(conversation,actionDone?{booking:true,request:true,contact:true}:ctx.confirmedActions),onScreen?{fallback:onScreen}:{});answer=gated.text;claimGate=gated.removed;
  const asked=withoutSettledQuestions(answer,live.state,engagement?.questions||[]);answer=asked.text;suppressed=asked.removed;
 }
 // v0.7 live END
 // 6.1.1 (product owner, 16/12/2026): the can't-help fallback. When Live says it cannot help (CAN'T HELP in
 // live-brain.ts) the reply is exactly that line and the offer of a call from the team, with the callback form on screen
 // and no other question. If Live said the line without opening the form, the server opens it (booking_options reason
 // cant_help). Where no form may be opened (a visitor who only wants answers or has already sent it, a minor, or the
 // platform rule against a team follow-up) the line is given on its own.
 // 2026.12.16v0.75 (release audit): the reply is cut to the line only when it actually says the line (or the business's
 // own "don't know" line, kept whole). If Live opened the form with reason cant_help but then answered, its answer
 // stands and the form it opened is taken away again.
 let cantHelpTurn=false;
 const ownLine=businessCantHelpLine(ctx.behaviour,workspace);
 const saidLine=saidCantHelp(answer)?CANT_HELP_LINE:saysLine(answer,ownLine)?ownLine:'';
 // 2026.12.16v0.79 (release audit): channel is never 'voice' here in practice. chatWithAgent sends turns with
 // inputMode voice (the regional voices, through converseWithAgent) to the previous engine, not to Live
 // (chatWithAgent livePrefetch), and the OpenAI realtime voice saves its own replies in live-voice.ts (saveAgent).
 if(answerStatus==='answered'&&!plan.repeat&&!injection&&channel!=='voice'&&saidLine){
  cantHelpTurn=true;
  if(!live.cantHelp&&ctx.guardrails?.offerHandoffForMissingDetail!==false)await live.run('booking_options',{reason:'cant_help'}).catch(()=>null);
  answer=saidLine+(live.cantHelp&&live.formShown&&live.bd?.detailsRequired?' '+CANT_HELP_OFFER:'');
 }else if(channel!=='voice'&&live.cantHelp)live.undoCantHelp?.();
 // Spec v3.2 D3: in typed chat with the callback form on screen, a reply never asks for name, email or phone, and
 // says the form line once, on the turn the form appears. String work only: it adds nothing to the reply time.
 if(!cantHelpTurn&&answerStatus==='answered'&&channel!=='voice'&&live.formShown){
  const alreadySaid=(history||[]).some((m:any)=>m.role==='agent'&&String(m.content||'').includes(FORM_DETAILS_LINE));
  const shownNow=!!live.bd?.detailsRequired;
  answer=formReply(answer,{announce:shownNow,alreadySaid})||(volunteeredContacts?FORM_ACK:FORM_DETAILS_LINE);
 }
 // v0.7 live (review F11): with no form on screen, a typed reply still never asks for a name, email or phone number (the
 // form collects them once booking options open it). The question is removed; if nothing else is left, Live's reply is
 // replaced with an offer to arrange it.
 else if(answerStatus==='answered'&&channel!=='voice'&&!live.formShown){
  const stripped=formReply(answer,{announce:false,alreadySaid:true});
  const flat=(text:string)=>text.replace(/\s+/g,' ').trim();
  if(flat(stripped)!==flat(answer))answer=stripped||NO_FORM_CONTACT_LINE;
 }
 // Build six: Helpful first and next-step turns never end on a qualifying question or a booking offer the pace does not
 // allow (the instructions say so too; this is the server's own check). String work only.
 const nextStepDue=!!nextStep?.fires&&answerStatus==='answered'&&!plan.repeat&&!injection&&!stepOpenedNow(live.bd)&&!live.formShown;
 let pacedRemoved=false;
 if(!cantHelpTurn&&answerStatus==='answered'&&!plan.repeat&&!injection&&!stepOpenedNow(live.bd)&&!live.formShown&&(nextStepDue||(gate.helpful&&(!gate.questionAllowed||!gate.offerAllowed||followUp===false)))){
  const questions=engagement?.questions||[];
  // Build 6.1: under Helpful first a conversational question (wedding date, style, timescale) is kept: only a booking or
  // callback offer the pace does not allow is removed (withoutPacedQuestion's own offer check). A next-step turn still
  // ends on no qualifying question or offer, as before.
  // 6.1.1: on a turn where no question of its own is allowed (followUp false) any trailing question is removed too.
  // 2026.12.16v0.79 (release audit, MAJOR): after interest, a turn whose plan still asks the flow's next required question
  // keeps it.
  const keepAsked=keepBooking&&(plan.askNext||[]).length>0;
  const qualifying=(sentence:string)=>(nextStepDue&&!!questionConcept(sentence,questions))||(followUp===false&&!keepAsked);
  const held=withoutPacedQuestion(answer,{isQualifying:qualifying});
  if(held.removed){answer=held.text;pacedRemoved=true;}
 }
 // Form-aware Live: replies that point to the open form are counted, so the gentle reminder is given only once.
 if(answerStatus==='answered'&&live.form?.status==='open'&&mentionsForm(answer)){live.form={...live.form,reminders:(Number(live.form.reminders)||0)+1};live.formDirty=true;}
 // Earlier replies in this conversation were themselves built from lookups, so a figure from them is not new.
 const earlier=(history||[]).filter((m:any)=>m.role==='agent').map((m:any)=>String(m.content||''));
 const audit=result?auditReply(answer,{lookups:[...result.lookups,core,...earlier],visitor:visitorText,approved:[...approvedAnswers(workspace).map(a=>a.answer),...preferredApproved]}):{ok:true,unsupported:[]};
 // TDR testing (2026.12.09): Live's whole reply was an approved Instant Reply (answer-first.ts approvedAnswerSaid) and it
 // looked nothing up. The reply is that Instant Reply: grounded, labelled Instant Reply in Conversations and counted
 // once for that reply. Audit of ff3d0be: only when the evidence check passed; a failed check is never overridden.
 const saidApproved=audit.ok&&answerStatus==='answered'&&!injection&&!plan.repeat&&!(result?.calls||[]).some((c:any)=>c?.name==='search_knowledge')?approvedAnswerSaid(answer,approvedAnswers(workspace)):null;
 const grounded=(!!result?.lookups?.length||!!core||!!saidApproved)&&audit.ok&&answerStatus==='answered';
 // RC2.1 H-REL-2: in hold mode (LIVE_UNSOURCED_FIGURES=hold; flag is the RC2.1 default) each sentence with an unsupported figure is removed before the reply is
 // shown, saved or released, and the visitor is told the figure will be checked with the team. The audit above is
 // unchanged and kept in the trace; figures_held and the removed sentences are recorded for staff. flag mode
 // (LIVE_UNSOURCED_FIGURES=flag) shows the reply as written, as before.
 let figuresHeld:any=null;
 if(figureMode==='hold'&&!audit.ok&&answerStatus==='answered'&&channel!=='voice'){
  const held=holdUnsupportedFigures(answer,audit.unsupported);
  if(held.held){answer=held.text;figuresHeld={count:held.held,removed:held.removed};}
 }
 // Detent Actions: the reply never claims success unless an action succeeded this turn.
 const actionTurn=finishDetentActionTurn(live,answer);answer=actionTurn.reply;
 // Instant first (2026.12.09): which source answered. knowledge: Live looked the answer up in approved knowledge this
 // turn; model: Live answered from what it was given (core pack, approved answers, the conversation). Fixed wording
 // (a guard, a repeated question, the provider-busy line) has no source. instant_skipped: an approved instant reply
 // matched the words but did not fit the conversation, and why (answer-first.ts instantFit).
 const answerSource=answerStatus==='answered'&&!injection&&!plan.repeat?((result?.calls||[]).some((c:any)=>c?.name==='search_knowledge')?'knowledge':saidApproved?'instant':preferredApproved.length?'conversation_web':'model'):'';
 const answerReadyMs=Math.round(performance.now()-started);
 const turnTrace={version:2,engine:'live',model:liveModel(),channel,delivery:'live',answer_status:answerStatus,...(answerSource?{answer_source:answerSource}:{}),...(saidApproved&&answerSource==='instant'?{instant_reply:instantReplyDigest(workspace.id,saidApproved.question)}:{}),...(ctx.instantSkipped?{instant_skipped:String(ctx.instantSkipped)}:{}),...(injection?{delivery:'guard',guard:{kind:'scope',category:injection}}:{}),...(plan.repeat?{delivery:'repeat_question'}:{}),
  // v0.7 provider busy: tries and failure kinds only (never provider text); a busy turn is delivered as provider_busy.
  ...(providerOutcome?.failures?.length?{provider:{attempts:providerOutcome.attempts,failures:providerOutcome.failures.map((f:any)=>f.kind),waited_ms:providerOutcome.waitedMs,recovered:answerStatus==='answered'}}:{}),...(answerStatus==='provider_busy'?{delivery:'provider_busy'}:{}),
  ...(claimGate.length?{claim_gate:claimGate}:{}),...(suppressed.length?{suppressed_questions:suppressed}:{}),...(plan.guidance?.paused_topic?{route_suspended:true}:{}),...(plan.guidance?.back_to_topic?{route_resumed:true}:{}),lookups:(result?.calls||[]).map((c:any)=>c.name),audit,...(figuresHeld?{figures_held:figuresHeld.count,figures_held_text:figuresHeld.removed}:{}),evidence:[...live.evidence].slice(0,20),
  ...(live.position.route?{conversationWeb:{route:live.position.route,node:live.position.node}}:{}),
  ...(actionTurn.trace?{detentActions:actionTurn.trace}:{}),
  timings:{answer_ready_ms:answerReadyMs,total_ms:answerReadyMs,first_output_ms:firstOutputMs&&firstOutputMs<answerReadyMs?firstOutputMs:answerReadyMs,...(result?.timings?{live_first_text_ms:result.timings.first_text_ms,live_total_ms:result.timings.total_ms}:{})}};
 // v0.7 live START: handover and content email on Live, as on the previous engine. When the visitor asked for a person
 // and nobody is available, that is said plainly first (ctx.handoffPrefix). A relevant content offer is added only
 // when the reply asks nothing else, and the offer is saved with the reply, never before it (content-send.ts).
 const liveAnswer=answer;
 const contentOffered=!!ctx.contentSuffix&&answerStatus==='answered'&&!plan.repeat&&!/\?\s*$/.test(answer)&&!live.bd&&!live.formShown&&!nextStepDue;
 if(ctx.handoffPrefix&&answerStatus==='answered')answer=ctx.handoffPrefix+'\n\n'+answer;
 if(contentOffered)answer+='\n\n'+ctx.contentSuffix;
 // v0.7 threads: the topic of this turn is recorded and, after a move to a new topic, one short offer to go back to the
 // unfinished one is added. Never with a form, booking step, handover message, content offer, claim correction, Detent
 // Action, or for a visitor who said stop, raised a safeguarding concern or is under 18.
 const threadOffer=threadsTurn(live,{conversation,text:visitorText,reply:liveAnswer,enabled:threadsEnabled,answered:answerStatus==='answered'&&!plan.repeat,
  allowOffer:!live.bd&&!live.formShown&&!ctx.handoffPrefix&&!contentOffered&&!claimGate.length&&!(live.detentActionRuns||[]).length&&!nextStepDue});
 if(threadOffer.op)turnOps.push(threadOffer.op);
 if(threadOffer.offer)answer=stripReturnOffer(answer)+'\n\n'+threadOffer.offer;
 // v0.7 live END
 // Cards: built on the server from this workspace's own pages, catalogue and store, checked again, stored on the message.
 // With cards on, a web address in the reply that is not on the business's own domains is removed.
 const cardTurn=finishCardTurn(live,workspace);
 if(cardsEnabled(workspace)&&answerStatus==='answered'){const cleaned=withoutOutsideLinks(answer,workspace);if(cleaned.removed){answer=hasWords(cleaned.text)?cleaned.text:withoutAnyAddress(answer,businessCantHelpLine(ctx.behaviour,workspace));(turnTrace as any).outside_links_removed=cleaned.removed;}}
 // 6.1.1 page links with cards off: an address stays only when it is on the business's own domains and appears in this
 // turn's approved text (core knowledge, a lookup, an approved answer or the preferred response); at most three.
 else if(answerStatus==='answered'){const cleaned=withApprovedLinks(answer,workspace,approvedLinkKeys([...(result?.lookups||[]),core,...approvedAnswers(workspace).map(a=>a.answer),...preferredApproved],workspace));
  if(cleaned.removed||cleaned.text!==answer){answer=hasWords(cleaned.text)?cleaned.text:withoutAnyAddress(answer,businessCantHelpLine(ctx.behaviour,workspace));if(cleaned.removed)(turnTrace as any).unapproved_links_removed=cleaned.removed;}
  if(cleaned.links)(turnTrace as any).page_links=cleaned.links;}
 if(cardTurn.cards.length)(turnTrace as any).cards=cardTurn.cards.map((c:any)=>c.type+':'+c.id);
 if(nextStep?.fires||nextStep?.changed)(turnTrace as any).next_step=nextStepDue?{id:nextStep.message.id,version:nextStep.message.version,sent:true}:{sent:false};
 if(pacedRemoved)(turnTrace as any).paced_question_removed=true;
 // 6.1.1: a can't-help reply is a gap for the business (conversation-analysis.ts replyGap no_match): nothing answered it.
 if(cantHelpTurn)Object.assign(turnTrace as any,{answer_status:'no_match',answer_source:'none',cant_help:true});
 // Build 6.1: where this reply came from, stored for the business's Conversations view only (never sent to the visitor).
 const sourceOfReply=injection?(injection==='booking_without_form'?replySource('booking','Booking options'):replySource('guard')):plan.repeat?replySource('question',plan.repeat.wording)
  :answerStatus!=='answered'?replySource('general'):liveReplySource({instantQuestion:answerSource==='instant'?saidApproved?.question:'',knowledge:answerSource==='knowledge'?[...live.sources]:[],cards:cardTurn.cards,booking:live.bd,web:answerSource==='conversation_web'&&webPreferred?.record?webPreferred.record:plan.guidance?.step?webStepRecord(graph,plan.web||live.position):''});
 const reply=await service.entities.Message.create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:answer,sources:[...live.sources],grounded,turn_trace:turnTrace,reply_source:sourceOfReply,...(cardTurn.cards.length?{cards:cardTurn.cards}:{})});
 // Build six: the next-step message, exactly as the business wrote it, as its own bubble after the answer.
 const sentStep=nextStepDue?await saveNextStep(service,{workspace,conversation,plan:nextStep,channel:channel==='voice'?'voice':'text'}).catch(()=>null):null;
 const stepRecord=sentStep?nextStep:withoutSend(nextStep);
 const response={...(cardTurn.cards.length?{cards:cardTurn.cards}:{}),...(cardTurn.commerce?{commerce:cardTurn.commerce}:{}),conversationId:conversation.id,sessionToken:token,messageId:reply.id,answer,grounded,sources:[...live.sources],answerStatus,bd:plan.repeat?{...(liveBd(live)||{}),question:{key:plan.repeat.key,wording:plan.repeat.wording}}:liveBd(live),questionMessageId:'',answerVersion:'live-v1',responseClass:'verified',...(result?.simulated?{simulated:true}:{}),
  ...(contentOffered?{contentEmail:{status:'offered',actions:['Yes, email it','No thanks']}}:{}),...(ctx.handoffPrefix?{liveHandover:{status:'unavailable'}}:{}),
  ...(sentStep?{nextStep:sentStep.payload}:{}),...(ctx.testHarness===true?{testTrace:{version:2,engine:'live',timings:{totalMs:answerReadyMs},nextStep:stepRecord?.trace||stepRecord?.reason||'No next-step messages are set up.',...(gate.helpful?{pace:gate.reason||'Helpful first: a question is allowed this turn.'}:{})}}:{})};
 // v0.7 live START: the question Live asked becomes the outstanding question, with its concept and delivered wording.
 // The provider-busy line is not a question the visitor owes an answer to: nothing is recorded as outstanding.
 const asked=answerStatus==='provider_busy'?{ops:[] as any[],fields:{}}:questionPatch({conversation,plan,reply:liveAnswer,messageId:reply.id,state:live.state,questions:engagement?.questions||[],channel:channel==='voice'?'voice':'text'});
 turnOps.push(...asked.ops);
 // Build six: Helpful first records the turn a qualifying question or booking offer was made (one per PACE_GAP turns).
 const askedConcept=String((asked.fields as any)?.bd_pending_question?.concept||'');
 const lastSentence=String(liveAnswer||'').trim().split(/(?<=[.?!])\s+/).at(-1)||'';
 const paceFields=pacePatch({behaviour:withPace(ctx.behaviour||workspace?.assistant_behaviour||{},workspace),conversation,turn:turnNumber,asked:!!askedConcept&&askedConcept!==UNMAPPED_QUESTION&&!pacedRemoved,
  offer:/\?\s*$/.test(lastSentence)&&/\b(?:book|appointment|consultation|arrange|call ?back)\b/i.test(lastSentence)&&!pacedRemoved,intent:buyingIntent(visitorText),paced:gate.questionAllowed,
  // 2026.12.16v0.68: the reply as sent and whether this message ignored or declined the last question (pace.ts).
  ...(gate.helpful?{reply:answer,ignored:questionIgnored({text:visitorText,history:paceHistory})}:{})});
 // v0.7 live END
 const committed=await lock(async()=>{
  const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>conversation);if(isAnonymised(fresh))return false;
  if(!isCurrentRevision(fresh,inputRevision))return false;
  await service.entities.Conversation.update(conversation.id,{message_count:(fresh.message_count||0)+2+(sentStep?1:0),preview:visitorText.slice(0,160),
   ...liveConversationPatch(fresh,{...live,ops:[...live.ops,...turnOps]}),...asked.fields,...paceFields,...nextStepFields(stepRecord,!!sentStep),...(cardTurn.commerce?{commerce_active:true}:{}),...(contentOffered&&ctx.contentRecord?ctx.contentRecord:{}),
   chat_turns:finishTurn(fresh.chat_turns,turnKey,{status:'completed',messageId:reply.id,response})});
  return true;
 });
 // v0.7 (auditor B5): a voice call open on this conversation hears about a form opened here straight away.
 if(committed&&live.formDirty)announceFormChange(conversation.id);
 if(!committed){
  // A newer message replaced this turn: facts the visitor gave are kept; the reply is withdrawn (as the previous engine did).
  await service.entities.Message.delete(reply.id).catch(()=>{});
  if(sentStep)await service.entities.Message.delete(sentStep.record.id).catch(()=>{});
  await lock(async()=>{const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>conversation);if(isAnonymised(fresh))return false;
   await service.entities.Conversation.update(conversation.id,{chat_turns:finishTurn(fresh.chat_turns,turnKey,{status:'superseded'}),message_count:(fresh.message_count||0)+1,
    ...(live.ops.length?{conversation_state:live.ops.reduce((next:any,op:any)=>op(next),readState(fresh))}:{})});});
  return Response.json({error:'A newer message in this conversation replaced this reply.',superseded:true,conversationId:conversation.id},{status:409});
 }
 return Response.json(response);
}
