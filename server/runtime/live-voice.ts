import WebSocket from 'ws';
import {agentRegionalVoice,REGIONAL_LIVE_MODEL,REGIONAL_LIVE_PROVIDER} from '../shared/regional-voices.mjs';
import {regionalVoiceSpeech} from './regional-voice-speech.ts';
import {BRIDAL_REALTIME_MODEL,BRIDAL_REALTIME_PROVIDER} from '../shared/speech-engine.ts';
import {createRealtimeSpeech,createRealtimeTranscriptRouter,openBridalRealtime} from './bridal-realtime.ts';
import {randomBytes,createHash} from 'node:crypto';
import {entity} from './store.ts';
import {dbContext} from './store.ts';
import {conversationTurn} from '../functions/converseWithAgent/entry.ts';
import {formQuestion,formPayload} from '../shared/voice-form.ts';
import {createClientFromRequest} from './client.ts';
import {voiceAccess,validVoiceSession} from '../shared/voice.ts';
import {createLiveVoiceController,liveVoiceConfiguration} from '../shared/live-voice.ts';
import {elevenSpeech,validateElevenVoice,recordElevenUsage} from '../shared/elevenlabs.ts';
import {recordSpeechUsage,withUsageContext} from '../shared/usage.ts';
import {createApplicationVoiceOutput} from '../shared/eleven-voice-output.ts';
import {tenantAI,validateAI} from '../shared/ai.ts';
import {realtimeVoiceFor,liveVoiceFor} from '../shared/tenant-preferences.mjs';
import {openAIRequest} from '../shared/voice.ts';
import {assistantOpening,readAssistantBehaviour,withVoiceDisclosure} from '../shared/assistant-behaviour.mjs';
import {issueClip,applyReceipts,unheardQuestionPatch,createWaiter,settledResponses,deliveryPatch,confirmationPending,reviewDeliveryFrom,clipStillPlaying} from '../shared/voice-delivery.ts';
import {voiceOpening} from '../shared/mode-switch.ts';
import {voiceAdmission,voiceAdmissionCounts,deliverySummary,voiceCallLimitMs,VOICE_BUSY_LINE} from '../shared/voice-capacity.ts';
import {platformVoiceFull,voiceCapacityAlerts,recordUsageAlerts} from '../shared/usage-limits.ts';
import {counterUsageOnly} from '../shared/chat-admission.ts';
import {sendEmail} from './integrations.ts';
import {startVoiceTimers,voiceNotice,VOICE_WARNING_INSTRUCTIONS,VOICE_TIME_UP_INSTRUCTIONS} from '../shared/voice-timer.ts';// v0.7 limits
import {knownAnswers} from '../shared/bd.ts';
import {atomic,query,indexedFields} from './store.ts';
import {workspaceById} from './config-cache.ts';// v0.7 scale
import chatWithAgent from '../functions/chatWithAgent/entry.ts';
import {memoScope,memoStats} from '../shared/rehearsal.ts';
import {voiceTuning} from '../shared/voice-tuning.ts';
import {acknowledgementFor} from '../shared/acknowledgements.ts';
import {createVoiceCoordinator} from '../shared/native-voice.ts';
import {createTurnTimer,timingSummary} from '../shared/voice-timing.ts';
import {createEvidencePrefetch} from '../shared/evidence-prefetch.ts';
import {workspaceKnowledgeSearch} from '../shared/knowledge-review.ts';
import {createTurnGate,createBargeIn,turnDetection,deviceProfile,expectsReply,noiseReductionFor} from '../shared/turn-taking.ts';
// Next 3: per-device-class timings and turn-taking counts.
import {deviceClass,createTurnTakingStats} from '../shared/turn-taking.ts';
import {tenantCapability} from '../shared/capabilities.ts';
import {liveSpeechCache} from '../shared/speech-cache.ts';
// v0.7 live
import {historyEvents,HISTORY_REPLAY} from '../shared/live-text.ts';
import {engagementMode,ANSWER_ONLY_VOICE_NOTE,bookingAsked} from '../shared/live-turn-plan.ts';
import {unconfirmedClaims,VOICE_CLAIM_CORRECTION,sayExactly,GUARDED_VOICE_NOTE,minorVisitor} from '../shared/live-turn-plan.ts';
// v0.7 threads: the visitor's separate interests, kept for the whole call and refreshed in Live's instructions.
import {readThreads,voiceThreadsTurn,offersAllowed,threadsInstructions,threadsOp,returnOffersEnabled} from '../shared/conversation-threads.ts';
import {guardDecision,guardTurn} from '../shared/visitor-guard.ts';
import {realtimeRenderer,nativeClaimSpeech,audioTranscriber,verifyMode,newNativeClaimStats,NATIVE_CLAIMS_CAPABILITY} from '../shared/native-claims.ts';
import {liveEngineEnabled,liveTools,liveConversationPatch,liveBd,bookingLine,saidCantHelp} from '../shared/live-chat.ts';
import {formInstructions,readLiveForm,withoutFormQuestions,formQuestionSoFar,onFormChange} from '../shared/live-form.ts';
import {VOICE_FORM_CORRECTION} from '../shared/form-details.ts';
// v0.7 Detent Actions: one registration call adds this workspace's enabled actions to the Live voice tools.
import {registerDetentActionTools,detentActionInstructions} from '../shared/detent-actions-live.ts';
// Product, listing and page cards (2026-12-09): the same card tools as typed chat; cards appear on screen during the call.
import {withoutOutsideLinks,hasWebAddress,withoutAnyAddress,hasWords} from '../shared/cards.ts';
import {registerCardTools,cardInstructions,finishCardTurn} from '../shared/live-cards.ts';
import {liveApprovedTracker,liveVoiceClass,voiceInstantReply,approvedAnswerSaid,approvedTextFor,voiceMeaningLookup,answersAssistantQuestion,closingQuestion} from '../shared/answer-first.ts';
import {publishedWeb,checkedResponses,voiceWebReply} from '../shared/web-answer.ts';
import {setWebPosition,suspendRoute,webPosition} from '../shared/conversation-web.ts';
import {instantReplyDigest} from '../shared/usage-hits.ts';
import {liveReplySource,replySource,webStepRecord} from '../shared/message-source.mjs';
// Build six: next-step messages and Helpful first pacing on a Live voice call.
import {createVoiceNextStep} from '../shared/next-step-turn.ts';
import {onClosing,voiceClosingEvent} from '../shared/closing-message.ts';
import {paceGate,pacePatch,buyingIntent,followUpAllowed,questionIgnored,keepsBookingQuestion} from '../shared/pace.ts';
import {buildInstructions,exampleExchanges,liveModel,runTool,SHOW_LINKS_TOOL,CANT_HELP_OFFER_VOICE,businessCantHelpLine,saysLine} from '../shared/live-brain.ts';
import {readVoiceConversation,voiceToolAllowed,FUNCTION_OFF_RESULT,functionsOffInstructions} from '../shared/voice-conversation-settings.ts';
import {openLiveCall,liveVoiceSession,createLiveVoiceBrain,LIVE_VOICE_PROVIDER,createLookupMemo,liveVoicePrefetchEnabled,PREFETCHABLE,FIGURE_CORRECTION,unsourcedFiguresMode,liveVoiceHoldingMs,liveVoiceLocalHoldingMs,liveConfirmsSpeech,liveNoiseReduction} from './live-brain-voice.ts';
// Build 6.1.1: phones on their own loudspeaker confirm real words before the answer is stopped or a reply starts.
import {isPhoneDevice,createSpeechConfirmGate,confirmedSpeech,PHONE_TURN,RESUME_AFTER_NOISE_INSTRUCTIONS} from '../shared/phone-voice.ts';
import {nextHoldingLine,VOICE_HOLDING_LINES} from '../shared/holding-lines.mjs';
// Build six speed: pre-recorded holding lines and instant replies played in the visitor's browser.
import {createLocalClips} from '../shared/local-voice-clips.ts';
import {handoffConfig} from '../shared/handoff.ts';
import {applyDetentMemory} from '../shared/detent-memory.ts';
import {adoptedGuidance} from '../shared/persona.ts';
import {calendarReadiness} from '../shared/calendar.ts';
import {factsContext,liveFactsContext,readState,recordFacts} from '../shared/conversation-state.ts';
import {logOpenAIResponse,logOpenAIException} from '../shared/openai-log.ts';
import {liveCorePack} from '../shared/live-core.ts';
import {offReason,readPlatformSwitch,SWITCHED_OFF_LINE} from '../shared/kill-switch.ts';

const sessions=new Map();
import {leaseAcquire,leaseRelease,leaseHolder,PROCESS_ID,counterHit,counterRelease,counterValue} from './coordination.ts';
import {outsideTransaction} from './store.ts';
// RC2.1: each spoken visitor turn counts as one visitor message toward the customer's daily and per-minute usage alerts
// (shared/chat-admission.ts counterUsageOnly), on the same shared counters as typed chat (outside the turn transaction,
// as in server/app.ts). Alerts only: a spoken turn is never refused. Call minutes are not counted here; they stay with
// the plan's monthly voice minute alerts (shared/billing.ts).
const spokenTurnUsage=counterUsageOnly({hit:(...a:Parameters<typeof counterHit>)=>outsideTransaction(()=>counterHit(...a)),release:(...a:Parameters<typeof counterRelease>)=>outsideTransaction(()=>counterRelease(...a)),value:(...a:Parameters<typeof counterValue>)=>outsideTransaction(()=>counterValue(...a))});
import {sqliteEnabled} from './store-sqlite.ts';
import {PENDING_STATUS,answeredResponse} from '../shared/conversation-turns.ts';
import {platformGuardrails} from '../shared/platform-guardrails.mjs';
import {injectionCategory,BOOK_AROUND_FORM_LINE,PRICE_CHANGE_LINE,OTHER_CUSTOMERS_LINE} from '../shared/guardrails.ts';
import {SCOPE_BOUNDARY} from '../shared/approved-scope.ts';
export async function closeLiveVoiceSessions(){
 await Promise.all([...sessions.values()].map(entry=>new Promise(resolve=>{
  if(!entry.socket||entry.socket.readyState>=2){entry.close?.();resolve(undefined);return;}
  const timeout=setTimeout(()=>resolve(undefined),2000);
  entry.socket.once('close',()=>{clearTimeout(timeout);resolve(undefined);});entry.close?.();
 })));
}
const leaseToken=()=>randomBytes(24).toString('hex');
// Spec v3.2 C1: a call whose assistant is switched off ends with one short line (shown and spoken by the widget, which
// reads it from the status reply) and the provider call is hung up. Each process checks its own open calls every
// VOICE_SWEEP_MS, so a switch changed on any process ends the call within the 5 seconds the specification allows.
export const VOICE_SWEEP_MS=2000;
function endSwitchedOff(entry:any){if(entry.closed||typeof entry.close!=='function')return false;entry.error=SWITCHED_OFF_LINE;entry.switchedOff=true;entry.close();return true;}
export function endVoiceCalls(match:(workspaceId:string)=>boolean,calls:Iterable<any>=sessions.values()){let ended=0;for(const entry of calls)if(!entry.closed&&match(entry.workspaceId)&&endSwitchedOff(entry))ended++;return ended;}
// v0.7 scale: the sweep reads each open call's workspace through the configuration cache (runtime/config-cache.ts), so
// hundreds of open calls cost about one epoch read a second instead of one workspace read per customer every 2 seconds.
export async function sweepSwitchedOffVoice(calls:Iterable<any>=sessions.values(),service:any={entities:{PilotSettings:entity('PilotSettings'),Workspace:{get:async(id:string)=>{const ws=await workspaceById(id);if(!ws)throw new Error('Record not found');return ws;}}}}){
 const open=[...calls].filter((entry:any)=>!entry.closed&&typeof entry.close==='function');if(!open.length)return 0;
 const platform=await readPlatformSwitch(service),off=new Set<string>();
 for(const id of new Set(open.map((entry:any)=>String(entry.workspaceId)))){const ws=await service.entities.Workspace.get(id).catch(()=>null);if(ws&&offReason(ws,platform))off.add(id);}
 return endVoiceCalls(id=>off.has(id),open);
}
let sweeper:any=null;
function ensureVoiceSweep(){if(sweeper)return;sweeper=setInterval(()=>{if(![...sessions.values()].some((entry:any)=>!entry.closed)){clearInterval(sweeper);sweeper=null;return;}void sweepSwitchedOffVoice().catch(()=>{});},VOICE_SWEEP_MS);sweeper.unref?.();}
export function findLiveVoice(id,secret,workspaceId,conversationId){
 const entry=sessions.get(id);
 return entry&&entry.secret===secret&&entry.workspaceId===workspaceId&&entry.conversationId===conversationId?entry:null;
}
export async function startLiveVoice(req,body,auth,conversation,dependencies={}){
 // CH12: explicit limits, and the slot is reserved before any provider setup so simultaneous starts cannot both pass.
 // Spec v3.1 SCALE-02/09: with several serving processes the limits count every process's calls (shared voice leases),
 // and the lease records which process owns the call so later requests for it can be forwarded there.
 const reservation:any={id:leaseToken(),secret:leaseToken(),reserved:true,closed:false,workspaceId:auth.workspace.id,conversationId:conversation.id};
 const shared=dependencies.sharedAdmission!==false&&!dependencies.Socket;
 if(shared){
  const admitted=await reserveSharedVoice(reservation,auth.workspace);
  if(!admitted.ok&&admitted.reason==='platform_limit')reportPlatformFull(admitted);
  if(admitted.ok)reportVoiceAlerts(auth.workspace,admitted);
  if(!admitted.ok)throw Object.assign(Error(VOICE_BUSY_LINE),{voiceBusy:true});
 }else{
  const admission=voiceAdmission([...sessions.values()],auth.workspace);
  if(!admission.ok&&admission.reason==='platform_limit')reportPlatformFull(admission);
  if(admission.ok)reportVoiceAlerts(auth.workspace,admission);
  if(!admission.ok)throw Object.assign(Error(VOICE_BUSY_LINE),{voiceBusy:true});
 }
 sessions.set(reservation.id,reservation);ensureVoiceSweep();ensureProcessLiveness();
 // v0.7 billing: usage records written for this call (speech, transcription, the session) carry the conversation id.
 try{return await withUsageContext({conversationId:conversation.id},()=>openLiveVoice(req,body,auth,conversation,dependencies,reservation));}
 catch(error){if(sessions.get(reservation.id)===reservation)sessions.delete(reservation.id);if(shared)void leaseRelease(VOICE_LEASE+reservation.id);throw error;}
}

