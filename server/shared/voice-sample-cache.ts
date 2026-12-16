// 2026.12.16 voice speed: the portal's "Test voice" sample, kept ready per voice.
//
// Before this, every press of Test voice after choosing a voice synthesised the whole sample again (1.1 to 2.5 s
// measured for gpt-4o-mini-tts on 16/12, every voice alike) and the page threw the audio away whenever the choice
// changed. The sample is fixed platform wording (agent-speech.ts VOICE_SAMPLE) with no tenant or visitor data, so one
// recording per provider, model and voice serves every workspace; an ElevenLabs recording is kept per workspace as a
// workspace may use a voice of its own. Held in this process's memory only (nothing written to disk), bounded, and a
// request already in progress for the same voice is shared rather than repeated.
// warm(): when the Voice & region page loads, the voices it offers are recorded in the background, so choosing one
// and pressing Test voice plays straight away.
export const VOICE_SAMPLE_CACHE_MAX=64;
export const VOICE_SAMPLE_WARM_CONCURRENCY=3;
// Bumped when the sample wording or its speaking instructions change, so an older recording is never replayed.
export const VOICE_SAMPLE_VERSION='1';

type Sample={audio:string,mimeType:string};
const ready=new Map<string,Sample>();
const pending=new Map<string,Promise<Sample>>();

// The cache key for one sample. selection: the provider, model and voice it is spoken in.
export function voiceSampleKey({provider='openai',model='',voice='',workspaceId=''}:{provider?:string,model?:string,voice?:string,workspaceId?:string}){
 return JSON.stringify([VOICE_SAMPLE_VERSION,String(provider),String(model),String(voice),provider==='elevenlabs'?String(workspaceId):'']);
}

// True when the sample is recorded or being recorded now: asking for it costs no further provider call.
export const voiceSampleHeld=(key:string)=>ready.has(key)||pending.has(key);

// The recorded sample for key, recording it with render() when it is not held yet. A failed recording is not kept.
export function voiceSample(key:string,render:()=>Promise<Sample>):Promise<Sample>{
 const hit=ready.get(key);if(hit){ready.delete(key);ready.set(key,hit);return Promise.resolve(hit);}
 const inflight=pending.get(key);if(inflight)return inflight;
 const work=(async()=>{
  const result=await render();
  if(typeof result?.audio!=='string'||!result.audio||typeof result?.mimeType!=='string')throw Error('No playable audio.');
  const sample={audio:result.audio,mimeType:result.mimeType};
  ready.set(key,sample);while(ready.size>VOICE_SAMPLE_CACHE_MAX)ready.delete(ready.keys().next().value!);
  return sample;
 })().finally(()=>{pending.delete(key);});
 pending.set(key,work);
 return work;
}

// Record the samples not held yet, at bounded concurrency, in the background. Failures are logged without content.
export function warmVoiceSamples(items:{key:string,render:()=>Promise<Sample>}[],{concurrency=VOICE_SAMPLE_WARM_CONCURRENCY}:{concurrency?:number}={}){
 const todo=items.filter(item=>!ready.has(item.key)&&!pending.has(item.key));
 if(!todo.length)return Promise.resolve(0);
 let next=0,failed=0;
 return Promise.all(Array.from({length:Math.min(Math.max(1,concurrency),todo.length)},async()=>{
  while(next<todo.length){const item=todo[next++];await voiceSample(item.key,item.render).catch(()=>{failed++;});}
 })).then(()=>{if(failed)console.error('Voice samples: '+failed+' could not be recorded.');return todo.length-failed;});
}

export function clearVoiceSamples(){ready.clear();pending.clear();}
