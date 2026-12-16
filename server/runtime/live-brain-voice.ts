// Voice through ChatGPT Live (v0.14). The visitor's browser connects straight to one OpenAI Realtime session (WebRTC):
// Live listens, decides, looks things up and speaks, all in its own single voice. The server keeps a side connection to
// the same session to run the lookups against this business's data, to save both sides of the conversation, and to
// show the visitor any booking button or form. The visitor can talk over Live at any time: Live stops and listens.
// Build six speed (2026.12.15): two kinds of short pre-recorded clip are also played in the visitor's browser, in the
// same voice name, without a model round: the holding line from the rotation, and an approved instant reply word for
// word (localHolding and localInstant below). Nothing else is pre-recorded and there is no second engine.
import {liveModel,auditReply,messageText,TOOLS,FIGURE_LOOKUPS} from '../shared/live-brain.ts';
import {redactCardNumbers} from '../shared/card-data.ts';
import {numbersIn} from '../shared/conversation-web.ts';
import {logOpenAIResponse,logOpenAIException} from '../shared/openai-log.ts';
import {conversationTurnDetection,voiceToolsAllowed,type VoiceConversation} from '../shared/voice-conversation-settings.ts';
import {voiceHoldAfterMs,voiceModelHoldAfterMs,HOLD_ROTATE_MS,HOLD_GAP_MS} from '../shared/holding-lines.mjs';
export const LIVE_VOICE_PROVIDER='openai-realtime';
const realtimeApi='https://api.openai.com/v1/realtime';

// Turn detection: Live answers as soon as the visitor stops, and stops speaking when the visitor talks over it.
// Loudspeakers (iPad, laptop speakers) use a fixed silence so room noise cannot hold the turn open; headsets use
// semantic detection, which also waits through a natural mid-sentence pause.
// Build six speed (2026.12.15): the loudspeaker silence stays 650 ms. A shorter silence (OpenAI's default is 500 ms)
// would answer about 150 ms sooner, but a visitor who pauses mid-sentence on a loudspeaker would be cut off, and that
// is not traded for speed without measurement on real devices. LIVE_VOICE_SILENCE_MS lets Dev trial another value
// without a release (400 to 1200 ms; anything else uses the default).
export const LIVE_SPEAKER_SILENCE_MS=650;
export const liveSpeakerSilenceMs=()=>{const n=Number(String(process.env.LIVE_VOICE_SILENCE_MS??'').trim());
 return String(process.env.LIVE_VOICE_SILENCE_MS??'').trim()&&Number.isFinite(n)&&n>=400&&n<=1200?Math.round(n):LIVE_SPEAKER_SILENCE_MS;};
// Build 6.1: conversation is the workspace's Conversation behaviour (shared/voice-conversation-settings.ts). Unset, the
// result is exactly the tuned default above; set, the owner's turn detection, threshold, padding, silence and idle
// timeout apply from the next call.
// Build 6.1.1: phone is a phone on its own loudspeaker (shared/phone-voice.ts isPhoneDevice); tablets and computers are
// unchanged. Without it the result is exactly 6.1's.
export function liveTurnDetection(deviceClassName:string,conversation:VoiceConversation={},{phone=false}:{phone?:boolean}={}){
 const loud=['speakerphone','mobile','desktop','default',''].includes(String(deviceClassName||''));
 return conversationTurnDetection(loud,conversation,{silenceDefault:liveSpeakerSilenceMs(),...(phone?{phone:true}:{})});
}
// Whether this call confirms speech before stopping the answer or replying (the phone profile under the recommended
// turn detection): then create_response and interrupt_response are off and the speech confirm gate runs.
export const liveConfirmsSpeech=(turnDetection:any)=>turnDetection?.type==='server_vad'&&turnDetection.create_response===false&&turnDetection.interrupt_response===false;
export const liveNoiseReduction=(deviceClassName:string)=>['wired_headset','bluetooth_headset'].includes(String(deviceClassName||''))?'near_field':'far_field';

// toolDefinitions: extra tools registered for this workspace (v0.7 Detent Actions), offered after the four lookups.
// conversation (Build 6.1): the workspace's Conversation behaviour; functions the owner switched off are not offered.
export function liveVoiceSession({instructions,voice,deviceClassName,toolDefinitions=[],conversation={},phone=false}:{instructions:string,voice:string,deviceClassName:string,toolDefinitions?:any[],conversation?:VoiceConversation,phone?:boolean}){
 return {type:'realtime',model:liveModel(),instructions,tools:voiceToolsAllowed([...TOOLS,...toolDefinitions],conversation),tool_choice:'auto',output_modalities:['audio'],
  audio:{input:{transcription:{model:'gpt-4o-mini-transcribe',language:'en'},noise_reduction:{type:liveNoiseReduction(deviceClassName)},turn_detection:liveTurnDetection(deviceClassName,conversation,{phone})},
   output:{voice:voice||'marin'}}};
}

export async function openLiveCall(sdp:string,apiKey:string,session:any,upstream:any=fetch){
 const form=new FormData();form.set('sdp',sdp);form.set('session',JSON.stringify(session));
 const headers=new Headers();headers.set('Authorization','Bearer '+apiKey);
 let result;
 try{result=await upstream(realtimeApi+'/calls',{method:'POST',headers,body:form,signal:AbortSignal.timeout(20000)});}
 catch(error){logOpenAIException('realtime/calls',error,String(session?.model||''));throw error;}
 // Go-live rehearsal R5: status, error code, model and request id only (shared/openai-log.ts).
 if(!result.ok)await logOpenAIResponse('realtime/calls',result,String(session?.model||''));
 if(!result.ok)throw Error('Live voice is unavailable for the configured OpenAI account. Please try again later or type your question.');
 const callId=result.headers.get('location')?.split('/').at(-1);
 if(!callId||!/^rtc_[a-zA-Z0-9_-]{1,150}$/.test(callId))throw Error('The voice service returned an invalid connection.');
 const hangup=()=>upstream(realtimeApi+'/calls/'+callId+'/hangup',{method:'POST',headers,signal:AbortSignal.timeout(5000)}).catch(()=>{});
 const answer=await result.text();
 if(!answer.startsWith('v=0')){void hangup();throw Error('The voice service returned an invalid connection.');}
 return {sdp:answer,url:'wss://api.openai.com/v1/realtime?call_id='+encodeURIComponent(callId),hangup};
}

