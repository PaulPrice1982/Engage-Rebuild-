// Build six: the assistant's pace (Assistant settings, assistant_behaviour.pace).
//
// helpful_first (the default for workspaces created from build six on, which carry assistant_pace 'helpful_first'
// from customer-onboarding.ts, and for any workspace whose customer chooses it): the assistant helps first and earns the
// right to qualify. Enforced here, in code, on every channel:
//  1. no qualifying question (question bank or flow follow-up) until the visitor shows buying intent (asks about booking,
//     appointments, availability, prices or costs, or says they want to visit, try or buy) or has asked 3 questions;
//  2. at most one qualifying question every PACE_GAP visitor turns;
//  3. the booking or callback offer (handoff_interest) is made at most once per conversation unless the visitor asks;
//  4. after a decline, no further offers (bd_handoff 'declined', unchanged);
//  5. a visitor asking to book is always served at once (booking options or the form), whatever the pace.
// book_actively, and any workspace with no pace saved (every workspace that existed before build six), keeps the
// behaviour from before build six exactly: every function here then allows everything, and no
// instruction wording changes.
// Pace applies to the goals qualify_and_book and qualify_only; answer_only is unchanged.
import {questionLike} from './instant-match.ts';
import {schedulingIntent} from './request-type.mjs';

export const PACES=['helpful_first','book_actively'] as const;
export type Pace=typeof PACES[number];
export const PACE_GAP=3;
export const PACE_QUESTIONS=3;
export const paceOf=(behaviour:any):Pace=>behaviour?.pace==='helpful_first'?'helpful_first':'book_actively';
// The pace saved for a workspace: its Assistant settings, else the default stamped on it when it was created.
export const workspacePace=(workspace:any)=>workspace?.assistant_behaviour?.pace||workspace?.assistant_pace||undefined;
// Behaviour with the workspace's pace filled in when the behaviour itself carries none.
export const withPace=(behaviour:any,workspace:any)=>behaviour?.pace||!workspacePace(workspace)?(behaviour||{}):{...(behaviour||{}),pace:workspacePace(workspace)};
// True when helpful-first rules apply to this business (not for answer_only, which never qualifies anyway).
export const helpfulFirst=(behaviour:any)=>paceOf(behaviour)==='helpful_first'&&behaviour?.goal!=='answer_only';

// The instant path (under 1 s): whether an instant reply's follow-up question must be checked against the pace, which
// waits for the conversation's history. Only under Helpful first, or when a next-step message is due; a workspace with no
// pace saved (Book actively) never waits for it (build six audit, finding 4).
export const instantPaceCheck=({follow,stepDue,behaviour}:{follow:any,stepDue:boolean,behaviour:any})=>!!follow&&(stepDue||helpfulFirst(behaviour));

// Buying intent in the visitor's own words.
const INTENT=/\b(?:book(?:ing|ed)?|appointments?|consultations?|availab(?:le|ility)|free (?:slot|time|date)s?|slots?|prices?|pric(?:ing|ed)|costs?|how much|fees?|quotes?|deposits?|budget|afford|(?:want|like|love|hoping|plan(?:ning)?|going) to (?:visit|come in|come and|pop in|try|buy|order|purchase|get one|book)|(?:can|could) i (?:visit|come in|come and|pop in|try|buy|order|purchase)|try (?:it|them|one|some|dresses|on)|try-?on|come in|visit (?:you|the (?:shop|store|boutique|showroom))|in stock|are you free|any (?:free )?(?:time|space|spaces|gaps))\b/i;
export const buyingIntent=(text:any)=>INTENT.test(String(text||'').replace(/[’]/g,"'"))||!!schedulingIntent(String(text||''));

// conversation: the stored record (pace_question_turn, pace_offers, bd_handoff); turn: this visitor turn's number;
// visitorTexts: the visitor's earlier messages in this conversation (oldest first, this one excluded); text: this one.
export function paceGate({behaviour,conversation,turn,visitorTexts=[],text,asksToBook=false}:{behaviour:any,conversation:any,turn:number,visitorTexts?:string[],text:string,asksToBook?:boolean}){
 if(!helpfulFirst(behaviour))return {helpful:false,questionAllowed:true,offerAllowed:true,reason:''};
 const said=[...visitorTexts,text];
 const intent=conversation?.pace_intent===true||said.some(buyingIntent);
 const questions=said.filter(t=>questionLike(t,{greeting:true})).length;
 const lastAsked=Number(conversation?.pace_question_turn);
 const gapOk=!Number.isFinite(lastAsked)||lastAsked<=0||turn-lastAsked>=PACE_GAP;
 const earned=intent||questions>=PACE_QUESTIONS;
 const questionAllowed=asksToBook||(earned&&gapOk);
 const offered=Number(conversation?.pace_offers)>0||conversation?.bd_handoff==='offered';
 const offerAllowed=asksToBook||(questionAllowed&&!offered&&conversation?.bd_handoff!=='declined');
 const reason=asksToBook?'The visitor asked to book.':!earned?'Helpful first: no buying intent yet and fewer than '+PACE_QUESTIONS+' questions asked.':!gapOk?'Helpful first: a qualifying question was asked less than '+PACE_GAP+' visitor turns ago.':offered&&!offerAllowed?'Helpful first: the booking offer has already been made once.':'';
 return {helpful:true,questionAllowed,offerAllowed,intent,questions,reason};
}

// The conversation fields that record a qualifying question or offer delivered this turn (helpful first only).
export function pacePatch({behaviour,conversation,turn,asked,offer,intent}:{behaviour:any,conversation:any,turn:number,asked:boolean,offer:boolean,intent?:boolean}){
 if(!helpfulFirst(behaviour))return {};
 return {...(asked?{pace_question_turn:turn}:{}),...(offer?{pace_offers:(Number(conversation?.pace_offers)||0)+1}:{}),...(intent&&conversation?.pace_intent!==true?{pace_intent:true}:{})};
}

// A trailing qualifying question or booking offer in a reply, removed when the pace does not allow one this turn. The
// reply is kept as it is when nothing would be left.
const OFFER=/\b(?:book|booking|appointment|consultation|arrange|call(?:\s?back)?|ring you|contact you|in touch|pop in|come in|visit)\b/i;
export function withoutPacedQuestion(text:string,{isQualifying}:{isQualifying:(sentence:string)=>boolean}){
 const parts=String(text||'').trim().split(/(?<=[.?!])\s+/);
 const last=parts.at(-1)||'';
 if(parts.length<2||!/\?\s*["'”’)]?\s*$/.test(last))return {text:String(text||''),removed:false};
 if(!isQualifying(last)&&!OFFER.test(last))return {text:String(text||''),removed:false};
 return {text:parts.slice(0,-1).join(' ').trim(),removed:true};
}
