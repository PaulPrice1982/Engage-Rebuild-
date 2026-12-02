import {isDeviceClass} from './voice-tuning.ts';
// P2-03 semantic turn-taking. Pure rules shared by text, the request form and live voice:
// - a request to wait pauses prompting instead of being answered as a question;
// - a backchannel ("mm-hm") while the assistant is speaking is not a turn and never approves anything;
// - a self-correction inside one utterance ("Thursday... actually Friday") keeps only the repair;
// - spelled letters ("jay oh are dee ay en") are joined into one value, and an unfinished spelling waits for the
//   rest instead of being taken as a complete answer;
// - listening settings (endpointing) follow the device profile and become more patient while a visitor spells.
const normal=(text:string)=>String(text||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9@.\s-]/g,' ').replace(/\s+/g,' ').trim();

const PAUSE=/^(?:(?:ok(?:ay)?|right|um+|er+m?|uh+|so|sorry)[ ,.]+)*(?:please )?(?:(?:hold|hang) on(?: (?:a|one) (?:sec(?:ond)?|moment|minute|mo))?|wait(?: (?:a|one) (?:sec(?:ond)?|moment|minute))?|(?:give me|just|one) (?:a |one )?(?:sec(?:ond)?|moment|minute|mo)|bear with me|let me (?:think|check|have a (?:look|think))(?: (?:about )?(?:it|that))?)(?: please)?(?:[ ,.]+|$)/;

// The text left after a leading request to wait, or null when the utterance does not start with one.
export function pauseRemainder(text:string){
 const value=normal(text).replace(/[.]/g,' ').replace(/\s+/g,' ').trim(),match=PAUSE.exec(value);
 return match?value.slice(match[0].length).trim():null;
}
// The visitor asked the assistant to wait and said nothing else that needs an answer.
export function waitRequest(text:string){
 const rest=pauseRemainder(text);
 return rest!==null&&(!rest||/^(?:i (?:just )?need (?:a moment|to (?:think|check|ask|find|look))|im (?:just )?(?:checking|looking|thinking)|while i (?:check|look|find|ask))\b/.test(rest));
}

const BACKCHANNEL=/^(?:m+[- ]?h+m+|m+h+m+|mhm|uh[- ]?huh|yeah|yep|yes|ok(?:ay)?|right|sure|i see|got it|ah+|oh+|alright|cool|great|lovely)(?: (?:yeah|yep|okay|ok|right|sure))?$/;
// A listener response with no content of its own.
export const isBackchannel=(text:string)=>BACKCHANNEL.test(normal(text).replace(/[.]/g,'').trim());
// Never treat these as agreement to anything, whatever the context.
export const isNonCommittal=(text:string)=>/^(?:m+[- ]?h+m+|m+h+m+|mhm|uh[- ]?huh|hmm+|um+|er+m?|ah+|oh+)$/.test(normal(text).replace(/[.]/g,'').trim());

const DAY=/\b(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\b|\b(?:today|tomorrow|morning|afternoon|evening|next week|\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}:\d{2}|noon|midday)\b/i;
const EMAILISH=/@|\bat\b.+\bdot\b/i, DIGITS=/\d[\d\s]{5,}/;
const REPAIR=/(?:^|[\s,.;:!?]+)(?:(?:no|sorry|oh)[,.]?\s+)*(?:actually|i mean|i meant|sorry|no wait|wait no|or rather|rather|make that|scratch that|correction)[,.:]?\s+/i;
const kindOf=(text:string)=>DAY.test(text)?'time':EMAILISH.test(text)?'email':DIGITS.test(text)?'phone':'';
// Keep the repair when a value is replaced inside one utterance by a value of the same kind. Anything else is
// left untouched: "actually, Thursday suits me" has nothing before the marker to replace.
export function resolveSelfRepair(text:string){
 let current=String(text||'').trim();
 for(let i=0;i<4;i++){
  const match=REPAIR.exec(current);if(!match||!match.index)return current;
  const before=current.slice(0,match.index).replace(/[\s.,;:!?…-]+$/,''),after=current.slice(match.index+match[0].length).trim();
  const kind=kindOf(before);
  if(!before||!after||!kind||kindOf(after)!==kind)return current;
  current=after;
 }
 return current;
}

