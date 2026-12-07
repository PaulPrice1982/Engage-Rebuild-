// Staff controls: the server settings that previously had no screen and could only be changed in the database.
// Detent staff (admin role) only. Every value is validated and clamped to the same limits the server enforces when it
// reads it, and nothing outside the listed fields can be written.
//
// Actions:
//  platform            environment capabilities, provider readiness, server switches and the ChatGPT speed reference
//  saveSpeedReference  replace the ChatGPT speed reference shown on every responsiveness dashboard
//  get                 one customer's feature switches, limits and voice settings, with what each depends on
//  save                change one customer's feature switches, limits and voice settings
//  clearAnswers        clear the customer's kept answers (they are answered afresh and warmed again)
//  refresh             re-record approved wording and warm likely questions now, as after a publish
//  requests            the platform queue of upgrade and credit requests
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {ENVIRONMENT_CAPABILITIES,TENANT_CAPABILITIES,DEFAULT_ON_TENANT_CAPABILITIES,environmentCapabilities,providerReady,workspaceHasCapability} from '../../shared/capabilities.ts';
import {TUNING_LIMITS,EAGERNESS,DEVICE_CLASSES} from '../../shared/voice-tuning.ts';
import {voiceLimits,voiceCallLimitMs,DEFAULT_TENANT_VOICE_ALERT,DEFAULT_CALL_MINUTES,CALL_MINUTE_BOUNDS} from '../../shared/voice-capacity.ts';
import {LIVE_VOICES} from '../../shared/tenant-preferences.mjs';
import {readSpeedReference,saveSpeedReference} from '../../shared/speed-reference.ts';
import {purgeAnswerCache,defaultAnswerStore,listAnswers,answerCacheEnabled} from '../../shared/answer-cache.ts';
import {warmEnabled,warmLimit} from '../../shared/answer-warm.ts';
import {admissionCeilings,admissionLimits,DEFAULT_DAILY_LIMIT,DEFAULT_MINUTE_LIMIT,DEFAULT_CONVERSATION_LIMIT,DEFAULT_VISITOR_MINUTE_LIMIT,CONVERSATION_LIMIT_BOUNDS,VISITOR_LIMIT_BOUNDS} from '../../shared/chat-admission.ts';
import {messageUsage,messageAlertFlags} from '../../shared/usage-limits.ts';
import {counterValue} from '../../runtime/coordination.ts';
import {auditStaff,changedFields} from '../../shared/staff-governance.ts';

// Features a customer can be given, what each needs, and what it does, in plain words for the screen.
export const FEATURES:Record<string,{label:string,detail:string,requires?:string}>={
 conversation_web_v1:{label:'Conversation Web',detail:'The customer can build, test and publish conversation flows, and import transcripts to author them.'},
 native_voice_v1:{label:'Continuous voice (pilot)',detail:'Natural, always-listening voice with interruptions and short acknowledgements.'},
 native_claims_v1:{label:'One voice from start to finish (pilot)',detail:'Prices and facts are spoken in the same live voice, each sentence checked before it plays.',requires:'native_voice_v1'},
 small_talk_v1:{label:'Small talk',detail:'Offers the owner a switch for short, claim-free replies to greetings, thanks and similar messages.'},
 commerce_v1:{label:'Shop and payments',detail:'The customer can connect their store and payment account, and the assistant can show products, build a basket and hand over to secure payment. Purchases also need the customer’s own switch.'},
};
// The tenant capabilities this screen switches. streaming_answers_v1 is a tenant capability kept for reporting only
// (streaming follows STREAM_ANSWERS and streaming_answers_off), so it has no switch here: listing it showed a blank
// checkbox that did nothing. A workspace that already carries it keeps it when staff save.
export const STAFF_FEATURES=(TENANT_CAPABILITIES as readonly string[]).filter(key=>key in FEATURES);
// v0.7 limits: the message numbers are alert thresholds, not stops (shared/chat-admission.ts is the one source of truth
// for their defaults and bounds); the visitor limit is the only refusal (an abuse limit per visitor). The voice numbers
// are the customer's simultaneous calls and call length (shared/voice-capacity.ts). Every save is audited.
export const LIMITS={daily_message_limit:[1,1_000_000,DEFAULT_DAILY_LIMIT],live_voice_session_limit:[1,50,10],voice_hard_cap:[0,100_000,0],voice_alert_calls:[1,100_000,DEFAULT_TENANT_VOICE_ALERT],price_max_age_days:[0,3650,0],credit_tokens:[0,1_000_000_000,0],
 conversation_message_alert:[CONVERSATION_LIMIT_BOUNDS[0],CONVERSATION_LIMIT_BOUNDS[1],DEFAULT_CONVERSATION_LIMIT],visitor_minute_limit:[VISITOR_LIMIT_BOUNDS[0],VISITOR_LIMIT_BOUNDS[1],DEFAULT_VISITOR_MINUTE_LIMIT],
 voice_call_minutes:[CALL_MINUTE_BOUNDS[0],CALL_MINUTE_BOUNDS[1],DEFAULT_CALL_MINUTES]} as const;
