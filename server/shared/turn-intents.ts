// P2-06 turn understanding for a flexible conversation. One message can carry several intents, a question beside
// statements, booking preferences given early, and a signal that the visitor only wants an answer. These rules are
// deterministic and shared by text, the request form and the Conversation Web; none of them takes an action.
import {resolveSelfRepair} from './turn-taking.ts';

const SENTENCE=/[^.!?\n]+[.!?]*/g;
const QUESTION_START=/^(?:what|whats|what's|how|why|where|when|which|who|whose|do|does|did|is|are|can|could|would|will|should|tell me|explain)\b/i;
// The question and statement parts of one message, in order.
export function splitTurn(text:string){
 // A comma before a question word starts a new clause: "Next week would be good, what does it involve?"
 const parts=(String(text||'').replace(/\s*[—–]\s*/g,'. ').replace(/,\s+(?=(?:what|whats|how|why|where|when|which|who|do|does|can|could|is|are|will|would you)\b)/gi,'. ').match(SENTENCE)||[]).map(part=>part.trim()).filter(Boolean);
 const questions:string[]=[],statements:string[]=[];
 for(const part of parts)(part.endsWith('?')||QUESTION_START.test(part.replace(/^(?:and|also|but|so|oh|ok(?:ay)?)[, ]+/i,''))?questions:statements).push(part);
 return {questions,statements};
}

const DAY='(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?';
const TIME=new RegExp('\\b(?:(?:next|this) (?:week|month)|(?:next|this|on) '+DAY+'(?: (?:morning|afternoon|evening))?|'+DAY+'(?: (?:morning|afternoon|evening))?|tomorrow(?: (?:morning|afternoon|evening))?|today|(?:any )?(?:mornings?|afternoons?|evenings?)|after \\d{1,2}(?::\\d{2})?\\s?(?:am|pm)?|before \\d{1,2}(?::\\d{2})?\\s?(?:am|pm)?|at \\d{1,2}(?::\\d{2})?\\s?(?:am|pm))\\b','gi');
const FORMATS:[string,RegExp][]= [
 ['video',/\b(?:video(?: call| chat| meeting)?|zoom|teams|google meet|online|virtual(?:ly)?|on a call with video)\b/i],
 ['phone',/\b(?:phone(?: call)?|telephone|call me|ring me|over the phone)\b/i],
 ['in person',/\b(?:in person|face to face|face-to-face|at your (?:office|showroom|premises)|visit (?:you|your)|come (?:in|to you))\b/i],
];
// A preference the visitor states, not one they ask about: "is video possible?" is a question, "video suits me" is not.
export function bookingPreferences(text:string){
 const {statements,questions}=splitTurn(String(text||''));
 // "Could we do Friday?" or "Can I book a video call?" requests a preference; "Is video possible?" only asks.
 const requests=questions.filter(part=>/^(?:(?:and|also|so|ok(?:ay)?)[, ]+)?(?:could|can|shall|may) (?:we|i|you)\b/i.test(part)&&!/^(?:(?:and|also|so|ok(?:ay)?)[, ]+)?(?:could|can) you (?:tell|explain|say)\b/i.test(part));
 // A correction replaces a value inside its own sentence only, never the rest of the message.
 const said=[...statements,...requests].map(part=>resolveSelfRepair(part)).join(' ');
 const facts:{concept:string,value:string}[]=[];
 const times=[...said.matchAll(TIME)].map(match=>match[0].toLowerCase());
 if(times.length)facts.push({concept:'booking.preferred_time',value:[...new Set(times)].join(', ')});
 const negated=(re:RegExp)=>new RegExp('\\b(?:not|no|rather not|dont|don\'t|do not)\\b[^.,;]{0,20}'+re.source,'i').test(said);
 const format=FORMATS.find(([,re])=>re.test(said)&&!negated(re));
 if(format)facts.push({concept:'booking.meeting_format',value:format[0]});
 return facts;
}

// The visitor wants information, not to be qualified or booked.
export const ANSWER_ONLY=/\b(?:just (?:a quick question|wondering|asking|curious|browsing|looking(?: around)?|want(?:ed)? to know|need(?:ed)? to know)|only (?:want|need)(?:ed)? to know|not (?:looking|ready|wanting) to (?:book|buy|commit)|no need to (?:call|contact|ring)|(?:i'?m|i am) (?:just )?(?:researching|browsing)|don'?t (?:call|contact) me)\b/i;
export const answerOnly=(text:string)=>ANSWER_ONLY.test(String(text||''));
