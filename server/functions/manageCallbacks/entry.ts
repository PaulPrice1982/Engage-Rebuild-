import {handoffConfig} from '../../shared/handoff.ts';
import {handoverFields,scopedHandoverFields,teamHandover} from '../../shared/team-handover.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {entity,atomic} from '../../runtime/store.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace,findWorkspaceByKey} from '../../shared/access.ts';
import {widgetAccess,digestToken,newToken,normaliseOrigin} from '../../shared/guardrails.ts';
import {callbackDraft,callbackSnapshot,platformDefault,saveCallbackDraft,publishedCallback} from '../../shared/callback-config.ts';
import {validateConfig,DEFAULT_CALLBACK,CALLBACK_STATUSES,clean,FIELD_TYPES,TYPE_KEY,appointmentConversation,appointmentTypes,withAppointmentTypes,forAppointmentType,appointmentHandling,enquiryOnly} from '../../shared/callback-schema.ts';
import {createCallback,offerSlots,publicResult,recoverCallback,reserveCallback,audit} from '../../shared/callback-service.ts';
import {calendarClient} from '../../shared/callback-calendar.ts';
import {HANDOFF_SCOPE_REQUIRED,hasApprovedHandoff} from '../../shared/approved-scope.ts';
import {recordAssignment,routedCallbackConfig} from '../../shared/team-calendars.ts';
// v0.7 booking reliability: shared/calendar-health.ts is loaded on use, so the callback path keeps its existing imports.
const calendarHealth=()=>import('../../shared/calendar-health.ts');
// How appointment requests are handled (shared/appointment-handling.ts) is loaded on use too, for the Command Centre actions.
const handlingModule=()=>import('../../shared/appointment-handling.ts');
// The live Enquiry setup settings (booking options, 09/12/2026): an older "Send my booking link" saved there is read as
// the booking choice it was, and its address is kept when the one setting is next saved. Loaded on use; none on failure.
const liveBookingMeta=(service:any,workspaceId:string)=>import('../../shared/bd.ts').then(m=>m.activeConfig(service,workspaceId)).then((c:any)=>c?.meta||null).catch(()=>null);
const calendarNeedsReconnect=(ws:any)=>ws?.calendar_health?.state==='reconnect_needed';

