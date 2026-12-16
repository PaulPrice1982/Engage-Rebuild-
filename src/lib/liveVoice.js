// Media stays on WebRTC. Only the trusted Engage backend can supply business
// results or configure the voice model; the browser can request session closure.
import {createVoiceClipPlayer} from './voiceClipPlayer.js';
import {createSemanticBargeIn,describeDevice,formFactorOf} from './turnTaking.js';
import {deviceSupport,missingForVoice,unsupportedMessage,OPTIONAL} from './deviceSupport.js';
import {createVoiceCapture} from './voiceCapture.js';
import {transcribeRecording} from './voiceUpload.js';
import {createSpeechOnset,isLikelyEcho} from './speechOnset.js';
import {callDuration,CLIENT_MARGIN_MS,VOICE_TIME_UP_TEXT} from './voiceLimits.js';
import {createTouchGuard,createMicLevel,createVoiceCheck,createVoiceDebug,phoneCaption,resumeAudioOnTap,realWords} from './phoneVoice.js';
// v0.102: the phone profile's end-of-turn silence (server/shared/phone-voice.ts), taken off the time between the speech
// events to estimate how long the visitor spoke, for the caption rule.
const PHONE_SILENCE_MS=650;
// CH05: status requests wait server-side for new audio; this is only the pause after an empty answer.
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const STATUS_WAIT_MS=4000,STATUS_IDLE_MS=250,HANDOVER_SETTLE_MS=4000;
// CH06: hand the conversation back to text. Audio stops first; spoken input already submitted is allowed to
// finish (bounded); unreported receipts are sent; then the server settles and acknowledges the switch.
async function handOver({invoke,session,lease,stopAudio,busy=()=>false,flushReceipts=async()=>{},close}){
 stopAudio();
 const started=Date.now();while(busy()&&Date.now()-started<HANDOVER_SETTLE_MS)await sleep(50);
 await flushReceipts().catch(()=>{});
 let data=null;
 try{data=(await invoke('switchConversationMode',{to:'text',...session(),...(lease?{lease}:{})})).data||null;}catch{data=null;}
 close();
 return data;
}
// Build six speed (2026.12.15): browser-observable hooks for QA, with no visitor content in them.
//  - Start-up: data-voice-state on the document element ('starting', then 'ready' once the visitor can speak and be
//    heard: the voice session has started on the audio connection; 'idle' when voice ends), and performance marks
//    detent:voice-start (the press, set by the widget), detent:voice-ready and detent:voice-greeting (the first audio the
//    assistant plays), each also sent as a 'detent:voice-startup' event with {name, ms} from the press.
//  - Local clips: data-voice-clip on the document element ('holding' or 'reply' while one plays) and a 'detent:voice-clip'
//    event {kind, state: 'start' | 'end' | 'interrupted', reason, at} whenever one starts, ends or is cut off.
export const VOICE_START_MARK='detent:voice-start';
function voiceHooks(dependencies={}){
 const doc=dependencies.document||globalThis.document,perf=dependencies.performance||globalThis.performance,target=dependencies.eventTarget||globalThis;
 const fire=(name,detail)=>{try{const Event=dependencies.CustomEvent||globalThis.CustomEvent;if(Event&&target?.dispatchEvent)target.dispatchEvent(new Event(name,{detail}));}catch{}};
 const attr=(name,value)=>{try{if(!doc?.documentElement)return;if(value)doc.documentElement.setAttribute(name,value);else doc.documentElement.removeAttribute(name);}catch{}};
 const since=()=>{try{const start=perf?.getEntriesByName?.(VOICE_START_MARK)?.at?.(-1);return start?Math.round(perf.now()-start.startTime):null;}catch{return null;}};
 const marked=new Set();
 return {
  state(value){attr('data-voice-state',value);},
  startup(name){if(marked.has(name))return;marked.add(name);try{perf?.mark?.('detent:voice-'+name);}catch{}fire('detent:voice-startup',{name,ms:since()});},
  clip(kind,state,reason=''){attr('data-voice-clip',state==='start'?kind:'');fire('detent:voice-clip',{kind,state,reason,at:(()=>{try{return perf.now();}catch{return Date.now();}})()});},
 };
}
export async function connectLiveVoice({invoke,session,onSession,onTurn,onState,onCaption,onVisitorSpeech,onError,onNotice=(_notice)=>{},signal,voiceProvider='openai',before=null},dependencies={}){
 if(voiceProvider==='elevenlabs-speech-engine'){
  const {connectSpeechEngine}=await import('./speechEngineVoice.js');
  return connectSpeechEngine({invoke,session,onSession,onTurn,onState,onCaption,onVisitorSpeech,onError,signal});
 }
 const media=dependencies.media||globalThis.navigator?.mediaDevices,Peer=dependencies.Peer||globalThis.RTCPeerConnection,AudioPlayer=dependencies.AudioPlayer||globalThis.Audio;
 if(voiceProvider==='elevenlabs'){
  let capture,lease,pollTimer,limitTimer,closed=false,polling=false,after=0,audioAfter=0,audioGeneration=0,audioError='',statusFailures=0,submitting=false,speakingClip=null,cut=false,skipGeneration=null,receipts=[],spoken=[];
  const pushReceipt=receipt=>{receipts.push(receipt);if(receipts.length>50)receipts.shift();};
  const close=()=>{if(closed)return;closed=true;clearInterval(pollTimer);clearTimeout(limitTimer);signal?.removeEventListener('abort',close);capture?.dispose();if(lease)invoke('manageLiveVoice',{action:'stop',...session(),...lease}).catch(()=>{});onState('idle');};
  const fail=message=>{if(closed)return;close();onError(message);};
  const receive=async data=>{
   for(const turn of data.turns||[]){if(turn.seq<=after)continue;after=turn.seq;onTurn(turn);}
   if(data.audioGeneration!==audioGeneration){audioGeneration=data.audioGeneration;capture?.interrupt();}
   for(const clip of data.audioClips||[]){if(clip.seq<=audioAfter||clip.generation!==audioGeneration)continue;audioAfter=clip.seq;
    // The visitor cut this answer off: its remaining segments are never played.
    if(skipGeneration===clip.generation){pushReceipt({seq:clip.seq,generation:clip.generation,status:'unplayed',playedMs:0});continue;}
    try{const binary=atob(clip.audio),bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));speakingClip=clip;cut=false;const started=Date.now();onState('speaking');onCaption('Assistant',clip.text);spoken=[...spoken,clip.text].slice(-4);await capture?.play(bytes.buffer);speakingClip=null;
     pushReceipt({seq:clip.seq,generation:clip.generation,status:cut?'interrupted':'played',playedMs:Date.now()-started});if(cut){skipGeneration=clip.generation;if(!closed)onState('listening');}}
    catch{speakingClip=null;pushReceipt({seq:clip.seq,generation:clip.generation,status:'unplayed',playedMs:0});throw Error('ElevenLabs audio could not play. Allow sound for this site or type your question.');}}
  };
  let waited=false;
  const poll=async()=>{waited=false;if(closed||polling||!lease)return false;polling=true;try{const sent=receipts.splice(0);const {data}=await invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...session(),...lease,after,audioAfter,audioGeneration,waitMs:STATUS_WAIT_MS,...(sent.length?{receipts:sent}:{})});if(closed)return;statusFailures=0;waited=data?.waited===true;await receive(data);if(data.error)throw Error(data.error);if(data.audioError&&data.audioError!==audioError)onError(data.audioError);audioError=data.audioError||'';if(data.closed)throw Error('Voice paused. Your conversation is saved; start voice again to continue.');if(!submitting)onState('listening');}catch(error){const status=Number(error?.response?.status||error?.status);if([400,401,403,404,410].includes(status)||++statusFailures>=3)fail(error?.response?.data?.error||error.message||'Voice status could not reconnect. Start voice again to continue.');}finally{polling=false;}return waited;};
  const loop=async()=>{while(!closed){const longPolled=await poll();if(!closed&&!longPolled)await sleep(STATUS_IDLE_MS);}};
  const api={close,
   handover:()=>closed?Promise.resolve(null):handOver({invoke,session,lease,stopAudio:()=>{if(speakingClip&&!cut){cut=true;capture?.interrupt();}capture?.pause();},busy:()=>submitting,
    flushReceipts:async()=>{const sent=receipts.splice(0);if(sent.length&&lease)await invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...session(),...lease,after,audioAfter,receipts:sent});},close}),
   async edit(fieldEdits,formVersion){if(!lease||closed)throw Error('Start voice again to continue.');const {data}=await invoke('manageLiveVoice',{action:'edit',...session(),...lease,fieldEdits,formVersion,after});if(data.error)throw Error(data.error);await receive(data);},async answer(message,formVersion){if(!lease||closed)throw Error('Start voice again to continue.');const {data}=await invoke('manageLiveVoice',{action:'answer',...session(),...lease,message,formVersion,after});if(data.error)throw Error(data.error);await receive(data);},get closed(){return closed;}};
  signal?.addEventListener('abort',close,{once:true});
  try{
   if(signal?.aborted)throw Error('Voice start was cancelled.');onState('starting');
   capture=await (dependencies.createVoiceCapture||createVoiceCapture)(async blob=>{
    if(closed||submitting)return;submitting=true;capture.pause();onState('transcribing');
    try{const {data:transcript}=await transcribeRecording(invoke,{workspaceKey:session().key,hostOrigin:session().hostOrigin,blob});if(closed)return;const text=String(transcript.text||'').trim();if(text&&isLikelyEcho(text,spoken)){/* The microphone heard the assistant, not the visitor. */}else if(text){onCaption('You',text);onState('thinking');const {data}=await invoke('manageLiveVoice',{action:'transcript',...session(),...lease,message:text,after});if(data.error)throw Error(data.error);await poll();} }
    catch(error){if(!closed)onError(error?.response?.data?.error||error.message||'I did not catch that. Please try again or type your question.');}
    finally{if(!closed){submitting=false;capture.listen();onState('listening');}}
   },error=>{if(!closed)onError(error?.message||'Voice could not be captured.');},()=>{if(speakingClip&&!cut){cut=true;capture?.interrupt();}onVisitorSpeech?.();});
   if(closed)return api;
   const {data}=await invoke('manageLiveVoice',{action:'start',...session()});if(data.error)throw Error(data.error);lease={id:data.id,secret:data.secret};onSession(data);
   await invoke('manageLiveVoice',{action:'ready',...session(),...lease});
   await new Promise(resolve=>setTimeout(resolve,250));void loop();limitTimer=setTimeout(()=>{close();onNotice({id:'time_up',kind:'time_up',text:VOICE_TIME_UP_TEXT});},callDuration(data.maxDurationMs)+CLIENT_MARGIN_MS);capture.listen();onState('listening');return api;
  }catch(error){close();throw error;}
 }
 const realtime=voiceProvider==='openai-realtime';
 // 6.1.1 regional voices (POC 6cfe9c60): a workspace with a GPT-Live regional voice is told so, and the server checks it.
 const regional=voiceProvider==='openai-gpt-live';
 const voiceSession=()=>({...session(),...(realtime||regional?{voiceProvider}:{})});
 // v0.7 limits: the server warns two minutes before the call's limit and ends it gracefully; notices arrive on status.
 let noticeSeen='',timeUp=false,endsAt=0;
 let peer,stream,channel,player,lease,pollTimer,limitTimer,clips,onset,bargeIn=null,detachVisibility=()=>{},audioAfter=0,audioGeneration=0,playing=false,audioError='',closed=false,after=0,polling=false,greetingRequested=false,providerStarted=false,statusFailures=0,receipts=[];
 // Build six speed: the pre-recorded holding lines this call can play (by number, from the server), the holding player,
 // and the last holding cue seen. A clip only plays while nothing else is heard; anything else stops it at once.
 // Build 6.1.1: the phone voice profile (phoneVoice.js), on only when the server says this call confirms speech (a phone
 // on its own loudspeaker). debug: the ?voicedebug=1 readout, off unless the page address asks for it.
 const debug=realtime?(dependencies.createVoiceDebug||createVoiceDebug)():{enabled:false,log(){},close(){}};
 let phoneMode=false,regionalPhone=false,touchGuard=null,micLevel=null,voiceCheck=null,floorTimer=null,bargeMuted=false,decisionAfter=0,tapResume=null,segment={startedAt:0,stoppedAt:0,confirmed:false};
 const hooks=voiceHooks(dependencies);if(debug.enabled){const clipHook=hooks.clip;hooks.clip=(kind,state,reason='')=>{debug.log('clip '+kind+' '+state+(reason?' ('+reason+')':''));clipHook(kind,state,reason);};}
 let holdingClips=null,holdingPlayer=null,makeHoldingPlayer=null,cueAfter=0,visitorSpeaking=false,nativePlaying=false;
 // holdingFailed: a holding clip could not be played (missing, undecodable or blocked). The server is told at once and
 // has Live say the holding line instead, for this turn if nothing has been heard yet and for the rest of the call.
 // localInstantSeqs: reply clips that are an instant reply played from recordings (the server has Live say the words
 // if they fail to play, so no playback error is shown for them).
 let holdingFailed=false,reportFailure=()=>{},reportStarted=()=>{},playingCue=0;const localInstantSeqs=new Set();
 // Build 6.1 sequencing (16/12/2026): one wait is from the visitor starting to speak to the answer. The server cues the
 // holding lines of a long wait in turn (from the 2 s mark); here a line plays only when nothing else is playing, never
 // twice in one wait (heldThisWait: the clips played), and none once any answer has begun (answerBegun: the assistant's
 // own audio or a reply clip). instantPlaying: the reply clip now playing is an approved instant reply; it is never cut or talked
 // over by the assistant's own audio, which stays muted until the instant reply has ended (nativeHeldBack).
 let heldThisWait=new Set(),answerBegun=false,instantPlaying=false,nativeHeldBack=false;
 const newWait=()=>{heldThisWait=new Set();answerBegun=false;};
 const holdingLoaded=()=>!!holdingClips&&holdingClips.size>0&&!holdingFailed;
 const failHolding=()=>{if(holdingFailed)return;holdingFailed=true;holdingPlayer?.interrupt();hooks.clip('holding','interrupted','failed');reportFailure();};
 const stopHolding=reason=>{if(holdingPlayer?.interrupt())hooks.clip('holding','interrupted',reason);};
 const stopClips=reason=>{stopHolding(reason);instantPlaying=false;const active=!!clips?.interrupt();if(active)hooks.clip('reply','interrupted',reason);return active;};
 // CH05: stop application speech locally the moment the visitor speaks; the server reconciles the turn.
 const stopForVisitor=()=>{if(stopClips('visitor')){playing=false;onset?.stop();onState('listening');}};
 const receiveHolding=data=>{
  if(Array.isArray(data.holdingClips)&&!holdingClips&&!holdingFailed){holdingClips=new Map();for(const clip of data.holdingClips.slice(0,24))if(Number.isInteger(clip?.n)&&typeof clip.audio==='string'&&clip.audio.length>0&&clip.audio.length<=1000000)holdingClips.set(clip.n,{audio:clip.audio,mimeType:String(clip.mimeType||'audio/mpeg')});
   if(holdingClips.size&&!holdingPlayer&&makeHoldingPlayer&&!closed){try{holdingPlayer=makeHoldingPlayer();}catch{holdingPlayer=null;}}
   if(!closed&&(!holdingClips.size||!holdingPlayer))failHolding();}
  const cue=data.holdingCue;if(!cue||!(Number(cue.seq)>cueAfter))return;cueAfter=Number(cue.seq);
  // A reply clip in the same answer replaces the holding line.
  if((data.audioClips||[]).some(clip=>clip.seq>audioAfter&&clip.generation===data.audioGeneration))return;
  if(cue.n<0){stopHolding('server');return;}
  if(holdingFailed||closed)return;
  const clip=holdingClips?.get(cue.n);
  // A cue for a clip this browser does not hold: the line is said by Live instead.
  if(!clip||!holdingPlayer){failHolding();return;}
  // Never over the visitor, the assistant's own voice or a reply clip.
  if(visitorSpeaking||nativePlaying||clips?.playing||holdingPlayer.playing)return;
  // Never the same holding line twice in one wait, and never one once the answer has begun.
  if(heldThisWait.has(cue.n)||answerBegun)return;
  playingCue=Number(cue.seq);heldThisWait.add(cue.n);
  try{holdingPlayer.enqueue({...clip,text:''});}catch{failHolding();}};
 const greet=async()=>{if(closed||!lease||!providerStarted||greetingRequested||channel?.readyState!=='open')return;greetingRequested=true;try{const {data}=await invoke('manageLiveVoice',{action:'ready',...voiceSession(),...lease});if(data.error)throw Error(data.error);}catch{greetingRequested=false;}};
 const receive=data=>{for(const turn of data.turns||[]){if(turn.seq<=after)continue;after=turn.seq;onTurn(turn);}};
 const receiveAudio=data=>{if(data.audioGeneration!==audioGeneration){audioGeneration=data.audioGeneration;playing=false;stopClips('replaced');}for(const clip of data.audioClips||[]){if(clip.seq<=audioAfter||clip.generation!==audioGeneration)continue;audioAfter=clip.seq;answerBegun=true;stopHolding('reply');if(clip.kind==='instant'){localInstantSeqs.add(clip.seq);if(localInstantSeqs.size>64)localInstantSeqs.delete(localInstantSeqs.values().next().value);}clips?.enqueue(clip);}};
 const close=()=>{
  if(closed)return;closed=true;clearInterval(pollTimer);clearTimeout(limitTimer);detachVisibility();
  clearInterval(floorTimer);touchGuard?.dispose();tapResume?.();micLevel?.dispose();debug.log('call ended');
  signal?.removeEventListener('abort',close);
  stream?.getTracks().forEach(track=>track.stop());onset?.dispose();if(holdingPlayer?.playing)hooks.clip('holding','interrupted','closed');if(clips?.playing)hooks.clip('reply','interrupted','closed');holdingPlayer?.close();clips?.close();player?.pause();if(player)player.srcObject=null;hooks.state('idle');
  if(!realtime&&channel?.readyState==='open')channel.send(JSON.stringify({type:'session.close'}));
  if(lease)invoke('manageLiveVoice',{action:'stop',...voiceSession(),...lease}).catch(()=>{});
  // Allow the terminal event to arrive after microphone and playback stop.
  setTimeout(()=>{channel?.close();peer?.close();},1500);
  onState('idle');
 };
 const endForTime=()=>{if(!timeUp){timeUp=true;onNotice({id:'time_up',kind:'time_up',text:VOICE_TIME_UP_TEXT});}close();};
 // At (or after) the time limit a closing connection is the planned end, not a fault: no error is shown.
 const fail=message=>{if(timeUp||(endsAt&&Date.now()>=endsAt-5000)){endForTime();return;}close();onError(message);};
 const api={close,
  handover:()=>closed?Promise.resolve(null):handOver({invoke,session:voiceSession,lease,stopAudio:()=>{stopClips('handover');playing=false;stream?.getTracks().forEach(track=>track.enabled=false);},
   flushReceipts:async()=>{const sent=receipts.splice(0);if(sent.length&&lease)await invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,receipts:sent});},close}),
  async edit(fieldEdits,formVersion){if(closed||!lease)throw Error('Start voice again to continue.');const {data}=await invoke('manageLiveVoice',{action:'edit',...voiceSession(),...lease,fieldEdits,formVersion,after});if(closed)return;if(data.error)throw Error(data.error);receive(data);},async answer(message,formVersion){if(closed||!lease)throw Error('Start voice again to continue your request.');const {data}=await invoke('manageLiveVoice',{action:'answer',...voiceSession(),...lease,message,formVersion,after});if(closed)return;if(data.error)throw Error(data.error);receive(data);},get closed(){return closed;}};
 signal?.addEventListener('abort',close,{once:true});
 try{
  if(signal?.aborted)throw Error('Voice start was cancelled.');
  // P2-07: name any missing feature this browser needs, instead of failing with a generic error.
  const support=(dependencies.deviceSupport||deviceSupport)({...dependencies,media,Peer,AudioPlayer});
  const missing=missingForVoice(support);
  if(missing.length)throw Object.assign(Error(unsupportedMessage(missing)),{name:'UnsupportedDevice',missing});
  onState('starting');hooks.state('starting');
  stream=await media.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  if(closed){stream.getTracks().forEach(track=>track.stop());return api;}
  peer=new Peer();player=new AudioPlayer();player.autoplay=true;
  peer.ontrack=event=>{
   if(closed)return;
   if(!realtime)for(const track of event.streams?.[0]?.getAudioTracks?.()||[])track.enabled=false;
   player.muted=!realtime;
   player.srcObject=event.streams?.[0]||(realtime?new MediaStream([event.track]):null);
  };
  peer.onconnectionstatechange=()=>{if(!closed&&['failed','closed'].includes(peer.connectionState))fail('The voice connection ended. Please start voice again.');};
  stream.getAudioTracks().forEach(track=>peer.addTrack(track,stream));
  const partialTranscripts=new Map();
  channel=peer.createDataChannel('oai-events');channel.onopen=()=>{greet();};
  channel.onmessage=({data})=>{
   let event;try{event=JSON.parse(data);}catch{return;}
   if(event.type==='session.closed'){if(!closed)fail('The voice connection paused. Your conversation is still open. Start voice again to continue.');channel.close();peer.close();return;}
   if(closed)return;
   if(realtime){
    if(event.type==='session.created'){providerStarted=true;hooks.state('ready');hooks.startup('ready');onState('listening');void greet();}
    // P2-03: in a semantic session, speech start ducks the reply; only a confirmed interruption stops it.
    // Build six speed: a holding clip always stops at once when the visitor speaks.
    // Build 6.1.1: on a phone, speech starting changes nothing by itself. While the assistant is heard, the phone's own
    // microphone is checked (not during a touch or scroll); sustained voice stops the answer at once (confirmVoice).
    // Otherwise the server decides from the transcript: real words get a reply, a tap or noise is dropped.
    if(event.type==='input_audio_buffer.speech_started'){debug.log('speech started');
     if(phoneMode){segment={startedAt:Date.now(),stoppedAt:0,confirmed:false};visitorSpeaking=true;if(nativePlaying||clips?.playing||holdingPlayer?.playing){if(voiceCheck)voiceCheck.start();else debug.log('no microphone check: waiting for words');}}
     else{visitorSpeaking=true;newWait();stopHolding('visitor');if(bargeIn)bargeIn.speechStarted();else stopForVisitor();playing=false;onVisitorSpeech?.();onState('listening');}}
    if(event.type==='input_audio_buffer.speech_stopped'){debug.log('speech stopped');if(phoneMode)segment.stoppedAt=Date.now();visitorSpeaking=false;bargeIn?.speechStopped();voiceCheck?.stop();}
    if(phoneMode&&event.type==='conversation.item.deleted')debug.log('noise ignored: no reply, no interruption');
    if(debug.enabled&&event.type==='output_audio_buffer.cleared')debug.log('answer audio cleared');
    if(debug.enabled&&event.type==='response.done'&&event.response?.status==='cancelled')debug.log('reply cancelled');
    // v0.102 (re-audit): the same rule as the server, so a "Thank you" it drops as noise is not captioned either.
    if(phoneMode&&event.type==='conversation.item.input_audio_transcription.completed'&&!phoneCaption(event.transcript,{voiceConfirmed:segment.confirmed,ms:segment.stoppedAt?Math.max(0,segment.stoppedAt-segment.startedAt-PHONE_SILENCE_MS):null})){partialTranscripts.delete(event.item_id);debug.log('noise not captioned');return;}
    if(phoneMode&&event.type==='conversation.item.input_audio_transcription.completed'){debug.log('words heard');newWait();stopHolding('visitor');onVisitorSpeech?.();}
    if(event.type==='conversation.item.input_audio_transcription.delta'&&event.item_id&&event.delta&&!phoneMode){
     const line=(partialTranscripts.get(event.item_id)||'')+event.delta;
     partialTranscripts.set(event.item_id,line);
     onCaption('You',line,false,event.item_id);
    }
    if(event.type==='conversation.item.input_audio_transcription.completed'&&event.transcript?.trim()){
     bargeIn?.transcript(event.transcript);
     partialTranscripts.delete(event.item_id);
     onCaption('You',event.transcript.trim(),false,event.item_id);
    }
    // P2-01: the latest owner wins; native speech starting means any queued exact clip is out of date.
    // Build 6.1 sequencing: except over an approved instant reply that is still playing. That reply finishes first; the
    // assistant's audio stays muted meanwhile (it is out of date: the server cancels it for an instant turn).
    if(event.type==='output_audio_buffer.started'){answerBegun=true;nativePlaying=true;hooks.startup('greeting');
     if(instantPlaying&&clips?.playing){stopHolding('assistant');nativeHeldBack=true;if(player)player.muted=true;}
     else{stopClips('assistant');nativeHeldBack=false;if(player)player.muted=false;}playing=true;onState('speaking');}
    if(event.type==='output_audio_buffer.stopped'||event.type==='output_audio_buffer.cleared'){nativePlaying=false;if(bargeMuted){bargeMuted=false;if(player&&!nativeHeldBack)player.muted=false;}if(nativeHeldBack){nativeHeldBack=false;if(clips?.playing)return;if(player)player.muted=false;}playing=false;onState('listening');}
    return;
   }
   if(event.type==='session.started'){providerStarted=true;hooks.state('ready');hooks.startup('ready');onState('listening');greet();}
   if(event.type==='error'){fail('Live voice is unavailable. Please try again or type your question.');return;}
   // v0.122: on a regional phone call only words stop the reply, not a transcribed tap or filler (phoneVoice.js realWords).
   if(event.type==='session.input_transcript.delta'){if(regionalPhone?realWords(event.delta):String(event.delta||'').trim())stopForVisitor();onCaption('You',event.delta||'',true);}
   // Never expose the live model's unverified speech or transcript. Spoken
   // answers and captions come only from the trusted application commentary.
  };
  channel.onclose=()=>{if(!closed)fail('The voice connection ended. You can start it again.');};
  // Build six speed: the device description runs alongside the connection offer and address gathering.
  const describing=realtime?Promise.resolve().then(()=>(dependencies.describeDevice||describeDevice)({...dependencies,stream})).catch(()=>null):Promise.resolve(null);
  const offer=await peer.createOffer();await peer.setLocalDescription(offer);
  if(peer.iceGatheringState!=='complete')await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>{peer.removeEventListener('icegatheringstatechange',ready);reject(Error('The voice connection timed out. Please try again.'));},10000);
   function ready(){if(peer.iceGatheringState==='complete'){clearTimeout(timeout);peer.removeEventListener('icegatheringstatechange',ready);resolve(undefined);}}
   peer.addEventListener('icegatheringstatechange',ready);ready();
  });
  if(closed)return api;
  const described=await describing;
  // Build 6.1.1: phone, tablet or desktop (turnTaking.js formFactorOf); only a phone changes how the call listens.
  const device={...(described||{}),formFactor:(dependencies.formFactorOf||formFactorOf)(dependencies.navigator||globalThis.navigator||{},dependencies.screen||globalThis.screen),support:Object.fromEntries(OPTIONAL.map(key=>[key,support[key]===true]))};
  // Build six speed: anything the widget must finish first (switching a typed conversation to voice) ran alongside the
  // microphone and connection setup; it is awaited only here, just before the voice session is requested.
  if(before)await Promise.resolve(before).catch(()=>{});
  if(closed)return api;
  const result=(await invoke('manageLiveVoice',{action:'start',...voiceSession(),sdp:peer.localDescription.sdp,device,...(debug.enabled?{voiceDebug:true}:{})})).data;
  if(result.error)throw Error(result.error);
  lease={id:result.id,secret:result.secret};
  if((realtime||regional)&&result.voiceProvider!==voiceProvider){void invoke('manageLiveVoice',{action:'stop',...voiceSession(),...lease,conversationId:result.conversationId,sessionToken:result.sessionToken}).catch(()=>{});lease=null;throw Error('The voice settings changed. Refresh the page to start voice again.');}
  if(debug.enabled)debug.log('device '+JSON.stringify({form:device.form,formFactor:device.formFactor,class:device.class,output:device.output})+(result.voiceProfile?'\nprofile '+JSON.stringify(result.voiceProfile):''));
  // Build 6.1.1: the phone profile. The answer stops at once on this phone (muted here, and the server told) when the
  // microphone check confirms voice over it; the server then cancels the reply and clears its audio.
  if(realtime&&result.confirmSpeech===true){phoneMode=true;
   const confirmVoice=()=>{if(closed||!lease)return;segment.confirmed=true;debug.log('voice over the answer: stopping it '+JSON.stringify({...(voiceCheck?.last||{}),audio:micLevel?.state||'none'}));bargeMuted=true;if(player)player.muted=true;stopClips('visitor');stopHolding('visitor');playing=false;newWait();onVisitorSpeech?.();onState('listening');
    // v0.103 (re-audit E): after repeated resumes the server ignores the stop; the answer is unmuted and plays on.
    void invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,voiceConfirmed:true}).then(response=>{if(response?.data?.voiceStopIgnored===true&&bargeMuted&&!closed){bargeMuted=false;if(player)player.muted=false;playing=true;onState('speaking');debug.log('repeated noise: the answer plays on');}}).catch(()=>{});};
   touchGuard=(dependencies.createTouchGuard||createTouchGuard)({target:dependencies.touchTarget||globalThis});
   // v0.102 (re-audit): any tap during the call resumes the shared audio context if the phone suspended it.
   tapResume=(dependencies.resumeAudioOnTap||resumeAudioOnTap)({target:dependencies.touchTarget||globalThis});
   micLevel=(dependencies.createMicLevel||createMicLevel)(stream,dependencies);
   voiceCheck=micLevel?createVoiceCheck({level:()=>micLevel.level(),guard:touchGuard,onConfirm:confirmVoice,onIgnore:reason=>debug.log('not an interruption ('+reason+') '+JSON.stringify({...(voiceCheck?.last||{}),audio:micLevel?.state||'none'}))}):null;
   if(voiceCheck)floorTimer=setInterval(()=>voiceCheck?.idle(),100);debug.log('microphone check '+(micLevel?'on, audio '+micLevel.state:'unavailable: waiting for words'));}
  // v0.122: a regional (GPT-Live) call on a phone. GPT-Live does its own listening, so the server's phone profile and
  // confirm flag never reach it, and its replies can only be heard as clips. What does apply is the client check: sound
  // over a reply stops it only when the microphone check confirms voice outside a touch or scroll (phoneVoice.js), not on
  // the first loud sound. Without audio analysis, a touch or scroll alone is ignored.
  regionalPhone=regional&&device.formFactor==='phone';
  if(regionalPhone){
   touchGuard=(dependencies.createTouchGuard||createTouchGuard)({target:dependencies.touchTarget||globalThis});
   micLevel=(dependencies.createMicLevel||createMicLevel)(stream,dependencies);
   voiceCheck=micLevel?createVoiceCheck({level:()=>micLevel.level(),guard:touchGuard,onConfirm:()=>{if(closed)return;debug.log('voice over the answer: stopping it '+JSON.stringify(voiceCheck?.last||{}));stopForVisitor();onVisitorSpeech?.();},
    onIgnore:reason=>{debug.log('not an interruption ('+reason+') '+JSON.stringify(voiceCheck?.last||{}));if(playing&&!closed)onset?.start();}}):null;
   if(voiceCheck)floorTimer=setInterval(()=>voiceCheck?.idle(),100);debug.log('regional phone: microphone check '+(micLevel?'on':'unavailable: touch guard only'));}
  const onSpeech=()=>{
   if(regionalPhone&&voiceCheck){voiceCheck.start();return;}
   if(regionalPhone&&touchGuard?.active()){debug.log('not an interruption (touch)');if(playing&&!closed)onset?.start();return;}
   stopForVisitor();onVisitorSpeech?.();};
  if(!realtime)onset=(dependencies.createSpeechOnset||createSpeechOnset)(stream,{onSpeech},dependencies);
  // P2-01: native sessions also play exact-wording clips. While one plays the native track is muted, so only one
  // source is ever audible; the provider's own voice activity detection handles barge-in for both.
  const ownPlayback=muted=>{if(realtime&&player)player.muted=muted;};
  // Recommendation 5: the interruption window comes from the server's tuning, kept within safe limits here too.
  const confirmMs=Math.min(800,Math.max(200,Number(result.tuning?.confirm_ms)||350));
  if(realtime&&result.semanticTurns===true)bargeIn=createSemanticBargeIn({confirmMs,duck:()=>clips?.duck?.(),restore:()=>clips?.restore?.(),stop:()=>stopForVisitor()});
  // Build six speed: a reply clip that ends sends its receipt at once (not with the next long status request), so the
  // server knows the reply has been heard and the call is listening again.
  const sendReceipts=()=>{if(closed||!lease||!realtime)return;const sent=receipts.splice(0);if(sent.length)void invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,cueAfter,holdingLoaded:holdingLoaded(),...(holdingFailed?{holdingFailed:true}:{}),receipts:sent}).catch(()=>{receipts.unshift(...sent);});};
  // A holding clip that could not play is reported at once, so Live can say the line while it is still needed.
  // Auditor S1: the server counts a holding line as heard only when told it started playing here (holdingStarted).
  reportStarted=()=>{const seq=playingCue;playingCue=0;if(closed||!lease||!realtime||!(seq>0))return;void invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,cueAfter,holdingLoaded:holdingLoaded(),holdingStarted:seq}).catch(()=>{});};
  reportFailure=()=>{if(closed||!lease||!realtime)return;void invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,cueAfter,holdingLoaded:false,holdingFailed:true}).catch(()=>{});};
  // Receipts from the clip that has just failed (they are reported in the same moment as the error), marked failed so the
  // server can tell a playback failure from the visitor talking over the clip.
  let justReported=[];
  clips=(dependencies.createClipPlayer||createVoiceClipPlayer)({onStart:(text,clip)=>{instantPlaying=localInstantSeqs.has(clip?.seq);answerBegun=true;if(!closed){hooks.clip('reply','start');hooks.startup('greeting');ownPlayback(true);playing=true;onset?.start();onState('speaking');onCaption('Assistant',text);}},onEnd:()=>{hooks.clip('reply','end');instantPlaying=false;ownPlayback(nativeHeldBack&&nativePlaying);playing=false;onset?.stop();if(!closed)onState('listening');sendReceipts();},
   onError:message=>{instantPlaying=false;const failed=justReported.filter(receipt=>receipt.status==='unplayed');for(const receipt of failed)receipt.failed=true;justReported=[];
    const fallback=realtime&&failed.length>0&&failed.every(receipt=>localInstantSeqs.has(receipt.seq));
    ownPlayback(false);playing=false;onset?.stop();if(failed.length)hooks.clip('reply','interrupted','failed');if(!closed){onState('listening');if(!fallback)onError(message);}if(failed.length)sendReceipts();},
   onReceipt:receipt=>{receipts.push(receipt);if(receipts.length>50)receipts.shift();justReported.push(receipt);if(justReported.length===1)queueMicrotask(()=>{justReported=[];});}},dependencies);
  // The holding player, made when the call's holding clips arrive: no caption (a holding line is not part of the
  // conversation), no receipts and no error shown to the visitor (a holding line that cannot play is simply not heard;
  // the answer follows as normal).
  // A holding clip that cannot play (load or decode error, or playback blocked) is never retried later, when it would
  // be out of date: the player is stopped and the server is told (failHolding), so Live says the line instead.
  makeHoldingPlayer=()=>(dependencies.createHoldingPlayer||createVoiceClipPlayer)({onStart:()=>{if(!closed){hooks.clip('holding','start');ownPlayback(true);reportStarted();}},onEnd:()=>{hooks.clip('holding','end');if(!nativePlaying)ownPlayback(false);},onError:()=>{if(!nativePlaying)ownPlayback(false);failHolding();}},dependencies);
  if(closed){invoke('manageLiveVoice',{action:'stop',...voiceSession(),...lease,conversationId:result.conversationId,sessionToken:result.sessionToken}).catch(()=>{});return api;}
  onSession(result);
  await peer.setRemoteDescription({type:'answer',sdp:result.sdp});await greet();
  const poll=async()=>{
   if(closed||polling)return false;polling=true;await greet();let waited=false;
   try{
    const sent=receipts.splice(0);
    const {data}=await invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,audioGeneration,waitMs:STATUS_WAIT_MS,...(debug.enabled?{voiceDebug:true}:{}),...(realtime?{holdingLoaded:holdingLoaded(),cueAfter,...(holdingFailed?{holdingFailed:true}:{})}:{}),...(sent.length?{receipts:sent}:{})});
    waited=data?.waited===true;
    if(closed)return;
    receive(data);if(realtime)receiveHolding(data);
    if(debug.enabled)for(const d of data.voiceDecisions||[]){if(!(d?.seq>decisionAfter))continue;decisionAfter=d.seq;debug.log('server: '+d.outcome+' ('+d.reason+(d.speech_ms!==null&&d.speech_ms!==undefined?', '+d.speech_ms+' ms speech':'')+')');}
    if(data.notice&&data.notice.id!==noticeSeen){noticeSeen=data.notice.id;if(data.notice.kind==='time_up')timeUp=true;onNotice(data.notice);}
    if(data.closed&&(timeUp||data.endReason==='time_limit')){endForTime();return;}
    if(data.error){fail(data.error);return;}
    statusFailures=0;
    receiveAudio(data);
    if(!playing&&data.voiceState)onState(data.voiceState);
    if(data.audioError&&data.audioError!==audioError){onState('listening');onError(data.audioError);}
    audioError=data.audioError||'';
    if(data.closed)fail('The voice connection paused. Your conversation is still open. Start voice again to continue.');
   }catch(error){
    // A short mobile-network interruption in status polling must not tear down
    // healthy WebRTC audio or discard a time selection. Access failures remain fatal.
    const status=Number(error?.response?.status||error?.status);
    if(!closed&&([400,401,403,404,410].includes(status)||++statusFailures>=3))fail(error?.response?.data?.error||'Voice status could not reconnect. Your conversation is saved; start voice again to continue.');
   }
   finally{polling=false;}
   return waited;
  };
  const loop=async()=>{while(!closed){const longPolled=await poll();if(!closed&&!longPolled)await sleep(STATUS_IDLE_MS);}};
  // P2-07: a backgrounded page reports what was heard before it may be suspended, and catches up as soon as it returns.
  const doc=dependencies.document||globalThis.document;
  const onVisibility=()=>{if(closed||!lease)return;if(doc.visibilityState==='hidden'){const sent=receipts.splice(0);if(sent.length)void invoke('manageLiveVoice',{action:'status',clientNow:Date.now(),...voiceSession(),...lease,after,audioAfter,receipts:sent}).catch(()=>{receipts.unshift(...sent);});}else void poll();};
  doc?.addEventListener?.('visibilitychange',onVisibility);detachVisibility=()=>doc?.removeEventListener?.('visibilitychange',onVisibility);
  const duration=callDuration(result.maxDurationMs);endsAt=Date.now()+duration;
  // The first status request follows connection setup, as before; later ones wait server-side for new audio.
  setTimeout(()=>{if(!closed)void loop();},STATUS_IDLE_MS);limitTimer=setTimeout(endForTime,duration+CLIENT_MARGIN_MS);
  return api;
 }catch(error){close();throw error;}
}
