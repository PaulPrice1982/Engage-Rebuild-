import {validateAI} from './ai.ts';
import {openAIRequest} from './voice.ts';
import {recordSpeechUsage} from './usage.ts';
import {elevenSpeech,recordElevenUsage} from './elevenlabs.ts';

export const VOICE_SAMPLE = 'Hello, it’s nice to meet you. Tell me what you’re looking for, and I’ll help you find the right next step.';

// 2026.12.16v0.12.1: recordUsage false is for the platform background warming of Test voice samples
// (voice-sample-cache.ts), which no customer asked for; only a sample made for a customer's own press is charged.
export async function renderAgentSpeech(service,workspace,text,apiKey,{recordUsage=true}={}){
 if(workspace.voice_provider==='elevenlabs'){
  const speech=await elevenSpeech(text,workspace);
  if(recordUsage)await recordElevenUsage(service,workspace,workspace.elevenlabs_model,text.length);
  return speech;
 }
 const {speech_model,voice_name}=validateAI(workspace);
 const instructions='Speak English with a natural, neutral British (UK) accent, not an American accent. Keep the UK accent consistent throughout. Speak as a warm, helpful British receptionist having a relaxed one-to-one conversation. Use natural emphasis, contractions in pronunciation, varied intonation and brief pauses. Sound interested and reassuring, with a steady conversational pace. Say full weekday and month names and expand ordinary abbreviations into full words; preserve proper names, email addresses, web addresses and reference codes. Read only the supplied words; preserve all prices, conditions and facts. This is an AI assistant.';
 const response=await openAIRequest('speech',apiKey,{model:speech_model,voice:voice_name,input:text,response_format:'mp3',...(speech_model==='gpt-4o-mini-tts'?{instructions}:{})},true);
 const bytes=await response.arrayBuffer();
 if(recordUsage)await recordSpeechUsage(service,workspace,'openai',speech_model,'speech',{characters_submitted:Array.from(text).length});
 if(!bytes.byteLength||bytes.byteLength>4*1024*1024)throw Error('The spoken reply is unavailable. Read the text answer instead.');
 return {audio:Buffer.from(bytes).toString('base64'),mimeType:'audio/mpeg'};
}
