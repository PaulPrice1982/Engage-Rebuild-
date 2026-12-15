// v0.7 conversation threads: the assistant keeps track of the separate things a visitor asks about in one conversation,
// as a good salesperson does. When the visitor moves from one interest (A) to another (B) before A was finished, A is
// kept as paused; after answering B the assistant offers, once and in one short sentence, to go back to A. If the
// visitor asks to go back, A is picked up from where it was left, without repeating what was already said.
//
// Stored inside the existing conversation_state JSON (conversation-state.ts allows extra keys), so no schema change.
// Topics come from the business's own knowledge used for the turn (the source a lookup returned), never from a model
// call: deterministic, free and the same for typed chat and Live voice. Pure functions only.
//
// Build six (QA F2): a source title or file name is never shown or spoken to a visitor. The title only tells topics
// apart (label, used for matching and in the staff summary). What a visitor sees or hears, the return offer and the
// topic list given to Live, uses the topic's name: words from the visitor's own question that opened it
// (visitorTopicName). A topic with no safe name is never offered back.
import {readState} from './conversation-state.ts';
import {meaningWords} from './instant-match.ts';

export const TOPIC_LIMIT=5;
const STATUSES=['active','paused','answered','finished','declined'] as const;
const clean=(value:any,max=160)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
// Pages that say nothing about what the visitor is interested in are never a topic.
const GENERIC=/^(?:home|home ?page|index|welcome|faq|faqs|frequently asked questions|about|about us|contact|contact us|terms|privacy|privacy policy|website|approved knowledge|shop|store|blog|news)$/i;

export function emptyThreads(){return {turn:0,topics:[] as any[],offer_for:'',offer_turn:0};}

// The threads record from a conversation state (or a conversation). Malformed entries are dropped, never trusted.
export function readThreads(stateOrConversation:any){
 const state=stateOrConversation?.conversation_state!==undefined?readState(stateOrConversation):stateOrConversation;
 const raw=state?.threads;
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return emptyThreads();
 const topics=(Array.isArray(raw.topics)?raw.topics:[]).filter((t:any)=>t&&typeof t==='object'&&clean(t.id,80)&&clean(t.label,80)&&STATUSES.includes(t.status))
  .map((t:any)=>({id:clean(t.id,80),label:clean(t.label,80),status:t.status,started_turn:Number(t.started_turn)||0,turns:Number(t.turns)||0,last:clean(t.last,200),
   asked:t.asked===true,offered:t.offered===true,...(safeName(t.name)?{name:safeName(t.name)}:{}),...(t.paused_turn?{paused_turn:Number(t.paused_turn)||0}:{})})).slice(-TOPIC_LIMIT);
 return {turn:Number(raw.turn)||0,topics,offer_for:clean(raw.offer_for,80),offer_turn:Number(raw.offer_turn)||0};
}

// A source title made into a short label: "Aurora gown | Bridal Boutique" becomes "Aurora gown"; a URL becomes its
// last path part.
export function topicLabel(title:any){
 let text=clean(title,200);
 if(/^https?:\/\//i.test(text)){const parts=text.replace(/[?#].*$/,'').split('/').filter(Boolean);text=decodeURIComponent(parts.at(-1)||'').replace(/\.[a-z]{2,5}$/i,'').replace(/[-_]+/g,' ');}
 text=text.split(/\s+[|–—-]\s+|\s*::\s*/)[0].trim();
 return clean(text,60);
}
const topicId=(label:string)=>label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60);

// The topic of a turn: the first useful source the business's knowledge gave for it.
export function topicFromSources(sources:any[]){
 for(const source of Array.isArray(sources)?sources:[]){
  const label=topicLabel(source);
  if(label.length<3||GENERIC.test(label))continue;
  const id=topicId(label);if(id)return {id,label};
 }
 return null;
}

