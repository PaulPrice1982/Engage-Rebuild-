import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {LIVE_VOICES,REALTIME_VOICES,preferences,validatePreferences,realtimeVoiceFor} from '../../shared/tenant-preferences.mjs';
import {bridalDemoKey,bridalLiveProvider} from '../../shared/speech-engine.ts';
import {AI_CATALOG,tenantAI,validateAI} from '../../shared/ai.ts';
import {elevenLabsEnabled,elevenCatalog,validateElevenVoice} from '../../shared/elevenlabs.ts';
import {reserveVoiceUse} from '../../shared/voice.ts';
import {renderAgentSpeech,VOICE_SAMPLE} from '../../shared/agent-speech.ts';
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});
 const staff=user.role==='admin',current=preferences(auth.workspace),elevenSelected=current.voice_provider==='elevenlabs';
 const realtime=auth.workspace.embed_key===bridalDemoKey&&process.env.PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk';
 const regionalKeys=['regional_locale','display_timezone','date_format','time_format'];
 const regional=settings=>Object.fromEntries(regionalKeys.map(key=>[key,settings[key]]));
 const catalog={liveVoices:LIVE_VOICES,liveModels:['gpt-live-1'],speechModels:AI_CATALOG.speech_model,voices:AI_CATALOG.voices,transcriptionModels:AI_CATALOG.transcription_model};
 const eleven={configured:elevenLabsEnabled()&&!!process.env.ELEVENLABS_API_KEY,models:[],voices:[],error:''};
 if(eleven.configured&&(staff||elevenSelected))try{Object.assign(eleven,await elevenCatalog(body.refresh===true));}catch{eleven.error='ElevenLabs voices could not be loaded. Retry after checking the connection.';}
 const voiceKey=elevenSelected?'elevenlabs_voice_id':'voice_name';
 const speechSettings=tenantAI(auth.workspace);
 const selectedVoice=workspace=>elevenSelected?preferences(workspace)[voiceKey]:tenantAI(workspace)[voiceKey];
 const voices=elevenSelected?eleven.voices.map(({value,label})=>({value,label})):(AI_CATALOG.voices[speechSettings.speech_model]||[]).filter(value=>REALTIME_VOICES.includes(value)&&LIVE_VOICES.includes(value)).map(value=>({value,label:value[0].toUpperCase()+value.slice(1)}));
 const payload=workspace=>{
  const settings=preferences(workspace);
  const realtimeSettings=realtime?{bridal_voice_provider:bridalLiveProvider(workspace,{key:bridalDemoKey,hostOrigin:process.env.PUBLIC_ORIGIN}),realtime_voice_name:realtimeVoiceFor(workspace)}:{};
  const realtimeCatalog=realtime?{realtimeVoices:REALTIME_VOICES}:{};
  return staff?{settings:{...settings,...realtimeSettings},catalog:{...catalog,elevenlabs:eleven,...realtimeCatalog}}:{settings:{...regional(settings),voice:selectedVoice(workspace),...realtimeSettings},catalog:{voiceChoices:voices,...realtimeCatalog}};
 };
 if(body.action==='get')return Response.json(payload(auth.workspace));
 if(body.action==='preview'){
  const requested=body.settings||{};
  if(requested.realtime_voice_name!==undefined){
   if(!realtime||!REALTIME_VOICES.includes(requested.realtime_voice_name))return Response.json({error:'Choose an available realtime voice.'},{status:400});
   if(!process.env.OPENAI_API_KEY)return Response.json({error:'Configure the OpenAI connection first.'},{status:503});
   if(!await reserveVoiceUse(client,auth.workspace,'speak'))return Response.json({error:'Voice usage limit reached.'},{status:429});
   try{
    const {realtimeVoiceSample}=await import('../../runtime/realtime-voice-sample.ts');
    return Response.json({audio:await realtimeVoiceSample(requested.realtime_voice_name,VOICE_SAMPLE,process.env.OPENAI_API_KEY),mimeType:'audio/wav',sample:VOICE_SAMPLE});
   }catch{return Response.json({error:'OpenAI could not play this realtime voice sample.'},{status:502});}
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
   if(preview.voice_provider==='elevenlabs'){
    if(!eleven.configured)return Response.json({error:'Voice is awaiting configuration in the Command Centre.'},{status:503});
    await validateElevenVoice(preview);
   }else{
    validateAI(preview);
    if(!process.env.OPENAI_API_KEY)return Response.json({error:'Voice is awaiting configuration in the Command Centre.'},{status:503});
   }
   selection=preview;
  }catch(error){return Response.json({error:error.message},{status:400});}
  if(!await reserveVoiceUse(client,auth.workspace,'speak'))return Response.json({error:'Voice usage limit reached. Try again later.'},{status:429});
  try{return Response.json({...await renderAgentSpeech(client.asServiceRole,selection,VOICE_SAMPLE,process.env.OPENAI_API_KEY),sample:VOICE_SAMPLE});}
  catch{return Response.json({error:'The voice sample couldn’t be played. Try again shortly.'},{status:502});}
 }
 if(body.action!=='save')return Response.json({error:'Unknown action.'},{status:400});
 let changes;try{
  const raw=body.settings||{};
  if(('realtime_voice_name' in raw||'bridal_voice_provider' in raw)&&!realtime)throw Error('Realtime voice unavailable.');
  if(staff){
   changes=validatePreferences(raw);
   validateAI({...auth.workspace,...changes});
   if(['voice_provider','elevenlabs_model','elevenlabs_voice_id'].some(key=>key in changes))await validateElevenVoice({...auth.workspace,...changes});
  }else{
   if(Object.keys(raw).some(key=>key!=='voice'&&key!=='realtime_voice_name'&&key!=='bridal_voice_provider'&&!regionalKeys.includes(key)))throw Error('Unsupported customer preference.');
   const {voice,...region}=raw;
   changes=validatePreferences(region);
   // First-look fix 08/12: a realtime voice chosen here is also the voice for the other engines, where they have it.
   if(changes.realtime_voice_name&&!elevenSelected){if(LIVE_VOICES.includes(changes.realtime_voice_name))changes.live_voice_name=changes.realtime_voice_name;if((AI_CATALOG.voices[tenantAI(auth.workspace).speech_model]||[]).includes(changes.realtime_voice_name))changes.voice_name=changes.realtime_voice_name;}
   // First-look fix 08/12: a save of the voice already shown is still written, so every engine holds it explicitly.
   if(voice!==undefined){
    if(!voices.some(item=>item.value===voice))throw Error('Choose an available voice.');
    changes[voiceKey]=voice;
    if(!elevenSelected&&LIVE_VOICES.includes(voice))changes.live_voice_name=voice;
    // First-look fix 08/12: the same choice also drives the realtime engines Try assistant and the website use.
    if(!elevenSelected&&REALTIME_VOICES.includes(voice))changes.realtime_voice_name=voice;
   }
  }
 }catch(error){return Response.json({error:error.message},{status:400});}
 const workspace=await client.asServiceRole.entities.Workspace.update(auth.workspace.id,changes);
 return Response.json({...payload(workspace),workspace:staff?workspace:{id:workspace.id,...regional(preferences(workspace))}});
}catch{return Response.json({error:'Preferences could not be saved.'},{status:500});}}
