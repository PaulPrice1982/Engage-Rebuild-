// CH05: plays approved speech segments in order and reports what was actually heard. A clip counts as
// played only when it ends; an interruption reports the current clip as interrupted and queued clips as
// unplayed. Blocked autoplay never produces a played receipt.
// iPad and iPhone: replies play through one shared <audio> element unlocked by the visitor's tap (audioUnlock.js), and a
// reply that is still blocked waits for the next tap instead of being dropped, so no browser setting needs changing.
import {resumeOnNextGesture,sharedAudioElement} from './audioUnlock.js';
export const CLIP_QUEUE_LIMIT=24;
// One player at a time owns the shared element; another player that needs to speak meanwhile gets its own element.
let sharedOwner=null;
export function createVoiceClipPlayer({onStart,onEnd,onError,onReceipt=(/** @type {any} */ _receipt)=>{}},dependencies={}){
 const AudioPlayer=dependencies.AudioPlayer||Audio,urls=dependencies.urls||URL,now=dependencies.now||(()=>Date.now());
 // The shared, tap-unlocked element is used unless a player is injected (tests, previews).
 const shared=dependencies.AudioPlayer?null:(dependencies.sharedElement||sharedAudioElement)();
 const resumeLater=dependencies.resumeOnNextGesture||resumeOnNextGesture;
 let queue=[],current=null,closed=false,generation=0,waiting=null;
 const self={};
 const playerFor=url=>{if(!shared||(sharedOwner&&sharedOwner!==self))return new AudioPlayer(url);sharedOwner=self;shared.src=url;shared.volume=1;return shared;};
 // P2-02: startedAt (browser clock) lets the server measure when the visitor first heard the answer.
 const receipt=(clip,status,playedMs=0,startedAt=undefined)=>{if(Number.isInteger(clip?.seq))onReceipt({seq:clip.seq,generation:clip.generation,status,playedMs:Math.max(0,Math.round(playedMs)),...(Number.isFinite(startedAt)?{startedAt}:{})});};
 const finish=()=>{if(!current)return;current.audio.onended=null;current.audio.onerror=null;current.audio.pause();if(current.audio===shared&&sharedOwner===self)sharedOwner=null;urls.revokeObjectURL(current.url);current=null;};
 const stopWaiting=()=>{if(waiting){waiting();waiting=null;}};
 const drop=status=>{for(const clip of queue)receipt(clip,status);queue=[];};
 const play=()=>{if(closed||current||!queue.length)return;const clip=queue.shift(),version=generation;
  try{const binary=atob(clip.audio),bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));const url=urls.createObjectURL(new Blob([bytes],{type:clip.mimeType||'audio/mpeg'})),audio=playerFor(url);current={audio,url,clip,started:now()};onStart(clip.text,clip);
   audio.onended=()=>{if(version!==generation)return;const played=current;finish();receipt(clip,'played',now()-played.started,played.started);if(queue.length)play();else onEnd();};
   audio.onerror=()=>{if(version!==generation)return;finish();receipt(clip,'unplayed');drop('unplayed');onError('The assistant voice could not play. Your conversation is saved.');};
   Promise.resolve(audio.play()).catch(error=>{if(version!==generation)return;finish();
    // Autoplay blocked: keep this reply and everything queued after it, and play on the visitor's next tap.
    if(error?.name==='NotAllowedError'&&!waiting){queue.unshift(clip);onError('Tap anywhere to hear the assistant.');waiting=resumeLater(()=>{waiting=null;if(version===generation)play();});return;}
    receipt(clip,'unplayed');drop('unplayed');onError('Audio playback was blocked. Tap the voice button again or use text.');});
  }catch{receipt(clip,'unplayed');drop('unplayed');onError('The spoken audio was invalid. Your conversation is saved.');}
 };
 return {
  enqueue(clip){if(closed||typeof clip.audio!=='string'||clip.audio.length>6000000||typeof clip.text!=='string')return;queue.push(clip);if(queue.length>CLIP_QUEUE_LIMIT){drop('unplayed');onError('Voice playback fell behind. Start voice again to continue.');return;}play();},
  // Stops audible output immediately. Returns true when something was playing or queued.
  interrupt(){const active=!!current||queue.length>0;generation++;stopWaiting();if(current){receipt(current.clip,'interrupted',now()-current.started,current.started);}finish();drop('unplayed');return active;},
  // P2-03: lower the current clip while the visitor may be interrupting; restore it if they were not.
  duck(){if(current)current.audio.volume=0.25;return !!current;},
  restore(){if(current)current.audio.volume=1;},
  get playing(){return !!current;},
  close(){closed=true;generation++;stopWaiting();if(current)receipt(current.clip,'interrupted',now()-current.started);finish();drop('unplayed');},
 };
}