export const limitsFor=(env:any=process.env)=>{const c=admissionCeilings(env);return {...LIMITS,daily_message_limit:[1,c.day,DEFAULT_DAILY_LIMIT] as const,minute_message_limit:[1,c.minute,DEFAULT_MINUTE_LIMIT] as const};};
const SETTINGS=['capabilities','native_claims_verify','realtime_voice_name','daily_message_limit','minute_message_limit','live_voice_session_limit','price_max_age_days','credit_tokens','voice_tuning','conversation_web_separation','small_talk_mode','conversation_message_alert','visitor_minute_limit','voice_call_minutes','voice_hard_cap','voice_alert_calls'];

const clampInt=(value:any,[min,max]:readonly [number,number,number])=>{const n=Math.round(Number(value));return Number.isFinite(n)?Math.min(max,Math.max(min,n)):null;};

// Voice tuning: only known keys, each clamped to TUNING_LIMITS; eagerness from EAGERNESS; per-class sections for
// known device classes. Anything else is dropped. An empty result clears the override.
export function cleanVoiceTuning(input:any){
 const section=(value:any)=>{
  const out:any={};
  for(const [key,[min,max]] of Object.entries(TUNING_LIMITS)){const n=Number(value?.[key]);if(value?.[key]!==''&&value?.[key]!==null&&Number.isFinite(n))out[key]=Math.round(Math.min(max,Math.max(min,n)));}
  if(EAGERNESS.includes(value?.eagerness))out.eagerness=value.eagerness;
  return out;
 };
 const out:any=section(input);
 const classes:any={};
 for(const cls of DEVICE_CLASSES){if(cls==='default')continue;const value=section(input?.classes?.[cls]);if(Object.keys(value).length)classes[cls]=value;}
 if(Object.keys(classes).length)out.classes=classes;
 return Object.keys(out).length?out:null;
}

