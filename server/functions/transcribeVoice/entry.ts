import {createClientFromRequest} from '../../runtime/client.ts';
import {voiceAccess,reserveVoiceUse,validateWav,openAIRequest} from '../../shared/voice.ts';
import {ASSISTANT_LOCALE} from '../../shared/tenant-preferences.mjs';
import {elevenTranscribe} from '../../shared/elevenlabs.ts';
import {recordSpeechUsage} from '../../shared/usage.ts';
export default async function(req) {
 try {
  if(!(req.headers.get('content-type')||'').includes('multipart/form-data'))return Response.json({error:'Send a voice recording.'},{status:400});
  const base44=createClientFromRequest(req),form=await req.formData();
  const auth=await voiceAccess(base44,req,{key:form.get('key'),hostOrigin:form.get('hostOrigin'),_pilotSession:form.get('_pilotSession')});
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const file=form.get('file');
  if(!(file instanceof File)||file.size>960044)return Response.json({error:'Keep each voice question under 30 seconds.'},{status:400});
  let duration;try {duration=validateWav(new Uint8Array(await file.arrayBuffer()));}catch(error){return Response.json({error:error.message},{status:400});}
  if(!await reserveVoiceUse(base44,auth.workspace,'transcribe'))return Response.json({error:'Voice usage limit reached. Please type or try later.'},{status:429});
  if(auth.workspace.voice_provider==='elevenlabs'){
   const text=await elevenTranscribe(file,ASSISTANT_LOCALE);
   await recordSpeechUsage(base44.asServiceRole,auth.workspace,'elevenlabs','scribe_v2','speech_recognition',{duration_seconds:duration,duration_reported:true});
   if(text.length<2)return Response.json({error:'I did not catch a clear question. Please try again.'},{status:422});
   if(text.length>1200)return Response.json({error:'Please split that into a shorter question.'},{status:422});
   return Response.json({text});
  }
  const body=new FormData();
  body.set('file',file,'question.wav');
  const configured=auth.workspace.transcription_model||'whisper-1';
  body.set('model',['whisper-1','gpt-transcribe'].includes(configured)?configured:'whisper-1');
  body.set('response_format','json');
  // Vocabulary hint only: the provider still transcribes the recorded question.
  body.set('prompt','Business name: '+String(auth.workspace.business_name||'').replace(/[\r\n]/g,' ').slice(0,160)+'.');
  const response=await openAIRequest('transcriptions',auth.apiKey,body);
  const result=await response.json(),text=String(result.text||'').trim();
  await recordSpeechUsage(base44.asServiceRole,auth.workspace,'openai',String(body.get('model')),'speech_recognition',{duration_seconds:duration,duration_reported:true});
  if(text.length<2)return Response.json({error:'I did not catch a clear question. Please try again.'},{status:422});
  if(text.length>1200)return Response.json({error:'Please split that into a shorter question.'},{status:422});
  return Response.json({text});
 } catch(error){return Response.json({error:error.name==='TimeoutError'?'Voice took too long. Please try again or type your question.':error.message||'Voice could not be transcribed.'},{status:502});}
}
