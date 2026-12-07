import {voiceFormsEnabled} from '../../shared/voice-form.ts';
import {liveEngineEnabled} from '../../shared/live-chat.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { findWorkspaceByKey } from '../../shared/access.ts';
import { widgetAccess } from '../../shared/guardrails.ts';
import {activeConfig} from '../../shared/bd.ts';
import {readAssistantBehaviour} from '../../shared/assistant-behaviour.mjs';
import {liveVoiceEnabled} from '../../shared/live-voice.ts';
import {bridalRealtimeAvailable,bridalLiveProvider,bridalSpeechEngine,nativeVoiceAvailable,BRIDAL_REALTIME_PROVIDER} from '../../shared/speech-engine.ts';
import {guidedHandoffEnabled} from '../../shared/handoff.ts';
import {commerceAvailable,readSettings} from '../../shared/commerce/settings.ts';
export default async function(req) {
 try {
  const base44=createClientFromRequest(req),body=await req.json().catch(()=>({}));
  const workspace=await findWorkspaceByKey(base44,body.key);
  if(!workspace)return Response.json({error:'This assistant is unavailable.'},{status:404});
  if(workspace.status!=='active')return Response.json({error:'This assistant is paused.'},{status:403});
  if(!await widgetAccess(base44,workspace,req,body.hostOrigin,body._pilotSession)) {
    const internal=workspace.access_mode==='internal';
    return Response.json({error:internal?'Sign in with an authorised staff account to use this assistant.':'This website is not enabled for this assistant.',signInRequired:internal},{status:403});
  }
  const [bd,behaviour]=await Promise.all([activeConfig(base44.asServiceRole,workspace.id,0),readAssistantBehaviour(base44.asServiceRole,workspace)]);
  // v0.7 commerce: the widget shows the shop panel only for a workspace with Shop and payments switched on.
  const commerceSettings=commerceAvailable(workspace)?await readSettings(base44.asServiceRole,workspace.id).catch(()=>null):null;
  const native=!bridalLiveProvider(workspace,body)&&nativeVoiceAvailable(workspace,body);
  // v0.14: with ChatGPT Live every voice conversation uses one Live voice (no ElevenLabs or text-to-speech second voice).
  const live=liveEngineEnabled();
  const voiceProvider=live?BRIDAL_REALTIME_PROVIDER:bridalLiveProvider(workspace,body)||(native?BRIDAL_REALTIME_PROVIDER:workspace.voice_provider==='elevenlabs'?'elevenlabs':'openai');
  const voiceReady=live?!!process.env.OPENAI_API_KEY:voiceProvider===BRIDAL_REALTIME_PROVIDER?(native||bridalRealtimeAvailable(body)):voiceProvider==='elevenlabs-speech-engine'?!!bridalSpeechEngine(body.key,body.hostOrigin):voiceProvider==='openai'?!!process.env.OPENAI_API_KEY:!!process.env.ELEVENLABS_API_KEY;
  return Response.json({config:{businessName:workspace.business_name,agentName:workspace.agent_name||'Assistant',
    voiceEnabled:workspace.voice_enabled===true,voiceReady,voiceProvider,liveVoiceEnabled:live||liveVoiceEnabled(),guidedHandoffEnabled:guidedHandoffEnabled(),voiceFormsEnabled:voiceFormsEnabled(),
    disclosure:behaviour.disclosure,
    collectedFields:(bd?.questions||[]).filter(item=>item.enabled!==false&&item.collect_in_form===true).map(item=>({key:item.key,label:item.label||item.key,answer_type:item.answer_type||'text',choices:item.choices||[],required:item.required_mode!=='optional'})),
    greeting:behaviour.opening,placeholder:workspace.placeholder,accentColour:workspace.accent_colour||'#0E1B2A',logoUrl:workspace.logo_url||'',
    commerce:commerceSettings?{enabled:true,purchasesEnabled:commerceSettings.purchases_enabled===true,paymentMode:commerceSettings.payment_mode}:null}});
 } catch {return Response.json({error:'This assistant is unavailable.'},{status:500});}
}
