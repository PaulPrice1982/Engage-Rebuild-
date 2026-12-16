// Build 6.1.1: the browser half of the phone voice profile (server/shared/phone-voice.ts). Used only when the server
// says this call confirms speech (a phone on its own loudspeaker); tablets and computers never load any of this.
//  - createTouchGuard: while a finger is on the screen or the page is scrolling, and for TOUCH_GUARD_MS after, voice
//    activity is not taken as the visitor talking over the assistant. The microphone is never muted.
//  - createVoiceCheck: after the voice service reports speech starting while the assistant is speaking, this measures
//    the phone's own (echo-cancelled) microphone; voice that lasts VOICE_CONFIRM_MS outside a touch confirms a real
//    interruption, so the answer stops without waiting for the transcript.
//  - createVoiceDebug: the ?voicedebug=1 readout. Device class, listening settings and events only: no words, no keys.
import {sharedAudioContext,unlockAudio} from './audioUnlock.js';
export const TOUCH_GUARD_MS=300;
// v0.101 (audit): a finger counted as down with no touch event for this long is a lost end event, not a touch.
export const TOUCH_STALE_MS=3000;
// 220 ms of voice within 1 s of the voice service's speech start. In Chromium with a synthetic voice (2026.12.16), speech
// that started mid-syllable reached 240 ms in a 900 ms window and was missed at 300 ms; taps and clicks never passed
// 60 ms. Only the early stop depends on this: the reply still waits for the server to confirm real words.
export const VOICE_CONFIRM_MS=220;
export const VOICE_WINDOW_MS=1000;

/** @param {{target?:any,now?:()=>number,guardMs?:number,staleMs?:number}} [options] */
export function createTouchGuard({target=globalThis,now=()=>Date.now(),guardMs=TOUCH_GUARD_MS,staleMs=TOUCH_STALE_MS}={}){
 let down=0,last=-Infinity;
 const touchLike=event=>!event?.pointerType||event.pointerType==='touch'||event.pointerType==='pen';
 const handlers={
  touchstart:()=>{down++;last=now();},touchmove:()=>{last=now();},
  touchend:()=>{down=Math.max(0,down-1);last=now();},touchcancel:()=>{down=0;last=now();},
  pointerdown:event=>{if(touchLike(event)){down++;last=now();}},pointermove:event=>{if(touchLike(event)&&down>0)last=now();},
  pointerup:event=>{if(touchLike(event)){down=Math.max(0,down-1);last=now();}},pointercancel:()=>{down=0;last=now();},
  scroll:()=>{last=now();},
  // v0.101 (audit): the page hidden, left or losing focus ends any touch, so a lost end event cannot latch the guard.
  visibilitychange:()=>{if(target?.document?.visibilityState==='hidden'||globalThis.document?.visibilityState==='hidden')down=0;},
  pagehide:()=>{down=0;},blur:()=>{down=0;},
 };
 const options={capture:true,passive:true};
 try{for(const [name,handler] of Object.entries(handlers))target?.addEventListener?.(name,handler,options);}catch{}
 return {
  active(){const since=now()-last;return (down>0&&since<staleMs)||since<guardMs;},
  dispose(){try{for(const [name,handler] of Object.entries(handlers))target?.removeEventListener?.(name,handler,options);}catch{}},
 };
}

// The microphone level (root mean square, 0 to 1) from the call's own stream, or null where audio analysis is missing.
// v0.101 (audit): on the page's shared AudioContext (audioUnlock.js), which the voice button's tap has already resumed.
// A context made later, outside the tap, can stay suspended on an iPhone and read silence. state is shown in the readout.
export function createMicLevel(stream,dependencies={}){
 if(!stream)return null;
 let context=null;try{context=(dependencies.sharedAudioContext||sharedAudioContext)();}catch{context=null;}
 if(!context)return null;
 try{
  const source=context.createMediaStreamSource(stream),analyser=context.createAnalyser();analyser.fftSize=512;source.connect(analyser);
  const data=new Float32Array(analyser.fftSize);
  return {
   level(){try{if(context.state==='suspended')context.resume?.()?.catch?.(()=>{});analyser.getFloatTimeDomainData(data);let sum=0;for(const v of data)sum+=v*v;return Math.sqrt(sum/data.length);}catch{return 0;}},
   get state(){return String(context.state||'');},
   // The shared context stays open for the page's other sound; only this call's nodes are disconnected.
   dispose(){try{source.disconnect();}catch{}try{analyser.disconnect();}catch{}},
  };
 }catch{return null;}
}

