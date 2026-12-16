import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {LIVE_VOICES,REALTIME_VOICES,preferences,validatePreferences,realtimeVoiceFor,liveVoiceFor,syncedVoices} from '../../shared/tenant-preferences.mjs';
import {regionalVoice,regionalVoices,agentRegionalVoice,REGIONAL_LIVE_MODEL,REGIONAL_LIVE_PROVIDER} from '../../shared/regional-voices.mjs';
import {bridalDemoKey,bridalLiveProvider,BRIDAL_REALTIME_MODEL} from '../../shared/speech-engine.ts';
import {AI_CATALOG,tenantAI,validateAI} from '../../shared/ai.ts';
import {elevenLabsEnabled,elevenCatalog,validateElevenVoice} from '../../shared/elevenlabs.ts';
import {reserveVoiceUse} from '../../shared/voice.ts';
import {renderAgentSpeech,VOICE_SAMPLE} from '../../shared/agent-speech.ts';
import {liveEngineEnabled} from '../../shared/live-switch.ts';
import {voiceSample,voiceSampleKey,voiceSampleHeld,warmVoiceSamples} from '../../shared/voice-sample-cache.ts';
import {providerStubEnabled} from '../../shared/provider-stub.ts';
import {dbContext} from '../../runtime/store.ts';
// 2026.12.16 voice speed: the key of the sample for a preview selection (voice-sample-cache.ts).
const sampleKey=(selection:any)=>selection.voice_provider==='elevenlabs'?voiceSampleKey({provider:'elevenlabs',model:selection.elevenlabs_model,voice:selection.elevenlabs_voice_id,workspaceId:selection.id}):(({speech_model,voice_name})=>voiceSampleKey({provider:'openai',model:speech_model,voice:voice_name}))(validateAI(selection));
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});
 const staff=user.role==='admin',current=preferences(auth.workspace),elevenSelected=current.voice_provider==='elevenlabs',liveCalls=liveEngineEnabled();
 const realtime=auth.workspace.embed_key===bridalDemoKey&&process.env.PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk';
 const regionalKeys=['regional_locale','display_timezone','date_format','time_format'];
 const regional=settings=>Object.fromEntries(regionalKeys.map(key=>[key,settings[key]]));
 // 09/12 fix: every live call (Try assistant and the website) speaks through the realtime engine, so staff are offered
 // only natural voices it has.
 // 6.1.1 (POC 6cfe9c60): while live calls run, the 28 GPT-Live regional voices are offered as well.
 const catalog={liveVoices:liveCalls?LIVE_VOICES:LIVE_VOICES.filter(value=>REALTIME_VOICES.includes(value)),liveModels:liveCalls?['gpt-live-1',REGIONAL_LIVE_MODEL]:['gpt-live-1'],speechModels:AI_CATALOG.speech_model,voices:AI_CATALOG.voices,transcriptionModels:AI_CATALOG.transcription_model};
 const eleven={configured:elevenLabsEnabled()&&!!process.env.ELEVENLABS_API_KEY,models:[],voices:[],error:''};
 if(eleven.configured&&(staff||elevenSelected))try{Object.assign(eleven,await elevenCatalog(body.refresh===true));}catch{eleven.error='ElevenLabs voices could not be loaded. Retry after checking the connection.';}
 const voiceKey=elevenSelected?'elevenlabs_voice_id':'voice_name';
 const speechSettings=tenantAI(auth.workspace);
 // 6.1.1: a regional voice is used only once it is chosen (live_voice_model gpt-live-1.1); every other workspace keeps
 // the voice it has. The staff page shows the voice live calls speak in.
 const regionalFor=workspace=>liveCalls?agentRegionalVoice(workspace)?.value:undefined;
 const staffLiveVoice=workspace=>regionalFor(workspace)||realtimeVoiceFor(workspace);
 const selectedVoice=workspace=>elevenSelected?preferences(workspace)[voiceKey]:regionalFor(workspace)||tenantAI(workspace)[voiceKey];
 const voices=elevenSelected?eleven.voices.map(({value,label})=>({value,label})):[...(AI_CATALOG.voices[speechSettings.speech_model]||[]).filter(value=>REALTIME_VOICES.includes(value)&&LIVE_VOICES.includes(value)).map(value=>({value,label:value[0].toUpperCase()+value.slice(1)})),...(liveCalls?regionalVoices:[])];
 const payload=workspace=>{
  const settings=preferences(workspace);
  const realtimeSettings=realtime?{bridal_voice_provider:bridalLiveProvider(workspace,{key:bridalDemoKey,hostOrigin:process.env.PUBLIC_ORIGIN}),realtime_voice_name:realtimeVoiceFor(workspace)}:{};
  const realtimeCatalog=realtime?{realtimeVoices:REALTIME_VOICES}:{};
  // ElevenLabs is offered only where it can run (Dev) and only while the live engine is off: live calls always speak
  // through the realtime engine, so the option would save and do nothing.
  const offerEleven=elevenLabsEnabled()&&!liveEngineEnabled();
  return staff?{settings:{...settings,...(liveCalls?{live_voice_name:staffLiveVoice(workspace)}:{}),...realtimeSettings},liveEngine:liveEngineEnabled(),catalog:{...catalog,...(offerEleven?{elevenlabs:eleven}:{}),...realtimeCatalog}}:{settings:{...regional(settings),voice:selectedVoice(workspace),...realtimeSettings},catalog:{voiceChoices:voices,...realtimeCatalog}};
 };
 if(body.action==='get'){
  // 2026.12.16 voice speed: the OpenAI voices this page offers are recorded in the background, so a chosen voice's
  // sample plays as soon as Test voice is pressed. Only with a real provider key; voices already held are skipped.
  // v0.12.1: the samples are shared by every workspace, so warming records no usage against the workspace that opened
  // the page; only a Test voice press that makes a new recording is counted, against that workspace.
  if(!elevenSelected&&process.env.OPENAI_API_KEY&&!providerStubEnabled()&&process.env.VOICE_SAMPLE_WARM!=='off'){
   // Staff preview only the Standard voice, which is shown while the live engine is off.
   const model=speechSettings.speech_model,offered=staff?(liveEngineEnabled()?[]:AI_CATALOG.voices[model]||[]):voices.filter(item=>!regionalVoice(item.value)).map(item=>item.value);
   try{void dbContext.run(undefined,()=>warmVoiceSamples(offered.map(voice=>{const selection={...auth.workspace,voice_provider:'openai',speech_model:model,voice_name:voice};return {key:sampleKey(selection),render:()=>renderAgentSpeech(client.asServiceRole,selection,VOICE_SAMPLE,process.env.OPENAI_API_KEY,{recordUsage:false})};}))).catch(()=>{});}catch{console.error('Voice samples could not be prepared.');}
  }
  return Response.json(payload(auth.workspace));
 }
 if(body.action==='preview'){
  const requested=body.settings||{};
  // v0.12.2 (QA): a prefetch (the page fetching a sample as a voice is chosen) only returns a sample already recorded or
  // being recorded; it never asks a provider or counts usage. Only a Test voice press records.
  const prefetch=body.prefetch===true;
  // v0.12.2 (QA): with the provider stub on, no sample is ever requested from a provider. v0.12.3: a prefetch is
  // answered with nothing held (200), so opening Voice & region raises no error; only a Test voice press is refused.
  if(providerStubEnabled())return prefetch?Response.json({held:false}):Response.json({error:'Voice samples are unavailable in this environment.'},{status:503});
  if(requested.realtime_voice_name!==undefined){
   if(!realtime||!REALTIME_VOICES.includes(requested.realtime_voice_name))return Response.json({error:'Choose an available realtime voice.'},{status:400});
   if(!process.env.OPENAI_API_KEY)return Response.json({error:'Configure the OpenAI connection first.'},{status:503});
   // 2026.12.16 voice speed: a sample already recorded (or being recorded) is replayed without another provider call.
   const key=voiceSampleKey({provider:'openai-realtime',model:BRIDAL_REALTIME_MODEL,voice:requested.realtime_voice_name});
   if(prefetch&&!voiceSampleHeld(key))return Response.json({held:false});
   if(!voiceSampleHeld(key)&&!await reserveVoiceUse(client,auth.workspace,'speak'))return Response.json({error:'Voice usage limit reached.'},{status:429});
   try{
    const sample=await voiceSample(key,async()=>{const {realtimeVoiceSample}=await import('../../runtime/realtime-voice-sample.ts');return {audio:await realtimeVoiceSample(requested.realtime_voice_name,VOICE_SAMPLE,process.env.OPENAI_API_KEY),mimeType:'audio/wav'};});
    return Response.json({...sample,sample:VOICE_SAMPLE});
   }catch{return Response.json({error:'OpenAI could not play this realtime voice sample.'},{status:502});}
  }
  // 6.1.1 (POC 6cfe9c60): a regional voice is previewed through the same checked GPT-Live renderer its calls use.
  if(liveCalls&&Object.keys(requested).length===1&&regionalVoice(requested.voice)){
   if(!process.env.OPENAI_API_KEY)return Response.json({error:'Configure the OpenAI connection first.'},{status:503});
   const key=voiceSampleKey({provider:REGIONAL_LIVE_PROVIDER,model:REGIONAL_LIVE_MODEL,voice:requested.voice});
   if(prefetch&&!voiceSampleHeld(key))return Response.json({held:false});
   if(!voiceSampleHeld(key)&&!await reserveVoiceUse(client,auth.workspace,'speak'))return Response.json({error:'Voice usage limit reached. Try again later.'},{status:429});
   try{
    const sample=await voiceSample(key,async()=>{const {regionalVoiceSpeech}=await import('../../runtime/regional-voice-speech.ts');return regionalVoiceSpeech(client.asServiceRole,auth.workspace,requested.voice,process.env.OPENAI_API_KEY)(VOICE_SAMPLE,req.signal);});
    return Response.json({...sample,sample:VOICE_SAMPLE});
   }catch{return Response.json({error:'OpenAI could not play this voice sample.'},{status:502});}
  }
  let selection;
  try{
   if(staff&&requested.voice_provider!==undefined){
    if(!requested.voice_provider||Object.keys(requested).some(key=>!['voice_provider','voice_name','speech_model','elevenlabs_voice_id','elevenlabs_model'].includes(key)))throw Error('Choose a supported speech model and voice.');
    selection=validatePreferences(requested);
   }else{
    if(Object.keys(requested).some(key=>key!=='voice')||!voices.some(item=>item.value===requested.voice))throw Error('Choose an available voice.');
    selection={[voiceKey]:requested.voice};
   }
   const preview={...auth.workspace,...selection};
   // A prefetch of a sample not held stops here, before any provider check (ElevenLabs validation included).
   if(prefetch&&!(()=>{try{return voiceSampleHeld(sampleKey(preview));}catch{return false;}})())return Response.json({held:false});
   if(preview.voice_provider==='elevenlabs'){
    if(!eleven.configured)return Response.json({error:'Voice is awaiting configuration in the Command Centre.'},{status:503});
    await validateElevenVoice(preview);
   }else{
    validateAI(preview);
    if(!process.env.OPENAI_API_KEY)return Response.json({error:'Voice is awaiting configuration in the Command Centre.'},{status:503});
   }
   selection=preview;
  }catch(error){return Response.json({error:error.message},{status:400});}
  // 2026.12.16 voice speed: the sample is recorded once per voice and replayed (voice-sample-cache.ts); only a new
  // recording counts towards the voice usage limit.
  const key=sampleKey(selection);
  if(prefetch&&!voiceSampleHeld(key))return Response.json({held:false});
  if(!voiceSampleHeld(key)&&!await reserveVoiceUse(client,auth.workspace,'speak'))return Response.json({error:'Voice usage limit reached. Try again later.'},{status:429});
  try{return Response.json({...await voiceSample(key,()=>renderAgentSpeech(client.asServiceRole,selection,VOICE_SAMPLE,process.env.OPENAI_API_KEY)),sample:VOICE_SAMPLE});}
  catch{return Response.json({error:'The voice sample couldn’t be played. Try again shortly.'},{status:502});}
 }
 if(body.action!=='save')return Response.json({error:'Unknown action.'},{status:400});
 let changes;try{
  const raw=body.settings||{};
  if(('realtime_voice_name' in raw||'bridal_voice_provider' in raw)&&!realtime)throw Error('Realtime voice unavailable.');
  // 09/12 fix: the form sends every setting it shows. A saved value that is unchanged is not checked again, so one
  // older or unrecognised value (such as a time format of 24h) cannot block every other change on the page.
  const stored:any={...current,...tenantAI(auth.workspace),realtime_voice_name:realtimeVoiceFor(auth.workspace),live_voice_name:liveVoiceFor(auth.workspace)};
  for(const key of Object.keys(raw))if(key!=='voice'&&raw[key]===stored[key]&&raw[key]===auth.workspace[key]&&(()=>{try{validatePreferences({[key]:raw[key]});return false;}catch{return true;}})())delete raw[key];
  if(staff){
   changes=validatePreferences(raw);
   // 09/12 fix (replaces the 08/12 rule): staff choose a Natural voice and a Standard voice, but every live call speaks
   // in the realtime voice. A changed Natural voice becomes the live call voice; a changed Standard voice alone becomes
   // the voice everywhere. A realtime voice changed in the same save (bridal demo only) still wins for realtime.
   if((changes.voice_provider||current.voice_provider)!=='elevenlabs'){
    const ttsVoices=AI_CATALOG.voices[changes.speech_model||tenantAI(auth.workspace).speech_model]||[];
    const liveChanged=changes.live_voice_name!==undefined&&changes.live_voice_name!==(liveCalls?staffLiveVoice(auth.workspace):liveVoiceFor(auth.workspace));
    const standardChanged=changes.voice_name!==undefined&&changes.voice_name!==tenantAI(auth.workspace).voice_name;
    const realtimeChanged=changes.realtime_voice_name!==undefined&&changes.realtime_voice_name!==realtimeVoiceFor(auth.workspace);
    if(liveChanged&&!(liveCalls?LIVE_VOICES:REALTIME_VOICES).includes(changes.live_voice_name))throw Error('That natural voice cannot be used for live calls. Choose another.');
    const lead=liveChanged?changes.live_voice_name:standardChanged?changes.voice_name:'';
    if(lead){const chosen={voice_name:changes.voice_name,live_voice_name:changes.live_voice_name,realtime_voice_name:changes.realtime_voice_name};
     Object.assign(changes,syncedVoices(lead,ttsVoices));
     if(standardChanged)changes.voice_name=chosen.voice_name;if(liveChanged)changes.live_voice_name=chosen.live_voice_name;if(realtimeChanged)changes.realtime_voice_name=chosen.realtime_voice_name;}
    else if(realtimeChanged)changes.live_voice_model='gpt-live-1';else delete changes.realtime_voice_name;
   }
   validateAI({...auth.workspace,...changes});
   if(['voice_provider','elevenlabs_model','elevenlabs_voice_id'].some(key=>key in changes))await validateElevenVoice({...auth.workspace,...changes});
  }else{
   if(Object.keys(raw).some(key=>key!=='voice'&&key!=='realtime_voice_name'&&key!=='bridal_voice_provider'&&!regionalKeys.includes(key)))throw Error('Unsupported customer preference.');
   const {voice,...region}=raw;
   changes=validatePreferences(region);
   const ttsVoices=AI_CATALOG.voices[tenantAI(auth.workspace).speech_model]||[];
   const explicitRealtime=changes.realtime_voice_name;
   const voiceChanged=voice!==undefined&&voice!==selectedVoice(auth.workspace);
   const realtimeChanged=explicitRealtime!==undefined&&explicitRealtime!==realtimeVoiceFor(auth.workspace);
   // First-look fix 08/12: a save of the voice shown is written to every engine, so they all hold it explicitly.
   // Release audit 08/12: the form always sends the voice it shows. A voice that is unchanged but no longer offered
   // (an older choice such as fable) is left as it is, so the customer can still save their other settings.
   if(voice!==undefined&&(voiceChanged||voices.some(item=>item.value===voice))){
    if(!voices.some(item=>item.value===voice))throw Error('Choose an available voice.');
    // A regional voice is a live call voice only: the standard voice is left as it is.
    if(elevenSelected||!regionalVoice(voice))changes[voiceKey]=voice;
    if(!elevenSelected)Object.assign(changes,syncedVoices(voice,ttsVoices));
   }
   // Release audit 08/12: a realtime voice the customer changed in this save is kept, and when it is the only voice
   // they changed it becomes the voice for the other engines too.
   if(realtimeChanged){if(!voiceChanged&&!elevenSelected)Object.assign(changes,syncedVoices(explicitRealtime,ttsVoices));changes.realtime_voice_name=explicitRealtime;}
  }
 }catch(error){return Response.json({error:error.message},{status:400});}
 const workspace=await client.asServiceRole.entities.Workspace.update(auth.workspace.id,changes);
 // Release audit 08/12: pre-recorded wording is re-recorded in the new voice, so a call never mixes two voices.
 // A regional voice speaks every reply itself, so there is nothing to record in advance (POC 6cfe9c60).
 if(!agentRegionalVoice(workspace)&&(realtimeVoiceFor(workspace)!==realtimeVoiceFor(auth.workspace)||liveVoiceFor(workspace)!==liveVoiceFor(auth.workspace)||tenantAI(workspace).voice_name!==tenantAI(auth.workspace).voice_name))
  void import('../../shared/speech-prewarm.ts').then(({schedulePrewarm})=>schedulePrewarm(client.asServiceRole,workspace,{invalidate:false})).catch(()=>{});
 return Response.json({...payload(workspace),workspace:staff?workspace:{id:workspace.id,...regional(preferences(workspace))}});
}catch{return Response.json({error:'Preferences could not be saved.'},{status:500});}}
