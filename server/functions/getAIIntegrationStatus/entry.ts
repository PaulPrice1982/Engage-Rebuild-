import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {AI_CATALOG,AI_DEFAULTS,openAI,anthropic} from '../../shared/ai.ts';
import {elevenLabsEnabled,elevenCatalog,elevenSpeech,validateElevenVoice,recordElevenUsage} from '../../shared/elevenlabs.ts';
import {openAIRequest} from '../../shared/voice.ts';
import {regionalVoices} from '../../shared/regional-voices.mjs';
import {liveEngineEnabled} from '../../shared/live-switch.ts';
import {REALTIME_VOICES} from '../../shared/tenant-preferences.mjs';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const body=await req.json().catch(()=>({})),provider=body.provider||'openai';
 if(provider==='elevenlabs'){
  if(!elevenLabsEnabled())return Response.json({error:'ElevenLabs is available in Engage Dev only.'},{status:404});
  if(body.preview===true){const settings={voice_provider:'elevenlabs',elevenlabs_model:body.model,elevenlabs_voice_id:body.voiceId};await validateElevenVoice(settings);const text='Hello, I’m your AI assistant. Tell me what you need help with, and we’ll take it from there.';const audio=await elevenSpeech(text,settings);await recordElevenUsage(base44.asServiceRole,{id:'__platform__'},settings.elevenlabs_model,text.length);return Response.json({...audio,text});}
  const configured=!!process.env.ELEVENLABS_API_KEY,catalog=body.test===true&&configured?await elevenCatalog(true):null;
  return Response.json({provider,configured,tested:!!catalog,availableModels:catalog?.models.map(item=>item.value)||null,availableVoices:catalog?.voices||[],partial:catalog?.partial||false,keyManagementAvailable:true});
 }
 // Key status covers every provider whose key Engage manages. Answers are pinned to OpenAI by validateAI/tenantAI (v0.7 live);
 // the staff Claude page still shows whether the Anthropic key is set and works.
 if(!['openai','anthropic'].includes(provider))return Response.json({error:'Choose a supported provider.'},{status:400});
 // RC2 F1: Claude is not offered while the answer catalogue is OpenAI-only; its page is hidden and this refuses plainly.
 if(provider==='anthropic'&&!(AI_CATALOG.answer_provider as readonly string[]).includes('anthropic'))return Response.json({error:'Claude is not offered in this release. Engage answers with OpenAI only.',notOffered:true},{status:404});
 if(body.preview===true&&provider==='openai'){const text='Hello, I’m your AI assistant. Tell me what you need help with, and we’ll take it from there.';const response=await openAIRequest('speech',process.env.OPENAI_API_KEY,{model:'gpt-4o-mini-tts',voice:'coral',input:text,response_format:'mp3',instructions:'Speak naturally with a neutral British English accent. Read only the supplied text.'},true);const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>4*1024*1024)throw Error('Preview audio is too large.');await base44.asServiceRole.entities.AgentUsage.create({workspace_id:'__platform__',provider:'openai',model:'gpt-4o-mini-tts',operation:'speech',tokens_reported:false,characters_submitted:text.length,status:'completed'});return Response.json({audio:bytes.toString('base64'),mimeType:'audio/mpeg',text});}
 const configured=!!process.env[provider==='anthropic'?'ANTHROPIC_API_KEY':'OPENAI_API_KEY'];
 let availableModels=null,tested=false;
 if(body.test===true&&configured){const response=await (provider==='anthropic'?anthropic('models?limit=1000'):openAI('models'));const result=await response.json();availableModels=(result.data||[]).map(item=>item.id).filter(id=>[...AI_CATALOG.answer_model,...AI_CATALOG.transcription_model,...AI_CATALOG.speech_model].includes(id));tested=true;}
 return Response.json({provider,providers:{openai:{configured:!!process.env.OPENAI_API_KEY},anthropic:{configured:!!process.env.ANTHROPIC_API_KEY},elevenlabs:{configured:elevenLabsEnabled()&&!!process.env.ELEVENLABS_API_KEY}},configured,tested,availableModels,catalog:AI_CATALOG,realtimeVoices:REALTIME_VOICES,regionalVoices:liveEngineEnabled()?regionalVoices.map(voice=>voice.value):[],defaults:AI_DEFAULTS,liveEngine:liveEngineEnabled(),keyManagementAvailable:true});
 }catch(error){return Response.json({error:error.name==='TimeoutError'?'Provider connection timed out.':error.message||'Connection check failed.'},{status:502});}
}
