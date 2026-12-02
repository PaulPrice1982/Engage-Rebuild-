import {sharedAudioContext} from './audioUnlock.js';
export function encodeVoiceWav(samples,sourceRate) {
 const length=Math.floor(samples.length*16000/sourceRate),buffer=new ArrayBuffer(44+length*2),view=new DataView(buffer);
 const put=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
 put(0,'RIFF');view.setUint32(4,36+length*2,true);put(8,'WAVE');put(12,'fmt ');view.setUint32(16,16,true);
 view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);put(36,'data');view.setUint32(40,length*2,true);
 for(let i=0;i<length;i++){const position=i*sourceRate/16000,left=Math.floor(position),mix=position-left;const value=Math.max(-1,Math.min(1,(samples[left]||0)*(1-mix)+(samples[left+1]||0)*mix));view.setInt16(44+i*2,value<0?value*32768:value*32767,true);}
 return new Blob([buffer],{type:'audio/wav'});
}
// iPad and iPhone: the reply is played through the shared AudioContext that the visitor's tap unlocked (audioUnlock.js).
// A context created here, after the microphone prompt, would be suspended by Safari and the reply would be silent.
// The shared context stays open after the session so the next session can still play.
export async function createVoiceCapture(onTurn,onError,onSpeech,{context:provided=undefined}={}) {
 if(!navigator.mediaDevices?.getUserMedia||!(window.AudioContext||/** @type {any} */(window).webkitAudioContext))throw new Error('Voice is unavailable in this browser. Please type your question.');
 const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
 let context;const shared=provided!==undefined?provided:sharedAudioContext();
 try {context=shared||new AudioContext();await context.resume();}catch(error){stream.getTracks().forEach(track=>track.stop());throw error;}
 const release=()=>{if(context!==shared)context.close().catch(()=>{});};
 let source,processor,muted;
 try {source=context.createMediaStreamSource(stream);processor=context.createScriptProcessor(2048,1,1);muted=context.createGain();
  muted.gain.value=0;source.connect(processor);processor.connect(muted);muted.connect(context.destination);
 } catch(error) {stream.getTracks().forEach(track=>track.stop());release();throw error;}
 let closed=false,listening=false,speaking=false,blocks=[],prefix=[],lastSound=0,count=0,voicedSamples=0,playback=null;
 const reset=()=>{speaking=false;blocks=[];prefix=[];lastSound=0;count=0;voicedSamples=0;};
 const finish=()=>{
  if(closed||!listening||!speaking)return false;
  if(voicedSamples/context.sampleRate<0.25||count/context.sampleRate<0.35){reset();return false;}
  listening=false;
  const joined=new Float32Array(count);let offset=0;for(const part of blocks){joined.set(part,offset);offset+=part.length;}
  reset();Promise.resolve(onTurn(encodeVoiceWav(joined,context.sampleRate))).catch(onError);return true;
 };
 processor.onaudioprocess=event=>{
  if(closed||!listening)return;
  const block=new Float32Array(event.inputBuffer.getChannelData(0));
  let energy=0;for(const sample of block)energy+=sample*sample;
  // CH05: listening continues during playback; a stricter level then resists speaker echo.
  const loud=Math.sqrt(energy/block.length)>(playback?0.05:0.018),now=performance.now();
  if(loud&&!speaking){speaking=true;blocks=prefix.slice();count=blocks.reduce((sum,item)=>sum+item.length,0);prefix=[];}
  if(!speaking){prefix.push(block);if(prefix.length>Math.ceil(context.sampleRate*.2/block.length))prefix.shift();return;}
  blocks.push(block);count+=block.length;if(loud){
   lastSound=now;
   const speechThreshold=context.sampleRate*0.25;
   if(voicedSamples<speechThreshold&&voicedSamples+block.length>=speechThreshold)onSpeech?.();
   voicedSamples+=block.length;
  }
  if((!loud&&now-lastSound>900)||count/context.sampleRate>=25)finish();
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
