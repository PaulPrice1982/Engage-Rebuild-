// Sound on iPad and iPhone (and any browser with a strict autoplay policy) without the visitor changing a setting.
// Safari only lets a page start sound from inside a tap. Engage's replies arrive after a network round trip, long after
// the tap, so a player created for each reply is treated as autoplay and blocked. unlockAudio() must be called
// synchronously at the start of a tap handler (before any await). It resumes one shared AudioContext and plays a
// silent sound on one shared <audio> element; both then stay allowed to play for the rest of the page's life, and every
// reply is played through them. It is safe to call on every tap, and does nothing where audio is unavailable.
const SILENT_WAV='data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';
let context=null,element=null,unlocked=false;

const AudioContextClass=()=>globalThis.AudioContext||/** @type {any} */(globalThis).webkitAudioContext||null;

export function sharedAudioContext(){
 if(context&&context.state!=='closed')return context;
 const Context=AudioContextClass();
 if(!Context)return null;
 try{context=new Context();}catch{context=null;}
 return context;
}

export function sharedAudioElement(){
 if(element)return element;
 const Player=globalThis.Audio;
 if(typeof Player!=='function')return null;
 try{element=new Player();element.preload='auto';element.setAttribute?.('playsinline','');element.setAttribute?.('webkit-playsinline','');}catch{element=null;}
 return element;
}

export function unlockAudio({recording=false}={}){
 // v0.13: the Safari audio session type is deliberately left as Safari's own default ("auto"). v0.8 set it to
 // play-and-record or playback; on an iPad that can turn off the microphone's echo and noise processing, so the
 // assistant's own voice or room noise kept the microphone "hearing" the visitor after they had stopped talking.
 void recording;
 const ctx=sharedAudioContext();
 if(ctx){
  try{const resumed=ctx.resume?.();resumed?.catch?.(()=>{});}catch{}
  try{const buffer=ctx.createBuffer(1,1,22050),node=ctx.createBufferSource();node.buffer=buffer;node.connect(ctx.destination);node.start(0);}catch{}
 }
 const audio=sharedAudioElement();
 if(audio&&!unlocked){
  try{
   audio.muted=false;audio.src=SILENT_WAV;
   const played=audio.play();
   if(played&&typeof played.then==='function')played.then(()=>{unlocked=true;},()=>{});else unlocked=true;
  }catch{}
 }
 return ctx;
}

export const audioUnlocked=()=>unlocked||context?.state==='running';

// A reply that was blocked anyway (for example the visitor's first action was typing, not a tap) plays on the next tap
// or key press anywhere on the page. Returns a cancel function.
export function resumeOnNextGesture(resume){
 const doc=globalThis.document;
 if(!doc?.addEventListener){return ()=>{};}
 const events=['pointerdown','touchend','keydown','click'];
 let done=false;
 const handler=()=>{if(done)return;done=true;cancel();unlockAudio();try{resume();}catch{}};
 const cancel=()=>{for(const name of events)doc.removeEventListener(name,handler,true);};
 for(const name of events)doc.addEventListener(name,handler,true);
 return ()=>{done=true;cancel();};
}