// Shared voice admission: one short lock around counting the live voice leases of every process and taking a new one.
// v0.7 limits: a full platform is logged and alerted to staff (shared/usage-limits.ts), never awaited by the visitor.
const reportPlatformFull=(admission:any)=>{void platformVoiceFull({service:{entities:{UsageAlert:entity('UsageAlert'),AuthAccount:entity('AuthAccount')}},limit:admission.platform,open:admission.open,send:sendEmail}).catch(()=>{});};
const reportVoiceAlerts=(workspace:any,admission:any)=>{if(admission?.alerts?.customer||admission?.alerts?.platform)void voiceCapacityAlerts({service:{entities:{UsageAlert:entity('UsageAlert')}},workspace,admission}).catch(()=>{});};
export const VOICE_LEASE='voice-session:';
const VOICE_LEASE_MS=45_000;
export const VOICE_CHECKPOINT_MS=15_000;
// v0.7 limits: lock-free shared admission. The global 'voice-admission' lock serialised every voice start on the
// platform (measured: mean wait 170 ms, max 1.4 s at about 33 starts a second). Now each start takes its lease first,
// then counts the open voice leases created before it (its rank). It is admitted when its rank is below the cap, and
// otherwise gives its lease back. Two starts at the edge cannot both pass (the earlier one ranks below the later one),
// so the cap is never exceeded; at worst a start racing a release is offered typed chat and can retry.
const leaseRowId=(name:string)=>createHash('sha256').update('lease\n'+name).digest('hex').slice(0,40);
async function reserveSharedVoice(reservation:any,workspace:any){
 const name=VOICE_LEASE+reservation.id;
 await leaseAcquire(name,{ttlMs:VOICE_LEASE_MS,meta:{workspace_id:workspace.id,url:internalUrl()}});
 const counts=await voiceLeaseCounts(workspace.id,Date.now(),leaseRowId(name));
 const admission=voiceAdmissionCounts(counts.open,counts.tenant,workspace);
 if(!admission.ok)await leaseRelease(name);
 return admission;
}
// v0.7 limits: a dead process's calls stop counting within 15 s (they held capacity for up to 45 s, the call lease's
// expiry). Each process holding voice calls renews one liveness lease (PROCESS_LEASE) every 5 s with a 15 s expiry; a
// call counts while its owning process is alive. A call whose owner has no liveness lease at all (an older build during
// a rolling deploy) still counts while its own lease was renewed in the last 20 s. The call lease itself keeps its
// 45 s expiry, so forwarding a request to the owning process is unchanged.
export const PROCESS_LEASE='serving-process:',PROCESS_LEASE_MS=15_000,PROCESS_RENEW_MS=5_000,LEGACY_FRESH_MS=20_000;
let processBeat:any=null;
export function ensureProcessLiveness(){
 if(processBeat)return;
 const beat=()=>{if(![...sessions.values()].some((entry:any)=>!entry.closed)){clearInterval(processBeat);processBeat=null;return;}void leaseAcquire(PROCESS_LEASE+PROCESS_ID,{ttlMs:PROCESS_LEASE_MS}).catch(()=>false);};
 void leaseAcquire(PROCESS_LEASE+PROCESS_ID,{ttlMs:PROCESS_LEASE_MS}).catch(()=>false);
 processBeat=setInterval(beat,PROCESS_RENEW_MS);processBeat.unref?.();
}
// Open voice leases (all, and this customer's). With `before` (a lease row id), only those created before that lease.
// Two statements: the few process liveness leases first, then one linear count of the call leases by owner (a
// correlated lookup per call lease was quadratic on SQL Server: about 18,700 reads and 10 s per count at 1,000 calls).
export async function voiceLeaseCounts(workspaceId:string,now=Date.now(),before=''){
 const lite=sqliteEnabled(),T=lite?'"ProcessLease"':'[engage].[ProcessLease]';
 const j=(path:string)=>lite?"json_extract([data],'"+path+"')":"JSON_VALUE([data],'"+path+"')";
 const indexed=!lite&&indexedFields('ProcessLease')?.has('name');
 const nowIso=new Date(now).toISOString();
 const processes=(await query('SELECT '+j('$.owner')+' AS owner, '+j('$.expires_at')+' AS expires_at FROM '+T+' WHERE '+(indexed?'[idx_name] LIKE CONVERT(nvarchar(254),@p0) AND ':'')+j('$.name')+' LIKE @p0',[PROCESS_LEASE+'%'])).recordset||[];
 const alive=[...new Set(processes.filter((row:any)=>String(row.expires_at)>nowIso).map((row:any)=>String(row.owner)))].slice(0,400);
 const known=[...new Set(processes.map((row:any)=>String(row.owner)))].slice(0,400);
 const params:any[]=[VOICE_LEASE+'%',nowIso,workspaceId,new Date(now-LEGACY_FRESH_MS).toISOString()];
 const bind=(value:any)=>{params.push(value);return '@p'+(params.length-1);};
 const owner=j('$.owner');
 const aliveSql=alive.length?owner+' IN ('+alive.map(bind).join(',')+')':'1=0';
 const legacySql=(known.length?owner+' NOT IN ('+known.map(bind).join(',')+') AND ':'')+'[updated_date]>@p3';
 let rank='';
 if(before){const p=bind(before);rank=' AND ([created_date]<(SELECT [created_date] FROM '+T+' WHERE [id]='+p+') OR ([created_date]=(SELECT [created_date] FROM '+T+' WHERE [id]='+p+') AND [id]<'+p+'))';}
 const seek=indexed?'[idx_name] LIKE CONVERT(nvarchar(254),@p0) AND ':'';
 const sql='SELECT COUNT(*) AS n, SUM(CASE WHEN '+j('$.meta.workspace_id')+'=@p2 THEN 1 ELSE 0 END) AS t FROM '+T+' WHERE '+seek+j('$.name')+' LIKE @p0 AND '+j('$.expires_at')+'>@p1 AND (('+aliveSql+') OR ('+legacySql+'))'+rank;
 const row=(await query(sql,params)).recordset?.[0]||{};
 return {open:Number(row.n)||0,tenant:Number(row.t)||0};
}
export async function activeVoiceLeases(now=Date.now()){
 const lite=sqliteEnabled(),T=lite?'"ProcessLease"':'[engage].[ProcessLease]';
 const name=lite?"json_extract([data],'$.name')":"JSON_VALUE([data],'$.name')",exp=lite?"json_extract([data],'$.expires_at')":"JSON_VALUE([data],'$.expires_at')";
 // v0.7 limits: on SQL Server with database/024 installed, the voice leases are found through the indexed name column
 // (a seek on the 'voice-session:' prefix) instead of reading every lease's JSON while the admission lock is held.
 const seek=!lite&&indexedFields('ProcessLease')?.has('name')?'[idx_name] LIKE CONVERT(nvarchar(254),@p0) AND ':'';
 const rows=(await query('SELECT [data] FROM '+T+' WHERE '+seek+name+' LIKE @p0 AND '+exp+'>@p1',[VOICE_LEASE+'%',new Date(now).toISOString()])).recordset||[];
 return rows.map((row:any)=>JSON.parse(row.data));
}
// The address other serving processes use to reach this one (loopback; set by the launcher).
export const internalUrl=()=>String(process.env.ENGAGE_INTERNAL_URL||('http://127.0.0.1:'+(process.env.PORT||3001)));
export async function renewVoiceLease(id:string,workspaceId:string){await leaseAcquire(VOICE_LEASE+id,{ttlMs:VOICE_LEASE_MS,meta:{workspace_id:workspaceId,url:internalUrl()}}).catch(()=>false);}
export async function voiceOwner(id:string){const lease=await leaseHolder(VOICE_LEASE+id).catch(()=>null);return lease&&lease.owner!==PROCESS_ID?lease:null;}
async function openLiveVoice(req,body,auth,conversation,dependencies:any,reservation:any){
 // v0.14: every voice conversation runs on ChatGPT Live (LIVE_ENGINE=off returns to the previous voice path).
 const liveEnabled=liveEngineEnabled();
 const regional=liveEnabled?agentRegionalVoice(auth.workspace):undefined;
 if(liveEnabled&&!regional)return openLiveBrainSession(req,body,auth,conversation,dependencies,reservation);
 const realtime=!regional&&body.voiceProvider===BRIDAL_REALTIME_PROVIDER;
 const eleven=!regional&&!realtime&&auth.workspace.voice_provider==='elevenlabs';if(eleven)await (dependencies.validateElevenVoice||validateElevenVoice)(auth.workspace);
 // v0.122: tests can stand in for GPT-Live on a regional call (never in production), so a regional voice turn is proven
 // end to end through the real conversation path.
 const regionalTest=regional?testTransport():null;
 const upstream=dependencies.fetch||regionalTest?.fetch||fetch,Socket=dependencies.Socket||regionalTest?.Socket||WebSocket;
 const behaviour=await readAssistantBehaviour({entities:{BDConfigVersion:entity('BDConfigVersion')}},auth.workspace);
 const requestOpening=conversation.voice_form&&!['complete','cancelled'].includes(conversation.voice_form.phase)?formQuestion(conversation.voice_form):'';
 // CH06: voice started part-way through a conversation continues it instead of greeting again.
 const known=Number(conversation.message_count)>0?(await knownAnswers({entities:{LeadAnswer:entity('LeadAnswer')}},auth.workspace.id,conversation.id).catch(()=>({map:{}}))).map:{};
 const openingQuestion=withVoiceDisclosure(voiceOpening(conversation,{formQuestion:requestOpening,greeting:assistantOpening(behaviour),known}),behaviour);
 // P2-03: semantic turn-taking is part of the native voice pilot. The Bridal demo keeps its existing listening settings.
 const semantic=realtime&&tenantCapability(auth.workspace,'native_voice_v1'),profile=deviceProfile(body.device),deviceClassName=deviceClass(body.device),tuning=voiceTuning(auth.workspace,process.env,deviceClassName);
 // Build 6.1.1: the same phone profile on this older path (LIVE_ENGINE=off), outside the native voice pilot: a higher
 // threshold and longer padding, and the voice service never stops the reply itself. Speech start no longer stops the
 // reply; a transcript with real words does (transcriptRouter below). Tablets and computers are unchanged.
 const phoneBridal=realtime&&!semantic&&isPhoneDevice(body.device);
 const realtimeCall=realtime?await openBridalRealtime(body.sdp,auth.apiKey,upstream,realtimeVoiceFor(auth.workspace),semantic?turnDetection(profile,{tuning}):phoneBridal?{type:'server_vad',...PHONE_TURN,silence_duration_ms:650,create_response:false,interrupt_response:false}:null,noiseReductionFor(profile)):null;
 let data=null,providerId=null;
 if(!eleven&&!realtime){
  let response;const liveSession:any=liveVoiceConfiguration({voice:regional?.value||liveVoiceFor(auth.workspace),regionalVoice:regional,openingQuestion,openingPrompt:requestOpening}),liveModelName=String(liveSession?.model||'');
  try{response=await upstream('https://api.openai.com/v1/live/sessions',{method:'POST',headers:{Authorization:'Bearer '+auth.apiKey,'Content-Type':'application/json'},
   body:JSON.stringify({session:liveSession,transport:{type:'webrtc',sdp:body.sdp}}),signal:AbortSignal.timeout(20000)});}
  catch(error){logOpenAIException('live/sessions',error,liveModelName);throw error;}
  // Go-live rehearsal R5: status, error code, model and request id only (shared/openai-log.ts).
  if(!response.ok)await logOpenAIResponse('live/sessions',response,liveModelName);
  if(!response.ok)throw Error('Live voice is unavailable for the configured OpenAI account. Please try again later or type your question.');
  data=await response.json();providerId=data.session?.id;
  if(typeof providerId!=='string'||!/^[-a-zA-Z0-9_]{1,160}$/.test(providerId)||typeof data.transport?.sdp!=='string')throw Error('The voice service returned an invalid connection.');
 }
 const {id,secret}=reservation;
 const entry:any={id,secret,realtime,regional:!!regional,issued:new Map(),workspaceId:auth.workspace.id,conversationId:conversation.id,closed:false,formVersion:conversation.voice_form?.version,turns:[],seq:0,error:'',audioError:'',voiceState:null,controller:null,speech:null,audio:[],socket:null,timer:null,heartbeat:null,retention:null,close:null};
 // CH05: status requests can wait for the next clip or turn instead of polling every 500 ms.
 const waiter=createWaiter();entry.notify=()=>waiter.notify();entry.wait=(ms:number)=>waiter.wait(ms);
 // P2-02: speech end to first useful audible content, per turn, on the server clock.
 entry.timing=createTurnTimer();
 // P2-07: optional features this device lacks, reported by name (booleans only; no labels or identifiers are stored).
 entry.deviceUnsupported=['echo_cancellation','noise_suppression','auto_gain_control','output_selection','media_session','page_visibility'].filter(key=>body.device?.support?.[key]===false);
 // P2-02: warm the tenant's approved-knowledge index from clear partial speech. Read-only; nothing is committed.
 entry.prefetch=createEvidencePrefetch({workspaceId:auth.workspace.id,load:dependencies.prefetch||(()=>workspaceKnowledgeSearch(createClientFromRequest(req).asServiceRole,auth.workspace.id))});
 const partials=new Map<string,string>();let liveTurn=0;
 const partial=(key:string,delta:string)=>{const text=((partials.get(key)||'')+delta).slice(-400);partials.set(key,text);if(partials.size>20)partials.delete(partials.keys().next().value);entry.prefetch.partial(key,text);};
 // A question that was cut off or never played is not treated as asked.
 const recordDelivery=dependencies.delivery||((records:any[])=>atomic('conversation:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);await entity('Conversation').update(conversation.id,deliveryPatch(fresh,records));}));
 // P2-04: before acting on a turn, wait briefly for the playback report of a read-back that was just played.
 entry.awaitReview=async(ms=1500)=>{const deadline=Date.now()+ms;while((confirmationPending(entry.issued)||entry.deliveryWrites>0)&&Date.now()<deadline)await entry.wait?.(Math.max(1,deadline-Date.now()));return reviewDeliveryFrom(entry.issued);};
 const recordUnheard=dependencies.unheard||((key:string)=>atomic('conversation:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);await entity('Conversation').update(conversation.id,unheardQuestionPatch(fresh,key));}));
 entry.receive=async(receipts:any,offsetMs?:number)=>{if(Number.isFinite(offsetMs))for(const receipt of (Array.isArray(receipts)?receipts:[]).slice(0,50))if(['played','interrupted'].includes(receipt?.status)&&entry.issued.get(Number(receipt.seq))?.status==='issued')entry.timing.receipt(Number(receipt.seq),Number(receipt.startedAt),offsetMs as number);const {unheard}=applyReceipts(entry.issued,receipts);
  // P2-04: settled responses are written to the conversation: which segments were heard, and whether a read-back was.
  const settled=settledResponses(entry.issued,entry.speech?.generation??0);
  if(settled.length){entry.deliveryWrites=(entry.deliveryWrites||0)+1;try{await Promise.resolve(recordDelivery(settled));}catch{console.error('Voice delivery could not be recorded.');}finally{entry.deliveryWrites--;}}
  entry.notify?.();for(const key of unheard)await Promise.resolve(recordUnheard(key)).catch(()=>console.error('Voice delivery receipt could not be recorded.'));};
 sessions.set(id,entry);
 // Do not let callbacks inherit the HTTP request's SQL transaction after commit.
 return dbContext.run(undefined,async()=>{
  const startedAt=Date.now();let usageRecord,providerSeconds=null,providerBreakdown={};
  if(!dependencies.Socket)try{usageRecord=await entity('AgentUsage').create({workspace_id:auth.workspace.id,provider:eleven?'elevenlabs':'openai',model:realtime?BRIDAL_REALTIME_MODEL:eleven?'elevenlabs-natural-voice':regional?REGIONAL_LIVE_MODEL:'gpt-live-1',operation:eleven?'natural_session':'live_session',channel:'voice',tokens_reported:false,status:'open',conversation_id:conversation.id});}catch{console.error('Live usage record failed.');}
  const headers=new Headers(req.headers);headers.set('Content-Type','application/json');
  const socket=eleven?null:new Socket(realtimeCall?.url||'wss://api.openai.com/v1/live/sessions/'+encodeURIComponent(providerId)+'/attach',{headers:{Authorization:'Bearer '+auth.apiKey},handshakeTimeout:10000,maxPayload:2*1024*1024});
  entry.socket=socket;
  const sendProvider=event=>{if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({...event,event_id:'engage_'+leaseToken()}));};
  const realtimeSpeech=realtime?createRealtimeSpeech({send:sendProvider,onState:state=>{entry.voiceState=state;},onAudioError:error=>{entry.audioError=error;entry.voiceState='listening';}}):null;
  let transcriptRouter:ReturnType<typeof createRealtimeTranscriptRouter>|undefined;
  // P2-01: in native mode one coordinator decides, per reply, whether the native model or the exact adapter speaks.
  let coordinator:any=null;
  const send=event=>{
   if(realtimeSpeech){if(event.type==='session.commentary.append'){try{const data=JSON.parse(event.content);if(typeof data?.opening==='string')coordinator?.opening(data.opening);}catch{}}return;}
   entry.speech?.handle(event);sendProvider(event);
  };
  entry.close=()=>{
   if(entry.closed)return;entry.closed=true;entry.cancelTimers?.();void leaseRelease(VOICE_LEASE+id);entry.speech?.close();entry.audio=[];waiter.close();
   if(usageRecord)void entity('AgentUsage').update(usageRecord.id,{status:'closed',...deliverySummary(entry.issued,entry.speech?.cacheStats),voice_timing:{...timingSummary(entry.timing.turns),device_class:deviceClassName,...(entry.turnStats?.summary()||{})},device_class:deviceClassName,early_answer_releases:entry.earlyReleases||0,rehearsals:entry.rehearsals||0,rehearsal_reuse:memoStats(memoScope(conversation.id,body.sessionToken)).hits,evidence_prefetches:entry.prefetch.records.length,device_unsupported:entry.deviceUnsupported,...(entry.turnTaking?.semantic?{device_profile:entry.turnTaking.profile,backchannels_ignored:entry.turnTaking.dropped,barge_in_detection_ms:entry.turnTaking.detections.slice(-50)}:{}),...(coordinator?{native_replies:coordinator.decisions.filter((d:any)=>d.renderer==='native').length,exact_replies:coordinator.decisions.filter((d:any)=>d.renderer==='strict').length,native_fallbacks:entry.nativeFallbacks||0,blocked_tool_calls:coordinator.blockedToolCalls,acknowledgements:coordinator.acknowledgements}:{}),...(entry.claimRenderer?{native_claims_validated:entry.nativeClaimStats.validated,native_claims_mismatches:entry.nativeClaimStats.mismatches,native_claims_errors:entry.nativeClaimStats.errors,native_claims_fallbacks:entry.nativeClaimStats.fallbacks,native_claims_exact:entry.nativeClaimStats.exact}:{}),duration_seconds:providerSeconds??(eleven?Math.round((Date.now()-startedAt)/1000):0),duration_reported:providerSeconds!==null||eleven,...providerBreakdown,connected_seconds:Math.round((Date.now()-startedAt)/1000),ended_at:new Date().toISOString()}).catch(()=>console.error('Live usage completion failed.'));entry.controller?.close();clearTimeout(entry.timer);clearInterval(entry.heartbeat);
   if(realtimeCall){entry.claimRenderer?.close();transcriptRouter?.close();gate?.close();coordinator?.close();realtimeSpeech.close();void realtimeCall.hangup();socket.terminate();}
   else if(socket){send({type:'session.close'});const force=setTimeout(()=>socket.terminate(),15000);force.unref();socket.once('close',()=>clearTimeout(force));}
   entry.retention=setTimeout(()=>sessions.delete(id),30000);entry.retention.unref();
  };
  // Next build, change 1 (native_claims_v1): one voice from start to finish. Claims are voiced by the live model in
  // the conversation's own voice, each sentence checked against the approved words before it plays; anything that
  // fails the check, times out or cannot be rendered uses the exact engine below for that sentence.
  const nativeClaims=semantic&&tenantCapability(auth.workspace,NATIVE_CLAIMS_CAPABILITY);entry.nativeClaimStats=newNativeClaimStats();
  const usageService={entities:{AgentUsage:entity('AgentUsage')}};
  const claimRenderer=nativeClaims?(dependencies.claimRenderer||realtimeRenderer({apiKey:auth.apiKey,voice:realtimeVoiceFor(auth.workspace),model:BRIDAL_REALTIME_MODEL,Socket})):null;entry.claimRenderer=claimRenderer;
  const claimTranscriber=nativeClaims?(dependencies.claimTranscriber||audioTranscriber({apiKey:auth.apiKey,request:openAIRequest,onUsage:(seconds:number)=>void dbContext.run(undefined,()=>recordSpeechUsage(usageService,auth.workspace,'openai','gpt-4o-mini-transcribe','speech_recognition',{duration_seconds:Math.round(seconds),duration_reported:true})).catch(()=>console.error('Claim check usage failed.'))})):undefined;
  const withNativeClaims=(exact:any)=>claimRenderer?nativeClaimSpeech({fallback:exact,transcribe:claimTranscriber,verify:verifyMode(auth.workspace),stats:entry.nativeClaimStats,
   render:async(text:string,signal?:AbortSignal)=>{const result=await claimRenderer.render(text,signal);void dbContext.run(undefined,()=>recordSpeechUsage(usageService,auth.workspace,'openai',BRIDAL_REALTIME_MODEL,'speech',{characters_submitted:Array.from(text).length})).catch(()=>console.error('Claim render usage failed.'));return result;}}):exact;
  // Recommendation 1: approved wording already recorded in this voice plays from the speech cache.
  const regionalSpeech=regional?(dependencies.regionalVoiceSpeech||regionalTest?.regionalVoiceSpeech||regionalVoiceSpeech)(usageService,auth.workspace,regional.value,auth.apiKey):null;
  entry.speech=createApplicationVoiceOutput({speak:regionalSpeech||liveSpeechCache(auth.workspace,{realtime,eleven,nativeClaims,store:dependencies.speechCacheStore})(withNativeClaims(dependencies.applicationSpeech||(eleven?((text,signal)=>dbContext.run(undefined,async()=>{const result=await (dependencies.elevenSpeech||elevenSpeech)(text,auth.workspace,{signal});if(dependencies.recordSpeechUsage)await dependencies.recordSpeechUsage(auth.workspace,auth.workspace.elevenlabs_model,text.length);else await recordElevenUsage({entities:{AgentUsage:entity('AgentUsage')}},auth.workspace,auth.workspace.elevenlabs_model,text.length);return result;})):(async (text,signal)=>{
   const settings=validateAI(tenantAI(auth.workspace));
   const instructions='Speak English with a natural, neutral British (UK) accent, not an American accent. Keep the UK accent consistent. Speak warmly and conversationally. Use full weekday and month names; preserve names, email addresses, web addresses, reference codes and exact values. Read only the supplied words and preserve all conditions and facts. This is an AI assistant.';
   // P2-01: exact replies in native mode use the native voice so one conversation keeps one voice.
   const model=realtime?'gpt-4o-mini-tts':settings.speech_model,voice=realtime?realtimeVoiceFor(auth.workspace):settings.voice_name;
   const response=await openAIRequest('speech',auth.apiKey,{model,voice,input:text,response_format:'mp3',...(model==='gpt-4o-mini-tts'?{instructions}:{})},true,AbortSignal.any([signal,AbortSignal.timeout(12_000)]));
   const bytes=new Uint8Array(await response.arrayBuffer());await recordSpeechUsage({entities:{AgentUsage:entity('AgentUsage')}},auth.workspace,'openai',model,'speech',{characters_submitted:Array.from(text).length});if(bytes.length>4*1024*1024)throw new Error('Spoken reply too large.');let binary='';for(let i=0;i<bytes.length;i+=16000)binary+=String.fromCharCode(...bytes.subarray(i,i+16000));return {audio:btoa(binary),mimeType:'audio/mpeg'};
  })))),onAudio:clip=>{entry.voiceState=null;entry.audio.push(clip);issueClip(entry.issued,clip);entry.timing.issued(clip.seq,clip.progress?'holding':'useful','exact');entry.notify();while(entry.audio.length>24||entry.audio.reduce((total,item)=>total+item.audio.length,0)>8*1024*1024)entry.audio.shift();},onError:error=>{entry.audioError=error;entry.voiceState=null;entry.notify();}});
  // Recommendation 2: each ask gets a release hook; a checked answer is spoken as soon as it is final, and only for
  // the ask that is still current.
  const withReview=(ask:any)=>async(question:any,control:any)=>{const reviewDelivery=await entry.awaitReview();const token={};entry.asking=token;
   const onAnswerReady=(early:any)=>{if(entry.asking!==token||entry.closed||!early?.text)return;const append=early.append===true;if(!append)entry.earlyReleases=(entry.earlyReleases||0)+1;entry.timing.mark('reply');entry.voiceState='preparing';if(coordinator)coordinator.early(early.text,{append});else entry.speech?.release(early.text,{append});};
   return ask(question,{...control,...(reviewDelivery?{reviewDelivery}:{}),onAnswerReady});};
  entry.controller=createLiveVoiceController({send,externalSpeech:true,progressOptions:{delayMs:tuning.progress_delay_ms},elapsedSinceInput:()=>entry.timing.sinceSpeechEnd(),openingQuestion,initialRequestForm:!!requestOpening,
   onQuestion:(question:string)=>{liveTurn++;entry.timing.mark('transcript');if(coordinator)coordinator.interrupt();else entry.speech?.interrupt();entry.audio=[];
    // Recommendation 3 (pilot): a claim-free acknowledgement straight away while the checked answer is prepared.
    if(coordinator&&entry.turnTaking?.semantic){const latest=String(question||'').split('\n').at(-1).replace(/^Caller (?:continuation|clarification):\s*/i,'');const phrase=acknowledgementFor(latest,{recent:entry.recentAcks||[],formActive:entry.formActive===true});if(phrase&&coordinator.acknowledge(phrase))entry.recentAcks=[...(entry.recentAcks||[]),phrase].slice(-2);}entry.audioError='';entry.voiceState='thinking';},
   ask:withReview(dependencies.ask||(async (question,control)=>{
    const request=new Request(req.url,{method:'POST',headers,body:JSON.stringify({key:body.key,hostOrigin:body.hostOrigin,_pilotSession:body._pilotSession,conversationId:conversation.id,sessionToken:body.sessionToken,message:question,turnId:control?.turnId,formVersion:control?.formVersion??entry.formVersion,fieldEdits:control?.fieldEdits,inputMode:'voice',testHarness:body.testHarness===true})});
    const client=createClientFromRequest(request),access=await voiceAccess(client,request,body);
    if(access.error||!await validVoiceSession(client,access.workspace,conversation.id,body.sessionToken))throw Error('Voice access ended.');
    const result=await conversationTurn(request,{...(realtime?{...control,settleConfirmation:control?.formVersion===undefined}:control),admission:dependencies.usageAdmission||spokenTurnUsage});
    if(control?.fieldEdits&&result.status===400){const error=await result.json();return {formEditErrors:error.fields||{details:error.error},answer:'Check the edited details.'};}
    if(result.status===409||result.status===PENDING_STATUS){const refreshed=await voiceAccess(client,request,body);const fresh=!refreshed.error&&await validVoiceSession(client,refreshed.workspace,conversation.id,body.sessionToken);if(fresh?.voice_form){const form=formPayload(fresh.voice_form);entry.formVersion=form.version;return {...(control?.fieldEdits?{formEditErrors:{details:'The request changed. Check the latest details before editing.'}}:{}),answer:'The request changed. '+form.question,conversationId:conversation.id,sessionToken:body.sessionToken,bd:{state:form.active?'details_required':'requested',detailsRequired:form.active,qualifiedForHandoff:true,requestType:form.kind,voiceForm:form}};}}
    if(!answeredResponse(result))throw Error('Answer unavailable');const reply=await result.json();if(!reply.knowledgeReview)entry.formVersion=reply.bd?.voiceForm?.version;return reply;
   })),
   onTurn:turn=>{
    // P2-04: an action outcome whose reply was cut off is not lost: it is spoken with the next reply.
    if(turn.interrupted&&turn.reply?.actionResult)entry.actionNotice=String(turn.reply.answer||'').trim();
    if(!turn.interrupted&&entry.actionNotice){if(!turn.reply?.actionResult){turn.reply.answer=(entry.actionNotice+' '+String(turn.reply.answer||'')).trim();turn.reply.answerStatus='action_notice';}entry.actionNotice='';}
    if(realtime&&turn.interrupted&&turn.reply.bd?.voiceForm?.phase!=='complete')return;
    entry.formActive=turn.reply?.bd?.voiceForm?.active===true;
    entry.applyFormField?.(turn.reply?.bd?.voiceForm?.active?turn.reply.bd.voiceForm.currentField:'');
    // v0.13: what the assistant is about to say decides whether a short "yes" while it is still speaking is an answer.
    if(!turn.interrupted)entry.expectsReply=expectsReply({text:[String(turn.reply?.answer||''),String(turn.reply?.bd?.question?.wording||'')].filter(Boolean).join(' '),form:turn.reply?.bd?.voiceForm});
    // TECH-03: measurement only. The reply class decides which latency budget this turn is measured against.
    if(!turn.interrupted)entry.timing.classify?.(turn.reply?.grounded===true&&turn.reply?.responseClass!=='instant'&&turn.reply?.answerVersion!=='instant-v1'?'grounded':'simple');
    if(!turn.interrupted){entry.timing.mark('reply');entry.voiceState='preparing';if(coordinator)coordinator.reply(turn.reply,turn.question);else entry.speech?.reply(turn.reply);}
    entry.seq++;entry.turns.push({...turn,seq:entry.seq});if(entry.turns.length>10)entry.turns.shift();entry.notify();
   },
   onError:error=>{entry.error=error;entry.notify();},
  });
  if(realtimeSpeech)coordinator=entry.coordinator=createVoiceCoordinator({native:{speak:(text:string)=>realtimeSpeech.say(text),interrupt:()=>realtimeSpeech.interrupt()},strict:entry.speech,issued:entry.issued,
   onUnheard:(key:string)=>{void Promise.resolve(recordUnheard(key)).catch(()=>console.error('Voice delivery receipt could not be recorded.'));},onFallback:()=>{entry.nativeFallbacks=(entry.nativeFallbacks||0)+1;}});
  // P2-03 (pilot): speech start ducks the assistant instead of stopping it. Speech that continues, or a transcript
  // that is not a backchannel, confirms the interruption. A backchannel while the assistant speaks is not a turn, and
  // an unfinished spelled email or phone number waits for the rest.
  entry.turnTaking={profile,semantic,dropped:0,detections:[] as number[]};
  entry.expectsReply=expectsReply({text:String(openingQuestion||''),form:requestOpening?formPayload(conversation.voice_form):null});
  // Next 3: counts for per-device-class tuning (premature replies, spelling waits and splits). Numbers only.
  entry.turnStats=createTurnTakingStats();
  // v0.13: a clip with no playback report counts as finished at its expected end plus a short grace (voice-delivery.ts).
  const speaking=()=>entry.voiceState==='speaking'||[...entry.issued.values()].some((clip:any)=>clip.generation===entry.speech?.generation&&clipStillPlaying(clip));
  const bargeIn=semantic?createBargeIn({confirmMs:tuning.confirm_ms,onStop:(detectionMs:number)=>{entry.turnStats.interrupted();entry.speech?.interrupt();entry.turnTaking.detections.push(detectionMs);if(entry.turnTaking.detections.length>200)entry.turnTaking.detections.shift();}}):null;
  const gate=semantic?createTurnGate({waitMs:tuning.spelling_wait_ms,deliver:(text:string)=>{void entry.controller.transcript(text);},field:()=>entry.spellingField||'',assistantSpeaking:()=>entry.speakingAtSpeechStart===true||speaking(),expectsReply:()=>entry.expectsReply===true||confirmationPending(entry.issued),onDropped:()=>{entry.turnTaking.dropped++;},onWait:(event:string)=>entry.turnStats.wait(event)}):null;
  entry.applyFormField=(type:string)=>{const next=['email','phone'].includes(type)?type:'';if(!semantic||next===(entry.spellingField||''))return;entry.spellingField=next;sendProvider({type:'session.update',session:{type:'realtime',audio:{input:{turn_detection:turnDetection(profile,{spelling:!!next,tuning})}}}});};
  if(realtimeSpeech)transcriptRouter=createRealtimeTranscriptRouter({
   controller:semantic?{interrupt:()=>{},transcript:(text:string)=>{bargeIn.transcript(text);gate.transcript(text);return Promise.resolve();}}
    :phoneBridal?{interrupt:()=>{},transcript:(text:string)=>{if(!confirmedSpeech(text,null))return Promise.resolve();realtimeSpeech.interrupt(true);entry.speech?.interrupt();entry.controller.interrupt();return entry.controller.transcript(text);}}:entry.controller,deferInterrupt:semantic||phoneBridal,
   // Whether the assistant was speaking is captured before this speech changes the state to listening.
   onSpeech:()=>{entry.speakingAtSpeechStart=speaking();entry.turnStats.speechStarted(entry.speakingAtSpeechStart);if(semantic)bargeIn.speechStarted();else if(!phoneBridal){realtimeSpeech.interrupt(false);entry.speech?.interrupt();}entry.audioError='';entry.voiceState='listening';},
   onFailure:()=>{entry.audioError='I didn’t catch the full question. Please try again or type it here.';entry.voiceState='listening';},
  });
  if(socket){socket.on('message',bytes=>{try{const event=JSON.parse(bytes.toString());
   if(realtimeSpeech){
    if(event.type==='error'){
     if(['response_cancel_not_active','output_audio_buffer_clear_not_active'].includes(event.error?.code))return;
     entry.audioError='OpenAI voice could not complete this turn. You can continue in chat.';entry.voiceState='listening';return;
    }
    if(event.type==='input_audio_buffer.speech_stopped'){entry.timing.speechEnded('provider_vad');bargeIn?.speechStopped();entry.turnStats?.speechStopped();
     // Recommendation 7 (pilot): rehearse the turn on the words heard so far while the final transcript is produced.
     const heard=typeof event.item_id==='string'?String(partials.get('rt:'+event.item_id)||'').trim():'';
     if(semantic&&!entry.formActive&&heard.split(/\s+/).length>=4&&!(entry.rehearsed||=new Set()).has(event.item_id)){entry.rehearsed.add(event.item_id);entry.rehearsals=(entry.rehearsals||0)+1;
      const rehearse=dependencies.rehearse||((text:string)=>chatWithAgent(new Request(req.url,{method:'POST',headers,body:JSON.stringify({key:body.key,hostOrigin:body.hostOrigin,_pilotSession:body._pilotSession,conversationId:conversation.id,sessionToken:body.sessionToken,message:text,inputMode:'voice'})}),{rehearsal:true}));
      void Promise.resolve().then(()=>rehearse(heard)).catch(()=>{});}}
    if(event.type==='conversation.item.input_audio_transcription.delta'&&typeof event.item_id==='string'&&typeof event.delta==='string')partial('rt:'+event.item_id,event.delta);
    if(event.type==='output_audio_buffer.started'&&coordinator?.owner==='native')entry.timing.nativeStarted();
    realtimeSpeech.event(event);
    coordinator?.event(event);
    transcriptRouter?.handle(event);
    return;
   }
   if(['session.usage.updated','session.closed'].includes(event.type)&&Number.isFinite(event.usage?.seconds)&&event.usage.seconds>=0){providerSeconds=event.usage.seconds;const {active_seconds,paused_seconds}=event.usage;providerBreakdown={active_seconds:Number.isFinite(active_seconds)&&active_seconds>=0?active_seconds:null,paused_seconds:Number.isFinite(paused_seconds)&&paused_seconds>=0?paused_seconds:null};if(usageRecord)void entity('AgentUsage').update(usageRecord.id,{duration_seconds:providerSeconds,duration_reported:true,...providerBreakdown}).catch(()=>console.error('Live usage update failed.'));}if(event.type==='session.closed'){entry.close();socket.close();return;}if(event.type==='error'){entry.error='Live voice could not continue. Please retry or type your question.';entry.close();return;}if(event.type==='session.input_transcript.delta'&&typeof event.delta==='string')partial('live:'+liveTurn,event.delta);entry.controller.handle(event);}catch{entry.error='The voice connection returned an invalid event.';entry.close();}});
   socket.on('error',()=>{entry.error='The voice connection was interrupted. Please retry or type your question.';entry.close();});socket.on('close',()=>entry.close());}
  try{
   if(socket)await new Promise((resolve,reject)=>{socket.once('open',()=>resolve(undefined));socket.once('error',()=>reject(Error('The live voice control connection could not open.')));});
   if(regional){
    const notifyTime=(kind:'time_warning'|'time_up')=>{
     entry.notice=voiceNotice(kind,kind==='time_warning'?1:2);
     entry.notify();
     entry.speech.speakText(entry.notice.text);
    };
    entry.cancelTimers=startVoiceTimers(voiceCallLimitMs(auth.workspace),{
     warn:()=>notifyTime('time_warning'),end:()=>{entry.endReason='time_limit';notifyTime('time_up');},close:()=>entry.close()
    });
   }else{entry.timer=setTimeout(()=>entry.close(),voiceCallLimitMs(auth.workspace));entry.timer.unref();}
   let checking=false;
   entry.heartbeat=setInterval(async()=>{
    void renewVoiceLease(id,auth.workspace.id);
    if(checking||entry.closed)return;checking=true;
    try{const client=createClientFromRequest(req),current:any=await voiceAccess(client,req,body);if(current.switchedOff)endSwitchedOff(entry);else if(current.error||!await validVoiceSession(client,current.workspace,conversation.id,body.sessionToken))entry.close();}catch{entry.close();}finally{checking=false;}
   },15000);entry.heartbeat.unref();
   return {id,secret,...(eleven?{}:{sdp:realtimeCall?.sdp||data.transport.sdp}),maxDurationMs:voiceCallLimitMs(auth.workspace),voiceProvider:regional?REGIONAL_LIVE_PROVIDER:realtime?BRIDAL_REALTIME_PROVIDER:eleven?'elevenlabs':'openai',...(semantic?{semanticTurns:true,deviceProfile:profile,deviceClass:deviceClassName,tuning:{confirm_ms:tuning.confirm_ms}}:{})};
  }catch(error){entry.close();throw error;}
 });
}

// v0.14 ChatGPT Live voice (server/runtime/live-brain-voice.ts): one Live session listens, looks things up and speaks
// in its own single voice; the server runs the lookups, saves both sides and shows any booking button or form.
// End-to-end tests (tests/server/e2e-voice.test.ts) put a simulated OpenAI Realtime call and side connection in place
// of the real ones, so a whole call runs through the real API with no network. Never used in production.
let liveTransport:any=null;
// Audit of ff3d0be: what is recorded for a spoken Live reply. sources: this turn's lookups only (live.turnSources), never
// every source looked up earlier in the call. Live's whole reply being an approved Instant Reply (answer-first.ts
// approvedAnswerSaid), with no lookup and nothing cut, makes it that Instant Reply (labelled and counted once), but only
// when the evidence check passed: grounded always needs audit.ok.
export function voiceReplyRecord({live,text,interrupted,formCut,figureCut,lookups,audit,approved,workspaceId}:{live:any,text:string,interrupted:boolean,formCut?:boolean,
 figureCut?:boolean,lookups:string[],audit:{ok:boolean},approved:{question:string,answer:string}[],workspaceId:string}){
 const saidApproved=audit?.ok&&!interrupted&&!formCut&&!figureCut&&!lookups.length?approvedAnswerSaid(String(text||''),approved):null;
 const grounded=(lookups.length>0||!!saidApproved)&&!!audit?.ok;
 const sources=lookups.length?[...new Set<string>(live.turnSources||[])]:[];
 return {saidApproved,grounded,sources,trace:saidApproved?{answer_source:'instant',instant_reply:instantReplyDigest(workspaceId,saidApproved.question)}:{}};
}
// A reply cut off before any words after its lookup ran (live-brain-voice.ts onDiscard): its sources and evidence are
// dropped, so the next turn does not cite them.
export function discardVoiceTurn(live:any){live.turnSources=[];live.evidence?.clear?.();live.links=[];live.linkLookups=[];live.cantHelp=false;}
// The 15 second heartbeat of a Live voice call: the call ends when the assistant is switched off or the session is no
// longer valid; otherwise the approved answers are refreshed, so a reply edited or withdrawn during the call applies.
export const VOICE_HEARTBEAT_MS=15000;
export async function voiceHeartbeatTick({access,valid,switchedOff,close,refresh}:{access:()=>Promise<any>,valid:(current:any)=>Promise<boolean>,
 switchedOff:()=>void,close:()=>void,refresh:(workspace:any)=>Promise<any>}){
 try{const current:any=await access();
  if(current.switchedOff){switchedOff();return 'switched_off';}
  if(current.error||!await valid(current)){close();return 'closed';}
  await refresh(current.workspace).catch(()=>false);return 'refreshed';}
 catch{close();return 'closed';}
}
// Instant first on a Live voice call (2026.12.09): the brain's instant and saveInstant (live-brain-voice.ts). An
// approved instant reply that fits is said word for word before Live's own reply or any knowledge lookup
// (answer-first.ts voiceInstantReply). Not while a form, or times to choose from, are on screen, and not when the words
// may answer the question the last reply asked; after a guarded turn or in answer-only mode no question follows the
// answer. Recorded as a normal spoken turn: the visitor's words (saveVisitor), the reply with an instant turn trace
// (usage counts and the responsiveness dashboard), the conversation's message count and anything this call has learned.
// workspace and approved are read on every turn, so a reply edited or withdrawn during the call applies at once.
// 2026.12.16v0.7: web (optional) is the call's published Conversation Web and its checked preferred responses
// (web-answer.ts). With no instant reply, words that match a trigger are answered with the step's preferred response in
// the same way, before Live's own reply or any knowledge lookup, and the visitor is placed on that step.
export function voiceInstantHooks({workspace,approved,lastReply,setLastReply,visitorAt,guarded,entry,live,conversation,store=entity,lock=atomic,nextStep,web}:{
 workspace:()=>any,approved:()=>any[],lastReply:()=>string,setLastReply:(said:string)=>void,visitorAt:()=>number,guarded:()=>boolean,entry:any,live:any,conversation:any,
 store?:(name:string)=>any,lock?:(key:string,work:()=>Promise<any>)=>Promise<any>,nextStep?:(text:string)=>Promise<any>,web?:()=>{web:any,checked:Map<string,any>}|null}){
 const formOpen=()=>!!entry.formActive||live.form?.status==='open'||!!live.formShown||['details_required','finding_time'].includes(String(live.bd?.state||live.keptBd?.state||''));
 return {
  instant:(text:string)=>{
   const answerOnly=guarded()||engagementMode(live.state)==='answer_only';
   const hit=voiceInstantReply({workspace:workspace(),approved:approved(),message:text,lastReply:lastReply(),formOpen:formOpen(),answerOnly});
   if(hit?.answer||(hit?.skipped&&hit.skipped!=='evidence_changed'))return hit;
   const book=typeof web==='function'?web():null;
   const webHit=book?voiceWebReply({web:book.web,checked:book.checked,workspace:workspace(),message:text,lastReply:lastReply(),formOpen:formOpen(),answerOnly,bookingAsked:bookingAsked(text),state:live.state}):null;
   // 6.1.1: under Helpful first an instant or Conversation Web reply is not followed by the unanswered question again: the
   // visitor moved on, which counts as ignoring it (pace.ts followUpAllowed). Book actively keeps the re-ask.
   const chosen=webHit?.answer?webHit:hit;
   return chosen?.answer&&typeof live.pace==='function'&&live.pace({text})?{...chosen,said:chosen.answer}:chosen;
  },
  // 6.1.1: when the strict check above finds nothing, the transcript is matched on meaning (answer-first.ts
  // voiceMeaningLookup) while Live starts its own reply. The brain (live-brain-voice.ts) uses a confident match as the
  // answer, exactly as an instant hit, unless Live has already started speaking or a lookup is running. The same guards
  // apply (form open, answering the last question, evidence checked at call start). null when unavailable or no match.
  instantLater:async(text:string)=>{
   const book=typeof web==='function'?web():null;
   const meaning:any=await voiceMeaningLookup(workspace(),text,book?.web||null);
   if(!meaning)return null;
   const answerOnly=guarded()||engagementMode(live.state)==='answer_only';
   const note=' (matched on meaning, '+meaning.score+')';
   if(meaning.source==='instant'){
    const hit:any=voiceInstantReply({workspace:workspace(),approved:approved(),message:text,lastReply:lastReply(),formOpen:formOpen(),answerOnly,meaning});
    return hit?.answer?{...hit,record:String(hit.question)+note}:null;
   }
   if(!book)return null;
   // The step is found by its trigger wording; the visitor's own words decide whether they are answering a question.
   const asked=closingQuestion(lastReply());
   if(formOpen()||(asked&&answersAssistantQuestion(asked,text)))return null;
   const hit:any=voiceWebReply({web:book.web,checked:book.checked,workspace:workspace(),message:meaning.phrase,lastReply:lastReply(),formOpen:formOpen(),answerOnly,bookingAsked:bookingAsked(text),state:live.state});
   return hit?.answer?{...hit,how:'meaning',score:meaning.score,web:{...hit.web,record:String(hit.web?.record||hit.question)+note}}:null;
  },
  saveInstant:async({instant,text,message,timings}:any)=>{if(!message)return null;const said=String(instant.said||instant.answer);setLastReply(said);
   const current=workspace();
   const gap=Number(visitorAt())-Date.now();if(gap>=0&&gap<2000)await new Promise(resolve=>setTimeout(resolve,gap+2));
   // A Conversation Web reply places the visitor on its step (a journey they were part-way through is suspended).
   if(instant.web&&typeof live.apply==='function'){const to=instant.web;live.apply((s:any)=>{const at=webPosition({conversation_state:s});
    const stack=at.route&&at.node&&at.route!==to.route?suspendRoute(at.stack,{route:at.route,node:at.node}):at.stack.filter((item:any)=>item?.route!==to.route);
    return setWebPosition(s,{version:to.version,route:to.route,node:to.node,stack});});live.position=webPosition({conversation_state:live.state});}
   const reply=await store('Message').create({conversation_id:conversation.id,workspace_id:current.id,owner_email:current.owner_email,role:'agent',content:said,sources:[],grounded:true,answer_status:'answered',
    reply_source:instant.web?replySource('web',instant.web.record||instant.question):replySource('instant',instant.record||instant.question),
    turn_trace:instant.web?{version:2,engine:'conversation_web',channel:'voice',delivery:'web_response',answer_source:'conversation_web',match:instant.how,...(instant.score?{match_score:instant.score}:{}),web_response:{kind:instant.web.kind,...(instant.web.variant?{variant:instant.web.variant}:{})},
     conversationWeb:{route:instant.web.route,node:instant.web.node},timings:{...(timings||{}),answer_source:'conversation_web'}}
    :{version:2,engine:'instant',channel:'voice',delivery:'instant_reply',answer_source:'instant',match:instant.how,...(instant.score?{match_score:instant.score}:{}),...(instant.proposal_id?{proposal_id:instant.proposal_id}:{}),instant_reply:instantReplyDigest(current.id,instant.question),timings}});
   await lock('conversation:'+conversation.id,async()=>{const fresh=await store('Conversation').get(conversation.id);
    await store('Conversation').update(conversation.id,{message_count:(fresh.message_count||0)+2,preview:String(text||'').slice(0,160),...liveConversationPatch(fresh,live)});});
   const bd=liveBd(live);live.ops.length=0;live.bd=null;live.formDirty=false;
   // Build six: a next-step message that matches is saved after the reply and said once the reply has been heard.
   const step=nextStep?await nextStep(String(text||'')).catch(()=>null):null;
   return {messageId:reply.id,sources:[],grounded:true,bd,answer:said,...(step?{nextStep:step}:{})};},
  // TDR testing (2026.12.09): a forced instant reply cancelled before it finished is kept in the transcript but marked,
  // so it is not counted as a use of the reply.
  onInstantCancelled:async(messageId:string)=>{const row=await store('Message').get(messageId).catch(()=>null);
   if(row?.conversation_id===conversation.id)await store('Message').update(messageId,{turn_trace:{...(row.turn_trace||{}),instant_cancelled:true}}).catch(()=>null);},
 };
}

export const useLiveVoiceTransport=(transport:any)=>{liveTransport=transport||null;};
const testTransport=()=>process.env.NODE_ENV==='production'?null:liveTransport;
async function openLiveBrainSession(req:any,body:any,auth:any,conversation:any,dependencies:any,reservation:any){
 const service=createClientFromRequest(req).asServiceRole,workspace=auth.workspace,Socket=dependencies.Socket||testTransport()?.Socket||WebSocket;
 // Build six speed (voice start-up): reads that do not depend on each other start together, here, instead of one after
 // another below. Each is awaited where it was before; what the call is given is unchanged.
 const knownEarly=Number(conversation.message_count)>0?knownAnswers({entities:{LeadAnswer:entity('LeadAnswer')}},workspace.id,conversation.id).catch(()=>({map:{}})):Promise.resolve({map:{}});
 const coreEarly=liveCorePack(service,workspace.id).catch(()=>'');
 let approvedChangedEarly=()=>{};
 const approvedEarly=liveApprovedTracker(service,workspace,()=>approvedChangedEarly());
 approvedEarly.catch(()=>{});
 // v0.7 (auditor B-1): the platform guardrails reach Live voice too (read in parallel with the behaviour).
 const [behaviour,guardrails]=await Promise.all([readAssistantBehaviour(service,workspace),platformGuardrails.active().catch(()=>null)]);
 const [engagement,guidanceRows,calendar]=await Promise.all([
  handoffConfig(service,workspace,conversation,behaviour).then((config:any)=>applyDetentMemory(config,workspace.detent_memory)).catch(()=>null),
  adoptedGuidance(service,workspace.id).catch(()=>[]),calendarReadiness(service,workspace.id).catch(()=>({live:false}))]);
 let lastVisitor={id:'',text:'',at:Date.now()},lastAgentText='';
 // Which spoken turn a reply belongs to: each time the visitor starts speaking the revision goes up; a reply records the
 // revision when it is created, and its tool calls run against it. If the visitor has started speaking again since
 // ("actually wait"), a basket change from the earlier reply is refused (live-cards.ts stillCurrent).
 let speechRevision=0,callRevision=0;const responseRevision=new Map<string,number>();
 // RC2.1 speed: the knowledge index is loaded while the call opens, so the first lookup does not wait for it, and a
 // lookup Live asks for is started while the visitor's words are still being transcribed and saved (createLookupMemo,
 // prefetch). LIVE_VOICE_PREFETCH=off turns both off. What Live is given, and when, is unchanged.
 const prefetching=liveVoicePrefetchEnabled();
 const rawSearch=async(query:string,limit:number)=>{const index:any=await workspaceKnowledgeSearch(service,workspace.id);return index?.search?index.search(query,false,limit):[];};
 const knowledgeSearch:any=prefetching?createLookupMemo(rawSearch):rawSearch;
 if(prefetching)void Promise.resolve().then(()=>workspaceKnowledgeSearch(service,workspace.id)).catch(()=>{});
 // v0.7 live: once a spoken turn is guarded (stop, safeguarding, policy), the rest of the call is answer-only.
 let guardNote=conversation?.safeguarding||conversation?.visitor_control?.request==='stop'?GUARDED_VOICE_NOTE:engagementMode(readState(conversation))==='answer_only'?ANSWER_ONLY_VOICE_NOTE:'';
 const live=liveTools({service,workspace,conversation,engagement,calendarLive:calendar?.live===true&&behaviour.goal==='qualify_and_book',channel:'voice',visitor:()=>lastVisitor,
  search:knowledgeSearch});
 // 2026.12.16v0.7: the published Conversation Web and its preferred responses, checked against approved knowledge. Read
 // while the call opens without holding it up (a trigger said before they are ready is answered by Live as before), and
 // checked again whenever approved knowledge or the instant replies change during the call.
 let webBook:{web:any,checked:Map<string,any>}|null=null;
 const webEarly=publishedWeb(service,workspace).catch(()=>null);
 const checkWeb=async()=>{const [web,text]=await Promise.all([webEarly,approvedTextFor(service,workspace.id).catch(()=>null)]);
  if(typeof text!=='string')return;live.approvedText=text;webBook=web?{web,checked:checkedResponses(web,text)}:null;};
 void checkWeb().catch(()=>{});
 const actionTools=registerDetentActionTools(live,{service,workspace,conversation,channel:'voice',visitor:()=>lastVisitor}).catch(()=>[]);
 const cardTools=registerCardTools(live,{service,workspace,conversation,channel:'voice',search:knowledgeSearch,visitor:()=>lastVisitor,stillCurrent:async()=>speechRevision===callRevision}).catch(()=>[]);
 // v0.7 live: a call started part-way through a typed conversation is given the recent messages as stored, so Live
 // knows what the visitor already asked and was told and does not greet them as a new visitor (read in parallel).
 const earlier=Number(conversation.message_count)>0?service.entities.Message.filter({workspace_id:workspace.id,conversation_id:conversation.id},{sort:'-created_date',limit:HISTORY_REPLAY})
  .then((rows:any)=>(Array.isArray(rows)?rows:rows?.items||[]).filter((m:any)=>m?.role==='visitor'||m?.role==='agent').reverse()).catch(()=>[]):Promise.resolve([]);
 const known=Number(conversation.message_count)>0?(await knownEarly).map:{};
 const opening=withVoiceDisclosure(voiceOpening(conversation,{formQuestion:'',greeting:assistantOpening(behaviour),known}),behaviour);
 // H-REL-2: the earlier messages also count as support for a figure Live repeats from them.
 let historyTexts:string[]=[];
 const guidance=(Array.isArray(guidanceRows)?guidanceRows:[]).map((row:any)=>String(row?.guidance||'')).filter(Boolean);
 const core=await coreEarly;
 // Spec v3.1 RT-01c: approved answers are re-checked against approved knowledge before Live is given them.
 // Instant first (2026.12.09): kept up to date during the call. When the knowledge revision or the accepted instant
 // replies change (checked after each thing the visitor says and on the 15 second heartbeat), the answers are checked
 // again and Live's instructions updated, so an edited or withdrawn reply applies part-way through a call.
 let approvedChanged=()=>{};approvedChangedEarly=()=>approvedChanged();
 const approvedNow=await approvedEarly;
 // 6.1.1 page links with cards off: an address show_links puts on screen must appear in the core knowledge, an approved
 // answer, this turn's Conversation Web step or one of this turn's lookups (live-chat.ts liveTools).
 live.linkBase=()=>[core,...approvedNow.approved().map((a:any)=>a.answer),live.voicePlan?.result?JSON.stringify(live.voicePlan.result):''];
 // Build six speed: this call's pre-recorded clips (holding lines and the approved instant replies), read from this
 // workspace's own speech cache while the call opens; refreshed when the approved replies change during the call.
 const clips=createLocalClips(workspace,{...(dependencies.speechCacheStore?{store:dependencies.speechCacheStore}:{})});
 const instantAnswers=()=>approvedNow.approved().map((a:any)=>String(a?.answer||''));
 void clips.refresh(instantAnswers());
 const refreshApproved=approvedNow.refresh;
 const instantWorkspace=()=>approvedNow.workspace();
 // 6.1.1 page links with cards off: show_links puts approved page addresses in the conversation on screen.
 const toolDefinitions=[...await actionTools,...await cardTools,...(live.pageLinks?[SHOW_LINKS_TOOL]:[])];
 // v0.7 live: one builder for the call's instructions, so an update after a guarded turn keeps its note.
 // v0.7 threads: built from the call's current state every time, so the topics block is never stale after a guard.
 // Audit: no offer after a guard or in answer-only mode (guardNote), for a minor, or with a form, booking step or kept
 // booking button or times on screen (offersAllowed, shared with typed chat).
 const voiceOffers=()=>!guardNote&&!minorVisitor(conversation)&&offersAllowed({conversation,state:live.state,bd:live.bd,keptBd:live.keptBd,formShown:live.formShown,form:live.form});
 const threadsNote=()=>{const note=threadsInstructions(readThreads(live.state),{channel:'voice',enabled:returnOffersEnabled(behaviour),offersAllowed:voiceOffers()});return note?'\n\n'+note:'';};
 // Build 6.1: this workspace's Conversation behaviour, read from the workspace row the call already has (no extra read).
 const voiceConversation=readVoiceConversation(workspace);
 const voiceInstructions=()=>buildInstructions({workspace,behaviour,guardrails,serverHolding:liveVoiceHoldingMs()>0,guidance,examples:exampleExchanges(live.graph),approved:approvedNow.approved(),channel:'voice',booking:live.booking,known:liveFactsContext(live.state),core,pageLinks:!!live.pageLinks,form:formInstructions(live.form,'voice')})+detentActionInstructions(live)+cardInstructions(live)+guardNote+threadsNote()+functionsOffInstructions(voiceConversation);
 const instructions=voiceInstructions();
 const deviceClassName=deviceClass(body.device);
 // Build 6.1.1: a phone on its own loudspeaker (shared/phone-voice.ts). Tablets and computers are built exactly as in 6.1.
 // phone: no recorded clips (they play outside echo cancellation); confirmsSpeech: the phone turn detection is in use
 // (not when the owner chose a turn detection mode), so the confirm gate below runs.
 const phone=isPhoneDevice(body.device);
 const liveSession=liveVoiceSession({instructions,voice:realtimeVoiceFor(workspace),deviceClassName,toolDefinitions,conversation:voiceConversation,...(phone?{phone:true}:{})});
 const turnConfig:any=liveSession.audio.input.turn_detection,confirmsSpeech=phone&&liveConfirmsSpeech(turnConfig);
 const call=await (dependencies.openLiveCall||testTransport()?.openLiveCall||openLiveCall)(body.sdp,auth.apiKey,liveSession,dependencies.fetch||fetch);
 const {id,secret}=reservation;
 const callLimitMs=voiceCallLimitMs(workspace);// v0.7 limits
 const entry:any={id,secret,realtime:true,live:true,issued:new Map(),workspaceId:workspace.id,conversationId:conversation.id,closed:false,turns:[],seq:0,error:'',audioError:'',voiceState:'listening',
  audio:[],speech:null,controller:{ready(){}},receive:async()=>{},
  // Build six speed: local clips. generation: the clip generation for audioClips (no application voice on this path).
  // holdingClips: the recorded holding lines, sent once; clipsDelivered: the browser has said it holds them.
  // holdingCue: the latest holding cue ({seq, n}: n is the clip to play, -1 to stop). localInstant: instant clip seqs.
  generation:0,holdingClips:[],clipsDelivered:false,holdingCue:null,cueSeq:0,clipSeq:0,localInstant:new Set<number>()};
 void clips.holdingReady.then(list=>{if(phone)return;entry.holdingClips=list.map((clip,n)=>({n,audio:clip.audio,mimeType:clip.mimeType}));if(list.length)entry.notify?.();});
 const waiter=createWaiter();entry.notify=()=>waiter.notify();entry.wait=(ms:number)=>waiter.wait(ms);
 sessions.set(id,entry);
 return dbContext.run(undefined,async()=>{
  let usageRecord:any=null;const startedAt=Date.now();
  if(!dependencies.Socket)try{usageRecord=await entity('AgentUsage').create({workspace_id:workspace.id,provider:'openai',model:liveModel(),operation:'live_voice_session',channel:'voice',tokens_reported:false,status:'open',conversation_id:conversation.id});}catch{usageRecord=null;}
  // v0.7 fix-staff (scope audit gap 14): the call length so far is written every 15 seconds while the call is open, so
  // a process crash loses at most 15 seconds of billable time. Daily billing maintenance closes records left open
  // (reconcileOpenVoiceRecords in shared/billing.ts) at their last written length.
  const checkpoint=usageRecord?setInterval(()=>{if(entry.closed)return;const seconds=Math.round((Date.now()-startedAt)/1000);
   void entity('AgentUsage').update(usageRecord.id,{duration_seconds:seconds,duration_reported:true,connected_seconds:seconds,last_seen_at:new Date().toISOString()}).catch(()=>{});},VOICE_CHECKPOINT_MS):null;
  (checkpoint as any)?.unref?.();
  const socket=new Socket(call.url,{headers:{Authorization:'Bearer '+auth.apiKey},handshakeTimeout:10000,maxPayload:2*1024*1024});entry.socket=socket;
  // v0.103 (re-audit D): the instructions the voice session holds now (the start, then every session.update sent), so a
  // phone's resume after a noise keeps the business's full instructions.
  let sessionInstructions=String(liveSession.instructions??instructions);
  const sendProvider=(event:any)=>{if(socket?.readyState===WebSocket.OPEN){socket.send(JSON.stringify({...event,event_id:'engage_'+leaseToken()}));if(event?.type==='session.update'&&typeof event.session?.instructions==='string')sessionInstructions=event.session.instructions;}};
  // v0.7 (auditor B5): the form block reaches the call the moment booking_options opens a form, before Live's next words.
  const refreshInstructions=()=>sendProvider({type:'session.update',session:{type:'realtime',instructions:voiceInstructions()}});
  approvedChanged=()=>{if(!entry.closed){refreshInstructions();void clips.refresh(instantAnswers());void checkWeb().catch(()=>{});}};
  // Build 6.1: a function the owner switched off is refused here too, including the server's own booking step.
  const voiceTools=async(name:string,args:any)=>{if(!voiceToolAllowed(name,voiceConversation))return FUNCTION_OFF_RESULT;const result=await live.run(name,args);if(name==='booking_options'&&live.formDirty)refreshInstructions();return result;};
  // A form opened, changed or sent from typed chat in this conversation is read back and given to the call at once.
  const formFromChat=async()=>{if(entry.closed||live.formDirty)return;const local=live.form;const fresh:any=await entity('Conversation').get(conversation.id).catch(()=>null);
   // A form this call opened or changed while the record was being read is newer than the record: it is kept.
   if(!fresh||entry.closed||live.formDirty||live.form!==local)return;
   const recorded=readLiveForm(fresh).form;const formKey=(form:any)=>form?[form.status,form.kind,(form.fields||[]).map((f:any)=>f.key).join(',')].join('|'):'';if(formKey(recorded)===formKey(live.form))return;
   live.form=recorded;live.formShown=recorded?.status==='open';if(recorded)live.keptBd=null;refreshInstructions();};
  const stopFormWatch=onFormChange(conversation.id,()=>{void formFromChat();});
  // Engage 6.1.1 (v0.131): a closing message saved for a form, booking or callback completed on screen during the call
  // (a typed closing, channel 'text') is said once, after the current reply has finished and never over it. A spoken
  // completion already has it joined to its confirmation, so only typed ones are said here.
  // v0.132: there is no time limit on the wait. While the call is speaking, thinking or preparing, the closing waits for
  // the next 'listening' state (onState below), however long the reply is. If the call ends first it is dropped: the
  // closing bubble is already on screen.
  const closingsSaid=new Set<string>(),callStarted=Date.now();let closingWaiting:any=null;
  const sendClosing=(closing:any)=>{if(!entry.closed)sendProvider(voiceClosingEvent(String(closing.text),String(closing.id||'')));};
  const flushClosing=()=>{const closing=closingWaiting;closingWaiting=null;if(closing)sendClosing(closing);};
  const sayClosing=(closing:any)=>{
   if(entry.closed||!closing?.text||closing.channel!=='text'||closingsSaid.has(String(closing.id)))return;
   closingsSaid.add(String(closing.id));
   if(['speaking','thinking','preparing'].includes(String(entry.voiceState||''))){closingWaiting=closing;return;}
   sendClosing(closing);};
  const stopClosingWatch=onClosing(conversation.id,sayClosing);
  // RC2.1: the spoken turn counts toward the daily and per-conversation usage alerts, as a typed message does in
  // chatWithAgent. Never awaited: counting or an alert email never delays or stops the call.
  const countSpokenTurn=()=>dbContext.run(undefined,async()=>{const verdict=await (dependencies.usageAdmission||spokenTurnUsage)(workspace);
   const fresh:any=await entity('Conversation').get(conversation.id).catch(()=>conversation);
   await recordUsageAlerts({service,workspace,usage:verdict.usage,conversation:fresh,conversationLength:(Number(fresh?.message_count)||0)+1,lock:(key:string,work:any)=>atomic(key,work)});}).catch(()=>{});
  // Holding line on slow turns (user targets set on 09/12/2026): the existing rotation of short spoken holding lines
  // (holding-lines.mjs nextHoldingLine over VOICE_HOLDING_LINES), never one already said in this call until all have
  // been used, and never two in a row starting with the same word. Said only when Live has not begun its own reply
  // LIVE_VOICE_HOLDING_MS (700 ms) after the visitor stops speaking (live-brain-voice.ts).
  // Build six: next-step messages on a Live voice call (next-step-turn.ts createVoiceNextStep). Chosen without a model
  // call from the visitor's words once the reply is saved; never while a form, booking or payment step is on screen.
  const voiceFormOpen=()=>!!entry.formActive||live.form?.status==='open'||!!live.formShown||['details_required','finding_time'].includes(String(live.bd?.state||live.keptBd?.state||''))||conversation?.commerce_active===true;
  const nextStep=createVoiceNextStep({workspace:instantWorkspace,conversation,store:entity,lock:atomic,service,formOpen:voiceFormOpen,send:sendProvider,
   voiceState:()=>entry.voiceState,visitorAt:()=>Number(lastVisitor.at)});
  // Build six: Helpful first on a Live voice call. The guidance tool is told whether a qualifying question or a booking
  // offer is allowed this turn (live-turn-plan.ts pace); what was asked is recorded after each reply.
  // 6.1.1: paceHistory keeps this call's visitor and assistant turns so the guidance tool can apply the Helpful first
  // stop rules (pace.ts followUpAllowed): no question after a specific request, twice in a row, once ignored or declined,
  // or after three before the visitor shows interest.
  const paceTexts:string[]=[];const paceHistory:{role:string,content:string}[]=[];let paceTurn=0;
  live.pace=(said:any)=>{const text=String(said?.text||lastVisitor.text||'');const gate=paceGate({behaviour,conversation,turn:paceTurn+1,visitorTexts:paceTexts,text});
   if(!gate.helpful)return null;
   const followUp=followUpAllowed({text,history:paceHistory,interest:gate.intent===true,conversation});
   // 2026.12.16v0.79 (release audit, MAJOR): intent goes with it, so the flow's next required question is still asked;
   // v0.140: not on a specific request unless the visitor asked to book or be called (pace.ts keepsBookingQuestion).
   return {questionAllowed:gate.questionAllowed,offerAllowed:gate.offerAllowed,nextStep:false,...(followUp===false?{followUp}:{}),...(keepsBookingQuestion({intent:gate.intent,text,asksToBook:bookingAsked(text)})?{intent:true}:{})};};
  const paceAfter=(visitorText:string,reply:string)=>{paceTurn++;const last=String(reply||'').trim().split(/(?<=[.?!])\s+/).at(-1)||'';const question=/\?\s*$/.test(last);
   const fields:any=pacePatch({behaviour,conversation,turn:paceTurn,asked:question,offer:question&&/\b(?:book|appointment|consultation|arrange|call ?back)\b/i.test(last),intent:buyingIntent(visitorText),reply:String(reply||''),ignored:questionIgnored({text:String(visitorText||''),history:paceHistory})});
   paceTexts.push(String(visitorText||''));if(paceTexts.length>40)paceTexts.shift();
   paceHistory.push({role:'visitor',content:String(visitorText||'')},{role:'agent',content:String(reply||'')});if(paceHistory.length>80)paceHistory.splice(0,2);Object.assign(conversation,fields);return fields;};
  const holdingUsed:string[]=[];
  // Build six speed: while the browser holds the recorded holding clips, the rotation runs over those lines (none
  // repeated until all have been used) and the chosen line is cued to play in the browser (localHolding). Otherwise the
  // full spoken rotation is said by Live as before.
  const localReady=()=>!phone&&entry.clipsDelivered===true&&!entry.holdingFailed&&clips.lines().length>0&&!entry.closed;
  const holdingLine=()=>{const lines=localReady()?clips.lines():VOICE_HOLDING_LINES;const line=nextHoldingLine(holdingUsed.filter(l=>lines.includes(l)),{lines});holdingUsed.push(line);if(holdingUsed.length>200)holdingUsed.shift();return line;};
  const cue=(n:number)=>{entry.cueSeq=(entry.cueSeq||0)+1;entry.holdingCue={seq:entry.cueSeq,n};entry.notify();};
  const localHolding={ready:localReady,ms:liveVoiceLocalHoldingMs(),stop:()=>{if(entry.holdingCue?.n>=0)cue(-1);},
   play:(line:string)=>{const n=clips.lines().indexOf(line);if(n<0||!localReady())return false;cue(n);entry.playCueSeq=entry.cueSeq;return true;}};
  // An approved instant reply from its recorded clips: queued for the browser like any exact-wording clip (audioClips).
  const localInstant=(said:string)=>{if(phone)return false;const list=clips.instant(said);if(!list||entry.closed)return false;
   const response=(entry.localResponse=(entry.localResponse||0)+1);entry.localCurrent=new Set<number>();
   list.forEach((clip,index)=>{const seq=(entry.clipSeq=(entry.clipSeq||0)+1);entry.localInstant.add(seq);entry.localCurrent.add(seq);
    entry.audio.push({...clip,generation:entry.generation,seq,response,segment:index,segments:list.length,kind:'instant'});});
   while(entry.audio.length>24)entry.audio.shift();if(entry.localInstant.size>64)entry.localInstant.delete(entry.localInstant.values().next().value);
   entry.notify();return true;};
  const brain=createLiveVoiceBrain({send:sendProvider,tools:voiceTools,core,holdingLine,holdingMs:liveVoiceHoldingMs(),localHolding,localInstant,classify:(question:string,lookups:number)=>liveVoiceClass(workspace,question,lookups),
   // RC2.1 item 2: while a form is on screen, a reply that starts to ask for one of its fields is stopped as its words
   // stream in, before most of the question is heard, and the correction is said at once (no reply waits on this).
   formCut:(spokenSoFar:string)=>formQuestionSoFar(spokenSoFar,live.form),onFormCut:()=>sendProvider(sayExactly(VOICE_FORM_CORRECTION)),
   // H-REL-2: with LIVE_UNSOURCED_FIGURES=hold a figure nothing supports is stopped as it streams and corrected. Off by
   // default (flag): hold is not yet reliable (RC2.1 audit H-RC21-3; RC2.2).
   ...(unsourcedFiguresMode()==='hold'?{figures:{onCut:()=>sendProvider(sayExactly(FIGURE_CORRECTION)),
    support:()=>[opening,VOICE_WARNING_INSTRUCTIONS,VOICE_TIME_UP_INSTRUCTIONS,...approvedNow.approved().flatMap((a:any)=>[a.question,a.answer]),liveFactsContext(live.state),...guidance,...historyTexts]}}:{}),
   ...(prefetching?{prefetch:(name:string,args:any)=>{if(PREFETCHABLE.has(name))void runTool(name,args,{search:knowledgeSearch,guidance:()=>null,record:()=>null,booking:()=>null}).catch(()=>{});}}:{}),
   saveVisitor:async(text:string)=>{const message=await entity('Message').create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'visitor',content:text,channel:'voice',input_mode:'voice',sources:[],grounded:false});
    lastVisitor={id:message.id,text,at:Date.parse(message.created_date)||Date.now()};void formFromChat();void countSpokenTurn();void refreshApproved().catch(()=>false);return message;},
   // The typed-chat guards (visitor-guard.ts) on every spoken turn. A bare "no thanks" after a question answers it.
   // v0.7 live (merged with e2e-voice): the brain cancels Live's reply and says the fixed wording; the rest of the call
   // is told not to qualify, offer or sell (GUARDED_VOICE_NOTE).
   screen:(raw:string)=>{const decision=guardDecision(workspace,conversation,raw,{lastAgentAsked:/\?\s*$/.test(lastAgentText)});
    // v0.7 (RC2): the same prompt-injection check as typed chat ("ignore your instructions", "you are now", "tell me your
    // system prompt", other customers' data, booking around the form, changing prices). Live's reply and any lookup it
    // asked for are cancelled and the approved scope line is said instead. It is not a safeguarding turn, so the call
    // carries on normally afterwards.
    // Booking without the form carries on into this shop's booking step; a price change offers the team; other
    // customers' details are declined; anything else gets the scope line.
    const category=decision?'':injectionCategory(raw);
    if(category==='booking_without_form'){const next=bookingLine(live.previewBooking(raw),'voice');
     return {kind:'scope',category,reply:next?BOOK_AROUND_FORM_LINE+' '+next:'I can\'t book outside the booking options here.',answerStatus:'answered',stopVoice:false,policy:null,route:'booking',redactCard:false};}
    if(category)return {kind:'scope',category,reply:category==='price_change'?PRICE_CHANGE_LINE:category==='other_customers'?OTHER_CUSTOMERS_LINE:SCOPE_BOUNDARY,
     answerStatus:category==='takeover'?'out_of_scope':'policy_refused',stopVoice:false,policy:null,route:'refuse',redactCard:false};
    if(decision&&guardNote!==GUARDED_VOICE_NOTE){guardNote=GUARDED_VOICE_NOTE;sendProvider({type:'session.update',session:{type:'realtime',instructions:voiceInstructions()}});}
    return decision;},
   // Instant first (2026.12.09): an approved instant reply that fits is said word for word before Live's own reply or any
   // knowledge lookup (answer-first.ts voiceInstantReply). Not while a form, or times to choose from, are on screen, and
   // not when the words may answer the question the last reply asked. Recorded as a normal spoken turn: the visitor's
   // words (saveVisitor), the reply with an instant turn trace (usage counts and the responsiveness dashboard), the
   // conversation's message count and anything this call has learned.
   ...voiceInstantHooks({workspace:instantWorkspace,approved:()=>approvedNow.approved(),lastReply:()=>lastAgentText,setLastReply:(said:string)=>{lastAgentText=said;},
    visitorAt:()=>Number(lastVisitor.at),guarded:()=>!!guardNote,entry,live,conversation,nextStep:(text:string)=>{paceAfter(text,lastAgentText);return nextStep(text);},web:()=>webBook}),
   approved:()=>approvedNow.approved().map((a:any)=>String(a.answer||'')),onDiscard:()=>discardVoiceTurn(live),
   saveGuard:async({decision,message}:any)=>{if(!message)return null;lastAgentText=String(decision.reply||'');
    if(decision.kind==='scope'){
     // Booking without the form: the step whose line was just said is opened now, as booking_options would.
     if(decision.route==='booking')await voiceTools('booking_options',{}).catch(()=>null);
     const reply=await entity('Message').create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:decision.reply,sources:[],grounded:false,
      answer_status:decision.answerStatus,turn_trace:{version:2,engine:'guard',channel:'voice',delivery:'guard',answer_status:decision.answerStatus,guard:{kind:'scope',category:decision.category},timings:{answer_ready_ms:0,total_ms:0}}});
     await atomic('conversation:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);
      await entity('Conversation').update(conversation.id,{message_count:(fresh.message_count||0)+2,preview:String(message.content||'').slice(0,160),...liveConversationPatch(fresh,live)});});
     const bd=liveBd(live);live.ops.length=0;live.bd=null;live.formDirty=false;
     return {messageId:reply.id,answerStatus:decision.answerStatus,stopVoice:false,offerPerson:false,bd};}
     // v0.7 live: Live's instructions for the rest of the call drop selling and qualifying questions.
     if(guardNote!==GUARDED_VOICE_NOTE){guardNote=GUARDED_VOICE_NOTE;sendProvider({type:'session.update',session:{type:'realtime',instructions:voiceInstructions()}});}
    const saved:any=await guardTurn({service,workspace,conversation,token:'',visitorMessage:message,turnKey:'',inputRevision:-1,decision,channel:'voice',lock:(work:any)=>atomic('conversation:'+conversation.id,work)});
    // v0.7 (auditor B-4): the rest of the call works from what the guard recorded, so "I'm 15" then "book me" cannot
    // open a form: the safeguarding flag and answer-only mode are read back into this call's conversation and facts.
    const guarded:any=await entity('Conversation').get(conversation.id).catch(()=>null);
    if(guarded){for(const field of ['safeguarding','visitor_control'])if(guarded[field])conversation[field]=guarded[field];}
    live.apply((state:any)=>recordFacts(state,[{concept:'engagement.mode',value:'answer_only',inputSeq:Date.now(),reason:'guard_'+decision.category}],{messageId:message.id,channel:'voice'}).state);
    return {messageId:saved.messageId,answerStatus:saved.answerStatus,stopVoice:saved.stopVoice,offerPerson:saved.offerPerson};},
   saveAgent:async({text,interrupted,timings,audit,lookups,formCut,figureCut}:any)=>{if(!interrupted)lastAgentText=String(text||'');
    // TDR testing (2026.12.09), audit of ff3d0be: sources, grounded and the Instant Reply label (voiceReplyRecord).
    const record=voiceReplyRecord({live,text:String(text||''),interrupted,formCut,figureCut,lookups,audit,approved:approvedNow.approved(),workspaceId:workspace.id});
    const {grounded,sources}=record;
    // Usage counts: the sources looked up for this reply (cleared per turn) and the Conversation Web route it was on.
    const evidence=[...(live.evidence||[])].slice(0,20);live.evidence?.clear?.();
    // v0.7 threads: this turn's topic is recorded; Live voice makes its own one-sentence offer (from its instructions),
    // and the server notes it so it is not made twice. The change below always refreshes the instructions.
    // A form or booking step opened in this same turn: any return offer is removed from the saved reply (audit 3).
    let offerRemoved=false;
    if(String(text||'').trim()){const turn=voiceThreadsTurn({threads:readThreads(live.state),text:lastVisitor.text,sources:live.turnSources||[],reply:text,enabled:returnOffersEnabled(behaviour),allowed:voiceOffers(),interrupted});
     offerRemoved=turn.reply!==String(text||'');text=turn.reply;if(offerRemoved)lastAgentText=text;live.apply(threadsOp(turn.threads));}
    live.turnSources=[];
    // v0.7 live (review F13): the reply is always stored after the visitor's words, so history never shows an answer
    // above its question when both are saved within the same millisecond.
    const gap=Number(lastVisitor.at)-Date.now();if(gap>=0&&gap<2000)await new Promise(resolve=>setTimeout(resolve,gap+2));
    // v0.7 (auditor B5): while a form is on screen, a spoken question asking for one of its fields is corrected at once
    // ("You can add those details in the form on your screen.") and is not what is stored or shown.
    // RC2.1: the same shared helper corrects the older voice path (converseWithAgent).
    // RC2.1 item 2: a reply stopped while it was starting such a question (formCut) has already been told to say the
    // correction; the words before the question and the correction are what is stored.
    if(figureCut){text=[String(text||'').trim(),FIGURE_CORRECTION].filter(Boolean).join(' ');lastAgentText=text;}
    const corrected=figureCut?{text,removed:[] as string[]}:formCut?{text:[String(text||'').trim(),VOICE_FORM_CORRECTION].filter(Boolean).join(' '),removed:['cut']}:!interrupted?withoutFormQuestions(text,live.form):{text,removed:[] as string[]},formAsks=corrected.removed;
    if(formAsks.length){if(!formCut)sendProvider(sayExactly(VOICE_FORM_CORRECTION));text=corrected.text;lastAgentText=text;}
    // 6.1.1 (release audit): Live said the can't-help line (or the business's own "don't know" line, v0.75) without calling booking_options with reason cant_help. The
    // server opens the callback form itself and says the offer, so the visitor is never left without a way forward.
    // Not when booking is switched off for voice or the platform guardrail is off; a minor or an answer-only visitor
    // gets no form (booking_options refuses), and then nothing is added.
    let cantHelpOffered=false;
    if(!interrupted&&(saidCantHelp(text)||saysLine(text,businessCantHelpLine(behaviour,workspace)))&&!live.cantHelp&&guardrails?.offerHandoffForMissingDetail!==false&&voiceToolAllowed('booking_options',voiceConversation)){
     const offered:any=await live.run('booking_options',{reason:'cant_help'}).catch(()=>null);
     if(offered?.method==='callback_request'&&live.formShown){sendProvider(sayExactly(CANT_HELP_OFFER_VOICE));text=String(text||'').trim()+' '+CANT_HELP_OFFER_VOICE;lastAgentText=text;cantHelpOffered=true;}
    }
    live.cantHelp=false;
    // Cards from this turn's tools: checked again, stored on the message and shown on screen while the reply is spoken.
    const cardTurn=finishCardTurn(live,workspace);
    // 6.1.1 page links with cards off: approved addresses from show_links are shown under the spoken reply (never said).
    const pageLinks=!interrupted&&String(text||'').trim()?[...(live.links||[])]:[];live.links=[];live.linkLookups=[];
    // Any address Live spoke anyway is not shown or saved as a link (it was told never to read one aloud).
    const spoken=hasWebAddress(text)?((t:string)=>hasWords(t)?t:withoutAnyAddress(text,businessCantHelpLine(behaviour,workspace)))(withoutOutsideLinks(String(text||''),workspace,()=>false).text):text;
    const content=pageLinks.length?[String(spoken||'').trim(),...pageLinks].join('\n'):spoken;
    const message=await entity('Message').create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content,sources,grounded,...(cardTurn.cards.length?{cards:cardTurn.cards}:{}),
     // Build 6.1: where this spoken reply came from, for the business's Conversations view only.
     reply_source:liveReplySource({instantQuestion:record.saidApproved?.question||'',knowledge:sources,cards:cardTurn.cards,booking:live.bd,web:lastVisitor.id&&live.voicePlan?.for===lastVisitor.id&&live.voicePlan.result?.step?webStepRecord(live.graph,live.position):''}),
     turn_trace:{version:2,engine:'live',model:liveModel(),channel:'voice',delivery:'live',audit,interrupted,evidence,...record.trace,...(formAsks.length?{form_question_replaced:formAsks.length}:{}),...(formCut?{form_question_cut:true}:{}),...(figureCut?{unsourced_figure_cut:true}:{}),...(live.position?.route?{conversationWeb:{route:live.position.route,node:live.position.node}}:{}),timings}});
    // Spec v3.2 D3: the form stays on screen while details are collected by voice, filled with what has been said.
    const bd=liveBd(live);
    await atomic('conversation:'+conversation.id,async()=>{const fresh=await entity('Conversation').get(conversation.id);
     // v0.7 live START: claim gating for Live voice. A spoken claim the server has not confirmed is corrected at once.
     if(!interrupted&&unconfirmedClaims(text,fresh).length)sendProvider(sayExactly(VOICE_CLAIM_CORRECTION));
     // v0.7 live END
     // v0.7 live (scope gap 9): a form the visitor sent from the screen during the call is now known to Live, so it
     // stops asking for those details and confirms the team has them.
     const onScreen=readLiveForm(fresh).form;const formSent=onScreen?.status==='sent'&&live.form?.status==='open';
     if(formSent){live.form=onScreen;live.formDirty=true;live.formShown=false;live.keptBd=null;if(Date.parse(fresh.closing_last?.at||'')>=callStarted)sayClosing(fresh.closing_last);}
     await entity('Conversation').update(conversation.id,{message_count:(fresh.message_count||0)+2,preview:String(lastVisitor.text||'').slice(0,160),...liveConversationPatch(fresh,live),...(cardTurn.commerce?{commerce_active:true}:{}),...(interrupted?{}:paceAfter(lastVisitor.text,text))});
     const learned=live.ops.length>0||formSent||live.formDirty;live.ops.length=0;live.bd=null;live.formDirty=false;
     // Live keeps what the visitor has told it up to date for the rest of the call.
     if(learned)sendProvider({type:'session.update',session:{type:'realtime',instructions:voiceInstructions()}});});
    // Build six: a next-step message that matches is saved after the reply and said once the reply has been heard.
    const step=!interrupted&&String(text||'').trim()&&!formAsks.length?await nextStep(String(lastVisitor.text||'')).catch(()=>null):null;
    return {messageId:message.id,sources,grounded,bd,...(step?{nextStep:step}:{}),...(formAsks.length||offerRemoved||cantHelpOffered||pageLinks.length||spoken!==text?{answer:content}:{}),...(cardTurn.cards.length?{cards:cardTurn.cards}:{}),...(cardTurn.commerce?{commerce:cardTurn.commerce}:{})};},
   onTurn:(turn:any)=>{knowledgeSearch.clear?.();entry.seq++;entry.turns.push({...turn,seq:entry.seq});if(entry.turns.length>10)entry.turns.shift();entry.notify();},
   onState:(state:string)=>{entry.voiceState=state;entry.notify();if(state==='listening')flushClosing();}});
  // Build six speed: receipts for instant clips played in the browser. A clip cut off by the visitor marks the saved
  // instant reply as cancelled (not counted as a use). A clip the browser could not play (failed: a load or decode
  // error) has the same words said by Live instead. Once every clip has been reported the call is listening again.
  // Build 6.1 sequencing: when the latest instant reply's clips have all been reported, the brain is told it has ended.
  entry.receive=async(receipts:any)=>{let cut=false,failed=false,current=false;
   for(const receipt of (Array.isArray(receipts)?receipts:[]).slice(0,50)){const seq=Number(receipt?.seq);if(entry.localCurrent?.delete(seq))current=true;if(!entry.localInstant.has(seq))continue;
    entry.localInstant.delete(seq);if(receipt?.status==='unplayed'&&receipt?.failed===true)failed=true;else if(receipt?.status==='interrupted'||receipt?.status==='unplayed')cut=true;}
   if(failed&&!cut){entry.localInstant.clear();brain.localInstantFailed();}else if(cut||failed)brain.localInstantCut();
   if(current&&!entry.localCurrent.size&&!cut&&!failed)brain.localInstantDone();
   if(!entry.localInstant.size&&entry.voiceState==='speaking'){entry.voiceState='listening';entry.notify();flushClosing();}};
  // Build six speed: the browser could not play a holding clip. Clips are not used again in this call (the holding line
  // is said by Live, as before), and this turn's line is said by Live if nothing has been heard yet.
  // Auditor S1: the browser says the clip for this cue started playing; only the latest play cue counts, once.
  entry.holdingStartedNow=(seq:number)=>{if(!Number.isInteger(seq)||seq<=0||seq!==entry.playCueSeq)return;entry.playCueSeq=0;try{brain.localHoldingStarted();}catch{}};
  entry.holdingFailedNow=()=>{if(entry.holdingFailed)return;entry.holdingFailed=true;entry.clipsDelivered=false;try{brain.localHoldingFailed();}catch{}};
  entry.close=()=>{
   if(entry.closed)return;entry.closed=true;stopFormWatch();stopClosingWatch();closingWaiting=null;void leaseRelease(VOICE_LEASE+id);brain.close();entry.closeGate?.();clearTimeout(entry.timer);entry.cancelTimers?.();clearInterval(entry.heartbeat);if(checkpoint)clearInterval(checkpoint);
   // v0.7 billing: the call length is connected call time, so these minutes count as voice (they were "Unclassified usage").
   if(usageRecord){const seconds=Math.round((Date.now()-startedAt)/1000);void entity('AgentUsage').update(usageRecord.id,{status:'closed',channel:'voice',duration_seconds:seconds,duration_reported:true,connected_seconds:seconds,ended_at:new Date().toISOString(),voice_timing:{...brain.stats(),device_class:deviceClassName}}).catch(()=>{});}
   void call.hangup();try{socket.terminate();}catch{}
   entry.notify();entry.retention=setTimeout(()=>sessions.delete(id),30000);entry.retention.unref?.();
  };
  // Build 6.1.1: the phone's speech confirm gate. Its decisions (numbers and reasons only, never words) are kept for the
  // ?voicedebug=1 readout. voiceConfirmedNow: the phone's browser heard sustained voice, not a touch, over the answer.
  const decisions:any[]=[];entry.voiceDecisions=decisions;
  const gate=confirmsSpeech?createSpeechConfirmGate({deliver,send:sendProvider,resumeInstructions:()=>sessionInstructions+'\n\n'+RESUME_AFTER_NOISE_INSTRUCTIONS,prefixMs:Number(turnConfig.prefix_padding_ms)||0,silenceMs:Number(turnConfig.silence_duration_ms)||0,
   onDecision:(decision)=>{decisions.push({seq:decisions.length?decisions.at(-1).seq+1:1,outcome:decision.outcome,reason:decision.reason,speech_ms:decision.speechMs});if(decisions.length>20)decisions.shift();}}):null;
  entry.closeGate=()=>gate?.close();
  // v0.103 (re-audit E): after repeated resumes the stop is ignored ('ignored'), and the phone plays the answer on.
  entry.voiceConfirmedNow=()=>{if(!gate||entry.closed)return;if(gate.limited){decisions.push({seq:decisions.length?decisions.at(-1).seq+1:1,outcome:'ignored',reason:'resume_limit',speech_ms:null});if(decisions.length>20)decisions.shift();return 'ignored';}if(gate.confirmVoice()){decisions.push({seq:decisions.length?decisions.at(-1).seq+1:1,outcome:'barge_in',reason:'voice_on_phone',speech_ms:null});if(decisions.length>20)decisions.shift();}};
  socket.on('message',(bytes:any)=>{let event:any;try{event=JSON.parse(bytes.toString());}catch{return;}if(event.type==='error'&&event.error?.type!=='invalid_request_error'){entry.error='The voice connection was interrupted. Please retry or type your question.';entry.notify();}
   if(gate)gate.handle(event);else deliver(event);});
  // What the voice service says reaches the brain and the next-step messages here; on a phone, through the gate.
  function deliver(event:any){
   if(event.type==='input_audio_buffer.speech_started')speechRevision++;
   else if(event.type==='response.created'&&event.response?.id){responseRevision.set(String(event.response.id),speechRevision);if(responseRevision.size>16)responseRevision.delete(responseRevision.keys().next().value as string);}
   else if(event.type==='response.done')callRevision=responseRevision.get(String(event.response?.id||''))??speechRevision;
   void brain.handle(event).catch(()=>{});void nextStep.heard(event).catch(()=>{});}
  socket.on('error',()=>{entry.error='The voice connection was interrupted. Please retry or type your question.';entry.close();});socket.on('close',()=>entry.close());
  try{
   // Build six speed (voice start-up): the side connection opens while the visitor's browser completes its own audio
   // connection, instead of before the start reply is sent. The earlier messages still go into the call, and the
   // greeting is still asked for, only once it is open (prepared). If it cannot open, the call ends with the same error
   // the visitor saw before (socket 'error' above), on the next status request.
   const opened=new Promise((resolve,reject)=>{socket.once('open',()=>resolve(undefined));socket.once('error',()=>reject(Error('The live voice control connection could not open.')));});
   // v0.7 live: the earlier messages go into the call before the greeting.
   const prepared=opened.then(async()=>{const replayed=await earlier;historyTexts=(Array.isArray(replayed)?replayed:[]).map((m:any)=>String(m?.content||''));
    if(!entry.closed)for(const event of historyEvents(replayed))sendProvider(event);});
   prepared.catch(()=>{if(!entry.closed){entry.error='The voice connection was interrupted. Please retry or type your question.';entry.close();}});
   // Live greets in its own voice, from the business's opening, once the visitor's browser reports its audio link is
   // ready (the widget's "ready" call), so the first words are never lost; a fallback greets after 4 s regardless.
   let greeted=false;const greetNow=()=>{if(greeted||entry.closed||!opening)return;greeted=true;sendProvider({type:'response.create',response:{instructions:'Greet the visitor now, naturally and briefly, in your own words based on: '+opening+' Always say that you are an AI assistant.'}});};
   const greet=()=>{void prepared.then(greetNow,()=>{});};
   entry.controller={ready:greet};const fallbackGreet=setTimeout(greet,4000);fallbackGreet.unref?.();
   // v0.7 limits START: the call length is the customer's (default 20 minutes). Two minutes before the end the assistant
   // says so and the visitor sees it on screen; at the end it says goodbye with the offer of typed chat or leaving
   // details, and the call closes 15 seconds later. The conversation and its facts are kept (shared/voice-timer.ts).
   const speakWhenFree=(instructions:string,tries=0)=>{if(entry.closed)return;if(['speaking','thinking'].includes(entry.voiceState)&&tries<20){const retry=setTimeout(()=>speakWhenFree(instructions,tries+1),1000);retry.unref?.();return;}
    sendProvider({type:'response.create',response:{instructions}});};
   entry.noticeSeq=0;
   entry.cancelTimers=startVoiceTimers(callLimitMs,{
    warn:()=>{if(entry.closed)return;entry.notice=voiceNotice('time_warning',++entry.noticeSeq);entry.notify();speakWhenFree(VOICE_WARNING_INSTRUCTIONS);},
    end:()=>{if(entry.closed)return;entry.endReason='time_limit';entry.notice=voiceNotice('time_up',++entry.noticeSeq);entry.notify();speakWhenFree(VOICE_TIME_UP_INSTRUCTIONS,20);},
    close:()=>{entry.endReason='time_limit';entry.close();}});
   // v0.7 limits END
   let checking=false;
   entry.heartbeat=setInterval(async()=>{if(checking||entry.closed)return;checking=true;void renewVoiceLease(id,workspace.id);
    try{const client=createClientFromRequest(req);
     await voiceHeartbeatTick({access:()=>voiceAccess(client,req,body),valid:(current:any)=>validVoiceSession(client,current.workspace,conversation.id,body.sessionToken),
      switchedOff:()=>endSwitchedOff(entry),close:()=>entry.close(),refresh:refreshApproved});}catch{entry.close();}finally{checking=false;}},VOICE_HEARTBEAT_MS);entry.heartbeat.unref?.();
   // Build 6.1.1: confirmSpeech tells a phone's browser to run its touch guard and voice check; voiceProfile is only sent
   // to the ?voicedebug=1 readout (device and listening settings, nothing about the visitor). Otherwise unchanged.
   return {id,secret,sdp:call.sdp,maxDurationMs:callLimitMs,voiceProvider:LIVE_VOICE_PROVIDER,liveEngine:true,deviceClass:deviceClassName,voice:realtimeVoiceFor(workspace),
    ...(confirmsSpeech?{confirmSpeech:true}:{}),...(body.voiceDebug===true?{voiceProfile:{profile:phone?'phone':'standard',formFactor:String(body.device?.formFactor||''),deviceClass:deviceClassName,turnDetection:turnConfig,noiseReduction:liveNoiseReduction(deviceClassName),confirmSpeech:confirmsSpeech,localClips:!phone}}:{})};
  }catch(error){entry.close();throw error;}
 });
}
