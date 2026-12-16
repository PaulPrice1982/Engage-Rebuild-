// v0.7 live: the decisions the server makes for a ChatGPT Live turn, so Live follows them instead of choosing them.
//
// Before the Live call (pure work on records already loaded, no database read and no model call, so nothing is added
// before the first words):
//  - "What was the question?" is answered from the stored, delivered wording of the outstanding question (AT11), with
//    no model call at all.
//  - "I don't know" or "I'd rather not say" to the outstanding question settles it, so it is not asked again (AT12).
//  - the Conversation Web step is chosen here: route entry, suspension of the route the visitor was on, resume of a
//    suspended route once a side route has finished, and the next step (CH08, RUN-01e). Live is told the step and the
//    only details it may ask about next; the conversation_guidance lookup returns the same decision.
//  - details already given, declined or unknown are listed as never to be asked again (AT07, AT08).
// After the Live reply (string work only):
//  - a sentence that claims a booking, callback, email or other action happened is removed unless the server confirms
//    it (claim gating); a question about a settled detail is removed; the question Live asked is recorded as the
//    outstanding question with its concept and delivered wording (CH02), so repeats, resume and suppression work.
import {readState,recordFacts,recordQuestion,setQuestionStatus,nonAnswer,conceptFor,settledConcepts,knownWithConcepts} from './conversation-state.ts';
import {proactiveRouteEntry} from './proactive.ts';
import {selectRoute,advance,allowedFollowUps,suspendRoute,resumeRoute,finished,applyMemory,classifyIntent,classifyIntents,setWebPosition,guardPosition,noteVisitorAsked} from './conversation-web.ts';
import {REPEAT_QUESTION_REQUEST,pendingRecord,repeatRecords} from './pending-question.ts';
import {applicableQuestions} from './bd.ts';
import {conceptLabel} from './live-labels.ts';
import {meaningWords} from './instant-match.ts';
import {answerOnly} from './turn-intents.ts';
import {schedulingIntent} from './request-type.mjs';

