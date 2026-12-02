// P2-01 native continuous voice, hybrid by design. The native realtime model keeps listening throughout and voices
// turn-taking replies itself: clarifying questions, request-form questions and handoff offers. It cannot be made
// to say exact words: its own transcript arrives while the audio is already playing, and the addendum rules out
// relying on an instruction or an after-the-fact transcript check. So every reply that carries a business claim,
// a figure, contact or booking details, or the business's own approved wording is voiced by the stricter
// exact-wording adapter (CH05) instead. The decision is made per reply, so exactly one renderer owns each reply,
// and the coordinator silences the other before the owner starts. Actions never pass through the native layer:
// its session has no tools and any tool call it emits is dropped and counted.
import {elevenReviewText,reviewVersion,startsWithText} from './eleven-voice-output.ts';
import {holdsRequest} from './voice-form.ts';
import {issueClip} from './voice-delivery.ts';

export const NATIVE_VOICE_CAPABILITY='native_voice_v1';

// What each native provider can be relied on for. "verified" stays null until the behaviour has been checked
// against the live provider on Dev; nothing here is inferred from documentation alone.
export const NATIVE_PROVIDER_MATRIX:Record<string,any>={
 'gpt-realtime-2':{transport:'webrtc',listening_during_playback:'server_vad interrupt_response',cancel:['response.cancel','output_audio_buffer.clear'],
  delivery_events:['output_audio_buffer.started','output_audio_buffer.stopped','output_audio_buffer.cleared','response.done'],
  exact_wording:false,pre_playback_transcript:false,tools:'disabled',verified:null},
 // native_claims_v1: the same model as a sentence renderer for the strict path. Each sentence is checked before it
 // plays (server/shared/native-claims.ts), so the strict renderer keeps its guarantee in the conversation's own voice.
 'gpt-realtime-2-claims':{transport:'websocket, out of band',exact_wording:'checked before playback',pre_playback_transcript:true,independent_audio_check:true,tools:'disabled',fallback:'gpt-4o-mini-tts',verified:null},
};

// Replies the native layer may voice: they ask or steer, they do not assert anything about the business.
export const CONVERSATIONAL_STATUSES=['clarification','handoff','handoff_declined','request_form','hold','small_talk'];
// Any figure, currency, percentage, address, web or email detail makes a reply a claim, whatever its status.
const DETAIL=/[£$€%@]|\d|https?:|www\.|\.(?:com|co\.uk|org|net|uk)\b/i;

export function replyText(reply:any,transcript=''){
 const answer=String(reply?.answer||'').trim(),question=String(reply?.bd?.question?.wording||'').trim();
 if(transcript&&holdsRequest(transcript))return answer;
 const followUp=question&&!answer.toLowerCase().endsWith(question.toLowerCase())?question:'';
 return elevenReviewText(reply)||[answer,followUp].filter(Boolean).join(' ');
}

// Decide who voices a reply. Returns the renderer and the reason, which is recorded with the delivery.
// cached(text) reports whether the whole reply is already recorded in the exact adapter's voice (recommendation 1).
export function rendererFor(reply:any,{matrix=NATIVE_PROVIDER_MATRIX['gpt-realtime-2'],transcript='',cached=undefined}:any={}){
 const text=replyText(reply,transcript);
 if(!text)return {renderer:'none',reason:'empty',text};
 const form=reply?.bd?.voiceForm;
 if(elevenReviewText(reply)||['review','complete','cancelled'].includes(form?.phase)||form?.receipt)return {renderer:'strict',reason:'action_details',text};
 if(DETAIL.test(text))return {renderer:'strict',reason:'detail',text};
 if(reply?.grounded===true||(Array.isArray(reply?.sources)&&reply.sources.length))return {renderer:'strict',reason:'approved_claim',text};
 if(!CONVERSATIONAL_STATUSES.includes(reply?.answerStatus))return {renderer:'strict',reason:'status_'+String(reply?.answerStatus||'unknown'),text};
 // A conversational reply that is already recorded plays instantly in the same voice through the exact adapter.
 if(typeof cached==='function'&&cached(text))return {renderer:'strict',reason:'cached',text};
 return {renderer:'native',reason:'conversational',text};
}

