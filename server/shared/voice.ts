import {findWorkspaceByKey} from './access.ts';
import {assistantOffReason,SWITCHED_OFF_ERROR} from './kill-switch.ts';
import {agentRegionalVoice,REGIONAL_LIVE_PROVIDER} from './regional-voices.mjs';
import {liveEngineEnabled} from './live-switch.ts';
import {providerReady} from './capabilities.ts';
import {elevenLabsEnabled} from './elevenlabs.ts';
import {asList,widgetAccess,digestToken} from './guardrails.ts';
import {bridalLiveProvider,bridalRealtimeAvailable,bridalSpeechEngine,nativeVoiceAvailable,BRIDAL_REALTIME_PROVIDER} from './speech-engine.ts';
export const VOICES=['coral','marin','cedar','alloy','sage'];
export function validateWav(bytes) {
 if(bytes.length<44)throw new Error('Record a short voice question first.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const text=(start,length)=>String.fromCharCode(...bytes.slice(start,start+length));
 if(text(0,4)!=='RIFF'||text(8,4)!=='WAVE'||text(12,4)!=='fmt '||view.getUint32(16,true)!==16||
 view.getUint16(20,true)!==1||view.getUint16(22,true)!==1||view.getUint32(24,true)!==16000||
 view.getUint32(28,true)!==32000||view.getUint16(32,true)!==2||view.getUint16(34,true)!==16||text(36,4)!=='data'||
 view.getUint32(40,true)!==bytes.length-44||view.getUint32(4,true)!==bytes.length-8)throw new Error('Use a mono 16 kHz PCM voice recording.');
 const duration=(bytes.length-44)/32000;
 if(duration<0.35||duration>30)throw new Error('Speak for between half a second and 30 seconds.');
 return duration;
}
export async function voiceAccess(base44,req,body) {
 const workspace=await findWorkspaceByKey(base44,body.key);
 if(!workspace)return {error:'This assistant is unavailable.',status:404};
 if(await assistantOffReason(base44.asServiceRole,workspace))return {error:SWITCHED_OFF_ERROR,status:403,switchedOff:true};
 if(workspace.status!=='active'||workspace.voice_enabled!==true)return {error:'Voice is not enabled for this assistant.',status:403};
 if(!await widgetAccess(base44,workspace,req,body.hostOrigin,body._pilotSession))return {error:'Sign in with an authorised account or use an enabled website.',status:403};
 const apiKey=process.env.OPENAI_API_KEY;
 // v0.15.1: with ChatGPT Live on, every voice session (website and Try assistant) uses the one Live voice. The older
 // pilot and bridal-demo gates below do not apply; only the OpenAI key is needed.
 if(liveEngineEnabled()){
  if(!apiKey)return {error:'Voice is awaiting configuration. You can still type your question.',status:503};
  const provider=agentRegionalVoice(workspace)?REGIONAL_LIVE_PROVIDER:BRIDAL_REALTIME_PROVIDER;
  if(body.action==='start'&&body.voiceProvider&&body.voiceProvider!==provider)return {error:'The voice settings have changed. Reload the assistant to start a new session.',status:409};
  body.voiceProvider=provider;
  return {workspace,apiKey};
 }
 if(body.action==='start'){
  const provider=bridalLiveProvider(workspace,body)||(nativeVoiceAvailable(workspace,body)?BRIDAL_REALTIME_PROVIDER:'');
  if(provider){
   if(body.voiceProvider&&body.voiceProvider!==provider)return {error:'The voice settings have changed. Reload the assistant to start a new session.',status:409};
   body.voiceProvider=provider;
   if(provider==='elevenlabs-speech-engine'&&!bridalSpeechEngine(body.key,body.hostOrigin))return {error:'ElevenLabs Speech Engine is awaiting configuration.',status:503};
  }
 }
 if(body.voiceProvider===BRIDAL_REALTIME_PROVIDER){
  if(!bridalRealtimeAvailable(body)&&!nativeVoiceAvailable(workspace,body))return {error:'GPT-Realtime-2 is unavailable for this assistant.',status:403};
 }else if(workspace.voice_provider==='elevenlabs'||(!body.testHarness&&bridalSpeechEngine(body.key,body.hostOrigin))){
  if(!elevenLabsEnabled()||!providerReady('elevenlabs'))return {error:'ElevenLabs voice is awaiting configuration. You can still type your question.',status:503};
 }else if(!apiKey)return {error:'Voice is awaiting configuration. You can still type your question.',status:503};
 return {workspace,apiKey};
}
// v0.7 limits: a live voice call start is recorded but never refused here (refuse=false). Its capacity is the
// simultaneous-call limits (shared/voice-capacity.ts); a daily count of 200 starts stopped a busy shop's visitors.
export async function recordVoiceUse(base44,workspace,operation){await base44.asServiceRole.entities.VoiceUsage.create({workspace_id:workspace.id,owner_email:workspace.owner_email,operation}).catch(()=>{});return true;}
export async function reserveVoiceUse(base44,workspace,operation) {
 const service=base44.asServiceRole;
 const today=new Date().toISOString().slice(0,10);
 const records=asList(await service.entities.VoiceUsage.filter({workspace_id:workspace.id,created_date:{$gte:today}},{sort:'-created_date',limit:300}));
 if(records.length>=200||records.filter(r=>Date.parse(r.created_date)>Date.now()-60000).length>=20)return false;
 await service.entities.VoiceUsage.create({workspace_id:workspace.id,owner_email:workspace.owner_email,operation});
 return true;
}
export async function validVoiceSession(base44,workspace,conversationId,token) {
 if(!conversationId||!token)return null;
 const conversation=await base44.asServiceRole.entities.Conversation.get(String(conversationId)).catch(()=>null);
 const expires=Date.parse(conversation?.expires_at);
 if(!conversation||conversation.workspace_id!==workspace.id||(conversation.access_version||'')!==(workspace.access_version||'')||!Number.isFinite(expires)||expires<=Date.now()||conversation.session_digest!==await digestToken(String(token)))return null;
 return conversation;
}
export async function openAIRequest(path,apiKey,body,isJson=false,signal=undefined) {
 const response=await fetch('https://api.openai.com/v1/audio/'+path,{method:'POST',headers:{Authorization:'Bearer '+apiKey,...(isJson?{'Content-Type':'application/json'}:{})},body:isJson?JSON.stringify(body):body,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000)});
 if(!response.ok)throw new Error(response.status===429?'Voice is busy. Please try again shortly.':'The voice service could not complete this turn. Please try again or type your question.');
 return response;
}