export const UNMAPPED_QUESTION='custom.live_question';
// 2026.12.16v0.7: how Live is given a Conversation Web step's preferred response. The web comes before knowledge, and the
// reply should read as a natural part of this conversation, not a pasted script.
// 2026.12.16v0.82 (Paul: "still opting for the knowledge over the conversation web"): the line says plainly that this IS
// the answer, not guidance Live may set aside for a knowledge lookup. Knowledge is only for a separate question.
export const PREFERRED_LINE=(text:string)=>'- The business\'s preferred response for what the visitor just said (from its Conversation Web, which comes before knowledge) is: "'+String(text).replace(/"/g,"'")+'". This IS your answer: give it, phrased naturally for this conversation, keeping its meaning and every figure exactly, and add no new facts, figures or promises. Do not look it up and do not replace it with an answer from the knowledge. Use the knowledge only for a separate question the visitor also asked that this answer does not cover.';
const clean=(text:any,max=400)=>String(text??'').replace(/\s+/g,' ').trim().slice(0,max);
const sentences=(text:any)=>String(text??'').trim().split(/(?<=[.?!])\s+|\n+/).map(part=>part.trim()).filter(Boolean);

// The question the visitor was last asked and has not settled. Its concept is stored with it on Live turns; an older
// record without one is mapped through the business's questions.
export function outstandingQuestion(conversation:any,state:any,questions:any[]=[]){
 const pending=conversation?.bd_pending_question;
 if(!pending||typeof pending!=='object'||!pending.key||!clean(pending.wording))return null;
 if(pending.key==='handoff_interest'&&conversation?.bd_handoff==='declined')return null;
 const base=questions.find((q:any)=>q?.key===pending.key);
 const concept=String(pending.concept||'')||(base?conceptFor(base):conceptFor({key:pending.key}));
 if(concept!==UNMAPPED_QUESTION&&settledConcepts(state).has(concept))return null;
 return {key:String(pending.key),concept,wording:clean(pending.wording),message_id:String(pending.message_id||'')};
}

// Which detail a question sentence asks for: the business's own question wording first, then common phrasings.
const QUESTION_CONCEPTS:[RegExp,string][]=[
 [/\be-?mail\b/i,'contact.email'],
 [/\b(?:phone|mobile|telephone|contact number|number (?:to|we can|i can))\b/i,'contact.phone'],
 [/\b(?:your name|who am i speaking|who i(?:'|’)m speaking|may i ask who)\b/i,'contact.name'],
 [/\b(?:budget|spend|price range|how much (?:are|were|would) you (?:looking|hoping|planning|thinking))\b/i,'purchase.budget'],
 [/\b(?:in person|video|format|by phone or)\b/i,'booking.meeting_format'],
 [/\b(?:what (?:day|time|date)s? (?:would|works?|suits?)|when would (?:suit|work|be (?:good|best))|preferred (?:time|day)|which (?:day|time|slot))\b/i,'booking.preferred_time'],
 [/\b(?:big day|wedding date|when (?:is|are|was) (?:the|your) (?:wedding|event|move|project|date)|time ?frame|how soon|by when|when (?:are|were|do) you (?:hoping|looking|planning|need|want))\b/i,'purchase.timeframe'],
 [/\b(?:ready to (?:go ahead|buy|order)|comparing options|still (?:looking|deciding))\b/i,'purchase.stage'],
 [/\b(?:what (?:are|were) you (?:looking for|after)|what (?:do|would) you need|what (?:kind|sort|type) of\b.*\b(?:looking|need|mind|after))\b/i,'service.need'],
];
export function questionConcept(sentence:string,questions:any[]=[]){
 const words=meaningWords(sentence);
 let best:any=null;
 for(const question of questions){
  if(question?.enabled===false||!clean(question?.wording))continue;
  const own=meaningWords(String(question.wording));if(!own.size)continue;
  let common=0;for(const w of own)if(words.has(w))common++;
  const score=common/own.size;
  if(score>=0.6&&common>=2&&(!best||score>best.score))best={question,score};
 }
 if(best)return {concept:conceptFor(best.question),key:String(best.question.key)};
 const found=QUESTION_CONCEPTS.find(([pattern])=>pattern.test(sentence));
 if(!found)return null;
 const question=questions.find((q:any)=>q?.enabled!==false&&conceptFor(q)===found[1]);
 return {concept:found[1],key:question?String(question.key):found[1].split('.').pop()!};
}

// The plan for this turn. ops change the conversation record when the turn is saved; factOps are the visitor's own
// answers (kept even if a newer message replaces the reply), turnOps are route and question records (not kept then).
// pace (build six, Helpful first only): {questionAllowed, offerAllowed, nextStep} from shared/pace.ts and the next-step
// message chosen for this turn. Without it (Book actively) the plan is exactly as before.
// preferred (2026.12.16v0.7): node => the step's preferred response checked against approved knowledge
// (web-answer.ts preferredFor), or ''. When the visitor's own words enter a route, Live is given it as the answer to use.
export function liveTurnPlan({conversation,engagement,graph,state,position,text,channel='text',deferTopics=false,proactive=null,pace=null,preferred=null}:{conversation:any,engagement:any,graph:any,state:any,position:any,deferTopics?:boolean,
 text:string,channel?:'text'|'voice',proactive?:any,pace?:{questionAllowed?:boolean,offerAllowed?:boolean,nextStep?:boolean,followUp?:boolean}|null,preferred?:((node:any)=>string)|null}){
 const questions=Array.isArray(engagement?.questions)?engagement.questions:[];
 const factOps:any[]=[],turnOps:any[]=[];let working=readState({conversation_state:state});
 const fact=(op:any)=>{working=op(working);factOps.push(op);},turn=(op:any)=>{working=op(working);turnOps.push(op);};
 const pending=outstandingQuestion(conversation,working,questions);
 const repeat=pending&&REPEAT_QUESTION_REQUEST.test(text)?pending:null;
 if(repeat)return {repeat,pending,unanswerable:null,factOps,turnOps,guidance:null,askNext:[],settled:[],declined:[],web:null,instructions:''};
 // An answer about the question rather than a value settles it for now.
 const unanswerable=pending&&pending.concept!==UNMAPPED_QUESTION?nonAnswer(text):null;
 if(pending&&unanswerable){
  const at=Date.now();
  fact((s:any)=>setQuestionStatus(recordFacts(s,[{concept:pending.concept,status:unanswerable,inputSeq:at,reason:'visitor_'+unanswerable}],{channel}).state,pending.concept,unanswerable==='declined'?'declined':'deferred'));
 }
 // Conversation Web: the same route decisions the previous engine made, worked out here before Live is called.
 let guidance:any=null,askNext:string[]=[],route='',node='',resumed='',suspended='';
 if(graph&&Array.isArray(graph.nodes)&&Array.isArray(graph.routes)&&Array.isArray(graph.edges)){
  const where=guardPosition(graph,position||{route:'',node:'',stack:[]});
  // A proactive message linked to a journey starts that route on the visitor's first turn, unless their own words chose one.
  const byWords=selectRoute(graph,{message:text,intent:classifyIntent(text),intents:classifyIntents(text),state:working});
  const entered=byWords||proactiveRouteEntry(graph,proactive,where);
  let stack=Array.isArray(where.stack)?where.stack:[];route=where.route;node=where.node;
  if(!entered&&route&&node&&stack.length&&finished(graph,node)){const back=resumeRoute(stack);if(back.resume){route=back.resume.route;node=back.resume.node;stack=back.stack;resumed=route;}}
  if(entered&&entered.id!==route){if(route&&node){stack=suspendRoute(stack,{route,node});suspended=route;}route=entered.id;node=entered.entry;}
  if(route&&node){
   turn((s:any)=>noteVisitorAsked(s,text));
   const step:any=advance(graph,node,working,{visitorInput:!entered||entered.id===where.route}).node;
   if(step){
    node=step.id;
    if(step.memory?.length)turn((s:any)=>applyMemory(s,step));
    const next={version:engagement?.version||0,route,node,stack};
    turn((s:any)=>setWebPosition(s,next));
    askNext=allowedFollowUps(step,working);
    const example=(step.examples||[]).map((e:any)=>e?.text).find(Boolean)||(step.variants||[]).map((v:any)=>v?.text).find(Boolean)||'';
    const label=(id:string)=>clean((graph.routes||[]).find((r:any)=>r.id===id)?.label,80)||id;
    guidance={step:clean(step.purpose,300),ask_next:askNext.map(conceptLabel).slice(0,3),
     example_reply_style:String(example).replace(/[£$€]?\s?\d[\d,.:/-]*/g,'[detail]').slice(0,300),...(step.outcome?{booking:step.outcome}:{}),
     ...(suspended?{paused_topic:label(suspended)}:{}),...(resumed?{back_to_topic:label(resumed)}:{})};
    // 2026.12.16v0.7: the Conversation Web comes before knowledge. A step the visitor's words led to gives Live the
    // business's preferred response to use as the answer.
    const preferredText=byWords&&typeof preferred==='function'?clean(preferred(step),800):'';
    if(preferredText)guidance.preferred_response=preferredText;
   }
  }
 }
 // P2-06: a visitor who only wants an answer is not qualified until they ask for more.
 const asksToBook=bookingAsked(text);
 if(answerOnly(text)&&!asksToBook){const at=Date.now();fact((s:any)=>recordFacts(s,[{concept:'engagement.mode',value:'answer_only',inputSeq:at,reason:'visitor_answer_only'}],{channel}).state);}
 // v0.7 live (review F10): a visitor in answer-only mode (their own request, or a stop or safeguarding guard) who now asks
 // to book or be contacted reopens the conversation, as the previous engine did. A minor never does.
 else if(asksToBook&&currentMode(working)==='answer_only'&&!minorVisitor(conversation)){const at=Date.now();fact((s:any)=>recordFacts(s,[{concept:'engagement.mode',value:'open',inputSeq:at,reason:'visitor_ready'}],{channel}).state);}
 const onlyAnswers=currentMode(working)==='answer_only'||minorVisitor(conversation);
 if(onlyAnswers)askNext=[];
 // Without a flow step, the business's own question order decides the next detail to ask about.
 const settled=settledConcepts(working);
 if(!guidance&&questions.length&&currentMode(working)!=='answer_only'){
  const asked=[...(Array.isArray(conversation?.bd_asked_keys)?conversation.bd_asked_keys:[]),...(working.questions||[]).map((q:any)=>q?.key).filter(Boolean)];
  const next=applicableQuestions(engagement,knownWithConcepts(engagement,{},working),{askedKeys:asked,handoffDeclined:conversation?.bd_handoff==='declined',
   bookingRequested:conversation?.bd_booking_requested===true}).find((q:any)=>!settled.has(conceptFor(q)));
  if(next)askNext=[conceptFor(next)];
 }
 askNext=askNext.filter(concept=>!settled.has(concept));
 // Build six: Helpful first holds qualifying questions until the visitor shows interest (pace.ts), and a turn that sends
 // a next-step message asks nothing else.
 // 2026.12.16v0.79 (release audit, MAJOR): after interest (pace.intent) the stop rules (followUp false) do not drop the
 // flow's or question bank's next required question. v0.140: the caller sets pace.intent only when that is allowed this
 // turn (pace.ts keepsBookingQuestion): never on a specific request unless the visitor asked to book or be called.
 const paced=!!pace&&(pace.questionAllowed===false||pace.nextStep===true||(pace.followUp===false&&pace.intent!==true));
 if(paced)askNext=[];
 const declined=Object.entries<any>(working.facts||{}).filter(([,f])=>f?.status==='declined').map(([c])=>c);
 const settledList=[...settled];
 const lines:string[]=[];
 if(guidance?.step)lines.push('- The business\'s flow is at this step: '+guidance.step);
 if(guidance?.preferred_response)lines.push(PREFERRED_LINE(guidance.preferred_response));
 // v0.7 threads: with conversation threads in charge of going back to an earlier topic (conversation-threads.ts), the
 // route's own pause and return wording is not given to Live, so a reply never carries two offers to go back.
 if(guidance?.paused_topic&&!deferTopics)lines.push('- The visitor has moved to a new topic; "'+guidance.paused_topic+'" is paused and you can return to it once this is answered.');
 if(guidance?.back_to_topic&&!deferTopics)lines.push('- The side topic is finished: gently return to "'+guidance.back_to_topic+'".');
 if(onlyAnswers)lines.push('- The visitor only wants answers for now: do not ask qualifying questions or offer a booking unless they ask.');
 if(askNext.length)lines.push('- If you ask a question this turn, ask about only this: '+askNext.slice(0,1).map(conceptLabel).join('')+'. One question at most.');
 // Build 6.1: under Helpful first (pace given and no next-step message) the visitor is not left with a bare answer: Live
 // asks one relevant question of its own (live-brain.ts HELPFUL_FIRST_RULE). Book actively and next-step turns unchanged.
 // 6.1.1: unless the stop rules hold this turn's question (pace.followUp false, pace.ts followUpAllowed).
 else if(pace&&!pace.nextStep&&!onlyAnswers&&pace.followUp!==false)lines.push(HELPFUL_FOLLOW_UP_LINE);
 else if(pace&&!pace.nextStep&&pace.followUp===false)lines.push(HELPFUL_NO_QUESTION_LINE);
 else lines.push('- Do not ask a qualifying question this turn. Answer, help and keep the conversation warm.');
 if(settledList.length)lines.push('- Already settled, never ask about these again: '+settledList.map(conceptLabel).join(', ')+'.');
 if(declined.length)lines.push('- The visitor declined to give: '+declined.map(c=>conceptLabel(c).toLowerCase()).join(', ')+'. Do not ask for it again and do not suggest anything that needs it.');
 if(pending&&!unanswerable)lines.push('- Your last question was: "'+pending.wording+'". If this message answers it, save the answer with record_details in the same response.');
 if(pace?.nextStep)lines.push('- The business\'s own next-step message is shown straight after your reply this turn. Answer the visitor\'s question only: do not ask a question, do not offer a booking and do not repeat what that message covers.');
 else if(pace&&pace.offerAllowed===false&&!onlyAnswers)lines.push('- Do not offer a booking, appointment or callback this turn unless the visitor asks for one.');
 return {repeat:null,pending,unanswerable,factOps,turnOps,guidance,askNext,settled:settledList,declined,
  web:route&&node?{route,node}:null,paced,
  instructions:lines.length?'THIS TURN (decided by the server from the business\'s flow and what the visitor has said; follow it):\n'+lines.join('\n'):''};
}
// Build 6.1: the Helpful first line for a turn with no question from the business's flow due. 6.1.1: do what was asked
// first; a question only when it helps the next step.
export const HELPFUL_FOLLOW_UP_LINE='- Do what the visitor asked first. You may then ask one short question about their situation, only if it helps their next step (not a booking offer, not contact details).';
// 6.1.1: the conversation_guidance note under Helpful first when the business has no Conversation Web step.
export const HELPFUL_NO_STEP='No specific step: do what the visitor asked and answer it in full. Ask one short question only if it helps their next step.';
export const HELPFUL_NO_STEP_NONE='No specific step: do what the visitor asked and answer it in full. Do not ask a question this turn.';
// 6.1.1: the Helpful first line for a turn where the assistant may not ask a question of its own (pace.ts followUpAllowed).
export const HELPFUL_NO_QUESTION_LINE='- Do exactly what the visitor asked in this reply (links, products, prices or booking options) and answer it in full. Do not ask a question this turn.';
// v0.7 live (review F10): the visitor's own words asking to book, arrange or be contacted.
const CONTACT_ASK=/\b(?:call(?:\s+me)?\s*back|callback|ring me|phone me|give me a call|call me|contact me|(?:speak|talk) to (?:someone|a person|the team)|(?:i(?:'|’)?d like|i would like|i want|i(?:'|’)d love|can i|could i|may i|let me|help me)\s+(?:to\s+)?(?:book|make a booking|arrange|schedule))\b/i;
// "Call me Jane" is a name introduction, not a request to be called: it is taken out before looking for a contact request,
// so it never opens a form. "Call me back", "call me on 07700...", "call me tomorrow" are still requests.
export const NAME_INTRO=/\bcall me\s+(?!back\b|on\b|at\b|please\b|pls\b|tomorrow\b|today\b|tonight\b|later\b|asap\b|when\b|about\b|after\b|before\b|in\b|this\b|next\b|any\b|between\b|around\b|if\b|so\b|to\b|now\b|soon\b|re\b|regarding\b|and\b|or\b|for\b|first\b|from\b|over\b|instead\b|again\b|monday\b|tuesday\b|wednesday\b|thursday\b|friday\b|saturday\b|sunday\b|morning\b|afternoon\b|evening\b|\d|\+)[a-z][a-z'-]*/gi;
export const withoutNameIntro=(text:any)=>String(text||'').replace(NAME_INTRO,' ');
export const nameIntroOnly=(text:any)=>{const said=String(text||'');NAME_INTRO.lastIndex=0;return new RegExp(NAME_INTRO.source,'i').test(said)&&!bookingAsked(said);};
export const bookingAsked=(text:any)=>{const said=withoutNameIntro(text);return !!schedulingIntent(said)||CONTACT_ASK.test(said);};
// v0.7 live: a plain question about the business ("How long is a bridal appointment?", "Do you do fittings?") is answered;
// it never opens a form or times on its own, even when it mentions an appointment or booking.
const INFO_QUESTION=/^\s*(?:how|what|what's|whats|when|where|which|who|why|do|does|is|are|will|would it|can you tell|tell me)\b/i;
export const informationOnly=(text:any)=>{const value=String(text||'').trim();return INFO_QUESTION.test(value)&&!bookingAsked(value);};
export const minorVisitor=(conversation:any)=>conversation?.safeguarding?.category==='minor';
// The engagement mode now in force (answer_only after a guard or the visitor's own request).
export const engagementMode=(state:any)=>currentMode(state);
// Added to Live voice's instructions when the call starts in answer-only mode.
export const ANSWER_ONLY_VOICE_NOTE='\n\nFOR THIS CALL: the visitor only wants answers for now. Do not ask qualifying questions and do not offer a booking or callback unless they ask for one.';
const currentMode=(state:any)=>{const f=state?.facts?.['engagement.mode'];return f?.status==='confirmed'?f.value:'';};

// --- Claim gating -----------------------------------------------------------------------------------------------
// A sentence that says an action has happened or is fixed ("I've booked you in", "your callback is confirmed", "you'll
// receive an email", "the team will call you tomorrow"). A sentence that says it has NOT happened is never a claim.
const CLAIMS:[RegExp,'booking'|'request'|'contact'][]=[
 [/\b(?:i|we)(?:(?:'|’)ve| have)?\s+(?:now\s+|just\s+|already\s+|gone ahead and\s+)?(?:booked|scheduled|reserved|confirmed|pencilled|put you down|put you in)\b/i,'booking'],
 [/\byou(?:(?:'|’)re| are)\s+(?:now\s+|all\s+)?(?:booked|confirmed|scheduled|down for|in the diary)\b/i,'booking'],
 [/\b(?:your|the|an?)\s+(?:appointment|booking|consultation|meeting|visit|slot|reservation|fitting)\s+(?:is|has been|was|have been)\s+(?:now\s+|all\s+)?(?:booked|confirmed|scheduled|reserved|arranged|set up|in the diary)\b/i,'booking'],
 [/\b(?:i|we)(?:(?:'|’)ve| have)?\s+(?:now\s+|just\s+|already\s+|gone ahead and\s+)?(?:arranged|sent|emailed|texted|forwarded|passed (?:on|your|them|this|that|it)|submitted|logged|requested|set up)\b/i,'request'],
 [/\b(?:your|the|an?)\s+(?:call ?back|call|request|enquiry|details|email|confirmation|message)\s+(?:is|has been|was|have been)\s+(?:now\s+|all\s+)?(?:booked|confirmed|scheduled|arranged|sent|submitted|saved|logged|passed on|set up|on (?:its|the) way)\b/i,'request'],
 [/\byou(?:(?:'|’)ll| will| should)\s+(?:shortly\s+|soon\s+)?(?:receive|get)\s+(?:a|an|the|your)\s+(?:confirmation|email|text|message|call|invite|invitation)\b/i,'contact'],
 [/\b(?:someone|the team|a member of (?:the|our) team|our team|we|they|he|she)\s+(?:will|(?:'|’)ll)\s+(?:call|ring|phone|email|contact|text)\s+you\s+(?:back\s+)?(?:at|on|tomorrow|today|tonight|this|shortly|soon|within|in the next|first thing|later)\b/i,'contact'],
];
const NOT_DONE=/\b(?:not yet|nothing (?:is|has been|has|was)|haven(?:'|’)t|hasn(?:'|’)t|has not|have not|isn(?:'|’)t|is not|aren(?:'|’)t|can(?:'|’)t confirm|cannot confirm|once you|when you|after you|if you|as soon as you)\b/i;
export function actionClaims(text:any){
 return sentences(text).flatMap(sentence=>NOT_DONE.test(sentence)?[]:CLAIMS.filter(([pattern])=>pattern.test(sentence)).slice(0,1).map(([,kind])=>({sentence,kind})));
}
// What the server has confirmed for this conversation. A saved request (lead or callback) confirms that the request
// and the team's follow-up exist; only a confirmed calendar booking confirms a booking.
export function confirmedActions(conversation:any,extra:any={}){
 const request=!!conversation?.lead_id||!!(Array.isArray(conversation?.callback_request_ids)&&conversation.callback_request_ids.length)||extra?.request===true;
 return {booking:extra?.booking===true||!!conversation?.calendar_booking_id,request,contact:request||extra?.contact===true};
}
export const CLAIM_FALLBACK='I can help you arrange that with the team. Would you like to go ahead?';
export function gateClaims(text:any,confirmed:{booking:boolean,request:boolean,contact:boolean},{fallback=CLAIM_FALLBACK}:{fallback?:string}={}){
 const found=actionClaims(text).filter(claim=>!confirmed[claim.kind]);
 if(!found.length)return {text:String(text??''),removed:[] as string[]};
 const drop=new Set(found.map(claim=>claim.sentence));
 const kept=sentences(text).filter(sentence=>!drop.has(sentence));
 return {text:kept.join(' ').trim()||fallback,removed:found.map(claim=>claim.kind)};
}

// --- Questions in the reply ----------------------------------------------------------------------------------------
// Removes a question about a detail the visitor has settled (answered, declined or does not know), keeping the rest.
export function withoutSettledQuestions(text:any,state:any,questions:any[]=[]){
 const settled=settledConcepts(state);const removed:string[]=[];
 const parts=sentences(text);
 const kept=parts.filter(sentence=>{if(!/\?\s*$/.test(sentence))return true;const found=questionConcept(sentence,questions);if(found&&settled.has(found.concept)){removed.push(found.concept);return false;}return true;});
 return {text:kept.length?kept.join(' '):String(text??''),removed:kept.length?removed:[]};
}
// The question the reply ends on, if any, with its concept.
export function askedQuestion(text:any,questions:any[]=[],askNext:string[]=[]){
 const last=sentences(text).at(-1)||'';
 if(!/\?\s*$/.test(last))return null;
 const found=questionConcept(last,questions);
 if(found)return {...found,wording:clean(last)};
 const planned=askNext[0];
 if(planned){const question=questions.find((q:any)=>q?.enabled!==false&&conceptFor(q)===planned);return {concept:planned,key:question?String(question.key):planned.split('.').pop()!,wording:clean(last)};}
 return {concept:UNMAPPED_QUESTION,key:'live_question',wording:clean(last)};
}

// Conversation changes for the question record once the reply is stored.
export function questionPatch({conversation,plan,reply,messageId,state,questions=[],channel='text'}:{conversation:any,plan:any,reply:string,messageId:string,state:any,
 questions?:any[],channel?:'text'|'voice'}){
 const ops:any[]=[];const fields:any={};
 const pending=plan?.pending;
 if(plan?.repeat){
  ops.push((s:any)=>recordQuestion(s,{key:pending.key,concept:pending.concept,wording:pending.wording,messageId,channel,reason:'visitor_requested_repeat'}).state);
  fields.bd_question_repeats=repeatRecords(conversation?.bd_question_repeats,pending.key,messageId);
  return {ops,fields};
 }
 const settled=settledConcepts(state);
 // The outstanding question is answered once its detail is settled; an unmapped one by the visitor's next message.
 if(pending&&!plan.unanswerable&&(pending.concept===UNMAPPED_QUESTION||settled.has(pending.concept))){
  ops.push((s:any)=>setQuestionStatus(s,pending.concept,'answered',{messageId}));fields.bd_pending_question=null;
 }
 if(plan?.unanswerable)fields.bd_pending_question=null;
 const asked=askedQuestion(reply,questions,plan?.askNext||[]);
 if(asked&&!(asked.concept!==UNMAPPED_QUESTION&&settled.has(asked.concept))){
  ops.push((s:any)=>recordQuestion(s,{key:asked.key,concept:asked.concept,wording:asked.wording,messageId,channel}).state);
  fields.bd_pending_question={...pendingRecord({key:asked.key,wording:asked.wording},messageId),concept:asked.concept};
  const keys=Array.isArray(conversation?.bd_asked_keys)?conversation.bd_asked_keys:[];
  if(!keys.includes(asked.key))fields.bd_asked_keys=[...keys,asked.key].slice(-60);
 }
 return {ops,fields};
}

// Live voice speaks as it writes, so a claim cannot be removed before it is heard. When one slips through, Live says
// this straight away, in the same voice, so the visitor is never left believing something happened that did not.
export const VOICE_CLAIM_CORRECTION='Just to be clear, nothing is booked or sent yet. I can help you arrange it with the team.';
export const unconfirmedClaims=(text:any,conversation:any,extra:any={})=>{const confirmed=confirmedActions(conversation,extra);return actionClaims(text).filter(claim=>!confirmed[claim.kind]).map(claim=>claim.kind);};

// Live voice: the provider events that make Live say fixed wording now. A guarded turn (safeguarding, policy pack,
// "stop") first cancels whatever Live has started for that turn, so the approved reply is what is heard.
export const sayExactly=(text:string)=>({type:'response.create',response:{tool_choice:'none',instructions:'Say exactly this, and nothing else: "'+String(text).replace(/"/g,"'")+'"'}});
export const voiceGuardEvents=(reply:string)=>[{type:'response.cancel'},{type:'output_audio_buffer.clear'},sayExactly(reply)];
// Added to the Live voice instructions for the rest of the call once a turn has been guarded.
export const GUARDED_VOICE_NOTE='\n\nFOR THE REST OF THIS CALL: the visitor asked you to stop, or raised something sensitive. Do not ask any qualifying question, do not offer a booking, callback or anything to buy, and do not try to sell. Answer only what they ask; if they want a person, tell them to choose Talk to a person.';

// v0.7 live START: an instant reply mid-journey keeps the conversation moving. After the approved answer, the visitor is
// asked the linked step's next question (when the reply leads into a flow step) or, otherwise, the question that was
// still outstanding. Nothing settled is asked again, and nothing is asked once the visitor has said stop or only wants
// answers. Pure: works on what the instant path has already loaded.
export function instantFollowUp({conversation,state,entry=null,graph=null,questions=[],answer=''}:{conversation:any,state:any,entry?:any,graph?:any,questions?:any[],answer?:string}){
 if(/\?\s*["'”’)]?\s*$/.test(String(answer||'')))return null;
 if(state?.facts?.['engagement.mode']?.value==='answer_only'||conversation?.visitor_control)return null;
 const settled=settledConcepts(state);
 if(entry?.node&&Array.isArray(graph?.nodes)){
  const node=graph.nodes.find((n:any)=>n?.id===entry.node);
  for(const concept of allowedFollowUps(node,state)){
   if(settled.has(concept))continue;
   const question=(questions||[]).find((q:any)=>q?.enabled!==false&&conceptFor(q)===concept&&clean(q.wording));
   if(question)return {key:String(question.key),concept,wording:clean(question.wording),repeat:false};
  }
 }
 const pending=outstandingQuestion(conversation,state,questions||[]);
 return pending?{key:pending.key,concept:pending.concept,wording:pending.wording,repeat:true}:null;
}
// v0.7 live END