// A bridal or wedding business: its enquiry form asks the wedding date (optional) unless its own questions ask a date.
const WEDDING_BUSINESS=/bridal|wedding|bride/i;
const RECONNECT_REASON='Our diary cannot be checked just now, so no times can be shown. Send your details and the team will arrange a time with you.';
export default async function(req:Request){try{
 const body=await req.json(),client=createClientFromRequest(req);
 if(['start','context','availability','submit','personRequest'].includes(body.action)){
  const ws=await findWorkspaceByKey(client,body.key);if(!ws||ws.status!=='active'||!await widgetAccess(client,ws,req,body.hostOrigin,body._pilotSession))fail(403,'Assistant unavailable.');
  if(body.action==='start'){const token=newToken(),config=await callbackSnapshot(ws.id);const conversation=await entity('Conversation').create({workspace_id:ws.id,owner_email:ws.owner_email,callback_config:config,bd_version:-1,access_version:ws.access_version||'',session_digest:await digestToken(token),host_origin:normaliseOrigin(body.hostOrigin),expires_at:new Date(Date.now()+86400000).toISOString(),preview:'Callback request',message_count:0});return Response.json({conversationId:conversation.id,sessionToken:token});}
  let conversation=await entity('Conversation').get(String(body.conversationId||'')).catch(()=>null);
  if(!conversation||conversation.workspace_id!==ws.id||!body.sessionToken||conversation.session_digest!==await digestToken(String(body.sessionToken))||(conversation.access_version||'')!==(ws.access_version||'')||!(Date.parse(conversation.expires_at)>Date.now()))fail(403,'Start a new conversation to request a callback.');
  // UX-06: the widget's Talk to a person option. One decision point (server/shared/person-request.ts), loaded on use.
  if(body.action==='personRequest'){const {visitorAskedForPerson}=await import('../../shared/person-request.ts');const result=await visitorAskedForPerson(client.asServiceRole,ws,conversation,{channel:body.channel==='voice'?'voice':'text'});return Response.json({route:result.route,message:result.message,...(result.handover?{handover:result.handover}:{})});}
  if(body.action!=='context'&&!await hasApprovedHandoff(client.asServiceRole,ws,conversation))fail(403,HANDOFF_SCOPE_REQUIRED);
  const baseConfig=await atomic('callback-session:'+conversation.id,async()=>{const row=await entity('Conversation').get(conversation.id);if(row.callback_config)return row.callback_config;const snapshot=await callbackSnapshot(ws.id);await entity('Conversation').update(row.id,{callback_config:snapshot});return snapshot;});
  const bank=await handoffConfig(client.asServiceRole,ws,conversation),team=teamHandover(conversation.voice_form?.config?.team_handover||bank?.meta?.team_handover);
  // v0.7 handoff stream: team calendars route the meeting to a named person (server/shared/team-calendars.ts); unchanged when none are set.
  const teamRouted=await routedCallbackConfig(ws,conversation,{...baseConfig,time_format:conversation.voice_form?.config?.time_format||ws.time_format,team_handover:team,fields:[...baseConfig.fields,...handoverFields(team).filter(field=>!baseConfig.fields.some(existing=>existing.key===field.key))]},body.answers||{});
  // Appointment types (release candidate 2): an appointment asks for its type when there is a choice, and its length
  // comes from that type. Callbacks and businesses without types are unchanged. The older one-question-at-a-time voice
  // form (no Live engine) keeps the single length: it checks times before it could ask the type.
  // The customer's choice: under "Enquiry form only" (or while the diary is unavailable) no times are offered or booked.
  const routed=appointmentHandling(ws,teamRouted)==='diary'?teamRouted:enquiryOnly(teamRouted);
  const appointment=appointmentConversation(conversation,routed)&&!conversation.voice_form;
  const config=appointment?forAppointmentType(withAppointmentTypes(routed),body.answers?.[TYPE_KEY]):routed;
  const types=appointment?appointmentTypes(routed):[];
  if(body.action==='context')return Response.json({config:{version:config.version,schema_version:config.schema_version,name_enabled:config.name_enabled,privacy_text:config.privacy_text,timezone:config.timezone,duration:config.duration,fields:config.fields,appointment_types:types,manual:config.provider==='manual',wedding_date:WEDDING_BUSINESS.test(String(ws.sector||ws.business_sector||'')+' '+String(ws.business_name||'')),enquiry_types:appointmentTypes(teamRouted).map((t:any)=>({label:t.label}))}});
  if(body.action==='availability'){
   if(types.length>1&&!config.appointment_type)return Response.json({error:'Choose the appointment type first.',fields:{[TYPE_KEY]:'Choose the appointment type first.'}},{status:400});
   if(Date.parse(conversation.callback_last_availability||'')>Date.now()-10000)fail(429,'Please wait a few seconds before refreshing availability.');
   await entity('Conversation').update(conversation.id,{callback_last_availability:new Date().toISOString()});
   // v0.7 booking reliability (H2): while the diary needs reconnecting no times are offered and the provider is not
   // called; the visitor sends their details and the team arranges a time. A refusal seen here flags it at once.
   let result;
   if(['outlook','google-calendar'].includes(config.provider)&&calendarNeedsReconnect(ws))result={slots:[],reason:RECONNECT_REASON};
   else try{result=await offerSlots(config);result={...result,slots:(result.slots||[]).map((s:any)=>({...s,...(config.appointment_type?{appointment_type:config.appointment_type}:{})}))};}catch(error:any){
    if(error?.calendarReconnect){void calendarHealth().then(m=>m.flagCalendarReconnect(ws.id,{provider:config.provider,reason:'refresh_refused'})).catch(()=>{});result={slots:[],reason:RECONNECT_REASON};}
    else result={slots:[],reason:'Live availability could not be checked. You can request manual follow-up.'};
    console.warn(JSON.stringify({event:'callback_availability_failed',workspaceId:ws.id,conversationId:conversation.id,provider:config.provider,status:Number(error?.providerStatus)||0,reconnect:!!error?.calendarReconnect}));}
   await entity('Conversation').update(conversation.id,{callback_offers:result.slots,callback_offers_until:new Date(Date.now()+600000).toISOString()});return Response.json({...result,timezone:config.timezone,duration:config.duration,...(config.appointment_type?{appointmentType:config.appointment_type}:{})});
  }
  config.fields=scopedHandoverFields(config.fields,team,body.answers||{});
  const result=await createCallback(ws,conversation,config,body);if(result.errors)return Response.json({error:'Check the highlighted details.',fields:result.errors},{status:400});if(config.assigned_person)result.row=await recordAssignment(ws,result.row,config.assigned_person).catch(()=>result.row);
  // LEAD-01/02/05: store the route on the request and tell the visitor the confirmed next step; the expert's summary is
  // sent in the background so the confirmation is not delayed.
  const handoff=await routeHandoff(client.asServiceRole,ws,conversation,result.row);
  // A booked appointment ends on its own confirmation line; the qualification next step is for requests the team follows up.
  const booked=result.row.appointment_kind==='appointment'&&result.row.reservation_state==='reserved';
  const shown:any=handoff&&!booked?{...publicResult(handoff.row),nextStep:handoff.route.visitorStep}:publicResult(handoff?.row||result.row);
  // 6.1.1: the business's optional closing message, once, after a saved callback or booking. Not while the diary has
  // still to confirm it, and not for a spoken form (converseWithAgent closes after its own confirmation).
  // Loaded on use, so this handler's import list is unchanged; a failure only leaves the closing message out.
  const closing=body.closingLater===true||shown.pending?null:await import('../../shared/closing-message.ts').then(m=>m.deliverClosing(client.asServiceRole,{workspace:ws,conversation,config:bank,kind:'callback',id:result.row.id,channel:'text'})).catch(()=>null);
  return Response.json(closing?{...shown,closing}:shown);
 }
 const user=await requestUser(client,req);if(!user)fail(401,'Sign in to manage callbacks.');const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)fail(auth.status,auth.error);const ws=auth.workspace;
 const connections=async()=>{const rows=await entity('OAuthConnection').filter({account_id:user.id},undefined,20);return ['outlook','google-calendar'].map(provider=>({provider,connected:rows.some(r=>r.provider===provider),needs_reconnect:rows.some(r=>r.provider===provider&&r.needs_reconnect===true),configured:provider==='outlook'?!!process.env.MICROSOFT_CLIENT_ID&&!!process.env.MICROSOFT_CLIENT_SECRET:!!process.env.GOOGLE_CLIENT_ID&&!!process.env.GOOGLE_CLIENT_SECRET}));};
 // v0.7 booking reliability: what the Command Centre and the staff console show about bookings: whether the diary needs
 // reconnecting (checked again here, so a reconnection clears the banner at once), reservations the calendar has not
 // confirmed, and handover emails that could not be sent.
 if(body.action==='bookingHealth'){
  const {checkCalendarHealth,calendarHealthView}=await calendarHealth();
  const calendar=calendarNeedsReconnect(ws)?await checkCalendarHealth(ws,{probe:true}):calendarHealthView(ws);
  const unconfirmed=await entity('CallbackRequest').count({workspace_id:ws.id,reservation_state:{$in:['unknown','processing']}});
  const since=new Date(Date.now()-14*86400000).toISOString();
  const failed=(await Promise.all(['CallbackRequest','LeadRequest'].map(kind=>entity(kind).filter({workspace_id:ws.id,created_date:{$gte:since}},'-created_date',500).catch(()=>[])))).flat().filter((r:any)=>r.handover?.email?.state==='failed').length;
  return Response.json({calendar:{...calendarHealthView(ws),...calendar},unconfirmed,handover_failed:failed});
 }
 if(body.action==='getConfig')return Response.json({...await callbackDraft(ws.id),connections:await connections(),isAdmin:user.role==='admin',fieldTypes:FIELD_TYPES});
 // How appointment requests are handled (Command Centre): read, or change with a test read of the diary. Audited.
 // A diary marked as needing reconnection is checked again here (as bookingHealth does), so a reconnection shows at once.
 if(body.action==='handling'){let current=ws;if(calendarNeedsReconnect(ws)){await (await calendarHealth()).checkCalendarHealth(ws,{probe:true}).catch(()=>null);current=await entity('Workspace').get(ws.id).catch(()=>ws);}const {handlingStatus}=await handlingModule();return Response.json({handling:handlingStatus(current,await publishedCallback(ws.id),await liveBookingMeta(client.asServiceRole,ws.id)),staffView:user.role==='admin'});}
 if(body.action==='setHandling'&&user.role==='admin')fail(403,'This is the customer\'s choice. Detent staff can see it but not change it.');
 if(body.action==='setHandling'){const {setAppointmentHandling}=await handlingModule();return Response.json({handling:await atomic('callback-config:'+ws.id,async()=>setAppointmentHandling(client.asServiceRole,{workspace:await entity('Workspace').get(ws.id),published:await publishedCallback(ws.id),value:body.value,actor:String(user.email||user.id),
  meta:await liveBookingMeta(client.asServiceRole,ws.id),link:body.link&&typeof body.link==='object'?{url:String(body.link.url??'').slice(0,600),...('label' in body.link?{label:String(body.link.label??'').slice(0,200)}:{})}:null,
  testRead:async(config:any)=>{const calendar=await calendarClient(config,{probe:true});await calendar.busy(new Date().toISOString(),new Date(Date.now()+86400000).toISOString());}}))});}
 if(['saveDraft','reset'].includes(body.action)){return await atomic('callback-config:'+ws.id,async()=>{
  const current=await callbackDraft(ws.id),input=body.action==='reset'?{inherit:true,config:{...current.defaults.config,provider:'internal',host_workspace_id:ws.id,host_account_id:'internal:'+ws.id,fields:[]}}:body;
  const availabilityKeys=['provider','timezone','duration','appointment_types','buffer','notice_hours','horizon_days','hours'];
  if(['availability','questions'].includes(body.scope)){
   const keys=body.scope==='availability'?availabilityKeys:['fields'];const source=body.action==='reset'?{...current.defaults.config,provider:'internal',fields:[]}:input.config;
   input.config={...current.draft.config,...Object.fromEntries(keys.filter(key=>source[key]!==undefined).map(key=>[key,source[key]]))};
  }
  const config={...input.config,host_workspace_id:ws.id};
  if(!['manual','internal'].includes(config.provider)){
   // A host may delegate their own connected calendar. Keep a previously authorised host
   // while other workspace admins edit fields; arbitrary account IDs are never accepted.
   const old=current.draft.config;
   if(config.host_account_id!==old.host_account_id||config.provider!==old.provider||!config.host_account_id)config.host_account_id=user.id;
   if(!(await entity('OAuthConnection').filter({account_id:config.host_account_id,provider:config.provider},undefined,1)).length)fail(400,'Connect the selected calendar with the host account before saving.');
  }else config.host_account_id=config.provider==='internal'?'internal:'+ws.id:'';
  try{await saveCallbackDraft(ws.id,{...input,config},user.id);}catch(e){if(e instanceof HttpError)throw e;fail(400,(e as Error).message);}
  return Response.json({...await callbackDraft(ws.id),connections:await connections(),isAdmin:user.role==='admin',fieldTypes:FIELD_TYPES});
 });}
 if(body.action==='publish'){
  const result=await atomic('callback-config:'+ws.id,async()=>{const d=await callbackDraft(ws.id);const config=validateConfig(d.draft.config);if(config.provider==='internal'){if(config.host_workspace_id!==ws.id||!(config.host_account_id==='internal:'+ws.id||String(config.host_account_id||'').startsWith('internal:'+ws.id+':')))fail(400,'Internal calendar is not configured.');}
   // e2e-staff: the internal calendar needs no connection check, and probing it refuses a paused assistant, which every customer is while onboarding finishes.
   else if(config.provider!=='manual'){const host=await entity('AuthAccount').get(config.host_account_id).catch(()=>null);if(!host||host.disabled||(![ws.owner_email,...(ws.admin_emails||[])].map(v=>String(v).toLowerCase()).includes(host.email.toLowerCase())&&host.role!=='admin'))fail(403,'Choose an active host with access to this workspace.');const calendar=await calendarClient(config,{probe:true});await calendar.busy(new Date().toISOString(),new Date(Date.now()+86400000).toISOString());}
   const previous=await entity('CallbackConfig').filter({workspace_id:ws.id,kind:'published'},'-version',1),version=(previous[0]?.version||0)+1;return entity('CallbackConfig').create({workspace_id:ws.id,kind:'published',version,inherit:d.draft.inherit!==false,default_version:d.defaults.version,config,published_by:user.id});});
  return Response.json({published:result,...await callbackDraft(ws.id),connections:await connections(),isAdmin:user.role==='admin',fieldTypes:FIELD_TYPES});
 }
 if(body.action==='saveDefault'){
  if(user.role!=='admin')fail(403,'Platform administrator access required.');
  try{const config=validateConfig({...DEFAULT_CALLBACK,...body.config,provider:'manual',host_account_id:''});await atomic('callback-config:__platform__',async()=>{const before=await platformDefault();await entity('CallbackConfig').create({workspace_id:'__platform__',kind:'default',version:before.version+1,config,published_by:user.id});});}catch(e){if(e instanceof HttpError)throw e;fail(400,(e as Error).message);}
  return Response.json({...await callbackDraft(ws.id),connections:await connections(),isAdmin:true,fieldTypes:FIELD_TYPES});
 }
 // Leads, Add lead: a callback request or enquiry the business adds by hand (shared/manual-lead.ts, loaded on use so the
 // callback path keeps its existing imports). Never reserves a calendar slot or emails the visitor.
 if(body.action==='createLead'){const [{createManualLead},{normaliseLead}]=await Promise.all([import('../../shared/manual-lead.ts'),import('../../shared/unified-leads.ts')]);const result=await createManualLead(ws,body,String(user.email||user.id));return Response.json({lead:normaliseLead(result.row,'callback'),created:result.created});}
 if(body.action==='list'){
  const filter:any={workspace_id:ws.id};if(CALLBACK_STATUSES.includes(body.status))filter.status=body.status;
  if(body.since&&/^\d{4}-\d{2}-\d{2}$/.test(body.since))filter.created_date={$gte:body.since};
  if(body.search){const search=clean(body.search,120).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');filter.$or=['name','email','phone'].map(k=>({[k]:{$regex:search}}));}
  const skip=Math.max(0,Math.min(100000,Number(body.skip)||0)),rows=await entity('CallbackRequest').filter(filter,'-created_date',50,skip),total=await entity('CallbackRequest').count(filter);
  const pending=await entity('CallbackRequest').count({workspace_id:ws.id,reservation_state:{$in:['unknown','processing','cancelling']}});
  return Response.json({rows:rows.map(({config,idempotency_key,payload_hash,...row}:any)=>row),total,pending,statuses:CALLBACK_STATUSES});
 }
 const row=await entity('CallbackRequest').get(String(body.requestId||'')).catch(()=>null);if(!row||row.workspace_id!==ws.id)fail(404,'Callback request not found.');
 if(body.action==='detail'){
  const history=row.contact_id?await entity('CallbackRequest').filter({workspace_id:ws.id,contact_id:row.contact_id},'-created_date',100):[row];
  const messages=row.conversation_id?await entity('Message').filter({workspace_id:ws.id,conversation_id:row.conversation_id},'created_date',200):[];
  const activity=await entity('CallbackActivity').filter({workspace_id:ws.id,request_id:row.id},'-created_date',100);
  return Response.json({request:{...row,config:undefined,idempotency_key:undefined,payload_hash:undefined},history:history.map((r:any)=>({id:r.id,status:r.status,start:r.start,created_date:r.created_date})),messages,activity});
 }
 if(body.action==='recover')return Response.json({result:publicResult(await recoverCallback(row.id))});
 if(body.action==='resolve'){
  if(!['unknown','processing'].includes(row.reservation_state)||Date.parse(row.processing_until||'')>Date.now())fail(409,'Wait for the active calendar check to finish.');
  const calendar=await calendarClient(row.config),event=await calendar.find(row);
  if(event&&!event.cancelled&&!event.isCancelled&&event.status!=='cancelled')return Response.json({result:publicResult(await reserveCallback(row))});
  await atomic('callback-create',async()=>{const fresh=await entity('CallbackRequest').get(row.id);if(fresh.reservation_state!==row.reservation_state||Date.parse(fresh.processing_until||'')>Date.now())fail(409,'The calendar check changed. Refresh this request.');await entity('CallbackRequest').update(row.id,{status:'Needs follow-up',reservation_state:'none',failure_reason:'Host verified that no callback reservation exists. Arrange manual follow-up.'});await audit(row,'No provider reservation found; capacity released',user.id);});return Response.json({saved:true});
 }
 if(body.action==='status'){
  if(!CALLBACK_STATUSES.includes(body.status)||['New','Scheduled'].includes(body.status))fail(400,'Scheduled status is set only by a verified calendar reservation.');
  if(['processing','unknown'].includes(row.reservation_state)||(row.reservation_state==='cancelling'&&body.status!=='Cancelled'))fail(409,'Reconcile the calendar reservation before changing its status.');
  if(body.status==='Cancelled'&&row.event_id){
   const claimed=await atomic('callback-create',async()=>{const fresh=await entity('CallbackRequest').get(row.id);if(!['reserved','cancelling'].includes(fresh.reservation_state)||Date.parse(fresh.processing_until||'')>Date.now())fail(409,'Refresh this request before cancelling.');return entity('CallbackRequest').update(row.id,{reservation_state:'cancelling',processing_until:new Date(Date.now()+600000).toISOString()});});
   // v0.7 booking reliability (M7): staff can cancel while the workspace is paused. If the diary owner no longer has
   // access, the request is cancelled in Engage and the team is told to remove the diary event by hand.
   try{await (await calendarClient(claimed.config,{staff:true})).cancel(claimed);}catch(error:any){
    if(error?.hostRevoked){
     await atomic('callback-create',async()=>{await entity('CallbackRequest').update(row.id,{status:'Cancelled',reservation_state:'none',processing_until:'',failure_reason:'Cancelled in Engage. The diary event could not be removed because the diary owner no longer has access: remove it in the diary by hand.'});await audit(row,'Cancelled; remove the diary event by hand (diary owner no longer has access)',user.id);});
     void import('../../shared/handover.ts').then(m=>m.queueCancellationNotice({workspaceId:ws.id,id:row.id,by:'shop'})).catch(()=>null);// v0.7 handover L5
     return Response.json({saved:true,notice:'Cancelled in Engage. The diary event could not be removed because the diary owner no longer has access. Remove it from the diary by hand.'});
    }
    await entity('CallbackRequest').update(row.id,{processing_until:''});await audit(row,'Cancellation requires host review',user.id);fail(409,'Cancellation could not be verified. Reconnect the host calendar if needed, then retry cancellation.');}
  }
  await atomic('callback-create',async()=>{await entity('CallbackRequest').update(row.id,{status:body.status,...(body.status==='Cancelled'?{reservation_state:'none'}:{})});await audit(row,'Status changed to '+body.status,user.id);});
  // v0.7 handover L5: a cancelled booking gets a short update to the confirmed handover addresses (background, once).
  if(body.status==='Cancelled')void import('../../shared/handover.ts').then(m=>m.queueCancellationNotice({workspaceId:ws.id,id:row.id,by:'shop'})).catch(()=>null);
  return Response.json({saved:true});
 }
 fail(400,'Unknown callback action.');
}catch(error){const status=error instanceof HttpError?error.status:500;if(status>=500)console.error(JSON.stringify({event:'callback_request_failed',status}));return Response.json({error:status<500?(error as Error).message:'The callback request could not be completed. Please retry.'},{status});}}
// Loaded on use so the callback path keeps its existing imports. Any failure leaves the saved request untouched.
async function routeHandoff(service:any,workspace:any,conversation:any,row:any){
 try{
  const [{qualifyHandoff,sendHandoffSummary},{knownAnswers:known},{sendEmail}]=await Promise.all([import('../../shared/handoff-summary.ts'),import('../../shared/bd.ts'),import('../../runtime/integrations.ts')]);
  const answers=(await known(service,workspace.id,conversation.id)).map;
  const prepared=await qualifyHandoff(service,{workspace,conversation,kind:'CallbackRequest',row,answers});
  if(prepared)void sendHandoffSummary(service,{workspace,conversation,kind:'CallbackRequest',row:prepared.row,outcome:prepared.outcome,send:sendEmail}).catch(()=>{});
  return prepared;
 }catch{return null;}
}
