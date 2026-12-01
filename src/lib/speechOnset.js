// CH05 local interruption support. Detects visitor speech onset from the microphone while assistant audio
// is playing, so playback can stop immediately instead of waiting for the server. Thresholds while audio
// is playing are deliberately stricter than normal listening to resist speaker echo; real-device tuning
// is still required (see AT18 and the performance gates).
export const PLAYBACK_THRESHOLD=0.05;
export const PLAYBACK_MIN_MS=180;

// Pure decision used by the detector: true once loud frames have lasted minMs.
export function onsetTracker({threshold=PLAYBACK_THRESHOLD,minMs=PLAYBACK_MIN_MS}={}){
 let loudSince=null;
 return {frame(rms,at){if(rms>threshold){if(loudSince===null)loudSince=at;return at-loudSince>=minMs;}loudSince=null;return false;},reset(){loudSince=null;}};
}

export function createSpeechOnset(stream,{onSpeech=()=>{},threshold=PLAYBACK_THRESHOLD,minMs=PLAYBACK_MIN_MS,intervalMs=40}={},dependencies={}){
 const Context=dependencies.AudioContext||globalThis.AudioContext;
 if(!Context||!stream)return {start(){},stop(){},dispose(){},supported:false};
 let context,source,analyser,timer=null,disposed=false;
 try{context=new Context();source=context.createMediaStreamSource(stream);analyser=context.createAnalyser();analyser.fftSize=1024;source.connect(analyser);}
 catch{return {start(){},stop(){},dispose(){},supported:false};}
 const data=new Float32Array(analyser.fftSize),tracker=onsetTracker({threshold,minMs}),clock=dependencies.now||(()=>performance.now());
 const sample=()=>{analyser.getFloatTimeDomainData(data);let energy=0;for(const value of data)energy+=value*value;if(tracker.frame(Math.sqrt(energy/data.length),clock())){stop();onSpeech?.();}};
 const stop=()=>{if(timer){clearInterval(timer);timer=null;}tracker.reset();};
 return {supported:true,
  start(){if(disposed||timer)return;context.resume?.().catch?.(()=>{});tracker.reset();timer=setInterval(sample,intervalMs);},
  stop,
  dispose(){if(disposed)return;disposed=true;stop();try{source.disconnect();}catch{}context.close?.().catch?.(()=>{});},
 };
}

const words=text=>String(text||'').toLowerCase().replace(/[’']/g,'').match(/[a-z0-9@.]+/g)||[];
// A transcript made mostly of words the assistant has just spoken is treated as echo, not visitor input.
export function isLikelyEcho(transcript,recentAssistant=[]){
 const heard=words(transcript);if(heard.length<3)return false;
 const spoken=new Set(recentAssistant.flatMap(words));if(!spoken.size)return false;
 const overlap=heard.filter(word=>spoken.has(word)).length/heard.length;
 return overlap>=0.8;
}