// The side-connection logic: lookups, saving and turns for the widget. Pure enough to test with a fake session.
// screen and saveGuard: the same visitor guards as typed chat (visitor-guard.ts). A spoken card number is removed before
// the transcript is saved or shown; a guarded turn (card details, safeguarding, a stop request, a sector refusal) cancels
// Live's own reply and its lookups, Live says the fixed approved wording instead, and that wording is what is saved.
export const TRANSCRIPT_WAIT_MS=2000;
// H-REL-2 (RC2.1): a figure (price, duration, date, amount) Live says that nothing supports is stopped as its words
// stream in, the way formCut stops a form question. Support is what auditReply uses (this call's knowledge lookups, the
// core pack, approved answers, the visitor's words) plus the call's other lookup results and server wording.
// LIVE_UNSOURCED_FIGURES=flag (default, RC2.1 audit H-RC21-3) keeps today's behaviour: the audit flags the reply.
// hold stops and corrects, but is not yet reliable (false cuts on times, number words and durations): RC2.2.
export const FIGURE_CORRECTION='Sorry, I\'ll need to check that figure with the team. Would you like them to get back to you?';
export const unsourcedFiguresMode=()=>String(process.env.LIVE_UNSOURCED_FIGURES||'').toLowerCase()==='hold'?'hold':'flag';
// The number in a figure, so "£150", "150" and "150.00" are one figure; a figure differs when its number differs.
const figureNumber=(figure:string)=>{const n=Number(String(figure).replace(/[^\d.]/g,'').replace(/\.$/,''));return Number.isFinite(n)?String(n):'';};
// The figures in `text` that nothing in `support` has, counting only figures whose digits are complete (a following
// character that cannot continue them, or the end of a finished reply). Returns the words before the sentence with the
// first such figure, or null.
export function unsupportedFigureSoFar(text:string,support:string[],{final=false}:{final?:boolean}={}){
 const allowed=new Set(support.flatMap(item=>numbersIn(String(item||''))).map(figureNumber).filter(Boolean));
 for(const match of String(text||'').matchAll(/[£$€]?\s?\d[\d,]*(?:\.\d+)?%?/g)){
  const end=(match.index||0)+match[0].length,rest=text.slice(end);
  const complete=final?true:/^(?:[^\d.,]|[.,][^\d])/.test(rest);
  if(!complete)return null;
  const number=figureNumber(match[0]);
  if(!number||allowed.has(number))continue;
  const before=text.slice(0,match.index||0);
  const start=Math.max(...['.','!','?','\n'].map(mark=>before.lastIndexOf(mark)));
  return {kept:(start>=0?text.slice(0,start+1):'').trim(),figure:match[0].trim()};
 }
 return null;
}
// formCut (RC2.1 item 2): checks Live's spoken transcript as it streams (it runs ahead of the audio); when it returns
// {kept}, the reply has started to ask for something the open form collects, so it is stopped at once, onFormCut says
// the correction, and what is saved is the kept text with the correction (formCut on saveAgent). Without a form open it
// returns null and nothing changes; nothing ever waits on it, so no reply is delayed.
// prefetch (RC2.1 speed): a read-only lookup Live has asked for is started as soon as its arguments are complete, while
// the visitor's transcript is still arriving and their words are being saved. It changes nothing the visitor hears and
// no check: the lookup's result is still given to Live only after the transcript has arrived and the guards have passed,
// through `tools` as before (which then reuses the result already found). Only search_knowledge is started early.
export const PREFETCHABLE=new Set(['search_knowledge']);
export const liveVoicePrefetchEnabled=()=>String(process.env.LIVE_VOICE_PREFETCH||'').toLowerCase()!=='off';
// One knowledge search per question and result count within one spoken turn, so the early start and the lookup Live is
// then given share one search. Per call (one workspace), cleared at the end of every turn (clear()) and after ttlMs at
// most, so an approved-knowledge change is seen by the next turn as before. A failed search is forgotten.
export function createLookupMemo(search:(query:string,limit:number)=>Promise<any[]>,{ttlMs=10000,max=20,now=Date.now}:{ttlMs?:number,max?:number,now?:()=>number}={}){
 const kept=new Map<string,{at:number,result:Promise<any[]>}>();
 const memo=(query:string,limit:number)=>{
  const key=limit+'|'+query,at=now(),hit=kept.get(key);
  if(hit&&at-hit.at<ttlMs)return hit.result;
  const result=Promise.resolve().then(()=>search(query,limit));kept.delete(key);kept.set(key,{at,result});
  result.catch(()=>{if(kept.get(key)?.result===result)kept.delete(key);});
  while(kept.size>max)kept.delete(kept.keys().next().value as string);
  return result;
 };
 return Object.assign(memo,{clear:()=>kept.clear()});
}
// instant and saveInstant (instant first, 2026.12.09): Live is given the approved answers in its instructions, to give in
// its own natural words keeping every figure exactly. Once the visitor's words are transcribed and pass the guards, an
// approved instant reply that fits the conversation (answer-first.ts voiceInstantReply) is forced word for word: Live's own reply and any knowledge lookup it asked for are
// cancelled, as for a guarded turn, and the approved wording is said and saved. It is forced only while Live has not
// started speaking or finished its reply for this turn, and no earlier lookup or booking step is still running; otherwise
// Live's own reply stands and the skip is recorded on it (instant_skipped: already_speaking or lookup_running).
// Speech end to the first audio of a forced reply is kept as an instant sample. On voice that time is the transcription
// time plus the forced reply's time to first audio; it has not been measured against the real provider.
//
// A forced reply (instant or guarded) is tagged response.metadata.engage='forced'. Only that reply, and Live's own reply
// for the same turn, are left out at response.done; the next turn is handled normally whatever happens to its
// transcript (a failed, empty or late transcription no longer drops it).
export const FORCED_METADATA={engage:'forced'};
// Holding line on slow turns (user targets set on 09/12/2026: instant replies under 1 s, replies that need validation
// under 2 s, replies that need larger checks under 2.5 s, with something heard well before that). When Live has not
// begun its own reply HOLDING_AFTER_MS after the visitor's speech stopped (no audio, no transcript, no tool call
// arguments yet), and the turn has not been forced (instant or guarded reply), one short line from the existing
// holding rotation (holdingLine: holding-lines.mjs nextHoldingLine over VOICE_HOLDING_LINES, the same lines Live is told
// to use) is said in Live's own voice as an out-of-band response (conversation 'none': it is not added to the
// conversation, carries no business claim and runs no tool). Live's own reply then follows as before: nothing it says,
// looks up or saves is changed, and every guard, form rule and check still applies to it. A forced instant or guarded
// reply clears the holding audio as it clears Live's own. LIVE_VOICE_HOLDING_MS sets the wait; 0 or off turns it off.
// Once sent, the holding response is cancelled by its own id (a plain response.cancel does not reach an out-of-band
// response): when Live's own audio or transcript starts for the turn (cancel only, so Live's answer audio is not cut),
// when the visitor starts speaking (cancel and clear) and before a forced instant or guarded reply (cancel and clear).
// A cancel asked for before the holding response's id is known is sent as soon as response.created gives the id.
// Build 6.1 sequencing (product owner, 16/12/2026): replaces 700 ms. The first holding line is due at the 2 s mark from
// the visitor's end of speech (holding-lines.mjs voiceHoldAfterMs: 2 s, less the 650 ms end-of-speech silence and the
// time for the line to start), and only when Live has not begun its answer by then. Further lines then follow in turn
// (rotateHolding) until the answer starts.
// v0.8.1: the line must be HEARD by the 2 s mark. A model-spoken line is cued earlier than a recorded one
// (voiceModelHoldAfterMs: 550 ms after the end-of-speech event), since the model's first audio takes about 500 ms.
export const HOLDING_AFTER_MS=voiceModelHoldAfterMs(LIVE_SPEAKER_SILENCE_MS);
export const liveVoiceHoldingMs=()=>{const raw=String(process.env.LIVE_VOICE_HOLDING_MS??'').trim().toLowerCase();if(!raw)return HOLDING_AFTER_MS;if(raw==='off')return 0;
 const n=Number(raw);return Number.isFinite(n)&&n>=0?Math.min(5000,Math.round(n)):HOLDING_AFTER_MS;};
