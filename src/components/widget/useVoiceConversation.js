import {useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import {createVoiceCapture} from '@/lib/voiceCapture';
import {transcribeRecording} from '@/lib/voiceUpload';
import {isLikelyEcho} from '@/lib/speechOnset';
import {VOICE_TIME_UP_TEXT} from '@/lib/voiceLimits';
const read=response=>response?.data??response;
const errorText=error=>error?.name==='NotAllowedError'?'Microphone access was blocked. Allow it in your browser settings, or type your question.':error?.name==='NotFoundError'?'No microphone was found. Connect one or type your question.':error?.response?.data?.error||error?.message||'Voice could not complete this turn. Please type or try again.';
export default function useVoiceConversation(options) {
 const latest=useRef(options);latest.current=options;
 const [phase,setPhase]=useState('idle'),active=useRef(false),epoch=useRef(0),device=useRef(null),timer=useRef(null),speaking=useRef(false),cut=useRef(false),spoken=useRef([]);
 const stop=()=>{active.current=false;epoch.current++;if(timer.current)clearTimeout(timer.current);timer.current=null;device.current?.dispose();device.current=null;setPhase('idle');};
 const fail=error=>{stop();latest.current.onError(errorText(error));};
 const listen=()=>{if(active.current&&device.current){device.current.listen();setPhase('listening');}};
 const start=async()=>{
  if(active.current)return;
  active.current=true;const version=++epoch.current;setPhase('starting');
  try {
   const capture=await createVoiceCapture(async blob=>{
    if(!active.current||version!==epoch.current)return;
    setPhase('transcribing');
    try {
     const current=latest.current;
     const response=read(await transcribeRecording(base44.functions.invoke,{workspaceKey:current.workspaceKey,hostOrigin:current.hostOrigin,blob}));
     if(!active.current||version!==epoch.current)return;
     if(response?.error)throw Error(response.error);
     // The microphone heard the assistant's own reply, not the visitor.
     if(isLikelyEcho(response.text,spoken.current)){listen();return;}
     setPhase('thinking');
     const answer=await current.onTranscript(response.text);
     if(answer?.knowledgeReview){listen();return;}
     // UX-06: "stop" ends voice at once; the reply stays on screen and the microphone is released.
     if(answer?.stopVoice){stop();return;}
     if(!active.current||version!==epoch.current)return;
     if(!answer?.messageId)throw Error('Your reply is shown as text. Voice cannot play it yet.');
     setPhase('preparing');
     const speech=read(await base44.functions.invoke('speakAgentReply',{key:current.workspaceKey,hostOrigin:current.hostOrigin,conversationId:answer.conversationId,sessionToken:answer.sessionToken,messageId:answer.messageId}));
     if(!active.current||version!==epoch.current)return;
     if(speech?.error)throw Error(speech.error);
     if(typeof speech.audio!=='string'||speech.audio.length>6000000)throw Error('The spoken reply is unavailable. Please read the text answer.');
     const binary=atob(speech.audio),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
     // CH05: keep listening while the reply plays; visitor speech stops playback and is captured as the next turn.
     spoken.current=[...spoken.current,String(answer.answer||'')].slice(-3);
     speaking.current=true;cut.current=false;capture.listen();setPhase('speaking');
     try{await capture.play(bytes.buffer);}finally{speaking.current=false;}
     // Build six: a next-step message is then spoken in its short spoken version (never a web address); its full text and
     // links are on screen. Skipped if the visitor spoke over the answer.
     if(answer?.nextStep?.messageId&&!cut.current&&active.current&&version===epoch.current){
      const step=read(await base44.functions.invoke('speakAgentReply',{key:current.workspaceKey,hostOrigin:current.hostOrigin,conversationId:answer.conversationId,sessionToken:answer.sessionToken,messageId:answer.nextStep.messageId}).catch(()=>null));
      if(step&&typeof step.audio==='string'&&step.audio.length<=6000000&&active.current&&version===epoch.current&&!cut.current){
       const raw=atob(step.audio),audio=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)audio[i]=raw.charCodeAt(i);
       spoken.current=[...spoken.current,String(answer.nextStep.spoken||'')].slice(-3);
       speaking.current=true;setPhase('speaking');
       try{await capture.play(audio.buffer);}finally{speaking.current=false;}
      }
     }
     if(active.current&&version===epoch.current){if(cut.current)setPhase('listening');else listen();}
    }catch(error){if(active.current&&version===epoch.current)fail(error);}
   },fail,()=>{if(speaking.current&&!cut.current){cut.current=true;device.current?.interrupt();}latest.current.onVisitorSpeech?.();});
   if(!active.current||version!==epoch.current){capture.dispose();return;}
   device.current=capture;listen();
   // v0.7 limits: the same call length as the server (the customer's voice call minutes, default 20); it was a fixed 5 minutes.
   const minutes=Math.min(120,Math.max(5,Number(latest.current.callMinutes)||20));
   timer.current=setTimeout(()=>{stop();latest.current.onNotice?.({id:'time_up',kind:'time_up',text:VOICE_TIME_UP_TEXT});},minutes*60_000);
  }catch(error){if(active.current&&version===epoch.current)fail(error);}
 };
 useEffect(()=>{
  const hide=()=>{if(document.hidden)stop();},pause=event=>{if(event.source===window.parent&&event.data==='detent:pause')stop();};
  document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',stop);window.addEventListener('message',pause);
  return ()=>{active.current=false;epoch.current++;if(timer.current)clearTimeout(timer.current);device.current?.dispose();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',stop);window.removeEventListener('message',pause);};
 },[options.workspaceKey]);
 return {phase,start,stop,sendNow:()=>{if(!device.current?.finish())latest.current.onError('Speak your question first, then choose Send now.');},interrupt:()=>{device.current?.interrupt();listen();}};
}
