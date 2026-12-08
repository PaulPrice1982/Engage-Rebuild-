import {sharedAudioContext} from './audioUnlock.js';
import {VOICE_NEEDS_HTTPS} from './deviceSupport.js';
export function encodeVoiceWav(samples,sourceRate) {
 const length=Math.floor(samples.length*16000/sourceRate),buffer=new ArrayBuffer(44+length*2),view=new DataView(buffer);
 const put=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
 put(0,'RIFF');view.setUint32(4,36+length*2,true);put(8,'WAVE');put(12,'fmt ');view.setUint32(16,16,true);
 view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);put(36,'data');view.setUint32(40,length*2,true);
 for(let i=0;i<length;i++){const position=i*sourceRate/16000,left=Math.floor(position),mix=position-left;const value=Math.max(-1,Math.min(1,(samples[left]||0)*(1-mix)+(samples[left+1]||0)*mix));view.setInt16(44+i*2,value<0?value*32768:value*32767,true);}
 return new Blob([buffer],{type:'audio/wav'});
}
// v0.13: the loudness that counts as speech follows the room. iPad automatic gain lifts room noise above a fixed
// level, so every block looked like speech and a turn only ended at the 25 second limit. The noise floor is measured
// over the first CALIBRATION_MS of microphone audio (outside playback), from its quietest block so a visitor who starts
// talking at once does not raise it; speech is then about three times the floor, never below the old fixed level and
// never above MAX_THRESHOLD. The floor only moves down afterwards, when the room gets quieter.
export const MIN_THRESHOLD=0.018,MAX_THRESHOLD=0.12,NOISE_MULTIPLIER=3,CALIBRATION_MS=400,END_SILENCE_MS=900,MAX_TURN_SECONDS=25;
export const speechThreshold=floor=>Math.min(MAX_THRESHOLD,Math.max(MIN_THRESHOLD,(Number(floor)||0)*NOISE_MULTIPLIER));
export const blockLevel=block=>{let energy=0;for(const sample of block)energy+=sample*sample;return block.length?Math.sqrt(energy/block.length):0;};
// Pure: tracks the noise floor. observe(level, ms) adds one block of the given duration; threshold() is the level a
// block must exceed to count as speech (MIN_THRESHOLD until calibration has finished).
export function createNoiseFloor({calibrationMs=CALIBRATION_MS}={}){
 let measured=0,floor=Infinity,ready=false;
 return {
  observe(level,ms,{speaking=false}={}){
   const value=Number(level);if(!Number.isFinite(value)||value<0)return;
   if(!ready){floor=Math.min(floor,value);measured+=Math.max(0,Number(ms)||0);if(measured>=calibrationMs)ready=true;return;}
   if(!speaking&&value<floor)floor=value;
  },
  threshold(){return ready?speechThreshold(floor):MIN_THRESHOLD;},
  get ready(){return ready;},
  get floor(){return ready?floor:null;},
 };
}
// Pure: a turn ends END_SILENCE_MS after the last loud block, or at MAX_TURN_SECONDS of audio.
export const turnShouldEnd=({now,lastSound,seconds})=>now-lastSound>END_SILENCE_MS||seconds>=MAX_TURN_SECONDS;

