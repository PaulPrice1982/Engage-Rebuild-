import {voiceCallLimitMs} from '../../shared/voice-capacity.ts';// v0.7 limits
import {voiceFormsEnabled} from '../../shared/voice-form.ts';
import {liveEngineEnabled} from '../../shared/live-chat.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { findWorkspaceByKey } from '../../shared/access.ts';
import { widgetAccess } from '../../shared/guardrails.ts';
import {activeConfig} from '../../shared/bd.ts';
import {readAssistantBehaviour} from '../../shared/assistant-behaviour.mjs';
import {liveVoiceEnabled} from '../../shared/live-voice.ts';
import {agentRegionalVoice,REGIONAL_LIVE_PROVIDER} from '../../shared/regional-voices.mjs';
import {bridalRealtimeAvailable,bridalLiveProvider,bridalSpeechEngine,nativeVoiceAvailable,BRIDAL_REALTIME_PROVIDER} from '../../shared/speech-engine.ts';
import {guidedHandoffEnabled} from '../../shared/handoff.ts';
import {effectiveLogoUrl} from '../../shared/logo-url.mjs';
import {savedColours} from '../../shared/widget-colours.mjs';
import {assistantOffReason} from '../../shared/kill-switch.ts';
import {proactiveForWidget} from '../../shared/proactive.ts';
import {commerceAvailable,readSettings} from '../../shared/commerce/settings.ts';
export default async function(req) {
 try {
  const base44=createClientFromRequest(req),body=await req.json().catch(()=>({}));
  const workspace=await findWorkspaceByKey(base44,body.key);
  if(!workspace)return Response.json({error:'This assistant is unavailable.'},{status:404});
  // Spec v3.2 C1: with any switch off the configuration is just "off"; the widget and the embed script then show nothing.
  if(await assistantOffReason(base44.asServiceRole,workspace))return Response.json({status:'off'});
  if(!await widgetAccess(base44,workspace,req,body.hostOrigin,body._pilotSession)) {
    const internal=workspace.access_mode==='internal';
    return Response.json({error:internal?'Sign in with an authorised staff account to use this assistant.':'This website is not enabled for this assistant.',signInRequired:internal},{status:403});
  }
  // v0.7: proactive messages travel with this existing request (no extra request per page view); see shared/proactive.ts.
  const [bd,behaviour,proactive]=await Promise.all([activeConfig(base44.asServiceRole,workspace.id,0),readAssistantBehaviour(base44.asServiceRole,workspace),proactiveForWidget(base44.asServiceRole,workspace,{memoryToken:body.memoryToken})]);
  // v0.7 commerce: the widget shows the shop panel only for a workspace with Shop and payments switched on.
  const commerceSettings=commerceAvailable(workspace)?await readSettings(base44.asServiceRole,workspace.id).catch(()=>null):null;
  const native=!bridalLiveProvider(workspace,body)&&nativeVoiceAvailable(workspace,body);
  // v0.14: with ChatGPT Live every voice conversation uses one Live voice (no ElevenLabs or text-to-speech second voice).
  const live=liveEngineEnabled();
  const voiceProvider=live?(agentRegionalVoice(workspace)?REGIONAL_LIVE_PROVIDER:BRIDAL_REALTIME_PROVIDER):bridalLiveProvider(workspace,body)||(native?BRIDAL_REALTIME_PROVIDER:workspace.voice_provider==='elevenlabs'?'elevenlabs':'openai');
  const voiceReady=live?!!process.env.OPENAI_API_KEY:voiceProvider===BRIDAL_REALTIME_PROVIDER?(native||bridalRealtimeAvailable(body)):voiceProvider==='elevenlabs-speech-engine'?!!bridalSpeechEngine(body.key,body.hostOrigin):voiceProvider==='openai'?!!process.env.OPENAI_API_KEY:!!process.env.ELEVENLABS_API_KEY;
  // Build five (widget branding): the colour is sent only as #rrggbb, as /api/widget-config sends it, so the chat's
  // colour check and its refresh agree; the chat itself replaces a colour that cannot meet WCAG AA with the navy default.
  // Build six: the banner, banner text, background and text colours, each only when set as #rrggbb (savedColours).
  return Response.json({status:'on',config:{businessName:workspace.business_name,agentName:workspace.agent_name||'Assistant',
    voiceEnabled:workspace.voice_enabled===true,voiceReady,voiceCallMinutes:voiceCallLimitMs(workspace)/60_000,voiceProvider,liveVoiceEnabled:live||liveVoiceEnabled(),guidedHandoffEnabled:guidedHandoffEnabled(),voiceFormsEnabled:voiceFormsEnabled(),
    disclosure:behaviour.disclosure,
    collectedFields:(bd?.questions||[]).filter(item=>item.enabled!==false&&item.collect_in_form===true).map(item=>({key:item.key,label:item.label||item.key,answer_type:item.answer_type||'text',choices:item.choices||[],required:item.required_mode!=='optional'})),
    greeting:behaviour.opening,placeholder:workspace.placeholder,accentColour:/^#[a-f0-9]{6}$/i.test(String(workspace.accent_colour||''))?workspace.accent_colour:'#0E1B2A',logoUrl:effectiveLogoUrl(workspace,process.env.PUBLIC_ORIGIN||''),...savedColours(workspace),proactive,
    commerce:commerceSettings?{enabled:true,purchasesEnabled:commerceSettings.purchases_enabled===true,paymentMode:commerceSettings.payment_mode}:null}});

 } catch {return Response.json({error:'This assistant is unavailable.'},{status:500});}
}
