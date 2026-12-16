import {regionalVoices,regionalVoice,REGIONAL_LIVE_MODEL,agentRegionalVoice} from './regional-voices.mjs';
export const REALTIME_VOICES=['alloy','ash','ballad','coral','echo','sage','shimmer','verse','marin','cedar'];
export const ASSISTANT_LOCALE = 'en-GB';
export const LIVE_VOICES=[...REALTIME_VOICES,...regionalVoices.map(voice=>voice.value)];
// First-look fix 08/12: every spoken path (preview, Try assistant, the live website session) says this, so a realtime
// voice cannot drift into its default American accent. "British English" alone only steers vocabulary.
export const UK_ACCENT='Speak English with a natural, neutral British (UK) accent throughout, never an American accent. Keep the accent stable from the first word to the last.';
// One saved selection drives every engine. The realtime engines (GPT-Realtime and ChatGPT Live) use realtime_voice_name,
// falling back to the voice the business chose under Voice & region (coral when never changed, the speech default)
// when that voice exists there too. Before this, an unchanged default previewed as coral but went live as marin.
export function realtimeVoiceFor(ws={}){return REALTIME_VOICES.includes(ws?.realtime_voice_name)?ws.realtime_voice_name:REALTIME_VOICES.includes(ws?.voice_name||'coral')?(ws?.voice_name||'coral'):'marin';}
// Release audit 08/12: one voice choice is written to every engine that offers it, so preview, Live and realtime agree.
export function syncedVoices(voice,ttsVoices=[]){const out={};if(LIVE_VOICES.includes(voice))out.live_voice_name=voice;if(REALTIME_VOICES.includes(voice)){out.realtime_voice_name=voice;out.live_voice_model='gpt-live-1';}else if(regionalVoice(voice))out.live_voice_model=REGIONAL_LIVE_MODEL;if(ttsVoices.includes(voice))out.voice_name=voice;return out;}
export function liveVoiceFor(ws={}){return LIVE_VOICES.includes(ws?.live_voice_name)?ws.live_voice_name:LIVE_VOICES.includes(ws?.voice_name||'coral')?(ws?.voice_name||'coral'):'vesper';}
export function preferences(ws={}){return {voice_provider:ws.voice_provider==='elevenlabs'?'elevenlabs':'openai',elevenlabs_model:ws.elevenlabs_model||'eleven_flash_v2_5',elevenlabs_voice_id:ws.elevenlabs_voice_id||'',regional_locale:ws.regional_locale||'en-GB',display_timezone:ws.display_timezone||'Europe/London',date_format:ws.date_format||'day_month_year',time_format:timeFormat(ws.time_format),live_voice_model:agentRegionalVoice(ws)?REGIONAL_LIVE_MODEL:'gpt-live-1',live_voice_name:LIVE_VOICES.includes(ws.live_voice_name)?ws.live_voice_name:'vesper',speech_model:ws.speech_model||'gpt-4o-mini-tts',voice_name:ws.voice_name||'coral',transcription_model:ws.transcription_model||'whisper-1'};}
// 09/12 audit: some workspaces hold 12h or 24h. They are read as 12 or 24 everywhere, so the page shows the format the
// assistant really uses, and saving turns them into the standard value.
export function timeFormat(value){const text=String(value||'').trim().toLowerCase();return text==='24'||text==='24h'?'24':'12';}
export function validatePreferences(raw){
 const out={};
 for(const [key,value] of Object.entries(raw)){
  if(key==='bridal_voice_provider'&&['openai-realtime','elevenlabs-speech-engine'].includes(value))out[key]=value;
  else if(key==='realtime_voice_name'&&REALTIME_VOICES.includes(value))out[key]=value;
  else if(key==='voice_provider'&&['openai','elevenlabs'].includes(value))out[key]=value;
  else if(key==='elevenlabs_model'&&['eleven_flash_v2_5','eleven_turbo_v2_5','eleven_multilingual_v2','eleven_v3'].includes(value))out[key]=value;
  else if(key==='elevenlabs_voice_id'&&/^[a-zA-Z0-9_-]{0,100}$/.test(String(value)))out[key]=String(value);
  else if(key==='regional_locale'){try{out[key]=Intl.getCanonicalLocales(String(value))[0];new Intl.DateTimeFormat(out[key]).format();}catch{throw Error('Choose a valid regional locale.');}}
  else if(key==='display_timezone'){try{new Intl.DateTimeFormat('en',{timeZone:String(value)}).format();out[key]=String(value);}catch{throw Error('Choose a recognised timezone.');}}
  else if(key==='date_format'&&['day_month_year','month_day_year','year_month_day'].includes(value))out[key]=value;
  else if(key==='time_format'&&['12','24','12h','24h'].includes(value))out[key]=timeFormat(value);
  else if(key==='live_voice_model'&&['gpt-live-1',REGIONAL_LIVE_MODEL].includes(value))out[key]=value;
  else if(key==='live_voice_name'&&LIVE_VOICES.includes(value))out[key]=value;
  else if(['speech_model','voice_name','transcription_model'].includes(key))out[key]=String(value);
  else throw Error('Unsupported customer preference.');
 }
 return out;
}