// Validates a save. Returns {changes} or {error}.
export function staffChanges(workspace:any,values:any,env:any=process.env){
 const changes:any={};
 for(const key of Object.keys(values||{}))if(!SETTINGS.includes(key))return {error:'Unknown setting: '+key+'.'};
 if('capabilities' in values){
  if(!Array.isArray(values.capabilities))return {error:'Choose the features as a list.'};
  const wanted=[...new Set(values.capabilities.map(String))];
  const unknown=wanted.filter(item=>!STAFF_FEATURES.includes(item));
  if(unknown.length)return {error:'Unknown feature: '+unknown.join(', ')+'.'};
  for(const item of wanted){const need=FEATURES[item]?.requires;if(need&&!wanted.includes(need))return {error:FEATURES[item].label+' needs '+FEATURES[need].label+' switched on too.'};}
  // Capabilities this screen does not manage are kept as they are.
  const others=(Array.isArray(workspace?.capabilities)?workspace.capabilities:[]).filter((item:any)=>!STAFF_FEATURES.includes(item));
  changes.capabilities=[...others,...wanted];
  // A default-on feature that staff untick is recorded as switched off for this business.
  changes.capabilities_off=DEFAULT_ON_TENANT_CAPABILITIES.filter(item=>!wanted.includes(item));
 }
 if('native_claims_verify' in values){if(!['audio','transcript'].includes(values.native_claims_verify))return {error:'Choose audio or transcript checking.'};changes.native_claims_verify=values.native_claims_verify;}
 if('realtime_voice_name' in values){if(!LIVE_VOICES.includes(values.realtime_voice_name))return {error:'Choose a supported live voice.'};changes.realtime_voice_name=values.realtime_voice_name;}
 const limits:any=limitsFor(env);
 for(const key of Object.keys(limits)){
  if(!(key in values))continue;
  const n=clampInt(values[key],limits[key]);
  if(n===null)return {error:'Enter a number for '+key.replaceAll('_',' ')+'.'};
  changes[key]=n;
 }
 if('voice_tuning' in values)changes.voice_tuning=cleanVoiceTuning(values.voice_tuning);
 if('conversation_web_separation' in values){if(typeof values.conversation_web_separation!=='boolean')return {error:'Choose on or off for separate publishing.'};changes.conversation_web_separation=values.conversation_web_separation;}
 if('small_talk_mode' in values){if(!['wider','strict'].includes(values.small_talk_mode))return {error:'Choose wider or strict.'};changes.small_talk_mode=values.small_talk_mode;}
 return {changes};
}

export function workspaceControls(workspace:any,env:any=process.env){
 const allowed=environmentCapabilities(env);
 const limits=voiceLimits(workspace,env),message=admissionLimits(workspace,env);
 return {
  features:STAFF_FEATURES.map(key=>({key,...FEATURES[key],enabled:workspaceHasCapability(workspace,key),environment:allowed.has(key)})),
  settings:{native_claims_verify:workspace?.native_claims_verify==='transcript'?'transcript':'audio',realtime_voice_name:LIVE_VOICES.includes(workspace?.realtime_voice_name)?workspace.realtime_voice_name:'marin',
   daily_message_limit:clampInt(workspace?.daily_message_limit??LIMITS.daily_message_limit[2],limitsFor(env).daily_message_limit),minute_message_limit:clampInt(workspace?.minute_message_limit??DEFAULT_MINUTE_LIMIT,limitsFor(env).minute_message_limit),live_voice_session_limit:clampInt(workspace?.live_voice_session_limit??10,LIMITS.live_voice_session_limit),voice_hard_cap:limits.tenant,voice_alert_calls:limits.tenantAlert,platform_voice_sessions:limits.platform,platform_voice_alert:limits.platformAlert,
   conversation_message_alert:message.conversation,visitor_minute_limit:message.visitor,voice_call_minutes:voiceCallLimitMs(workspace,env)/60_000,
   price_max_age_days:clampInt(workspace?.price_max_age_days??0,LIMITS.price_max_age_days),credit_tokens:clampInt(workspace?.credit_tokens??0,LIMITS.credit_tokens),
   voice_tuning:workspace?.voice_tuning||null,conversation_web_separation:workspace?.conversation_web_separation===true,small_talk_mode:workspace?.small_talk_mode==='strict'?'strict':'wider'},
  options:{voices:LIVE_VOICES,tuning_limits:TUNING_LIMITS,eagerness:EAGERNESS,device_classes:DEVICE_CLASSES.filter(cls=>cls!=='default'),limits:limitsFor(env)},
 };
}

