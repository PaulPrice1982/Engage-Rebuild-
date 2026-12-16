// Build six: the assistant's pace (Assistant settings, assistant_behaviour.pace).
//
// helpful_first (the default for workspaces created from build six on, which carry assistant_pace 'helpful_first'
// from customer-onboarding.ts, and for any workspace whose customer chooses it): the assistant helps first and earns the
// right to push. It does what the visitor asked first and asks at most one short question of its own, only when it helps
// (6.1.1, followUpAllowed below). Enforced
// here, in code, on every channel:
//  1. the business's own qualifying push (the question bank's next question as an instruction, a repeated unanswered
//     question) waits until the visitor shows buying intent (asks about booking, appointments, availability, prices or
//     costs, or says they want to visit, try or buy) or has asked 3 questions; the assistant's own conversational
//     follow-up question is never held by this rule;
//  2. at most one such paced question every PACE_GAP visitor turns;
//  3. the booking or callback offer (handoff_interest) is made at most once per conversation unless the visitor asks;
//  4. after a decline, no further offers (bd_handoff 'declined', unchanged);
//  5. a visitor asking to book is always served at once (booking options or the form), whatever the pace.
// book_actively, and any workspace with no pace saved (every workspace that existed before build six), keeps the
// behaviour from before build six exactly: every function here then allows everything, and no
// instruction wording changes.
// Pace applies to the goals qualify_and_book and qualify_only; answer_only is unchanged.
// Build 6.1: rules 1 and 2 hold the business's own qualifying push (the question bank's next question as an
// instruction, a repeated outstanding question) and rule 3 the booking offer.
// 6.1.1 (product owner, 16/12/2026): the assistant does what the visitor asked first and asks at most one question of its
// own in a reply, only when it helps the next step (live-brain.ts HELPFUL_FIRST_RULE). followUpAllowed below decides
// when it asks none: after a specific request, never twice in a row, once a question is ignored or declined, and after
// MAX_FOLLOW_UPS questions until the visitor shows interest. On such a turn a trailing question is removed from a typed
// reply (live-chat.ts). 2026.12.16v0.79: after interest only "twice in a row" and a specific request still hold, and the
// flow's own next question is not dropped (live-turn-plan.ts), except on a specific request (v0.140,
// keepsBookingQuestion).
import {questionLike} from './instant-match.ts';
import {schedulingIntent} from './request-type.mjs';
import {nonAnswer} from './conversation-state.ts';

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

// Build 6.1: under Helpful first an instant reply's flow follow-up is a conversational question and is kept, unless it
// is a booking or callback offer the pace does not allow, or a repeat of an unanswered question before the visitor has
// shown interest. Book actively (gate.helpful false) is unchanged: nothing is held here.
export const followUpHeld=(follow:any,gate:any)=>!!follow&&!!gate?.helpful&&(follow.key==='handoff_interest'||OFFER.test(String(follow.wording||''))?!gate.offerAllowed:(follow.repeat===true&&!gate.questionAllowed));

