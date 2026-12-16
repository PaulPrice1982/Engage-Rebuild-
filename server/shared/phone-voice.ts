// Build 6.1.1 (2026.12.16): live voice on a phone held in the hand, on its own loudspeaker.
//
// What is different about a phone: its loudspeaker and microphone are a few centimetres apart, the visitor's finger is
// on the glass next to the microphone while they scroll, and the recorded clips (holding lines, instant replies) play
// through an <audio> element that the browser's echo cancellation does not hear as the far end. On 6.1 a phone got
// the same turn detection as a laptop (server VAD at threshold 0.6 with create_response and interrupt_response on), so
// a tap, a scroll or the phone's own clip playing back into the microphone crossed the threshold, the assistant's
// answer was cancelled at once ("cutting out") and a new turn could start on a fragment with no words.
//
// Phones now use their own profile (tablets and computers are unchanged):
// - turn detection: server VAD at threshold 0.8 with 400 ms of prefix padding, and create_response and
//   interrupt_response off, so the voice service never stops the answer or starts a reply by itself;
// - the server confirms the speech first (createSpeechConfirmGate): the transcript must have real words and the
//   speech must have lasted at least MIN_SPEECH_MS (one short answer word such as "yes" or "stop" is also accepted).
//   Only then is the answer stopped (response.cancel and output_audio_buffer.clear) and a reply asked for
//   (response.create). Empty or noise-only fragments are removed from the conversation with no reply;
// - a faster stop while the assistant is speaking: the phone's browser measures its own microphone and reports
//   sustained voice (not during a touch or scroll, src/lib/phoneVoice.js), and the server then stops the answer
//   without waiting for the transcript (confirmVoice);
// - no recorded clips: holding lines and instant replies are said by the model through the call's own audio track,
//   which echo cancellation does handle.
// The owner's own settings (shared/voice-conversation-settings.ts) still win: this profile applies only while the
// turn detection mode is "Recommended (chosen by device)".