// The visitor-facing name of a topic, from the visitor's own question: "How much do alterations cost?" gives
// "alterations"; "What happens at an appointment?" gives "the appointment". '' when nothing safe is left (no content
// word, an address, or too long to read naturally).
const LEAD=/^(?:(?:hi|hello|hey|ok(?:ay)?|so|and|also|right|thanks|thank you|great|lovely|please)[,!.]?\s+)*(?:(?:do|does|did|can|could|would|will|is|are|was|have|has)\s+(?:you|i|we|they|it|there|your|the shop)\s+(?:(?:guys\s+)?(?:do|have|sell|stock|offer|make|provide|carry|got|need|any|be|get|book|bring|try(?: on)?|see|come in(?: for)?|tell me about|install|fit|build|deliver|supply|hire|cover|work on|repair|alter|clean)\s+)?|what\s+time\s+(?:do|does|are|is)\s+(?:you|it|they|the shop)\s+|how\s+(?:much|long|many|often|far|soon|early)\s+(?:(?:do|does|is|are|will|would|can|should)\s+)?|what\s+(?:about|happens\s+(?:at|during|in|with)|is|are|do|does|kind of|sort of|type of|types of)\s+|tell me (?:more )?about\s+|i(?:'|’)?d like (?:to know )?about\s+|i(?:'|’)?m (?:interested in|looking for|after)\s+|any\s+)/i;
const TRAIL=/\s+(?:cost|costs|take|takes|cost me|for|please|then|again|at all|available|like|work|works|mean|involve)$/i;
// A stored name is kept only if it still looks like the visitor's words (never an address or a file name).
const safeName=(value:any)=>{const name=clean(value,60);return name&&!/https?:|www\.|@|\.[a-z0-9]{2,4}\b|_/i.test(name)?name:'';};
export function visitorTopicName(text:any){
 let value=clean(text,200).replace(/[?!.…]+$/,'').trim();
 if(!value||/https?:|www\.|@|\.[a-z]{2,4}\b/i.test(value))return '';
 for(let i=0;i<3;i++){const next=value.replace(LEAD,'').trim();if(next===value)break;value=next;}
 for(let i=0;i<2;i++)value=value.replace(TRAIL,'').trim();
 value=value.replace(/^(?:an?|the|your|any|some)\s+/i,'').replace(/[,;:]+$/,'').trim().replace(/^(?:my|our)\b/i,'your');
 // A capital only because it started the visitor's sentence is dropped; a name ("the Aurora gown") keeps its own.
 value=/^[A-Z][a-z]/.test(value)&&clean(text,200).startsWith(value)?value[0].toLowerCase()+value.slice(1):value;
 if(!value||value.split(/\s+/).length>6||!meaningWords(value).size||/^(?:yes|yeah|yep|no|nope|ok(?:ay)?|sure|please|thanks?|thank you|great|lovely|perfect|fine|cool)$/i.test(value))return '';
 return /\b(?:appointment|consultation|fitting|visit|trial)\b/i.test(value)&&!/^(?:my|our|this|that)\b/i.test(value)?'the '+value:value;
}

const words=(text:string)=>meaningWords(String(text||''));
// The visitor names a topic already raised ("what about the Aurora again?").
export function labelOverlap(text:any,label:any){
 const said=words(String(text||''));const own=[...words(String(label||''))];
 if(!own.length)return 0;
 return own.filter(w=>said.has(w)).length/own.length;
}
function namedMatch(text:any,threads:any){
 let best:any=null;
 for(const topic of threads.topics){
  const score=Math.max(labelOverlap(text,topic.label),topic.name?labelOverlap(text,topic.name):0);
  if(score>=0.5&&(!best||score>best.score))best={topic,score};
 }
 return best;
}
export function namedTopic(text:any,threads:any){return namedMatch(text,threads)?.topic||null;}