// 6.1.1 (2026.12.16, product owner): when the assistant may ask a question of its own this turn under Helpful first. It
// does what the visitor asked first, and asks nothing this turn when:
//  - the visitor asked for something specific (links, pages, photos, products, prices: specificRequest);
//  - its last reply already ended on a question (never two in a row);
//  - the visitor has ignored or declined one of its questions in this conversation (answered it with a specific
//    request, a non-answer or a refusal such as "no thanks" or "just the links please");
//  - MAX_FOLLOW_UPS questions have been asked and the visitor has not yet shown interest (interest: paceGate's intent).
//    After interest the booking steps may ask what they need, but every other rule above still applies.
// history: this conversation's earlier messages, oldest first, this visitor message excluded. Only the assistant's replies
// count: anything said before the visitor's first message (the opening greeting) is ignored. Pure: no read, no model call.
// 2026.12.16v0.74 (release audit): cost words and "have you got" / "do you have|sell|stock" are specific requests too.
const SPECIFIC=/\b(?:send|show|share|give|email)\s+(?:me|us)\b|\blinks?\b|\b(?:photos?|pictures?|pics|images?)\b|\bwhere can i (?:see|find|buy|view)\b|\bcan i see\b|\bhow much\b|\bprices?\b|\bcosts?\b|\bexpensive\b|\bfees?\b|\bquotes?\b|\bhave you got\b|\bdo you (?:have|sell|stock)\b|\bjust (?:the|send|show|give|tell)\b/i;
const DECLINE=/\b(?:no,? thanks|no,? thank you|not now|rather not|prefer not|stop asking|too many questions|just answer|just tell me)\b/i;
export const specificRequest=(text:any)=>SPECIFIC.test(String(text||'').replace(/[’]/g,"'"));
// 2026.12.16v0.140 (product owner): whether this turn may still ask the flow's next required question when the stop rules
// hold the assistant's own question. After interest, yes, except on a specific request (a price, links, "have you got"):
// that reply answers and asks nothing, and the booking steps resume next turn. An explicit ask to book or be called
// (asksToBook: live-turn-plan.ts bookingAsked) may always be followed by the next required booking question.
export const keepsBookingQuestion=({intent,text,asksToBook=false}:{intent:any,text:any,asksToBook?:boolean})=>asksToBook||(intent===true&&!specificRequest(text));
// 2026.12.16v0.74 (release audit): a short whole-message "not yet", "maybe later" or "later" declines.
// 2026.12.16v0.79 (release audit, MAJOR): a short "no", "nah" or "nope" declines only when the assistant's last question
// was an offer or invitation (book, appointment, call, see, would you like, shall I). To a factual question ("Is this
// your first fitting?") it is an answer, and never stops the questions a booking needs.
const SHORT_LATER=/^\s*(?:not yet|maybe later|later)\s*[.!]*\s*$/i;
const SHORT_NO=/^\s*(?:nah|nope|no)\s*[.!]*\s*$/i;
const INVITES=/\b(?:book(?:ing)?|appointments?|call|see|would you like|shall i)\b/i;
// The last question in a reply (the sentence that ends on "?"), or '' when it asks none.
const lastQuestion=(t:any)=>[...String(t||'').trim().split(/(?<=[.?!])\s+/)].reverse().find(p=>/\?["'”’)\]]*$/.test(p))||'';
const offerQuestion=(asked:any)=>{const q=lastQuestion(asked);return !!q&&(OFFER.test(q)||INVITES.test(q));};
// asked: the assistant's reply this message answers ('' when unknown).
const declines=(text:any,asked:any='')=>DECLINE.test(String(text||'').replace(/[’]/g,"'"))||SHORT_LATER.test(String(text||''))||(SHORT_NO.test(String(text||''))&&offerQuestion(asked))||!!nonAnswer(String(text||''));
// The visitor's reply to a question the assistant asked ignores or declines it: a specific request, a refusal, or a
// question of their own ("do you do alterations") in place of an answer.
const sidesteps=(text:any,asked:any='')=>specificRequest(text)||declines(text,asked)||questionLike(text,{greeting:true});
// An open invitation ("How can I help?", "Anything else?") is answered by a question, not ignored by one.
const INVITATION=/\b(?:how (?:can|may) i help|what can i (?:do|help)|how can we help|anything else|what would you like to know|what can i tell you)\b[^?]*\?/i;
const askedSomething=(t:any)=>endsOnQuestion(t)&&!INVITATION.test(String(t||''));
export const MAX_FOLLOW_UPS=3;
// A reply that asks a question: any sentence ending in "?" (also before a closing quote or bracket), not only the last
// ("When is it? Happy to help." counts). A "?" inside a web address is not a question.
export const endsOnQuestion=(t:any)=>/\?["'”’)\]]*(?=\s|$)/.test(String(t||'').trim());
// conversation (optional): the stored record. pace_ignored and pace_followups (pacePatch) keep the ignored rule and the
// count beyond the few messages of history a turn reads.
// 2026.12.16v0.79 (release audit, MAJOR): after interest (interest, or pace_intent on the conversation) an earlier
// ignored or declined question (pace_ignored) and the cap no longer apply: the booking steps ask what they need. Only
// "none straight after a specific request", "never twice in a row" and a decline in this very message still hold.
export function followUpAllowed({text,history=[],interest=false,conversation=null}:{text:string,history?:{role:string,content:string}[],interest?:boolean,conversation?:any}){
 const said=history.filter(m=>m&&(m.role==='agent'||m.role==='visitor'));
 const first=said.findIndex(m=>m.role==='visitor');
 const replies=first<0?[]:said.slice(first);
 const agent=replies.filter(m=>m.role==='agent');
 const lastReply=agent.at(-1)?.content||'';
 if(specificRequest(text)||declines(text,lastReply))return false;
 if(agent.length&&endsOnQuestion(lastReply))return false;
 if(interest||conversation?.pace_intent===true)return true;
 if(conversation?.pace_ignored===true)return false;
 for(let i=0;i<replies.length-1;i++)if(replies[i].role==='agent'&&askedSomething(replies[i].content)&&replies[i+1].role==='visitor'&&sidesteps(replies[i+1].content,replies[i].content))return false;
 if(Math.max(agent.filter(m=>endsOnQuestion(m.content)).length,Number(conversation?.pace_followups)||0)>=MAX_FOLLOW_UPS)return false;
 return true;
}
// This visitor message ignores or declines the question the assistant's last reply ended on (recorded as pace_ignored).
export function questionIgnored({text,history=[]}:{text:string,history?:{role:string,content:string}[]}){
 const last=[...history].reverse().find(m=>m&&m.role==='agent');
 return !!last&&askedSomething(last.content)&&history.some(m=>m?.role==='visitor')&&sidesteps(text,last.content);
}

// Build 6.1: what a good follow-up question is about in each sector (persona.ts SECTORS keys), for Helpful first.
const FOLLOW_UP_TOPICS:Record<string,string>={
 bridal:'the wedding date or season, the dress styles they love, how the dress search is going and who is helping them choose',
 retail:'what they are shopping for and who it is for, the occasion, and the size, colour or style they like',
 law_firm:'a little more about their situation, any dates or deadlines, and what outcome they hope for',
 professional_services:'what they want to achieve, the size of the business or project, and their timescale',
 healthcare:'which treatment or service interests them and whether they have visited before (never a clinical question)',
 hospitality:'the occasion, the date, how many people and any preferences',
 education:'which course or subject interests them, when they hope to start and what they would like it to lead to',
};
export const followUpTopics=(sector:any)=>FOLLOW_UP_TOPICS[String(sector||'')]||'what they hope to achieve, their timescale and what matters most to them';

// The conversation fields that record a qualifying question or offer delivered this turn (helpful first only).
// Build 6.1: only a question the pace allowed this turn (paced: true) starts a new PACE_GAP window. A conversational
// follow-up asked while the pace holds the business's own push (paced: false) is not counted, so it never delays the
// booking offer once the visitor shows interest. A caller that cannot tell (Live voice) counts a question only after
// buying intent and outside the current window.
// 2026.12.16v0.68 (6.1.1): reply is the reply sent this turn, counted in pace_followups when it ends on a question before
// the visitor has shown interest; ignored records that the visitor ignored or declined a question (pace_ignored).
export function pacePatch({behaviour,conversation,turn,asked,offer,intent,paced,reply,ignored}:{behaviour:any,conversation:any,turn:number,asked:boolean,offer:boolean,intent?:boolean,paced?:boolean,reply?:string,ignored?:boolean}){
 if(!helpfulFirst(behaviour))return {};
 const last=Number(conversation?.pace_question_turn);
 const counted=asked&&(paced!==undefined?paced:(intent===true||conversation?.pace_intent===true)&&(!Number.isFinite(last)||last<=0||turn-last>=PACE_GAP));
 const interested=intent===true||conversation?.pace_intent===true;
 const followUps=reply!==undefined&&endsOnQuestion(reply)&&!interested?{pace_followups:(Number(conversation?.pace_followups)||0)+1}:{};
 return {...followUps,...(ignored&&conversation?.pace_ignored!==true?{pace_ignored:true}:{}),...(counted?{pace_question_turn:turn}:{}),...(offer?{pace_offers:(Number(conversation?.pace_offers)||0)+1}:{}),...(intent&&conversation?.pace_intent!==true?{pace_intent:true}:{})};
}

// A trailing qualifying question or booking offer in a reply, removed when the pace does not allow one this turn. The
// reply is kept as it is when nothing would be left.
// Build 6.1: offer wording only. "visit", "come in", "pop in" and "in touch" also appear in conversational questions
// ("Have you had a chance to visit any other boutiques?") and are no longer treated as an offer.
// 2026.12.16v0.9.2 (audit): an invitation to visit ("Would you like to pop in for a fitting?") is an offer too, so the
// visit words count when they follow an invitation within about 40 characters, as do finding a time, reserving a slot
// and calling the visitor (QA), checking availability, dropping by, giving them a ring or pencilling them in.
const OFFER=/\b(?:book|booking|appointments?|consultations?|call ?back|callback|arrange (?:a |an )?(?:time|call|visit|fitting|appointment|consultation)|arrange (?:that|this|it) for you|ring you|contact you)\b|\b(?:would you like|do you want|would you be able|shall i|can i|could i|i can|i could|happy to)\b.{0,40}?\b(?:visit|come in|pop in|come and see|come along|try-?on|try (?:\S+ ){0,2}on|find you a (?:time|slot|date)|reserve|slots?|call you|phone you|check (?:\S+ ){0,2}availability|drop (?:by|in)|give you a (?:ring|call)|pencil you in)\b/i;
export function withoutPacedQuestion(text:string,{isQualifying}:{isQualifying:(sentence:string)=>boolean}){
 const parts=String(text||'').trim().split(/(?<=[.?!])\s+/);
 const last=parts.at(-1)||'';
 if(parts.length<2||!/\?\s*["'”’)]?\s*$/.test(last))return {text:String(text||''),removed:false};
 if(!isQualifying(last)&&!OFFER.test(last))return {text:String(text||''),removed:false};
 return {text:parts.slice(0,-1).join(' ').trim(),removed:true};
}