// Threshold 0.8: server VAD's threshold is the speech probability needed to open a turn. 0.6 (laptops, tablets) is
// crossed by a fingertip on the glass beside a phone's microphone and by the phone's own speaker; 0.8 still opens
// promptly for a voice at arm's length, which is loud at a phone microphone. 0.9 risks missing quiet speakers.
// Prefix padding 400 ms: a higher threshold opens a little later in the first word, so 100 ms more audio before the
// detected start keeps the first syllable for the transcriber (which the confirmation depends on).
export const PHONE_TURN={threshold:0.8,prefix_padding_ms:400} as const;
// A tap or click is a few tens of milliseconds; a cough is often 200 to 400 ms; the shortest real reply ("yes",
// "no") is about 250 to 400 ms. Speech of at least 300 ms with real words opens a turn; shorter speech only when it
// is one of SHORT_ANSWERS.
export const MIN_SPEECH_MS=300;
// When a transcription fails, words may have been lost: the turn is kept only for clearly sustained speech.
export const FAILED_TRANSCRIPT_MIN_MS=700;
// A stopped answer is followed by a reply even without words only when the voice lasted this long (v0.101).
export const BARGE_REPLY_MIN_MS=700;
const SHORT_ANSWERS=new Set(['yes','yeah','yep','yup','no','nope','ok','okay','sure','stop','wait','hello','hi','hey','pardon','sorry','what']);
// Fillers and noises on their own are not a turn. Transcribers often write a noise as a bracketed tag ("[coughs]",
// "(tapping)", "*click*"), which is removed first.
const FILLERS=new Set(['mm','mmm','hmm','hm','mhm','mmhm','um','umm','uh','uhh','er','erm','ah','ahh','oh','eh','huh','uhhuh','mmhmm','ugh','shh','tsk','psst','achoo','cough','ahem']);
const words=(text:string)=>String(text||'').toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|<[^>]*>/g,' ').replace(/[’']/g,'').replace(/-/g,'').match(/[\p{L}\p{N}]+/gu)||[];
// The transcript has at least one real word (not only punctuation, a noise tag or fillers).
export function realWords(text:string){return words(text).some(word=>!FILLERS.has(word)&&!/^m+$|^h+m+$|^a+h+$|^u+h+$/.test(word));}
// The spoken part of one VAD segment. The voice service's audio_start_ms includes the prefix padding and its
// audio_end_ms includes the silence that ended the turn, so both are taken off. Without those times (an older
// event) the receive times are used, less the silence. null when neither is known.
export function speechDuration(item:{audioStart?:number,audioEnd?:number,startedAt?:number,stoppedAt?:number},{prefixMs,silenceMs}:{prefixMs:number,silenceMs:number}){
 if(Number.isFinite(item.audioStart)&&Number.isFinite(item.audioEnd))return Math.max(0,Number(item.audioEnd)-Number(item.audioStart)-prefixMs-silenceMs);
 if(Number.isFinite(item.startedAt)&&Number.isFinite(item.stoppedAt))return Math.max(0,Number(item.stoppedAt)-Number(item.startedAt)-silenceMs);
 return null;
}
// v0.101 (audit): what the transcriber writes for a TV, a radio or room noise when nobody spoke to the phone. Said
// alone, these count as noise unless the speech lasted HALLUCINATION_MIN_MS or the phone's own microphone heard voice.
// "yes", "no" and "okay" are not on the list: they are real answers to the assistant's questions, and a quick "okay"
// must not be lost; they still need MIN_SPEECH_MS or to be the only word.
const HALLUCINATIONS=new Set(['you','thank you','thanks','thank you very much','thank you so much','thanks for watching','thank you for watching',
 'bye','bye bye','goodbye','so','the','i','oh','subtitles','please subscribe','thanks for listening','thank you for listening']);
export const HALLUCINATION_MIN_MS=800;
export const likelyHallucination=(text:string)=>HALLUCINATIONS.has(words(text).join(' '));
// Whether a finished segment is the visitor speaking: real words, and long enough or one short answer word.
// voiceConfirmed: the phone's microphone heard sustained voice during the segment. ms null: the length is unknown.
export function confirmedSpeech(text:string,ms:number|null,{minMs=MIN_SPEECH_MS,voiceConfirmed=false}:{minMs?:number,voiceConfirmed?:boolean}={}){
 if(!realWords(text))return false;
 if(likelyHallucination(text)&&!voiceConfirmed&&(ms===null||ms<HALLUCINATION_MIN_MS))return false;
 if(ms===null||ms>=minMs)return true;
 const list=words(text);return list.length===1&&SHORT_ANSWERS.has(list[0]);
}

// Phone or tablet. The browser sends formFactor (src/lib/turnTaking.js describeDevice). Only a phone that is not on a
// headset gets the phone profile; a tablet, a computer and an older widget that does not send formFactor do not.
const HEADSETS=['wired_headset','bluetooth_headset'];
export function isPhoneDevice(device:any){
 if(!device||typeof device!=='object')return false;
 if(device.formFactor!=='phone')return false;
 if(HEADSETS.includes(device.class)||device.output==='headset')return false;
 return true;
}

// The gate between the voice service's events and the live voice brain on a phone. Speech events for a segment
// (speech_started, speech_stopped, committed) are held until the segment is confirmed; then they are passed on in
// order (the end of speech with the time it really arrived, engage_stopped_at), the answer in progress is stopped if
// the visitor talked over it, and a reply is asked for. A segment that is not confirmed is removed from the
// conversation (conversation.item.delete) and never reaches the brain, so nothing the brain does for a turn (the
// holding line, "listening", saving) happens for a tap. Every other event passes straight through.
export type GateDecision={item:string,outcome:'reply'|'barge_in'|'dropped',reason:string,speechMs:number|null};
export function createSpeechConfirmGate({deliver,send,prefixMs,silenceMs,minMs=MIN_SPEECH_MS,now=Date.now,onDecision=(_d:GateDecision)=>{}}:{
 deliver:(event:any)=>void,send:(event:any)=>void,prefixMs:number,silenceMs:number,minMs?:number,now?:()=>number,onDecision?:(decision:GateDecision)=>void}){
 type Held={key:string,events:any[],startedAt:number,stoppedAt?:number,audioStart?:number,audioEnd?:number,confirmed:boolean,bargedIn:boolean};
 const items=new Map<string,Held>();let current='',anon=0,audioPlaying=false;const active=new Set<string>();
 const busy=()=>audioPlaying||active.size>0;
 const keyOf=(event:any)=>String(event?.item_id||'');
 const flush=(item:Held)=>{const events=item.events;item.events=[];for(const event of events)deliver(event);};
 const stopAnswer=()=>{send({type:'response.cancel'});send({type:'output_audio_buffer.clear'});};
 const forget=(key:string)=>{items.delete(key);if(current===key)current='';};
 const hold=(event:any)=>{const key=keyOf(event)||current;const item=key?items.get(key):undefined;if(!item)return false;
  if(event.type==='input_audio_buffer.speech_stopped'){item.stoppedAt=now();if(Number.isFinite(event.audio_end_ms))item.audioEnd=Number(event.audio_end_ms);event={...event,engage_stopped_at:item.stoppedAt};}
  // The end of speech always waits for the decision, even after the visitor's voice stopped the answer, so a holding
  // line is never armed for a turn that gets no reply.
  item.events.push(event);return true;};
 return {
  handle(event:any){
   const type=String(event?.type||'');
   switch(type){
    case 'input_audio_buffer.speech_started':{const key=keyOf(event)||'_speech_'+(++anon);current=key;
     items.set(key,{key,events:[event],startedAt:now(),...(Number.isFinite(event.audio_start_ms)?{audioStart:Number(event.audio_start_ms)}:{}),confirmed:false,bargedIn:false});
     while(items.size>8)items.delete(items.keys().next().value as string);return;}
    case 'input_audio_buffer.speech_stopped':case 'input_audio_buffer.committed':if(hold(event))return;break;
    case 'conversation.item.input_audio_transcription.completed':case 'conversation.item.input_audio_transcription.failed':{
     const key=keyOf(event)||current,item=key?items.get(key):undefined;
     // v0.101 (audit): a segment no longer held (more than eight at once) still gets its reply when it has real words,
     // so the turn is never silent.
     if(!item){if(!type.endsWith('.failed')&&confirmedSpeech(String(event.transcript||''),null)){send({type:'response.create'});deliver(event);onDecision({item:key,outcome:'reply',reason:'words',speechMs:null});return;}break;}
     forget(key);
     const failed=type.endsWith('.failed'),ms=speechDuration(item,{prefixMs,silenceMs});
     const ok=failed?ms!==null&&ms>=FAILED_TRANSCRIPT_MIN_MS:confirmedSpeech(String(event.transcript||''),ms,{minMs,voiceConfirmed:item.confirmed});
     if(item.confirmed){
      // The visitor's voice already stopped the answer: the turn goes on, and the reply follows even when the words
      // were lost, so the call does not fall silent.
      // v0.101 (audit): the widget is in an iframe, so a scroll of the host page is not seen by the touch guard. When the
      // stopped answer turns out to have been short and wordless (ms under BARGE_REPLY_MIN_MS), nothing is asked for.
      if(ok||(item.bargedIn&&ms!==null&&ms>=BARGE_REPLY_MIN_MS)){flush(item);send({type:'response.create'});deliver(event);onDecision({item:key,outcome:'barge_in',reason:ok?'words':'voice',speechMs:ms});return;}
      // No words came (and nothing was stopped, or only briefly): noise after all. The brain only heard that speech started.
      item.events=[];if(event.item_id)send({type:'conversation.item.delete',item_id:String(event.item_id)});
      onDecision({item:key,outcome:'dropped',reason:'no_words',speechMs:ms});return;}
     if(!ok){item.events=[];if(event.item_id)send({type:'conversation.item.delete',item_id:String(event.item_id)});
      onDecision({item:key,outcome:'dropped',reason:failed?'transcription_failed':!realWords(String(event.transcript||''))?'no_words':'too_short',speechMs:ms});return;}
     // Real words: the visitor talked over the answer (stop it), or spoke after it. The reply is asked for before the
     // transcript reaches the brain, as the voice service did itself, so an instant or guarded reply replaces it.
     const over=busy();if(over)stopAnswer();
     flush(item);send({type:'response.create'});deliver(event);
     onDecision({item:key,outcome:over?'barge_in':'reply',reason:'words',speechMs:ms});return;}
    // A reply in progress (Live's own, or a forced instant or guarded reply). Holding lines are out of band and the
    // brain stops them itself when the visitor speaks.
    case 'response.created':{const id=String(event.response?.id||'');if(id&&event.response?.metadata?.kind!=='holding')active.add(id);if(active.size>8)active.delete(active.values().next().value as string);break;}
    case 'response.done':active.delete(String(event.response?.id||''));break;
    case 'output_audio_buffer.started':audioPlaying=true;break;
    case 'output_audio_buffer.stopped':case 'output_audio_buffer.cleared':audioPlaying=false;break;
   }
   deliver(event);
  },
  // The phone's browser heard sustained voice (not a touch) while the assistant was speaking: the answer stops now
  // and the brain is told the visitor is speaking, without waiting for the transcript. Returns whether it acted.
  confirmVoice(){const item=current?items.get(current):undefined;if(!item||item.confirmed)return false;
   item.confirmed=true;item.bargedIn=busy();if(item.bargedIn)stopAnswer();if(item.events.length)deliver(item.events.shift());return true;},
  get pending(){return items.size;},
 };
}