// The single playback owner. native: {speak(text), interrupt()}; strict: {speakText(text,meta), interrupt()}.
// issued is the session's delivery map, so native replies count in heard-state and delivery evidence.
export function createVoiceCoordinator({native,strict,issued,onUnheard=(_key:string)=>{},onFallback=(_reason:string)=>{},matrix=NATIVE_PROVIDER_MATRIX['gpt-realtime-2']}:any){
 let owner:''|'native'|'strict'='',generation=0,serial=0,current:any=null,blockedToolCalls=0,closed=false,acknowledging=false,acknowledgements=0,released='';
 const decisions:any[]=[];
 const settle=(status:string)=>{
  if(!current)return;
  const item=issued.get(current.seq);
  if(item&&item.status==='issued'){item.status=status;if(item.question&&status!=='played')onUnheard(item.question);}
  current=null;
 };
 const useStrict=(text:string,meta:any)=>{native.interrupt();acknowledging=false;settle('interrupted');owner='strict';strict.speakText(text,meta);};
 return {
  // Openings are the business's own approved wording, so they always use the exact adapter.
  // Recommendation 3: a fixed, claim-free acknowledgement while the checked answer is prepared. It is not a reply, is
  // never counted as heard content, and the reply that follows replaces it.
  acknowledge(phrase:string){if(closed||!phrase||/\d|£|\$|€|%/.test(phrase))return false;acknowledging=true;acknowledgements++;owner='native';native.speak(phrase);decisions.push({renderer:'native',reason:'acknowledgement'});if(decisions.length>50)decisions.shift();return true;},
  // Recommendation 2: a checked answer released before the turn completes; always the exact renderer.
  // Speed step 2: append adds a further checked sentence after the words already released, queued behind them, so the
  // final reply's remainder is worked out from everything released and nothing is spoken twice.
  early(text:string,{append=false}:{append?:boolean}={}){if(closed||!text)return;const part=String(text).replace(/\s+/g,' ').trim();if(!part)return;
   if(append&&released){released+=' '+part;strict.speakText(part,{});decisions.push({renderer:'strict',reason:'early_answer_part'});if(decisions.length>50)decisions.shift();return;}
   released=part;useStrict(released,{});decisions.push({renderer:'strict',reason:'early_answer'});if(decisions.length>50)decisions.shift();},
  opening(text:string){if(closed||!text)return;useStrict(text,{});decisions.push({renderer:'strict',reason:'opening'});},
  reply(reply:any,transcript=''){
   if(closed)return null;
   generation++;
   const decision=rendererFor(reply,{matrix,transcript,cached:strict.cached});decisions.push({renderer:decision.renderer,reason:decision.reason});if(decisions.length>50)decisions.shift();
   const questionKey=String(reply?.bd?.question?.key||'');
   if(decision.renderer==='none')return decision;
   if(released){const prior=released;released='';
    if(startsWithText(decision.text,prior)){const rest=decision.text.replace(/\s+/g,' ').trim().slice(prior.length).trim();if(rest)strict.speakText(rest,{followUp:String(reply?.bd?.question?.wording||''),questionKey});return {...decision,text:rest,reason:'remainder_after_early'};}
    strict.interrupt();}
   if(decision.renderer==='strict'){useStrict(decision.text,{followUp:String(reply?.bd?.question?.wording||''),questionKey,confirmation:reviewVersion(reply)});return decision;}
   strict.interrupt();settle('interrupted');if(acknowledging){native.interrupt();acknowledging=false;}owner='native';
   const seq=-(++serial);
   current={seq,generation,reply,transcript};
   issueClip(issued,{seq,generation,response:serial,segment:0,segments:1,question:questionKey&&decision.text.trim().endsWith(String(reply.bd.question.wording||'').trim())?questionKey:''});
   native.speak(decision.text);
   return decision;
  },
  // Provider delivery events for the native reply in progress.
  event(event:any){
   if(closed)return;
   const type=String(event?.type||'');
   if(/function_call/.test(type)||(type==='response.output_item.added'&&event.item?.type==='function_call')){blockedToolCalls++;return;}
   if(!current){if(acknowledging&&['output_audio_buffer.stopped','output_audio_buffer.cleared'].includes(type))acknowledging=false;return;}
   if(type==='output_audio_buffer.stopped')settle('played');
   else if(type==='output_audio_buffer.cleared')settle('interrupted');
   else if(type==='response.done'&&['failed','incomplete'].includes(event.response?.status)){
    // Fallback keeps the same reply and the same conversation state; only the renderer changes.
    const {reply,transcript}=current;settle('unplayed');onFallback('native_'+event.response.status);
    const decision=rendererFor(reply,{matrix,transcript});useStrict(decision.text,{followUp:String(reply?.bd?.question?.wording||''),questionKey:String(reply?.bd?.question?.key||'')});
   }
  },
  interrupt(){if(closed)return;generation++;native.interrupt();strict.interrupt();settle('interrupted');owner='';released='';},
  close(){closed=true;settle('interrupted');owner='';},
  get owner(){return owner;},get blockedToolCalls(){return blockedToolCalls;},get acknowledgements(){return acknowledgements;},get decisions(){return decisions.slice();},
 };
}
