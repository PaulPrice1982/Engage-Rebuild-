import {createClientFromRequest} from '../../runtime/client.ts';
import {liveEngineEnabled} from '../../shared/live-chat.ts';
import {findLiveVoice,startLiveVoice,voiceOwner} from '../../runtime/live-voice.ts';
import {internalHeaders} from '../../runtime/internal.ts';
import {findSpeechEngine,startSpeechEngine} from '../../runtime/speech-engine.ts';
import {bridalSpeechEngine,BRIDAL_REALTIME_PROVIDER} from '../../shared/speech-engine.ts';
import {voiceAccess,recordVoiceUse,validVoiceSession} from '../../shared/voice.ts';
import {liveVoiceEnabled} from '../../shared/live-voice.ts';
import {VOICE_BUSY_LINE} from '../../shared/voice-capacity.ts';
import {newToken,digestToken,normaliseOrigin} from '../../shared/guardrails.ts';
import {activeConfig} from '../../shared/bd.ts';
import {callbackSnapshot} from '../../shared/callback-config.ts';
import {guidedHandoffEnabled} from '../../shared/handoff.ts';
import {memoryStart} from '../../shared/visitor-memory.ts';
export default async function(req){
 if(!liveVoiceEnabled()&&!liveEngineEnabled())return Response.json({error:'Live voice is available in Engage Dev only.'},{status:404});
 try{
  const body=await req.json(),client=createClientFromRequest(req),auth=await voiceAccess(client,req,body);
  const testHarness=body.testHarness===true&&guidedHandoffEnabled()&&normaliseOrigin(req.headers.get('origin'))===normaliseOrigin(process.env.PUBLIC_ORIGIN);
  if(auth.error)return Response.json({error:auth.error,...(auth.switchedOff?{switchedOff:true,closed:true}:{})},{status:auth.status});
  // v0.14: ChatGPT Live is the only voice; the bridal ElevenLabs engine is not used while it is on.
  const realtime=body.voiceProvider===BRIDAL_REALTIME_PROVIDER||liveEngineEnabled();
  const engine=!realtime&&!body.testHarness&&bridalSpeechEngine(body.key,body.hostOrigin);
  if(!['start','status','stop','answer','ready','edit','transcript'].includes(body.action))return Response.json({error:'Unknown voice action.'},{status:400});
  let conversation=body.conversationId?await validVoiceSession(client,auth.workspace,body.conversationId,body.sessionToken):null;
  if(body.conversationId&&!conversation)return Response.json({error:'This chat has expired. Start a new conversation.'},{status:403});
  if(body.action!=='start'){
   const speech=engine&&conversation&&findSpeechEngine(body.id,body.secret,auth.workspace.id,conversation.id);
   const entry=speech||(conversation&&findLiveVoice(body.id,body.secret,auth.workspace.id,conversation.id));
   if(!entry){
    // Spec v3.1 SCALE-02: with several serving processes the call may belong to another one. Forward the request to
    // the owning process (recorded on the shared voice lease) once; never forward a request that was itself forwarded.
    const owner=!engine&&req.headers.get('x-engage-forwarded')!=='1'&&typeof body.id==='string'?await voiceOwner(body.id):null;
    if(owner?.meta?.url)return forwardVoice(owner.meta.url,req,body);
    return Response.json({error:'This voice session has ended.'},{status:403});
   }
   // The clip generation: the application voice's, or (Live voice, no application voice) the call's own.
   // Unchanged for the other voice paths: with no application voice, no clip matches (clipGeneration undefined).
   const clipGeneration=()=>entry.speech?entry.speech.generation:entry.live?Number(entry.generation)||0:undefined,generation=()=>clipGeneration()||0;
   if(body.action==='stop')entry.close();
   if(body.action==='ready'&&!entry.closed&&!speech)entry.controller.ready();
   if(body.action==='transcript'){if(entry.closed||typeof body.message!=='string'||!body.message.trim()||body.message.length>1200)return Response.json({error:'This voice turn could not be processed.'},{status:400});if(speech||entry.realtime||entry.regional||auth.workspace.voice_provider!=='elevenlabs')return Response.json({error:'This action is unavailable for the selected voice provider.'},{status:400});await entry.controller.transcript(body.message);}
   if(body.action==='edit'){if(!body.fieldEdits||typeof body.fieldEdits!=='object'||Array.isArray(body.fieldEdits))return Response.json({error:'Enter the details to change.'},{status:400});if(entry.closed||!Number.isInteger(body.formVersion)||body.formVersion!==entry.formVersion)return Response.json({error:'The request changed. Check the latest details.'},{status:409});const reply=await entry.controller.edit(body.fieldEdits,body.formVersion);if(reply?.formEditErrors)return Response.json({error:'Check the edited details.',fields:reply.formEditErrors},{status:400});}
   if(body.action==='answer'){if(entry.closed||typeof body.message!=='string'||!body.message.trim()||body.message.length>1200)return Response.json({error:'This request cannot accept that answer.'},{status:409});if(!Number.isInteger(body.formVersion)||body.formVersion!==entry.formVersion)return Response.json({error:'The request details changed. Please check the latest question and choose again.'},{status:409});await entry.controller.answer(body.message,body.formVersion);}
   // CH05: apply delivery receipts, then wait briefly for new audio or turns instead of returning empty.
   if(body.action==='status'&&!speech){
    // P2-02: browser playback times are converted with this request's clock offset (an estimate: it includes transit).
    const clientNow=Number(body.clientNow),offset=Number.isFinite(clientNow)&&Math.abs(Date.now()-clientNow)<86_400_000?Date.now()-clientNow:undefined;
    if(body.receipts!==undefined)await entry.receive?.(body.receipts,offset);
    const waitMs=Math.min(8000,Math.max(0,Number(body.waitMs)||0));
    // Build six speed (Live voice): the browser says it holds the recorded holding clips (holdingLoaded) and which
    // holding cue it has seen (cueAfter). Clips not yet held, and a new cue, end the wait at once.
    // holdingFailed: a holding clip could not play in the browser; clips are not offered again in this call.
    if(body.holdingFailed===true&&entry.live)entry.holdingFailedNow?.();
    // holdingStarted: the cue seq of a holding clip the browser has started playing (counted as heard; the server
    // ignores any seq other than its latest play cue, so a client cannot add samples).
    if(body.holdingStarted!==undefined&&entry.live&&!entry.holdingFailed)entry.holdingStartedNow?.(Number(body.holdingStarted));
    if(body.holdingLoaded===true&&entry.live&&!entry.holdingFailed&&(entry.holdingClips||[]).length)entry.clipsDelivered=true;
    // Build 6.1.1: a phone's browser heard sustained voice (not a touch or scroll) over the answer. Acted on only while
    // the call's confirm gate holds a speech segment (phones only); anywhere else it does nothing.
    // v0.103: 'ignored' after repeated resumes; the phone then unmutes and lets the answer play on.
    if(body.voiceConfirmed===true&&entry.live&&!entry.closed&&entry.voiceConfirmedNow?.()==='ignored')body.voiceStopIgnored=true;
    const offerClips=body.holdingLoaded===false&&!entry.holdingFailed&&(entry.holdingClips||[]).length>0;
    const fresh=()=>entry.closed||!!entry.error||entry.turns.some(t=>t.seq>Number(body.after||0))||(entry.audio||[]).some(clip=>clip.seq>Number(body.audioAfter||0)&&clip.generation===clipGeneration())||(body.audioGeneration!==undefined&&Number(body.audioGeneration)!==generation())
     ||(Number(entry.holdingCue?.seq)>Number(body.cueAfter||0))||offerClips;
    if(waitMs&&entry.wait&&!fresh()){await entry.wait(waitMs);body.waited=true;}
   }
   // Build 6.1.1: the ?voicedebug=1 readout asks for the phone gate's recent decisions (outcome, reason, speech length).
   const debug={...(body.action==='status'&&entry.live&&body.voiceDebug===true?{voiceDecisions:(entry.voiceDecisions||[]).slice(-20)}:{}),...(body.voiceStopIgnored===true?{voiceStopIgnored:true}:{})};
   const local=body.action==='status'&&entry.live?{...debug,...(body.holdingLoaded===false&&!entry.holdingFailed&&(entry.holdingClips||[]).length?{holdingClips:entry.holdingClips}:{}),...(Number(entry.holdingCue?.seq)>Number(body.cueAfter||0)?{holdingCue:entry.holdingCue}:{})}:{};
   return Response.json({waited:body.waited===true,closed:entry.closed,error:entry.error,notice:entry.notice||null,endReason:entry.endReason||'',switchedOff:entry.switchedOff===true,audioError:entry.audioError,voiceState:entry.voiceState,seq:entry.seq,turns:entry.turns.filter(t=>t.seq>Number(body.after||0)),audioGeneration:generation(),audioClips:(entry.audio||[]).filter(clip=>clip.seq>Number(body.audioAfter||0)&&clip.generation===clipGeneration()),...local});
  }
  if((realtime||(!engine&&auth.workspace.voice_provider!=='elevenlabs'))&&(typeof body.sdp!=='string'||body.sdp.length>64000||!body.sdp.startsWith('v=0')||!body.sdp.includes('m=audio')||!body.sdp.includes('m=application')))return Response.json({error:'A valid audio connection is required.'},{status:400});
  // v0.7 limits: recorded, never refused; simultaneous-call limits govern voice capacity (startLiveVoice).
  await recordVoiceUse(client,auth.workspace,'speak');
  if(!conversation){
   body.sessionToken=newToken();const config=await activeConfig(client.asServiceRole,auth.workspace.id);
   // Recommendation 8: a visitor who opted in to being remembered sends a memory token; only its digest is stored.
   const memory:any=await memoryStart(client.asServiceRole,auth.workspace,body.memoryToken);
   // The live voice opening (voiceOpening) speaks the welcome, so the first text reply does not repeat it.
   if(memory.fields.memory_recall&&!engine)memory.fields.memory_recall.delivered='voice_opening';
   conversation=await client.asServiceRole.entities.Conversation.create({workspace_id:auth.workspace.id,owner_email:auth.workspace.owner_email,callback_config:await callbackSnapshot(auth.workspace.id),bd_version:config?.version||-1,access_version:auth.workspace.access_version||'',visitor_id:String(body.visitorId||'').slice(0,64),host_origin:normaliseOrigin(body.hostOrigin),test_harness:testHarness,session_digest:await digestToken(body.sessionToken),expires_at:new Date(Date.now()+86400000).toISOString(),message_count:0,...memory.fields});
  }
  const connection=engine?await startSpeechEngine(req,body,auth,conversation,engine):await startLiveVoice(req,body,auth,conversation);
  return Response.json({...connection,conversationId:conversation.id,sessionToken:body.sessionToken});
 }catch(error){
  // v0.7 limits: a full voice capacity offers typed chat at once (the widget keeps the chat open and the voice button usable).
  if(error?.voiceBusy||String(error?.message||'').startsWith('Voice is busy for this customer'))return Response.json({error:VOICE_BUSY_LINE,voiceBusy:true,offerTyped:true},{status:503});
  // v0.7 limits: the provider refusing or failing a new call (rate limit, capacity, outage, timeout) also offers typed chat.
  if(/^Live voice is unavailable/.test(String(error?.message||'')))return Response.json({error:'Voice is not available just now. Type your question here and I will answer straight away.',voiceBusy:true,offerTyped:true,providerUnavailable:true},{status:503});
  const safe=/^(Live voice is unavailable|The live voice control connection could not open)/.test(error.message||'');return Response.json({error:safe?error.message:'Live voice could not start. Please try again or type your question.'},{status:502});}
}

async function forwardVoice(url:string,req:Request,body:any){
 try{
  const response=await fetch(url.replace(/\/$/,'')+'/api/functions/manageLiveVoice',{method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(12_000),
   headers:{'content-type':'application/json','x-engage-forwarded':'1',...internalHeaders(),...passThrough(req)}});
  return new Response(await response.arrayBuffer(),{status:response.status,headers:{'content-type':'application/json'}});
 }catch{return Response.json({error:'This voice session could not be reached. Please retry or type your question.'},{status:503});}
}
// The owning process repeats every access check, so the visitor's own origin and credentials travel with the request.
const passThrough=(req:Request)=>Object.fromEntries(['origin','cookie','authorization','x-forwarded-for','user-agent'].map(name=>[name,req.headers.get(name)]).filter(([,value])=>value));