export function platformControls(env:any=process.env){
 const allowed=environmentCapabilities(env);
 return {
  capabilities:ENVIRONMENT_CAPABILITIES.map(key=>({key,enabled:allowed.has(key),tenant:(TENANT_CAPABILITIES as readonly string[]).includes(key)})),
  configured:typeof env.ENGAGE_CAPABILITIES==='string',
  providers:{openai:providerReady('openai',env),elevenlabs:providerReady('elevenlabs',env)},
  switches:{answer_cache:answerCacheEnabled(env),answer_warm:warmEnabled(env),answer_warm_limit:warmLimit(env),speech_cache:env.SPEECH_CACHE!=='off',native_claims_verify:env.NATIVE_CLAIMS_VERIFY==='transcript'?'transcript':'audio',
   live_voice_max_sessions:voiceLimits({},env).platform,voice_tuning:!!env.VOICE_TUNING},
 };
}

const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  if(user.role!=='admin')return Response.json({error:'Detent staff access required.'},{status:403});
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole;
  if(body.action==='platform')return Response.json({...platformControls(),speedReference:await readSpeedReference(service).catch(()=>null)});
  // v0.7 limits: every customer with a message usage alert today (the staff console flag).
  if(body.action==='usageFlags'){
   const flags=await messageAlertFlags(service);
   const names=new Map(list(await service.entities.Workspace.filter({id:{$in:flags.map((f:any)=>f.workspace_id).slice(0,500)}},'-created_date',500).catch(()=>[])).map((ws:any)=>[ws.id,ws.business_name]));
   return Response.json({flags:flags.map((f:any)=>({...f,business_name:f.workspace_id==='platform'?'Whole platform':names.get(f.workspace_id)||''}))});
  }
  if(body.action==='saveSpeedReference'){const speedReference=await saveSpeedReference(service,body.reference,user.email);await auditStaff(service,user,{action:'platform.speed_reference_saved',after:speedReference});return Response.json({speedReference});}
  if(body.action==='requests'){
   const rows=list(await service.entities.CommercialRequest.filter({},'-created_date',200));
   const workspaces=new Map(list(await service.entities.Workspace.filter({},'-created_date',1000)).map((ws:any)=>[ws.id,ws.business_name]));
   return Response.json({requests:rows.map((row:any)=>({id:row.id,workspace_id:row.workspace_id,business_name:workspaces.get(row.workspace_id)||'',kind:row.kind,status:row.status||'open',created_date:row.created_date,requested_by:row.requested_by||row.owner_email||''}))});
  }
  const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
  if(!workspace)return Response.json({error:'Customer not found.'},{status:404});
  if(body.action==='get'){
   const answers=await listAnswers(defaultAnswerStore(),workspace.id).catch(()=>[]);
   const usage=await messageUsage(service,workspace,{value:counterValue}).catch(()=>null);
   return Response.json({...workspaceControls(workspace),keptAnswers:answers.length,usage});
  }
  if(body.action==='save'){
   const result=staffChanges(workspace,body.values||{});
   if(result.error)return Response.json({error:result.error},{status:400});
   const updated=await service.entities.Workspace.update(workspace.id,{...result.changes,controls_updated_by:user.email,controls_updated_at:new Date().toISOString()});
   const diff=changedFields(workspace,result.changes,Object.keys(result.changes));
   if(diff.changed.length)await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.staff_controls_saved',before:diff.before,after:diff.after});
   return Response.json({workspace:updated,...workspaceControls(updated)});
  }
  if(body.action==='clearAnswers'||body.action==='refresh'){
   if(body.action==='clearAnswers')await purgeAnswerCache(workspace.id).catch(()=>{});
   await auditStaff(service,user,{workspaceId:workspace.id,action:body.action==='clearAnswers'?'customer.answers_cleared':'customer.answers_refreshed'});
   const {schedulePrewarm}=await import('../../shared/speech-prewarm.ts');
   schedulePrewarm(service,workspace);
   return Response.json({ok:true,message:body.action==='clearAnswers'?'Kept answers cleared. Likely questions are being answered again in the background.':'Pre-recorded wording and likely answers are being refreshed in the background.'});
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch{return Response.json({error:'Staff controls could not be updated. Please try again.'},{status:500});}
}