// iPad and iPhone: the reply is played through the shared AudioContext that the visitor's tap unlocked (audioUnlock.js).
// A context created here, after the microphone prompt, would be suspended by Safari and the reply would be silent.
// The shared context stays open after the session so the next session can still play.
export async function createVoiceCapture(onTurn,onError,onSpeech,{context:provided=undefined}={}) {
 if(globalThis.isSecureContext===false)throw new Error(VOICE_NEEDS_HTTPS);// go-live rehearsal R1: http page
 if(!navigator.mediaDevices?.getUserMedia||!(window.AudioContext||/** @type {any} */(window).webkitAudioContext))throw new Error('Voice is unavailable in this browser. Please type your question.');
 const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
 let context,closed=false;const shared=provided!==undefined?provided:sharedAudioContext();
 try {context=shared||new AudioContext();await context.resume();}catch(error){stream.getTracks().forEach(track=>track.stop());throw error;}
 // Safari suspends (or "interrupts") the context when the page is backgrounded, a call comes in or the route changes;
 // a suspended context delivers no microphone audio, so the visitor's turn would never end. Resume it.
 const revive=()=>{if(!closed&&context.state&&context.state!=='running'&&context.state!=='closed')context.resume?.().catch(()=>{});};
 context.addEventListener?.('statechange',revive);
 const release=()=>{context.removeEventListener?.('statechange',revive);if(context!==shared)context.close().catch(()=>{});};
 let source,processor,muted;
 try {source=context.createMediaStreamSource(stream);processor=context.createScriptProcessor(2048,1,1);muted=context.createGain();
  muted.gain.value=0;source.connect(processor);processor.connect(muted);muted.connect(context.destination);
 } catch(error) {stream.getTracks().forEach(track=>track.stop());release();throw error;}
 let listening=false,speaking=false,blocks=[],prefix=[],lastSound=0,count=0,voicedSamples=0,playback=null;
 const noise=createNoiseFloor();
 const reset=()=>{speaking=false;blocks=[];prefix=[];lastSound=0;count=0;voicedSamples=0;};
 const finish=()=>{
  if(closed||!listening||!speaking)return false;
  if(voicedSamples/context.sampleRate<0.25||count/context.sampleRate<0.35){reset();return false;}
  listening=false;
  const joined=new Float32Array(count);let offset=0;for(const part of blocks){joined.set(part,offset);offset+=part.length;}
  reset();Promise.resolve(onTurn(encodeVoiceWav(joined,context.sampleRate))).catch(onError);return true;
 };
 processor.onaudioprocess=event=>{
  if(closed)return;
  const block=new Float32Array(event.inputBuffer.getChannelData(0)),level=blockLevel(block);
  // The room is measured outside playback, so the assistant's own voice is never taken for the noise floor.
  if(!playback)noise.observe(level,block.length/context.sampleRate*1000,{speaking});
  if(!listening)return;
  // CH05: listening continues during playback; a stricter level then resists speaker echo.
  const loud=level>(playback?Math.max(0.05,noise.threshold()):noise.threshold()),now=performance.now();
  if(loud&&!speaking){speaking=true;blocks=prefix.slice();count=blocks.reduce((sum,item)=>sum+item.length,0);prefix=[];}
  if(!speaking){prefix.push(block);if(prefix.length>Math.ceil(context.sampleRate*.2/block.length))prefix.shift();return;}
  blocks.push(block);count+=block.length;if(loud){
   lastSound=now;
   const speechThreshold=context.sampleRate*0.25;
   if(voicedSamples<speechThreshold&&voicedSamples+block.length>=speechThreshold)onSpeech?.();
   voicedSamples+=block.length;
  }
  if(turnShouldEnd({now,lastSound,seconds:count/context.sampleRate}))finish();
 };
 return {
  listen(){if(!closed){reset();listening=true;}},
  finish,
  pause(){listening=false;reset();},
  interrupt(){if(playback){try{playback.stop();}catch{}playback=null;}},
  async play(bytes){
   if(closed)return;
   const decoded=await context.decodeAudioData(bytes.slice(0));if(closed)return;
   await new Promise((resolve,reject)=>{const node=context.createBufferSource();playback=node;node.buffer=decoded;node.connect(context.destination);
    node.onended=()=>{if(playback===node)playback=null;node.disconnect();resolve(undefined);};
    try{node.start();}catch(error){reject(error);}
   });
  },
  dispose(){if(closed)return;closed=true;listening=false;reset();if(playback){try{playback.stop();}catch{}playback=null;}processor.onaudioprocess=null;source.disconnect();processor.disconnect();muted.disconnect();stream.getTracks().forEach(track=>track.stop());release();}
 };
}