// Build six speed (2026.12.15): a holding line played in the visitor's browser from a pre-recorded clip (localHolding),
// so it needs no model round. The server still chooses the line from the same rotation and still decides when one is
// needed; the browser is told which clip to play through the call's status channel. Used only while the browser has the
// clips (localHolding.ready()); otherwise the model-spoken holding line above is used, after HOLDING_AFTER_MS as before.
// With clips the wait is LOCAL_HOLDING_AFTER_MS from the speech stopping (LIVE_VOICE_LOCAL_HOLDING_MS, 0 to 2000), so
// the line is heard within 1 s of the visitor's end of speech: the turn-detection silence, this wait and the delivery.
// A local holding line is never cancelled through the model: the browser stops it at once when Live's own audio starts,
// when a reply clip arrives and when the visitor speaks; the server also tells it to stop when the visitor speaks or a
// reply is forced (localHolding.stop()).
// 50 ms: long enough for a reply that is already decided (a transcript that has arrived with an instant reply or a
// guard) to stop the cue, short enough that the line is heard within 1 s at p95 with a 500 ms end-of-speech silence.
// Build 6.1 sequencing: replaces 50 ms (the 2 s mark). v0.8.1: cued 850 ms after the end-of-speech event, so the clip
// (cue to sound about 350 to 400 ms end to end) is heard at about 1.75 s, by the 2 s mark.
export const LOCAL_HOLDING_AFTER_MS=voiceHoldAfterMs(LIVE_SPEAKER_SILENCE_MS);
export const liveVoiceLocalHoldingMs=()=>{const raw=String(process.env.LIVE_VOICE_LOCAL_HOLDING_MS??'').trim();const n=Number(raw);
 return raw&&Number.isFinite(n)&&n>=0&&n<=2000?Math.round(n):LOCAL_HOLDING_AFTER_MS;};
export type LocalHolding={ready:()=>boolean,play:(line:string)=>boolean,stop:()=>void,ms?:number};
// localInstant: plays an approved instant reply, word for word, from its pre-recorded clips (every segment must be
// recorded in this voice); returns false when it cannot, and the reply is then forced through Live as before.
export type LocalInstant=(said:string)=>boolean;
// The longest an instant reply played from clips keeps the call 'speaking' without word from the browser.
export const LOCAL_PLAYING_LIMIT_MS=20000;
export const holdingResponse=(line:string,eventId='')=>({type:'response.create',...(eventId?{event_id:eventId}:{}),response:{conversation:'none',input:[],output_modalities:['audio'],tool_choice:'none',
 metadata:{...FORCED_METADATA,kind:'holding',...(eventId?{holding_event:eventId}:{})},instructions:'Say exactly the following, word for word, in your usual voice, and nothing else: '+JSON.stringify(line)}});