const LETTERS:Record<string,string>={a:'a',ay:'a',eh:'a',b:'b',bee:'b',be:'b',c:'c',see:'c',sea:'c',cee:'c',d:'d',dee:'d',e:'e',ee:'e',f:'f',ef:'f',eff:'f',g:'g',gee:'g',h:'h',aitch:'h',haitch:'h',i:'i',eye:'i',j:'j',jay:'j',k:'k',kay:'k',l:'l',el:'l',ell:'l',m:'m',em:'m',n:'n',en:'n',o:'o',oh:'o',p:'p',pee:'p',q:'q',cue:'q',queue:'q',r:'r',are:'r',ar:'r',s:'s',es:'s',ess:'s',t:'t',tee:'t',tea:'t',u:'u',you:'u',yew:'u',v:'v',vee:'v',w:'w','double-u':'w',x:'x',ex:'x',y:'y',why:'y',z:'z',zed:'z',zee:'z'};
const NATO:Record<string,string>={alpha:'a',alfa:'a',bravo:'b',charlie:'c',delta:'d',echo:'e',foxtrot:'f',golf:'g',hotel:'h',india:'i',juliet:'j',juliett:'j',kilo:'k',lima:'l',mike:'m',november:'n',oscar:'o',papa:'p',quebec:'q',romeo:'r',sierra:'s',tango:'t',uniform:'u',victor:'v',whiskey:'w',whisky:'w',xray:'x','x-ray':'x',yankee:'y',zulu:'z'};
const DIGIT:Record<string,string>={zero:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9'};
const letterOf=(token:string)=>LETTERS[token]??NATO[token]??DIGIT[token]??(/^\d$/.test(token)?token:undefined);

// Join runs of three or more spelled letters into one word. "j for juliet" style tokens are accepted; shorter runs
// and ordinary words are left as they are, so "you are" in a sentence is not turned into "ur".
export function joinSpelledLetters(text:string){
 const tokens=String(text||'').toLowerCase().replace(/double[ -]u/g,'double-u').split(/\s+/).filter(Boolean);
 const out:string[]=[];let run:string[]=[],words:string[]=[],strong=false;
 // A run is joined when it is long enough to be deliberate spelling, or when the visitor used "j for juliet" or
 // "double l". Otherwise the original words are kept exactly.
 const flush=()=>{if(run.length>=3||(strong&&run.length>=2))out.push(run.join(''));else out.push(...words);run=[];words=[];strong=false;};
 for(let i=0;i<tokens.length;i++){
  const raw=tokens[i].replace(/[,.;]+$/,''),next=tokens[i+1];
  if(raw==='double'||raw==='triple'){const letter=next&&letterOf(next.replace(/[,.;]+$/,''));if(letter){run.push(letter.repeat(raw==='double'?2:3));words.push(tokens[i],next);strong=true;i++;continue;}}
  if(/^[a-z]$/.test(raw)&&next==='for'&&tokens[i+2]&&NATO[tokens[i+2].replace(/[,.;]+$/,'')]){run.push(raw);words.push(tokens[i],next,tokens[i+2]);strong=true;i+=2;continue;}
  const letter=letterOf(raw);
  if(letter!==undefined){run.push(letter);words.push(tokens[i]);continue;}
  flush();out.push(tokens[i]);
 }
 flush();
 return out.join(' ').replace(/\s+/g,' ').trim();
}

// Spelling that has not reached a complete value yet, for an email or phone field. The live voice layer waits
// briefly for the rest instead of submitting a fragment.
export function incompleteSpelling(text:string,field:string){
 const joined=joinSpelledLetters(text),value=normal(text);
 if(!value||waitRequest(text)||isBackchannel(text))return false;
 // Only utterances that are mostly spelling wait; an ordinary sentence in an email field is answered at once.
 const tokens=value.split(' '),spelled=tokens.filter(t=>letterOf(t)!==undefined||NATO[t]||['at','dot','underscore','dash','hyphen','for','double','triple','plus'].includes(t));
 if(spelled.length/tokens.length<0.6)return false;
 if(field==='email')return !/@|\bat\b.*\b(?:dot|\.)\s*\w+/.test(joined)&&/(?:^|\s)[a-z0-9]{1,}$/.test(joined)&&!/\b(?:skip|no email|dont have|do not have|none)\b/.test(value);
 if(field==='phone'){const digits=(joined.match(/\d/g)||[]).length;return digits>0&&digits<10&&!/\b(?:skip|no phone|none)\b/.test(value);}
 return false;
}

// Endpointing per device profile. "verified" stays false until each profile has been checked on real devices.
export const DEVICE_PROFILES=['desktop','mobile','headset','speakerphone'] as const;
// tuning (recommendation 5): speaker_silence_ms, spelling_silence_ms and an eagerness override from voiceTuning.
export function turnDetection(profile:string,{spelling=false,tuning={}}:{spelling?:boolean,tuning?:any}={}){
 const base={create_response:false,interrupt_response:true};
 // A loudspeaker (a speakerphone, or an iPad on its own speaker) uses plain silence-based endpointing with a higher
 // threshold: semantic_vad at eagerness auto kept waiting on iPad after the visitor had stopped, because room noise
 // and echo never read as a finished sentence.
 if(profile==='speakerphone')return {...base,type:'server_vad',threshold:0.7,prefix_padding_ms:300,silence_duration_ms:spelling?(tuning.spelling_silence_ms??SPELLING_SILENCE_MS):(tuning.speaker_silence_ms??SPEAKER_SILENCE_MS)};
 // While an email or phone number is spelled, every device waits for a fixed, longer silence. semantic_vad at eagerness
 // low could wait up to several seconds after the last letter, so the visitor was left waiting.
 if(spelling)return {...base,type:'server_vad',threshold:0.5,prefix_padding_ms:300,silence_duration_ms:tuning.spelling_silence_ms??SPELLING_SILENCE_MS};
 return {...base,type:'semantic_vad',eagerness:tuning.eagerness||(profile==='mobile'?'medium':'auto')};
}
export const SPEAKER_SILENCE_MS=900;
export const SPELLING_SILENCE_MS=1400;
// Realtime input noise reduction for the profile: near_field suits a microphone close to the mouth (a headset);
// everything else (a computer, a phone or tablet on its loudspeaker, a speakerphone) is far field.
export const noiseReductionFor=(profile:string)=>({type:profile==='headset'?'near_field':'far_field'});
// Next 3: the class the browser detected wins when it is one of the known classes; older widgets send only form and
// output. Device labels and ids are never read here.
const HEADSETS=['wired_headset','bluetooth_headset'];
export function deviceProfile(input:any){
 if(HEADSETS.includes(input?.class))return 'headset';
 if(input?.class==='speakerphone')return 'speakerphone';
 const form=input?.form==='mobile'?'mobile':'desktop',output=String(input?.output||'');
 if(output==='headset')return 'headset';
 if(output==='speaker'&&form==='mobile')return 'speakerphone';
 return form;
}

// The device class used for per-class tuning. Unknown stays 'default'. An older widget that reports a phone on its own
// loudspeaker is the built-in mobile class; a headset it cannot tell apart, or a computer, stays 'default'.
export function deviceClass(input:any){
 if(isDeviceClass(input?.class))return input.class as string;
 if(input?.form==='mobile'&&input?.output==='speaker')return 'mobile';
 return 'default';
}

// Utterances that continue a spelled email or phone number: mostly letters, or the rest of an address or number.
const SPELLING_WORDS=['at','dot','underscore','dash','hyphen','for','double','triple','plus'];
export function continuesSpelling(text:string,field:string){
 const value=normal(text);if(!value||isBackchannel(text)||waitRequest(text))return false;
 const tokens=value.split(' '),spelled=tokens.filter(t=>letterOf(t)!==undefined||NATO[t]||SPELLING_WORDS.includes(t));
 if(spelled.length/tokens.length>=0.6)return true;
 if(field==='email')return /@|\bat\b|\bdot\b/.test(value);
 if(field==='phone')return /\d|\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/.test(value);
 return false;
}

// Live voice turn gate. Sits between the provider transcripts and the conversation controller:
// - a backchannel heard while the assistant is speaking is dropped (it is not a turn and changes nothing);
// - an unfinished spelling for an email or phone field waits up to waitMs for the rest, then goes as one answer;
// - everything else goes straight through, which also interrupts any work for the previous input.
export const SPELLING_WAIT_MS=2500;
// A spelling wait that ran out, followed this soon by more of the same detail, split one answer in two.
export const SPLIT_WINDOW_MS=5000;
// onWait (Next 3, counts only): 'start' when a spelling wait begins, 'joined' when more speech completed it, 'timeout'
// when the wait ran out, and 'split' when the rest of the detail arrived after a timeout.
// Whether the assistant is waiting for the visitor's answer: its last utterance ended with a question, or a request
// form is waiting for the visitor to confirm (consent, a read-back, the final confirmation or a time offer).
const AWAITING_CONFIRMATION=['consent','review','confirm','time'];
export function expectsReply({text='',form=null}:{text?:string,form?:any}={}){
 if(form?.active&&AWAITING_CONFIRMATION.includes(form.phase))return true;
 return /\?["'’”)\]]*$/.test(String(text||'').trim());
}
// expectsReply (v0.13 fix): while the assistant waits for an answer, "yes", "okay" or "sure" is the answer, not a
// backchannel, even if the end of the question is still playing. Only non-committal sounds ("mm-hm") are dropped then.
export function createTurnGate({deliver,field=()=>'',assistantSpeaking=()=>false,expectsReply=()=>false,waitMs=SPELLING_WAIT_MS,onDropped=(_kind:string)=>{},onWait=(_event:string)=>{},now=()=>Date.now(),schedule=(fn:()=>void,ms:number)=>{const t=setTimeout(fn,ms);(t as any).unref?.();return t;},cancel=(t:any)=>clearTimeout(t)}:any){
 let pending='',timer:any=null,closed=false,timedOutAt:number|null=null,timedOutField='';
 const release=()=>{if(timer!==null){cancel(timer);timer=null;}const text=pending;pending='';if(text&&!closed)deliver(text);};
 const expire=()=>{timer=null;timedOutAt=now();timedOutField=field();onWait('timeout');release();};
 return {
  transcript(text:string){
   if(closed)return 'closed';
   const value=String(text||'').trim();if(!value)return 'empty';
   if(!pending&&assistantSpeaking()&&isBackchannel(value)&&(!expectsReply()||isNonCommittal(value))){onDropped('backchannel');return 'dropped';}
   const combined=pending?pending+' '+value:value;
   const active=field();
   if(timedOutAt!==null){if(active&&active===timedOutField&&now()-timedOutAt<=SPLIT_WINDOW_MS&&continuesSpelling(value,active))onWait('split');timedOutAt=null;}
   if(active&&incompleteSpelling(combined,active)&&!waitRequest(value)){
    if(!pending)onWait('start');
    pending=combined;if(timer!==null)cancel(timer);timer=schedule(expire,waitMs);return 'waiting';
   }
   if(pending)onWait('joined');
   pending=combined;release();return 'delivered';
  },
  flush(){release();},
  close(){closed=true;if(timer!==null)cancel(timer);timer=null;pending='';},
  get pending(){return pending;},
 };
}

// Barge-in that tells a genuine interruption from a backchannel. Speech start ducks the assistant; speech that is
// still going after confirmMs, or a transcript that is not a backchannel, confirms the interruption and stops it.
// Detection delay (speech start to decision) is recorded separately from the stop itself.
export const BARGE_IN_CONFIRM_MS=350;
export function createBargeIn({onDuck=()=>{},onRestore=()=>{},onStop=(_detectionMs:number)=>{},confirmMs=BARGE_IN_CONFIRM_MS,now=()=>Date.now(),schedule=(fn:()=>void,ms:number)=>{const t=setTimeout(fn,ms);(t as any).unref?.();return t;},cancel=(t:any)=>clearTimeout(t)}:any){
 let started:number|null=null,timer:any=null,stopped=false,ended=false;
 const stop=()=>{if(started===null||stopped)return;stopped=true;if(timer!==null){cancel(timer);timer=null;}onStop(now()-started);};
 return {
  speechStarted(){if(started!==null&&!stopped)return;started=now();stopped=false;ended=false;onDuck();timer=schedule(()=>{timer=null;if(!ended)stop();},confirmMs);},
  speechStopped(){ended=true;},
  transcript(text:string){if(started===null||stopped)return;if(isBackchannel(text)){if(timer!==null){cancel(timer);timer=null;}started=null;onRestore();return;}stop();},
  get active(){return started!==null&&!stopped;},
 };
}

// Next 3: per-session turn-taking counts for device tuning. Numbers only; no transcript text is kept.
// A premature reply is a genuine interruption that started while the assistant's reply was already under way and
// within PREMATURE_GAP_MS of the end of the visitor's previous speech: the visitor had not finished.
export const PREMATURE_GAP_MS=4000;
export function createTurnTakingStats({now=()=>Date.now()}:any={}){
 let lastSpeechEnd:number|null=null,candidate=false;
 const counts={premature_replies:0,spelling_waits:0,spelling_joined:0,spelling_timeouts:0,spelling_splits:0};
 return {
  speechStarted(assistantSpeaking:boolean,at=now()){candidate=assistantSpeaking&&lastSpeechEnd!==null&&at-lastSpeechEnd<=PREMATURE_GAP_MS;},
  speechStopped(at=now()){lastSpeechEnd=at;},
  interrupted(){if(candidate)counts.premature_replies++;candidate=false;},
  wait(event:string){const key=({start:'spelling_waits',joined:'spelling_joined',timeout:'spelling_timeouts',split:'spelling_splits'} as Record<string,keyof typeof counts>)[event];if(key)counts[key]++;},
  summary(){return {...counts};},
 };
}