const RETURN=/\b(?:go(?:ing)?|get|come|head|jump|switch) back\b|\bback to (?:the |that |my |our )?(?:first|earlier|other|previous|original|last)\b|\b(?:the|that) (?:first|earlier|previous|other|original) (?:one|question|topic|thing|dress|gown|item|enquiry)\b|\bwhere (?:were|was) we\b|\bas (?:i|we) (?:was|were) saying\b/i;
const DECLINE=/^(?:no\b|nope\b|not (?:now|yet|really)\b|i(?:'|’)m (?:good|fine)\b|stay\b|keep going\b|carry on\b|let(?:'|’)s (?:stay|keep|carry|stick)\b|stick with\b|this one\b|(?:i(?:'|’)d )?rather (?:stay|keep|carry)\b)/i;
const DONE=/\b(?:forget (?:about )?|never ?mind(?: about)?|not interested in|no longer interested in|done with|finished with|that(?:'|’)s (?:all|enough|everything) (?:on|about|for)|don(?:'|’)t need (?:the|that|to know about))\b/i;

// A request to go back to an earlier topic: a named paused topic, or "go back" / "the first one" for the most recent.
export function returnTarget(text:any,threads:any){
 const value=String(text||'');
 const active=threads.topics.find((t:any)=>t.status==='active');
 const open=threads.topics.filter((t:any)=>t.status==='paused'||(t.status==='answered'&&t.id!==active?.id));
 if(!open.length)return null;
 if(RETURN.test(value)){
  const named=namedTopic(value,{topics:open});if(named)return named;
  if(/\b(?:first|original)\b/i.test(value))return open[0];
  return open.filter((t:any)=>t.status==='paused').at(-1)||open.at(-1);
 }
 // Accepting the offer just made ("yes", "yes please, back to that").
 if(threads.offer_for&&threads.offer_turn===threads.turn&&/^(?:yes|yeah|yep|ok(?:ay)?|sure|please|go on|let(?:'|’)s)\b/i.test(value.trim()))
  return open.find((t:any)=>t.id===threads.offer_for)||null;
 return null;
}

// The offer, in plain words. One short sentence, never two questions. Only the topics' names (the visitor's own words)
// are used, never a source title; with no name for the earlier topic there is no offer ('').
export function returnOffer(current:any,earlier:any,channel:'text'|'voice'='text'){
 if(!earlier?.name)return '';
 const now=current?.name||'this';
 return channel==='voice'?'Shall we keep going with '+now+', or go back to '+earlier.name+'?'
  :'Happy to keep going with '+now+', or shall we go back to '+earlier.name+'?';
}

// Whether the paused topic was left open: talked about for more than one exchange, or the assistant's last reply on it
// asked something. A one-line question fully answered is not worth going back to.
const unfinished=(topic:any)=>topic.turns>=2||topic.asked;
const pointFrom=(reply:string)=>clean(String(reply||'').split(/(?<=[.?!])\s+/)[0],160);

// Records one finished turn and decides whether to offer the way back. `allowOffer` is false whenever the reply also
// carries a form, booking step, guard, safeguarding, minor-visitor or handover message: the offer is never stacked
// with those. `enabled` is the workspace setting. Returns the next threads record and the offer sentence (or '').
export function settleThreads({threads:input,text,sources,reply,allowOffer=true,enabled=true,channel='text'}:{threads:any,text:string,sources:any[],reply:string,
 allowOffer?:boolean,enabled?:boolean,channel?:'text'|'voice'}){
 const threads=structuredClone(input||emptyThreads());
 const turn=threads.turn+1;threads.turn=turn;
 const find=(id:string)=>threads.topics.find((t:any)=>t.id===id);
 const activeBefore=threads.topics.find((t:any)=>t.status==='active');
 const offered=threads.offer_for&&threads.offer_turn===turn-1?find(threads.offer_for):null;
 const replyAsks=/\?\s*["'”’)]?\s*$/.test(String(reply||'').trim());
 // The visitor's answer to the offer, or a request to go back.
 const back=returnTarget(text,{...threads,turn:turn-1});
 if(offered&&!back&&DECLINE.test(String(text||'').trim())){offered.status='declined';}
 // "Forget the first one" / "never mind the veils": that topic is finished and is not offered again.
 if(DONE.test(String(text||''))){
  const named=namedTopic(text,threads);
  const target=named||(RETURN.test(String(text||''))||/\b(?:first|earlier|other|previous)\b/i.test(String(text||''))?threads.topics.filter((t:any)=>t.status==='paused').at(-1):null);
  if(target){target.status='finished';}
 }
 const fromSources=topicFromSources(sources);
 // A topic the visitor names by its own words wins over the source the lookup happened to return first.
 // A partial match ("gown" in "Aurora gown") gives way to the source this turn used when that fits the words better.
 const hit=namedMatch(text,threads);
 const named=hit&&!(fromSources&&fromSources.id!==hit.topic.id&&labelOverlap(text,fromSources.label)>=hit.score)?hit.topic:null;
 let now:any=back||(named&&named.status!=='finished'&&named.status!=='declined'?named:null)||fromSources;
 // A reply to the assistant's own question about the current topic stays on it unless the visitor asks something new.
 const question=/\?/.test(String(text||''))||/^(?:what|how|why|where|when|which|who|do|does|is|are|can|could|have|has|tell me|show me|any|price|cost)\b/i.test(String(text||'').trim());
 // A move to a new topic needs the visitor's own words to point at it: "does it come in ivory?" stays on the current
 // topic even when the lookup's first source is another page (a size guide, a colour chart).
 if(now&&activeBefore&&now.id!==activeBefore.id&&!back&&!named&&(!question||labelOverlap(text,now.label)===0))now=null;
 let switched=false;
 if(now){
  let topic=find(now.id);
  if(!activeBefore||activeBefore.id!==now.id){
   if(activeBefore&&activeBefore.status==='active'){activeBefore.status=unfinished(activeBefore)?'paused':'answered';activeBefore.paused_turn=turn;if(activeBefore.status==='paused')switched=true;}
   if(topic){topic.status='active';if(!back)topic.offered=false;}
   else{const name=visitorTopicName(text);topic={id:now.id,label:now.label,...(name?{name}:{}),status:'active',started_turn:turn,turns:0,last:'',asked:false,offered:false};threads.topics.push(topic);}
   // A visitor who goes back to a topic has chosen it: the one they left is not offered back to them in this reply.
   if(back&&activeBefore)activeBefore.offered=true;
  }
  topic.turns+=1;topic.last=pointFrom(reply)||topic.last;topic.asked=replyAsks;
 }else if(activeBefore&&String(reply||'').trim()){activeBefore.asked=replyAsks;}
 let offer='';
 const current=threads.topics.find((t:any)=>t.status==='active');
 if(enabled&&allowOffer&&switched&&current&&!replyAsks&&!back){
  const earlier=threads.topics.filter((t:any)=>t.status==='paused'&&!t.offered&&t.id!==current.id&&t.paused_turn===turn).at(-1);
  const sentence=earlier?returnOffer(current,earlier,channel):'';
  if(sentence){offer=sentence;earlier.offered=true;threads.offer_for=earlier.id;threads.offer_turn=turn;}
 }
 // Keep the record small: finished and answered topics drop off first, then the oldest paused one; the active one stays.
 while(threads.topics.length>TOPIC_LIMIT){
  const drop=threads.topics.findIndex((t:any)=>['finished','declined','answered'].includes(t.status));
  threads.topics.splice(drop>=0?drop:threads.topics.findIndex((t:any)=>t.status!=='active'),1);
 }
 return {threads,offer,switched,resumed:back?back.id:''};
}

// A spoken or written offer to go back to an earlier topic: a question that says "go back to" / "return to" / "pick
// up on" or names a paused topic next to "back to". "The team will get back to you" is not an offer.
const OFFER_WORDS=/\b(?:go(?:ing)? back to|return to|pick (?:it |things )?(?:back )?up (?:on|with)|come back to)\b/i;
const sentencesOf=(text:string)=>String(text||'').trim().split(/(?<=[.?!])\s+/).filter(Boolean);
export function offerSentence(sentence:string,threads:any=null){
 if(!/\?\s*["'”’)]?\s*$/.test(sentence))return false;
 if(OFFER_WORDS.test(sentence))return true;
 const paused=(threads?.topics||[]).filter((t:any)=>t.status==='paused');
 return /\bback to\b/i.test(sentence)&&!/\bget(?:ting)? back to you\b/i.test(sentence)&&!!namedTopic(sentence,{topics:paused});
}
// Removes a return offer from a reply that must not carry one (a form opened in the same turn, for example).
export function stripReturnOffer(text:string,threads:any=null){
 const parts=sentencesOf(text);const kept=parts.filter(sentence=>!offerSentence(sentence,threads));
 return kept.length===parts.length?String(text||''):kept.join(' ');
}

// Live voice speaks its own offer (its instructions tell it how). The server records it as made by its own decision:
// when the offer rule was in Live's instructions for this turn, the visitor moved to a new topic and the reply ended
// the turn, the paused topic counts as offered whether or not the wording matched, so it is never offered twice.
// A later reply that clearly offers it (offerSentence) is recorded too.
export function noteSpokenOffer(threads:any,reply:string,{decided=false}:{decided?:boolean}={}){
 const next=structuredClone(threads||emptyThreads());
 const open=next.topics.filter((t:any)=>t.status==='paused'&&!t.offered);
 if(!open.length)return next;
 let target:any=null;
 if(decided)target=open.filter((t:any)=>t.paused_turn===next.turn).at(-1)||null;
 if(!target&&sentencesOf(reply).some(sentence=>offerSentence(sentence,next)))target=namedTopic(reply,{topics:open})||open.at(-1);
 if(target){target.offered=true;next.offer_for=target.id;next.offer_turn=next.turn;}
 return next;
}

// Whether a return offer may be made in this reply at all. Shared by typed chat and voice: never with a form, booking
// step or kept booking button or times on screen, never in answer-only mode, after stop or another visitor control,
// a safeguarding signal or for a visitor under 18.
export function offersAllowed({conversation,state,bd=null,keptBd=null,formShown=false,form=null,guarded=false}:{conversation:any,state:any,bd?:any,keptBd?:any,
 formShown?:boolean,form?:any,guarded?:boolean}){
 const mode=state?.facts?.['engagement.mode'];
 if(mode?.status==='confirmed'&&mode.value==='answer_only')return false;
 if(guarded||conversation?.safeguarding||conversation?.visitor_control)return false;
 if(bd||keptBd||formShown||form?.status==='open')return false;
 return true;
}

// One spoken turn: the topic is recorded; a return offer in a reply that may not carry one is removed from the saved
// text; an offer the instructions allowed is recorded as made. Returns the next record and the reply to save.
export function voiceThreadsTurn({threads,text,sources,reply,enabled=true,allowed=true,interrupted=false}:{threads:any,text:string,sources:any[],reply:string,
 enabled?:boolean,allowed?:boolean,interrupted?:boolean}){
 const saved=enabled&&allowed?String(reply||''):stripReturnOffer(reply,threads)||String(reply||'');
 const settled=settleThreads({threads,text,sources,reply:saved,allowOffer:false,enabled,channel:'voice'});
 const next=enabled&&allowed?noteSpokenOffer(settled.threads,saved,{decided:settled.switched&&!interrupted}):settled.threads;
 return {threads:next,reply:saved,switched:settled.switched};
}

export const threadsOp=(threads:any)=>(state:any)=>{const next=readState({conversation_state:state});return {...next,threads};};

// The block given to Live (typed and voice) so it remembers every interest in the conversation, picks up a topic the
// visitor goes back to without repeating itself, and (voice only) makes the one-sentence offer itself.
export function threadsInstructions(threads:any,{channel='text',enabled=true,resume=null,offersAllowed=true}:{channel?:'text'|'voice',enabled?:boolean,resume?:any,offersAllowed?:boolean}={}){
 const topics=(threads?.topics||[]).filter((t:any)=>t.status!=='finished');
 if(!topics.length&&!resume)return '';
 const lines:string[]=['TOPICS IN THIS CONVERSATION (the visitor\'s separate interests, oldest first; remember all of them):'];
 const shown=(t:any)=>t.name||(t.status==='active'?'the current question':'an earlier question');
 for(const t of topics)lines.push('- '+shown(t)+': '+({active:'current',paused:'paused, not finished',answered:'answered',declined:'visitor chose not to go back to it'} as any)[t.status]+(t.last?'. Where you had got to: "'+t.last+'"':''));
 if(resume)lines.push('- The visitor wants to go back to '+shown(resume)+'. Pick it up from where you had got to'+(resume.last?' ("'+resume.last+'")':'')+'. Do not repeat what you already told them; move it on.');
 if(channel==='voice'&&enabled&&offersAllowed){
  const open=topics.filter((t:any)=>t.status==='paused'&&!t.offered&&t.name);
  const done=topics.filter((t:any)=>t.status==='paused'&&t.offered&&t.name);
  lines.push('- If the visitor moves on to something new while the current topic or a paused one is not finished, answer the new question first, then ask once, in one short sentence, whether they would like to keep going with the new topic or go back to the paused one. Never more than one such offer in a reply, never with a form, booking, a request for details or a question of your own, and never for a topic the visitor said they are done with.');
  if(open.length)lines.push('- Not yet offered: '+open.map((t:any)=>t.name).join(', ')+'.');
  if(done.length)lines.push('- Already offered, do not offer again unless the visitor brings it up: '+done.map((t:any)=>t.name).join(', ')+'.');
  lines.push('- Name a topic only in the words listed here. Never say the name of a document, file or page.');
 }else lines.push('- Do not offer to go back to an earlier topic yourself'+(enabled&&channel==='text'?'; that is handled for you':'')+'. If the visitor brings one up, pick it up from where you had got to.');
 return lines.join('\n');
}

// For staff: "Aurora gown (paused), Veils". Finished topics are left out.
export function topicsSummary(source:any){
 const threads=source?.topics?source:readThreads(source);
 return (threads.topics||[]).filter((t:any)=>t.status!=='finished').map((t:any)=>t.label+(t.status==='paused'?' (paused)':t.status==='declined'?' (not resumed)':'')).join(', ');
}
// The workspace setting "Offer to return to earlier topics" (default on).
export const returnOffersEnabled=(behaviour:any)=>behaviour?.returnToTopics!==false;