// Only Live's own spoken or written words count as Live having started its reply. A tool call (its arguments, or the
// response being created) does not: with the server holding line on, Live is told not to say a holding line of its own,
// so a turn whose first response is a lookup is silent until the answer unless the holding line is said.
const LIVE_STARTED=/^response\.(?:output_audio|audio|output_audio_transcript|audio_transcript|output_text)\.delta$/;
export function createLiveVoiceBrain({send:rawSend,tools,saveVisitor,saveAgent,onTurn,onState=()=>{},now=Date.now,core='',classify,screen,saveGuard,formCut,onFormCut,prefetch,figures,instant,instantLater,saveInstant,onInstantCancelled,approved,onDiscard,holdingLine,holdingMs=HOLDING_AFTER_MS,localHolding,localInstant}:{
 send:(event:any)=>void,tools:(name:string,args:any)=>Promise<any>,saveVisitor:(text:string)=>Promise<any>,
 saveAgent:(reply:{text:string,interrupted:boolean,timings:any,audit:any,lookups:string[],formCut?:boolean,figureCut?:boolean})=>Promise<any>,
 figures?:{support:()=>string[],onCut:()=>void},
 formCut?:(spokenSoFar:string)=>{kept:string}|null,onFormCut?:()=>void,prefetch?:(name:string,args:any)=>void,
 onTurn:(turn:{question:string,reply:any,interrupted:boolean})=>void,onState?:(state:string)=>void,now?:()=>number,core?:string,
 classify?:(question:string,lookups:number)=>string,screen?:(raw:string)=>any,saveGuard?:(guard:{decision:any,text:string,message:any})=>Promise<any>,
 instant?:(text:string)=>any,instantLater?:(text:string)=>Promise<any>,saveInstant?:(turn:{instant:any,text:string,message:any,timings:any})=>Promise<any>,onInstantCancelled?:(messageId:string)=>void,
 approved?:()=>string[],onDiscard?:()=>void,holdingLine?:()=>string,holdingMs?:number,localHolding?:LocalHolding,localInstant?:LocalInstant}){
 const send=(event:any)=>{try{rawSend(event);return true;}catch{return false;}};
 let question='',visitorSaved:Promise<any>=Promise.resolve(null),speechStopped=0,firstAudio=0,lastAudio=0,lookups:string[]=[],closed=false,serverLookupMs:number|null=null;
 // This turn (from the visitor's speech stopping): whether Live has started speaking, whether its own reply has finished,
 // and whether a forced reply replaced Live's own. A forced reply's id (from response.created) and the instant reply
 // whose first audio is still to be timed. toolsRunning: lookups or booking steps of an earlier reply still running.
 let turnSpoke=false,turnAnswered=false,turnForced=false,toolsRunning=0,instantAudio=false,instantStarted=0,instantResponse='',instantSkipped='';
 // Live's own replies this turn (ids from response.created), and those replaced by a forced reply.
 // older: Live's replies from earlier turns, whose late audio or end says nothing about this turn.
 // The forced instant reply still to finish, and its saved message: if it is cancelled (the visitor talks over it before
 // it ends) or cannot be created, onInstantCancelled marks the saved reply so it is not counted as a use.
 let pendingInstant:{id:string,reply:Promise<any>,cancelled?:boolean}|null=null,localPending:{id:string,reply:Promise<any>,cancelled?:boolean}|null=null;
 const cancelInstant=(pending:typeof pendingInstant)=>{if(!pending||pending.cancelled)return;pending.cancelled=true;
  void pending.reply.then((r:any)=>{if(r?.messageId)onInstantCancelled?.(String(r.messageId));}).catch(()=>{});};
 const forcedIds=new Set<string>(),dropped=new Set<string>(),older=new Set<string>();let turnLive:string[]=[];
 const thisTurn=(id:string)=>!id||!older.has(id);
 const capped=(set:Set<string>)=>{while(set.size>16)set.delete(set.values().next().value as string);};
 const isForced=(response:any)=>response?.metadata?.engage===FORCED_METADATA.engage||forcedIds.has(String(response?.id||''));
 // The holding line for this turn: armed when the visitor's speech stops, disarmed as soon as Live begins its own reply,
 // the visitor speaks again, or a reply is forced; once sent, cancelled by id in the same cases (cancelHolding).
 // holdingId: the holding response (from response.created). holdingWanted: a cancel asked for before the id arrived.
 // holdingEvent: the client event id of this turn's holding request, so an error about it is told apart from others.
 // holdingLocal: this turn's holding line is a clip in the browser (localHolding), not a model response.
 // localTurn: this turn's instant reply is being played from its clips, so any reply Live starts for it is cancelled.
 let localSaid='',localTurnAt=0;
 // Build 6.1 sequencing (16/12/2026): an instant reply playing from its clips in the browser is still being heard after
 // Live's own buffer is cleared, so the call stays 'speaking' until the browser reports the clips have ended
 // (localInstantDone), the visitor speaks, or LOCAL_PLAYING_LIMIT_MS passes. Anything that waits for the call to be
 // free (a next-step message, a call-time notice) therefore follows the instant reply instead of talking over it.
 let localPlaying=false,localPlayingTimer:any=null;
 const endLocalPlaying=(state='')=>{if(localPlayingTimer){clearTimeout(localPlayingTimer);localPlayingTimer=null;}if(!localPlaying)return;localPlaying=false;if(state&&!closed)onState(state);};
 let holdingTimer:any=null,holdingSent=false,holdingHeard=false,holdingId='',holdingWanted=false,holdingCancelled=false,holdingDone=false,holdingPlaying=false,holdingEvent='',holdingN=0,holdingLocal=false,localTurn=false;
 // Auditor S1 (15/12/2026): a recorded line is counted as heard only when the browser says it started playing
 // (localHoldingStarted), not when it is cued. holdingFromClip: this turn's heard sample came from that report;
 // heardKept: the heard value kept for this turn (so a report that arrives after the answer's audio replaces it);
 // cuedMs and heardMs go into the turn's trace.
 let holdingFromClip=false,heardKept:number|null=null,cuedMs:number|null=null,heardMs:number|null=null;
 const disarm=()=>{if(holdingTimer){clearTimeout(holdingTimer);holdingTimer=null;}};
 const localReady=()=>{try{return !!localHolding?.ready();}catch{return false;}};
 const cancelHolding=(clear:boolean)=>{disarm();if(!holdingSent||holdingCancelled)return;
  // A local clip: the browser stops it itself when Live's audio starts; on barge-in or a forced reply it is told to.
  if(holdingLocal){holdingCancelled=true;if(clear)try{localHolding?.stop();}catch{}return;}
  if(!holdingId){holdingWanted=true;return;}
  holdingCancelled=true;if(!holdingDone)send({type:'response.cancel',response_id:holdingId,event_id:holdingEvent+'_cancel'});
  if(clear&&(holdingPlaying||!holdingDone))send({type:'output_audio_buffer.clear',event_id:holdingEvent+'_clear'});holdingPlaying=false;};
 const arm=()=>{disarm();holdingSent=false;holdingHeard=false;holdingId='';holdingWanted=false;holdingCancelled=false;holdingDone=false;holdingPlaying=false;holdingEvent='';holdingLocal=false;holdingFromClip=false;heardKept=null;cuedMs=null;heardMs=null;
  if(!holdingLine||!(holdingMs>0))return;const turn=speechStopped,wait=localReady()?Math.max(0,Number(localHolding?.ms??LOCAL_HOLDING_AFTER_MS)):holdingMs;
  // Build 6.1.1: on a phone the end of speech reaches the brain once the words are confirmed, so the wait runs from when
  // the speech really stopped (engage_stopped_at); elsewhere that is now and the wait is unchanged.
  holdingTimer=setTimeout(()=>sayHolding(turn),Math.max(0,wait-Math.max(0,now()-turn)));holdingTimer.unref?.();};
 const sayHolding=(turn:number)=>{disarm();if(closed||turn!==speechStopped||turnSpoke||turnForced||firstAudio||holdingSent||!holdingLine||!(holdingMs>0))return;
  let line='';try{line=String(holdingLine()||'').trim();}catch{line='';}if(!line)return;
  // Build six speed: the clip in the browser when it has one for this line. The cue is recorded as cued; the line is
  // heard only when the browser reports it started (localHoldingStarted).
  if(localReady()){let played=false;try{played=localHolding!.play(line);}catch{played=false;}
   if(played){holdingSent=true;holdingLocal=true;rotateHolding(turn,HOLD_ROTATE_MS);if(speechStopped&&cuedMs===null){cuedMs=Math.round(now()-speechStopped);keep(samples.cued,cuedMs);}return;}}
  sayModelHolding(line);};
 // Build 6.1 sequencing: while the answer has still not begun, the next line from the rotation follows (a recorded line
 // HOLD_ROTATE_MS after the last one was cued; a spoken one HOLD_GAP_MS after it ended), never over another line: the
 // browser plays a clip only when nothing else is playing. Anything that cancels the holding line (Live's answer
 // starting, the visitor speaking, a forced reply) clears this timer too (disarm).
 const rotateHolding=(turn:number,ms:number)=>{disarm();if(!holdingLine||!(holdingMs>0))return;
  holdingTimer=setTimeout(()=>{holdingTimer=null;if(closed||turn!==speechStopped||turnSpoke||turnForced||firstAudio||holdingCancelled)return;
   holdingSent=false;holdingId='';holdingWanted=false;holdingDone=false;holdingPlaying=false;holdingEvent='';holdingLocal=false;sayHolding(turn);},ms);holdingTimer.unref?.();};
 const sayModelHolding=(line:string)=>{
  holdingEvent='engage_holding_'+(++holdingN);
  // Marked sent before sending, so a response.created that arrives at once is matched to this request.
  holdingSent=true;if(!send(holdingResponse(line,holdingEvent)))holdingSent=false;};
  // The forced instant reply for this turn (a strict hit, or a meaning hit that arrived in time): Live's own reply and
  // any lookup it asked for are cancelled, and the approved words are said, from clips when they are all recorded.
  const playInstant=(hit:any,text:string)=>{
      turnForced=true;disarm();lookups=[];firstAudio=0;instantAudio=true;instantResponse='';instantStarted=now();
      // Build six speed: the approved words from their pre-recorded clips, played in the browser without a model round.
      // Live's own reply for this turn is cancelled and cleared, and the words are added to Live's conversation as its
      // own reply, so it knows what was said. When any segment is not recorded, the reply is forced through Live as before.
      const said=String(hit.said||hit.answer);let local=false;
      if(localInstant){cancelHolding(true);for(const id of turnLive)dropped.add(id);capped(dropped);
       try{local=localInstant(said);}catch{local=false;}
       if(local){localTurn=true;localSaid=said;localTurnAt=speechStopped;instantAudio=false;endLocalPlaying();localPlaying=true;localPlayingTimer=setTimeout(()=>endLocalPlaying('listening'),LOCAL_PLAYING_LIMIT_MS);localPlayingTimer.unref?.();send({type:'response.cancel'});send({type:'output_audio_buffer.clear'});
        send({type:'conversation.item.create',item:{type:'message',role:'assistant',content:[{type:'output_text',text:said}]}});
        const at=now();firstAudio=at;lastAudio=at;if(speechStopped)keep(samples.instant,at-speechStopped);onState('speaking');}}
      const sent=local||force(said,'instant');if(!sent)instantAudio=false;
      const saved=visitorSaved,timings={answer_ready_ms:speechStopped?Math.max(0,instantStarted-speechStopped):0,response_class:'instant',answer_source:'instant'};
      const reply=saved.then(async message=>{const reply=await (saveInstant?saveInstant({instant:hit,text,message,timings}):Promise.resolve(null)).catch(()=>null);
       if(!closed)onTurn({question:text,reply:{answer:String(hit.said||hit.answer),grounded:true,sources:[],bd:null,responseClass:'instant',...(reply||{})},interrupted:false});return reply;});
      // A reply played from clips has no model response to follow: if the browser reports it was cut off (the visitor
      // talked over it), localInstantCut() marks the saved reply as for a cancelled forced reply.
      if(local){pendingInstant=null;localPending={id:'local',reply};}else{pendingInstant={id:'',reply};if(!sent){cancelInstant(pendingInstant);pendingInstant=null;}}
  };
 // outOfBand: the words are already in Live's conversation (an instant reply whose clips could not play), so the
 // forced reply is said without adding them a second time.
 const force=(instructions:string,kind:'instant'|'guard',outOfBand=false)=>{
  for(const id of turnLive)dropped.add(id);capped(dropped);
  cancelHolding(true);
  send({type:'response.cancel'});send({type:'output_audio_buffer.clear'});
  return send({type:'response.create',response:{...(outOfBand?{conversation:'none',input:[]}:{}),tool_choice:'none',metadata:{...FORCED_METADATA,kind},instructions:'Say exactly the following, word for word, and nothing else: '+JSON.stringify(instructions)}});
 };
 const early=(name:any,args:any)=>{if(!prefetch||!PREFETCHABLE.has(String(name||'')))return;let parsed:any=args;if(typeof args==='string'){try{parsed=JSON.parse(args||'{}');}catch{return;}}try{prefetch(String(name),parsed);}catch{}};
 // v0.7 live (review F13): OpenAI transcribes the visitor's speech separately, so Live's reply (response.done) can arrive
 // before the transcript. Once the speech is committed, a reply waits for its transcript (at most TRANSCRIPT_WAIT_MS)
 // before its lookups run or it is saved, so details are filed against the right message and the guards see it first.
 let transcript:Promise<void>|null=null,transcribed:(()=>void)|null=null;
 const heard=()=>{transcribed?.();transcript=null;transcribed=null;};
 // Lookups from earlier in this call: a figure found then is not new when Live repeats it.
 const earlier:string[]=[];
 // Responsiveness dashboard: speech end to the holding line, and speech end to the useful answer (milliseconds only).
 // Instant first: speech end to first audio by answer source (instant, knowledge, model), so the dashboard can show each.
 const samples={useful:[] as number[],holding:[] as number[],cued:[] as number[],instant:[] as number[],knowledge:[] as number[],model:[] as number[]};const keep=(list:number[],value:number)=>{if(Number.isFinite(value)&&value>=0&&value<60000){list.push(Math.round(value));if(list.length>200)list.shift();}};
 // The first thing heard in a turn (holding_samples). Kept once per turn; an earlier time reported later replaces it.
 const heardAt=(value:number)=>{if(!Number.isFinite(value)||value<0||value>=60000)return;const v=Math.round(value);
  if(heardKept===null){keep(samples.holding,v);heardKept=v;heardMs=v;return;}
  if(v<heardKept){const i=samples.holding.lastIndexOf(heardKept);if(i>=0)samples.holding[i]=v;heardKept=v;heardMs=v;}};
 // The spoken transcript so far, per response, and the responses stopped by formCut (with the text kept).
 const spoken=new Map<string,string>(),cut=new Map<string,{kept:string,kind:'form'|'figure'}>();
 // H-REL-2: this turn's other lookup results, earlier ones in the call, and everything the visitor has said in the call.
 let toolOut:string[]=[];const earlierTools:string[]=[],visitorSaid:string[]=[];
 const figureSupport=()=>[...lookups,...toolOut,...earlier,...earlierTools,core,question,...visitorSaid,...(figures?figures.support():[])];
 const figureStop=(text:string,final=false)=>figures?unsupportedFigureSoFar(text,figureSupport(),{final}):null;
 const finish=async(text:string,interrupted:boolean,cutKind:false|'form'|'figure'=false)=>{
  // L-RC21-3: the reply is saved only after the visitor's words, however slow that save is (the audio is already
  // playing, so this delays nothing the visitor hears); history never shows an answer above its question.
  await visitorSaved;
  const timings={...(instantSkipped?{instant_skipped:instantSkipped}:{}),...(speechStopped?{speech_end_to_audio_ms:firstAudio?Math.max(0,firstAudio-speechStopped):null,answer_ready_ms:Math.max(0,now()-speechStopped)}:{}),
   ...(classify?{response_class:classify(question,lookups.length)}:{}),...(serverLookupMs!==null?{server_lookup_ms:serverLookupMs}:{}),...(cuedMs!==null?{holding_cued_ms:cuedMs}:{}),...(heardMs!==null?{holding_heard_ms:heardMs}:{}),answer_source:lookups.length?'knowledge':'model'};
  // The start of the answer itself (after any holding line), as for useful_samples.
  if(!interrupted&&speechStopped&&(lastAudio||firstAudio))keep(lookups.length?samples.knowledge:samples.model,(lastAudio||firstAudio)-speechStopped);
  // The approved answers count as support, as in typed chat (live-chat.ts), so an approved answer's figures pass.
  const audit=auditReply(text,{lookups:[...lookups,...earlier,core],visitor:question,approved:approved?approved():[]});
  const reply=await saveAgent({text,interrupted,timings,audit,lookups,...(cutKind==='form'?{formCut:true}:cutKind==='figure'?{figureCut:true}:{})}).catch(()=>null);
  onTurn({question,reply:{answer:text,...(reply||{})},interrupted});
  earlier.push(...lookups);if(earlier.length>40)earlier.splice(0,earlier.length-40);lookups=[];
  earlierTools.push(...toolOut);if(earlierTools.length>40)earlierTools.splice(0,earlierTools.length-40);toolOut=[];firstAudio=0;serverLookupMs=null;
 };
 return {
  async handle(event:any){
   if(closed||!event?.type)return;
   // Live has begun its own reply for this turn: no holding line is needed, and one already asked for is cancelled.
   // A lookup started before the timer: the holding line is said now.
   // Build 6.1 sequencing: a lookup starting no longer brings the holding line forward: it waits for the 2 s mark.
   if((holdingTimer||(holdingSent&&!holdingCancelled))&&LIVE_STARTED.test(String(event.type))){const id=String(event.response_id||'');if(id?(id!==holdingId&&!forcedIds.has(id)&&thisTurn(id)):!holdingSent)cancelHolding(false);}
   switch(event.type){
    case 'input_audio_buffer.speech_started':endLocalPlaying();cancelHolding(true);onState('listening');break;
    case 'input_audio_buffer.speech_stopped':speechStopped=Number(event.engage_stopped_at)>0?Number(event.engage_stopped_at):now();firstAudio=0;lastAudio=0;turnSpoke=false;turnAnswered=false;turnForced=false;instantSkipped='';instantAudio=false;localTurn=false;
     for(const id of turnLive)older.add(id);while(older.size>32)older.delete(older.values().next().value as string);turnLive=[];arm();onState('thinking');break;
    case 'response.created':{const id=String(event.response?.id||'');if(!id)break;
     if(isForced(event.response)){forcedIds.add(id);capped(forcedIds);if(event.response.metadata?.kind==='holding'){const from=String(event.response.metadata?.holding_event||'');
      // This turn's holding line, matched by its request; one from an earlier turn (the visitor spoke again before it
      // was created) is cancelled at once, and cleared too unless Live is already speaking this turn.
      if(holdingSent&&!holdingId&&(!from||from===holdingEvent)){holdingId=id;if(holdingWanted){holdingWanted=false;cancelHolding(false);}}
      else if(id!==holdingId){send({type:'response.cancel',response_id:id,event_id:(from||'engage_holding_stale')+'_cancel'});if(!turnSpoke&&!instantAudio&&!turnForced)send({type:'output_audio_buffer.clear',event_id:(from||'engage_holding_stale')+'_clear'});}}if(event.response.metadata?.kind==='instant'){if(instantAudio&&!instantResponse)instantResponse=id;if(pendingInstant&&!pendingInstant.id)pendingInstant.id=id;}}
     // An instant reply played from its clips this turn: a reply Live starts afterwards is cancelled and cleared, so only
     // the approved words are heard.
     else if(turnForced){dropped.add(id);capped(dropped);if(localTurn){send({type:'response.cancel',response_id:id});send({type:'output_audio_buffer.clear'});}}else{turnLive.push(id);if(turnLive.length>8)turnLive.shift();}
     break;}
    // A forced instant reply that could not be created is not timed. Our own cancel or clear with nothing to stop also
    // reports an error, which changes nothing.
    // An error about this turn's holding request (by its client event id) concerns only the holding line: a failed
    // request is treated as never sent, and nothing else (a pending instant reply included) is touched.
    case 'error':{const about=String(event.error?.event_id||'');if(about.startsWith('engage_holding_')){if(about===holdingEvent&&!holdingId){holdingSent=false;holdingWanted=false;}break;}}
     if(instantAudio&&!instantResponse&&!/cancel|clear/i.test(String(event.error?.code||'')+' '+String(event.error?.message||''))){instantAudio=false;if(pendingInstant&&!pendingInstant.id){cancelInstant(pendingInstant);pendingInstant=null;}}break;
    case 'input_audio_buffer.committed':transcript=new Promise<void>(resolve=>{transcribed=resolve;});break;
    case 'conversation.item.input_audio_transcription.failed':heard();break;
    case 'conversation.item.input_audio_transcription.completed':{
     const raw=String(event.transcript||'').trim();if(!raw){heard();break;}
     // The raw words are only read here, in memory, by the guard; a card number is never saved, shown or sent on.
     const text=redactCardNumbers(raw);
     question=text;visitorSaid.push(text);if(visitorSaid.length>40)visitorSaid.shift();visitorSaved=saveVisitor(text).catch(()=>null);
     const decision=screen?.(raw)||null;
     // Instant first: an approved reply that fits is said now, before Live's own reply or any lookup, unless Live has
     // already started speaking or finished its reply this turn, or an earlier lookup is still running.
     let hit=decision?null:instant?.(text)||null;
     if(hit?.answer){const skip=turnSpoke||turnAnswered?'already_speaking':toolsRunning>0?'lookup_running':'';if(skip){instantSkipped=skip;hit=null;}}
     else if(hit?.skipped)instantSkipped=String(hit.skipped);
     if(hit?.answer)playInstant(hit,text);
     // 6.1.1: no strict match, so the words are matched on meaning while Live starts its own reply (instantLater). A
     // confident match is the answer, said as an instant hit is, if it arrives while this is still the current turn and
     // Live has not started speaking or a lookup is not running; otherwise Live's reply stands and the skip is recorded.
     else if(!decision&&!hit&&!instantSkipped&&instantLater){
      const turnAt=speechStopped;
      void Promise.resolve().then(()=>instantLater(text)).then(later=>{
       if(closed||!later?.answer||speechStopped!==turnAt||question!==text||turnForced)return;
       const skip=turnSpoke||turnAnswered?'already_speaking':toolsRunning>0?'lookup_running':'';
       if(skip){instantSkipped=skip;return;}
       playInstant(later,text);
      }).catch(()=>{});
     }
     if(decision){
      turnForced=true;disarm();lookups=[];
      force(String(decision.reply||''),'guard');
      const saved=visitorSaved;
      void saved.then(async message=>{const reply=await (saveGuard?saveGuard({decision,text,message}):Promise.resolve(null)).catch(()=>null);
       if(!closed)onTurn({question:text,reply:{answer:decision.reply,grounded:false,sources:[],bd:null,...(reply||{})},interrupted:false});});
     }
     heard();
     break;}
    case 'response.output_audio_transcript.delta':case 'response.audio_transcript.delta':{
     if((!formCut&&!figures)||turnForced)break;
     const id=String(event.response_id||'');if(cut.has(id)||forcedIds.has(id))break;
     const text=(spoken.get(id)||'')+String(event.delta||'');spoken.set(id,text);if(spoken.size>8)spoken.delete(spoken.keys().next().value as string);
     const stop=formCut?.(text)||null,figure=stop?null:figureStop(text);
     if(stop||figure){cut.set(id,{kept:(stop||figure)!.kept,kind:stop?'form':'figure'});if(cut.size>8)cut.delete(cut.keys().next().value as string);send({type:'response.cancel'});send({type:'output_audio_buffer.clear'});if(stop)onFormCut?.();else figures!.onCut();}
     break;}
    case 'response.function_call_arguments.done':early(event.name,event.arguments);break;
    case 'output_audio_buffer.started':{
     // The instant sample is taken from the forced reply's own audio (matched by response id when the event has one).
     const id=String(event.response_id||'');
     // The holding line's own audio: timed as the holding sample; it is not Live's reply, so it neither counts as the
     // answer's first audio nor stops a forced instant reply.
     // A holding line played in the browser (holdingLocal) has no audio here: any audio is Live's.
     if(holdingSent&&!holdingLocal&&(id?id===holdingId:!holdingHeard&&!holdingCancelled&&!instantAudio)){if(!holdingHeard&&!holdingCancelled){holdingHeard=true;holdingPlaying=true;if(speechStopped)heardAt(now()-speechStopped);onState('speaking');}break;}
     // Live's own audio for this turn has started: a holding line not yet heard is cancelled (not cleared, so Live's
     // answer is not cut).
     if(holdingSent&&!holdingCancelled&&(!id||(!forcedIds.has(id)&&thisTurn(id)))&&!(instantAudio&&(!id||id===instantResponse)))cancelHolding(false);
     if(instantAudio&&(!id||id===instantResponse)){instantAudio=false;const at=now();if(speechStopped)keep(samples.instant,at-speechStopped);lastAudio=at;if(!firstAudio)firstAudio=at;}
     else if(!id||!forcedIds.has(id)){lastAudio=now();if(!firstAudio)firstAudio=lastAudio;if(!turnForced&&thisTurn(id))turnSpoke=true;}
     onState('speaking');break;}
    case 'output_audio_buffer.stopped':case 'output_audio_buffer.cleared':{const id=String(event.response_id||'');
     // Live's own (cancelled) audio has stopped, but the instant reply is still playing in the browser.
     if(localPlaying){onState('speaking');break;}
     // The holding line has finished but Live's answer has not started: the call is still thinking, not listening.
     if(holdingPlaying&&(id?id===holdingId:true)){holdingPlaying=false;if(event.type==='output_audio_buffer.stopped')rotateHolding(speechStopped,HOLD_GAP_MS);if(!turnSpoke&&!turnForced&&!closed&&event.type==='output_audio_buffer.stopped'){onState('thinking');break;}}
     onState('listening');break;}
    case 'response.done':{
     const doneAt=now();
     if(holdingId&&String(event.response?.id||'')===holdingId)holdingDone=true;
     // A forced reply (instant or guarded) was saved when it was forced: it is never run or saved again.
     if(isForced(event.response)){const id=String(event.response?.id||''),done=event.response?.status==='completed';
      if(instantAudio&&id===instantResponse&&!done)instantAudio=false;
      if(pendingInstant&&(event.response?.metadata?.kind==='instant'||(id&&id===pendingInstant.id))){if(!done)cancelInstant(pendingInstant);pendingInstant=null;}
      break;}
     // Live's own reply that a forced reply replaced: left out, even when it ends after the visitor's next words.
     if(dropped.has(String(event.response?.id||''))){dropped.delete(String(event.response.id));break;}
     if(!turnForced&&thisTurn(String(event.response?.id||'')))turnAnswered=true;
     const turn=speechStopped;
     if(event.response?.status!=='cancelled')for(const item of Array.isArray(event.response?.output)?event.response.output:[])if(item?.type==='function_call')early(item.name,item.arguments);
     if(transcript){const waiting=transcript;await Promise.race([waiting,new Promise(resolve=>setTimeout(resolve,TRANSCRIPT_WAIT_MS))]);if(transcript===waiting){transcript=null;transcribed=null;}}
     // Live's own reply for a turn whose reply was forced (guarded or instant): neither it nor any lookup it asked for
     // is run or saved; the forced wording was saved and shown instead. Only that turn: a later turn is handled normally.
     if(turnForced&&turn===speechStopped){lookups=[];firstAudio=0;break;}
     const output=Array.isArray(event.response?.output)?event.response.output:[];
     const responseId=String(event.response?.id||'');spoken.delete(responseId);
     // RC2.1 item 2: a reply stopped as it began to ask for a form field. Details it was saving are kept; nothing else
     // it asked for is run; the kept words and the correction are the reply.
     // H-REL-2: the finished reply is checked once more, so a figure at its very end is also stopped (the rest of its audio
     // is cleared) and is never saved.
     const said=output.filter((item:any)=>item?.type==='message').map(messageText).filter(Boolean).join(' ').trim();
     if(!cut.has(responseId)&&said&&event.response?.status!=='cancelled'){const figure=figureStop(said,true);
      if(figure){cut.set(responseId,{kept:figure.kept,kind:'figure'});send({type:'output_audio_buffer.clear'});figures!.onCut();}}
     if(cut.has(responseId)){const {kept,kind}=cut.get(responseId)!;cut.delete(responseId);await visitorSaved;
      for(const call of output.filter((item:any)=>item?.type==='function_call'&&item.name==='record_details')){let args:any={};try{args=JSON.parse(call.arguments||'{}');}catch{args={};}await tools('record_details',args).catch(()=>null);}
      await finish(kept,false,kind);break;}
     const calls=output.filter((item:any)=>item?.type==='function_call');
     const interrupted=event.response?.status==='cancelled';
     const onlySaving=!!said&&calls.length>0&&calls.every((call:any)=>call.name==='record_details');
     // v0.7 live (review F13): details Live was saving when the visitor talked over it are still kept; no other lookup
     // from a cancelled reply is run.
     if(calls.length&&interrupted){await visitorSaved;
      for(const call of calls.filter((item:any)=>item.name==='record_details')){let args:any={};try{args=JSON.parse(call.arguments||'{}');}catch{args={};}await tools('record_details',args).catch(()=>null);}}
     if(calls.length&&!interrupted){toolsRunning++;try{
      if(said&&speechStopped&&firstAudio&&!onlySaving&&!holdingHeard)heardAt(firstAudio-speechStopped);
      // RC2.1 speed: a knowledge search does not use the saved visitor message, so with prefetch on it does not wait for
      // that save; every other lookup (details, guidance, booking) still does. The reply is still saved after it.
      if(!prefetch||!calls.every((call:any)=>PREFETCHABLE.has(String(call.name||''))))await visitorSaved;
      // Instant first (2026.12.09): several knowledge searches in one reply run together (read-only); results are still
      // given to Live in the order it asked. Any other lookup runs on its own, in order.
      const parsed=calls.map((call:any)=>{let args:any={};try{args=JSON.parse(call.arguments||'{}');}catch{args={};}return {call,args};});
      const lookup=({call,args}:any)=>tools(String(call.name||''),args).catch(()=>({error:'The lookup failed. Say you will check with the team.'}));
      const together=parsed.length>1&&parsed.every(({call}:any)=>call.name==='search_knowledge')?parsed.map(lookup):null;
      for(const [index,{call,args}] of parsed.entries()){
       const result=await (together?together[index]:lookup({call,args}));
       if(call.name==='search_knowledge'||FIGURE_LOOKUPS.has(String(call.name)))lookups.push(JSON.stringify(result));else if(figures)toolOut.push(JSON.stringify(result));
       send({type:'conversation.item.create',item:{type:'function_call_output',call_id:call.call_id,output:JSON.stringify(result).slice(0,12000)}});
      }
      // Saving details only: what Live already said is the reply; no second response.
      if(onlySaving){if(speechStopped&&lastAudio)keep(samples.useful,lastAudio-speechStopped);await finish(said,false);break;}
      serverLookupMs=(serverLookupMs||0)+Math.max(0,now()-doneAt);
      send({type:'response.create'});
      }finally{toolsRunning--;}
      break;
     }
     if(said&&!interrupted&&speechStopped&&lastAudio)keep(samples.useful,lastAudio-speechStopped);
     // H-REL-2: a reply the visitor talked over is saved without an unsupported figure it had begun to say.
     if(said)await finish(interrupted&&figures?(figureStop(said,true)?.kept??said):said,interrupted);
     // Audit of ff3d0be: a lookup ran but the reply that should have used it was cut off before any words. Nothing is
     // saved, and its lookups are dropped (here and, through onDiscard, the sources the session noted), so the next
     // turn neither cites them nor counts as grounded by them.
     else if(lookups.length||toolOut.length){lookups=[];toolOut=[];serverLookupMs=null;onDiscard?.();}
     break;
    }
   }
  },
  close(){closed=true;disarm();endLocalPlaying();},
  // Build 6.1 sequencing: the browser reports this turn's instant reply clips have all been played to the end.
  localInstantDone(){endLocalPlaying('listening');},
  // Build six speed: the browser reported this call's last instant clip as interrupted before it finished.
  localInstantCut(){endLocalPlaying();cancelInstant(localPending);localPending=null;},
  // Build six speed: the browser could not play this turn's instant clips (a load or decode failure, not the visitor
  // talking). If the visitor has not spoken since, the same approved words are forced through Live, so the reply is
  // still heard word for word; otherwise the reply is marked as cut, as for an interruption.
  localInstantFailed(){endLocalPlaying();const pending=localPending;localPending=null;if(!pending||pending.cancelled)return;
   if(closed||!localTurn||localTurnAt!==speechStopped||!localSaid){cancelInstant(pending);return;}
   localTurn=false;instantAudio=true;instantResponse='';
   const sent=force(localSaid,'instant',true);pendingInstant={id:'',reply:pending.reply};
   if(!sent){instantAudio=false;cancelInstant(pendingInstant);pendingInstant=null;}},
  // Build six speed: the browser could not play this turn's holding clip. If nothing has been heard for the turn yet,
  // the holding line is said by Live instead, as it was before clips (the caller stops offering clips for the call).
  // Auditor S1: the browser reports that this turn's cued line started playing. Counted as heard now (the report
  // reaches the server about half a round trip after the start, so the figure errs late, never early).
  localHoldingStarted(){if(!holdingLocal||!holdingSent||holdingFromClip||!speechStopped||closed)return;
   holdingFromClip=true;holdingHeard=true;heardAt(now()-speechStopped);},
  localHoldingFailed(){if(!holdingLocal||!holdingSent)return;const wasCancelled=holdingCancelled;
   // Only a line counted as heard from its clip is taken back; a cue that never played was never counted.
   if(holdingFromClip&&heardKept!==null){const i=samples.holding.lastIndexOf(heardKept);if(i>=0)samples.holding.splice(i,1);heardKept=null;heardMs=null;}
   holdingLocal=false;holdingSent=false;holdingHeard=false;holdingCancelled=false;holdingFromClip=false;
   if(wasCancelled||closed||turnSpoke||turnForced||firstAudio||!speechStopped||!holdingLine||!(holdingMs>0))return;
   let line='';try{line=String(holdingLine()||'').trim();}catch{line='';}if(line)sayModelHolding(line);},
  // simple_samples and grounded_samples feed the latency budgets (latency-budgets.ts): instant replies are simple,
  // every other useful answer is grounded. instant/knowledge/model_samples are speech end to first audio by source.
  stats:()=>({useful_samples:[...samples.useful],holding_samples:[...samples.holding],holding_cued_samples:[...samples.cued],simple_samples:[...samples.instant],grounded_samples:[...samples.useful],
   instant_samples:[...samples.instant],knowledge_samples:[...samples.knowledge],model_samples:[...samples.model]}),
 };
}