// Decides whether speech the voice service reported is the visitor talking. Frames under a touch or scroll do not
// count; a tap is a frame or two above the level, real speech keeps going. The level must stand clear of the room's
// noise floor (tracked while nothing is being checked) and of a small absolute minimum.
/** @param {{level:()=>number,guard?:{active:()=>boolean},onConfirm:()=>void,onIgnore?:(reason:string)=>void,confirmMs?:number,windowMs?:number,frameMs?:number,schedule?:(fn:()=>void,ms:number)=>any,cancel?:(t:any)=>void}} options */
export function createVoiceCheck({level,guard={active:()=>false},onConfirm,onIgnore=()=>{},confirmMs=VOICE_CONFIRM_MS,windowMs=VOICE_WINDOW_MS,frameMs=20,schedule=(fn,ms)=>setInterval(fn,ms),cancel=t=>clearInterval(t)}){
 let timer=null,elapsed=0,voiced=0,touched=0,floor=0.004,peak=0;
 const stop=()=>{if(timer!==null){cancel(timer);timer=null;}};
 const threshold=()=>Math.max(0.02,floor*4);
 const frame=()=>{elapsed+=frameMs;const value=Number(level())||0;if(value>peak)peak=value;
  if(guard.active())touched+=frameMs;else if(value>threshold())voiced+=frameMs;
  if(voiced>=confirmMs){stop();onConfirm();return;}
  if(elapsed>=windowMs){stop();onIgnore(touched>=elapsed/2?'touch':'short');}};
 return {
  // The voice service reported speech starting.
  start(){if(timer!==null)return;elapsed=0;voiced=0;touched=0;peak=0;timer=schedule(frame,frameMs);},
  // The voice service reported speech stopping: whatever was heard was not long enough.
  stop(){if(timer===null)return;stop();onIgnore(touched>0&&voiced<confirmMs?'touch':'short');},
  // While idle, the noise floor follows the quietest recent level (rising slowly, falling at once).
  idle(){if(timer!==null)return;const value=Number(level())||0;floor=value<floor?value:floor+(value-floor)*0.02;},
  get checking(){return timer!==null;},
  get floor(){return floor;},
  // For the readout: the loudest level and the voiced and touched time of the last check.
  get last(){return {peak:Math.round(peak*1000)/1000,floor:Math.round(floor*1000)/1000,voicedMs:voiced,touchedMs:touched};},
 };
}

// Mirrors server/shared/phone-voice.ts realWords (a test keeps them in agreement): on a phone a live caption is shown
// only for words, not for a noise the server will drop.
const FILLERS=new Set(['mm','mmm','hmm','hm','mhm','mmhm','um','umm','uh','uhh','er','erm','ah','ahh','oh','eh','huh','uhhuh','mmhmm','ugh','shh','tsk','psst','achoo','cough','ahem']);
const words=text=>String(text||'').toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|<[^>]*>/g,' ').replace(/[’']/g,'').replace(/-/g,'').match(/[\p{L}\p{N}]+/gu)||[];
export const realWords=text=>words(text).some(word=>!FILLERS.has(word)&&!/^m+$|^h+m+$|^a+h+$|^u+h+$/.test(word));
// v0.102 (re-audit): mirrors server/shared/phone-voice.ts HALLUCINATIONS, HALLUCINATION_MIN_MS and likelyHallucination
// (a test keeps them in agreement). What the transcriber writes for a TV or room noise is not captioned on a phone
// unless the phone heard voice or the speech was long, the same rule the server uses to drop it.
const HALLUCINATIONS=new Set(['you','thank you','thanks','thank you very much','thank you so much','thanks for watching','thank you for watching',
 'bye','bye bye','goodbye','so','the','i','oh','subtitles','please subscribe','thanks for listening','thank you for listening']);
export const HALLUCINATION_MIN_MS=800;
export const likelyHallucination=text=>HALLUCINATIONS.has(words(text).join(' '));
/** Whether a finished transcript is shown as the visitor's caption on a phone. ms: the speech length, null when unknown.
 * @param {string} text @param {{voiceConfirmed?:boolean,ms?:number|null}} [options] */
export function phoneCaption(text,{voiceConfirmed=false,ms=null}={}){
 if(!realWords(text))return false;
 return !(likelyHallucination(text)&&!voiceConfirmed&&(ms===null||ms<HALLUCINATION_MIN_MS));
}

// v0.102 (re-audit): every tap during a phone call resumes the shared AudioContext (audioUnlock.js), so a context the
// phone suspended (a call, the app switcher, a notification) comes back for the microphone check. Returns dispose.
export function resumeAudioOnTap({target=globalThis,unlock=unlockAudio}={}){
 const handler=()=>{try{unlock();}catch{}};const options={capture:true,passive:true};
 try{for(const name of ['pointerdown','touchend'])target?.addEventListener?.(name,handler,options);}catch{}
 return ()=>{try{for(const name of ['pointerdown','touchend'])target?.removeEventListener?.(name,handler,options);}catch{}};
}

// ?voicedebug=1 (or #voicedebug=1): a small panel at the bottom of the page listing what the voice call is doing.
export function voiceDebugEnabled(location=globalThis.location){
 try{return /(?:^|[?&#])voicedebug=1(?:&|$)/.test(String(location?.search||'')+String(location?.hash||''));}catch{return false;}
}
export function createVoiceDebug({enabled=voiceDebugEnabled(),document:doc=globalThis.document,now=()=>Date.now(),limit=40}={}){
 if(!enabled||!doc?.createElement)return {enabled:false,log(){},close(){}};
 const started=now(),lines=[];let panel=null;
 try{panel=doc.createElement('pre');panel.setAttribute('data-voice-debug','');panel.setAttribute('aria-hidden','true');
  panel.style.cssText='position:fixed;left:4px;right:4px;bottom:4px;max-height:38vh;overflow:auto;margin:0;padding:6px;z-index:2147483647;background:rgba(0,0,0,.82);color:#9f9;font:11px/1.35 ui-monospace,Menlo,monospace;white-space:pre-wrap;pointer-events:none;border-radius:6px';
  // One panel per page: a second call adds to the same one.
  const existing=doc.querySelector?.('[data-voice-debug]');if(existing){panel=existing;}else doc.body?.appendChild(panel);}catch{panel=null;}
 return {enabled:true,
  log(text){const line=((now()-started)/1000).toFixed(1).padStart(6)+'s '+String(text);lines.push(line);if(lines.length>limit)lines.shift();if(panel){panel.textContent=lines.join('\n');panel.scrollTop=panel.scrollHeight;}},
  get lines(){return [...lines];},
  // The panel stays after the call so it can be read; it never takes a tap (pointer-events: none).
  close(){},
 };
}
