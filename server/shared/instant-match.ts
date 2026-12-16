// Instant replies for differently worded common questions (2026.12.02v0.9). Kept answers are stored under the exact
// wording of the question that was pre-answered (Conversation Web phrases from the customer's uploaded examples,
// knowledge FAQ lines and the core list; see answer-warm.ts). A visitor rarely types exactly that wording, so this
// finds the pre-answered question that means the same thing, and the kept answer stored under it is used.
//
// The match is deliberately strict, and errs towards no match (the normal answer path then runs):
//  - both questions are reduced to their content words (filler such as "do you", "offer", "provide" removed, plurals
//    and common endings stemmed, a few synonyms joined: cost/price/how much, booking/appointment...);
//  - the sets must be identical, with at least one content word. RC2.1: was a Dice score of at least 0.8, which let one
//    extra content word through ("How much are your bridesmaid dresses?" took the answer kept for "How much do dresses
//    cost?"); an extra topic on either side now means no match (scripts/measure-instant-hits.ts measures it);
//  - a question with a digit or an @, or a negation that the other does not have, never matches;
//  - 2026.12.02 audit: words that carry a specific fact must be the same in both, or there is no match: month and
//    weekday names, colours, sizes, number words (one to twenty, tens, hundred, thousand, first to tenth) and any
//    capitalised word that does not start a sentence (a product or proper name). "Married in October" never takes the
//    answer kept for "married in November";
//  - only questions are matched: a visitor message or a candidate that is a statement (no question mark and no
//    opening question word) never matches, because a statement usually carries the visitor's own circumstances.
// The pre-answered questions are business wording and recurring visitor questions (Detent Memory, see answer-warm.ts),
// held in memory per workspace and refreshed whenever the approved evidence or published setup changes (its fingerprint).

const FILLER=new Set(('a an and are as at be been but by can could do does did doing for from had has have having how i if in into is it its '+
 'me my of on or our so than that the their them then there these they this to us was we were what when where which who whom why will with would you '+
 'your yours about also any very just some please tell know like want need get offer offers offered offering provide provides provided providing '+
 'available availability there hi hello hey thanks thank much many which whats whose kind kinds sort sorts type types make arrange').split(' '));
const SYNONYMS:Record<string,string>={cost:'price',costs:'price',pricing:'price',prices:'price',charge:'price',charges:'price',fee:'price',fees:'price',expensive:'price',
 booking:'appointment',bookings:'appointment',book:'appointment',consultation:'appointment',consultations:'appointment',appointments:'appointment',
 located:'location',based:'location',address:'location',where:'location',find:'location',
 opening:'hours',open:'hours',times:'hours',hour:'hours',
 gown:'dress',gowns:'dress',dresses:'dress',
 alter:'alteration',altered:'alteration',alterations:'alteration',
 deliver:'delivery',delivered:'delivery',deliveries:'delivery',ship:'delivery',shipping:'delivery',
 park:'parking',parked:'parking'};
// RC2.1: the instant matcher's own vocabulary (matchWords below). meaningWords is shared with the Live turn plan, the
// Conversation Web, conversation threads, analysis and Detent Memory, so it is left exactly as it was; only instant
// matching uses these. Text-speak pronouns, the business's own premises (like "you"), the modal verbs not already filler ("May I bring a guest?" is "Can I bring a
// guest?"; the month May is still compared by factWords). "need" is NOT filler here: "Do I need an appointment?" is not
// "Can I book one?". Same-meaning words were checked on the bridal question sets (scripts/measure-instant-hits.ts).
const MATCH_FILLER=new Set([...FILLER].filter(word=>word!=='need').concat(
 'u ur yr hiya shop store boutique showroom may might shall should must'.split(' ')));
const MATCH_SYNONYMS:Record<string,string>={...SYNONYMS,
 brand:'designer',brands:'designer',label:'designer',labels:'designer',
 guest:'people',guests:'people',person:'people',
 move:'change',moving:'change',reschedule:'change',rearrange:'change',
 // Audit M-RC21-3: selling is not having. "Do you sell sample dresses?" (buy one) is not "Do you have sample dresses?" (to
 // try on), so the sell words stay meaning words, and stock and carry mean sell, never have.
 sells:'sell',selling:'sell',sold:'sell',stock:'sell',stocks:'sell',stocked:'sell',stocking:'sell',carry:'sell',carries:'sell',carried:'sell'};
const NEGATION=/\b(?:not|no|never|don'?t|doesn'?t|isn'?t|aren'?t|can'?t|cannot|won'?t|without)\b/i;

// Plurals and the commonest endings only: offices/office, dresses/dress, enquiries/enquiry, fitting/fit.
const stem=(word:string)=>{
 if(word.length<=3)return word;
 if(/ies$/.test(word))return word.slice(0,-3)+'y';
 if(/(?:sses|xes|ches|shes)$/.test(word))return word.slice(0,-2);
 if(/s$/.test(word)&&!/ss$/.test(word))word=word.slice(0,-1);
 if(word.length>5&&/ing$/.test(word))return word.slice(0,-3);
 return word;
};
function wordsOf(text:string,filler:Set<string>,synonyms:Record<string,string>,needPhrases:boolean){
 const out=new Set<string>();
 // "how much" is a price question; the words themselves are filler.
 if(/\bhow much\b/i.test(text))out.add('price');
 // Instant matching only: "Do I have to book?" and "must I pay a deposit?" ask whether something is needed.
 if(needPhrases&&/\b(?:have|has|got) to\b|\bmust\b/i.test(text))out.add('need');
 for(const raw of String(text||'').toLowerCase().replace(/['’`]/g,'').match(/[\p{L}]+/gu)||[]){
  if(filler.has(raw))continue;
  const mapped=synonyms[raw]||stem(raw);
  if(mapped.length>=3&&!filler.has(mapped))out.add(synonyms[mapped]||mapped);
 }
 return out;
}
export const meaningWords=(text:string)=>wordsOf(text,FILLER,SYNONYMS,false);
export const matchWords=(text:string)=>wordsOf(text,MATCH_FILLER,MATCH_SYNONYMS,true);

// A question: it ends with a question mark or opens with a question word. Shared with answer-warm.ts, so only
// questions are ever pre-answered.
const QUESTION_OPENING=/^(?:what|whats|how|why|where|wheres|when|which|who|whos|whom|whose|do|does|did|is|isnt|are|arent|can|cant|could|would|will|should|shall|may|might|have|has|was|were|am)\b/;
// RC2.1, instant matching only (greeting:true): a greeting in front of the question ("hi what are your opening hours")
// does not stop it being a question. Other callers (the warm-up list, analysis) are unchanged.
const GREETING=/^(?:hi|hiya|hello|hey|good (?:morning|afternoon|evening))\b[\s,!.]*(?:there\b[\s,!.]*)?/;
export function questionLike(text:any,{greeting=false}:{greeting?:boolean}={}){
 const clean=String(text||'').trim();
 if(!clean)return false;
 if(/\?\s*$/.test(clean))return true;
 const opening=clean.toLowerCase().replace(/['’`]/g,'').replace(/^[^\p{L}]+/u,'');
 return QUESTION_OPENING.test(greeting?opening.replace(GREETING,''):opening);
}

const MONTHS='january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec';
const WEEKDAYS='monday tuesday wednesday thursday friday saturday sunday mondays tuesdays wednesdays thursdays fridays saturdays sundays weekday weekdays weekend weekends';
const COLOURS='white ivory cream champagne blush pink rose red burgundy wine maroon orange coral peach yellow gold mustard green sage olive emerald mint teal '+
 'blue navy cobalt turquoise aqua purple lilac lavender violet plum mauve brown beige nude taupe tan grey gray silver black charcoal bronze copper rainbow';
const SIZES='xxs xs xl xxl xxxl petite small medium large plus tall curvy';
const NUMBERS='one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty '+
 'thirty forty fifty sixty seventy eighty ninety hundred thousand million first second third fourth fifth sixth seventh eighth ninth tenth half dozen';
export const FACT_WORDS=new Set([MONTHS,WEEKDAYS,COLOURS,SIZES,NUMBERS].join(' ').split(' '));
const lowerWords=(text:string)=>new Set(String(text||'').toLowerCase().replace(/['’`]/g,'').match(/[\p{L}]+/gu)||[]);
// The fact-carrying words of a text, and its proper names: a capitalised word that does not open a sentence ("I" and
// its contractions excepted). A proper name in one question must appear, in any case, in the other.
export function factWords(text:string){
 const facts=new Set<string>(),names=new Set<string>();
 const source=String(text||'').replace(/['’`]/g,'');
 for(const match of source.matchAll(/[\p{L}]+/gu)){
  const word=match[0],lower=word.toLowerCase();
  const before=source.slice(0,match.index).replace(/[\s"“”(]+$/,'');
  const opensSentence=!before||/[.!?:;\n]$/.test(before);
  // "May I book?" and "you may" are the verb; "in May" and "May wedding" (capitalised mid-sentence) are the month.
  const modalMay=lower==='may'&&!(/\b(?:in|of|from|until|till|by|since|early|late|mid|end|next|this|last)$/i.test(before)||(/^\p{Lu}/u.test(word)&&!opensSentence));
  if(FACT_WORDS.has(lower)&&!modalMay)facts.add(lower);
  if(/^\p{Lu}/u.test(word)&&!opensSentence&&!/^(?:I|Im|Id|Ill|Ive)$/.test(word)&&!FACT_WORDS.has(lower))names.add(lower);
 }
 return {facts,names};
}
const sameSet=(a:Set<string>,b:Set<string>)=>a.size===b.size&&[...a].every(item=>b.has(item));
function factsAgree(message:string,candidate:string){
 const a=factWords(message),b=factWords(candidate);
 if(!sameSet(a.facts,b.facts))return false;
 const wordsA=lowerWords(message),wordsB=lowerWords(candidate);
 return [...a.names].every(name=>wordsB.has(name))&&[...b.names].every(name=>wordsA.has(name));
}

export const MATCH_THRESHOLD=1;
type Prepared={question:string,words:Set<string>,negated:boolean};
// RC2.1 speed: the candidates' meaning words are worked out once per list (the chat handler reuses the same list
// object until the evidence changes, see warmCandidates) and indexed by their exact word set, so an identical-set
// lookup reads one bucket instead of scoring every candidate.
const prepared=new WeakMap<string[],{all:Prepared[],bySet:Map<string,Prepared[]>}>();
const setKey=(words:Set<string>)=>[...words].sort().join(' ');
function prepare(candidates:string[]){
 let held=prepared.get(candidates);
 if(held)return held;
 const all:Prepared[]=[],bySet=new Map<string,Prepared[]>();
 for(const candidate of candidates){
  if(/[\d@]/.test(String(candidate||''))||!questionLike(candidate))continue;
  const words=matchWords(candidate);if(!words.size)continue;
  const item={question:candidate,words,negated:NEGATION.test(candidate)};
  all.push(item);const key=setKey(words);bySet.set(key,[...(bySet.get(key)||[]),item]);
 }
 held={all,bySet};prepared.set(candidates,held);
 return held;
}
// Every pre-answered question that means the same as the message, best first (all score 1 at the default threshold).
export function similarQuestions(message:string,candidates:string[],{threshold=MATCH_THRESHOLD}:{threshold?:number}={}){
 const text=String(message||'');
 if(/[\d@]/.test(text)||!questionLike(text,{greeting:true}))return [];
 const asked=matchWords(text);if(!asked.size)return [];
 const negated=NEGATION.test(text);
 const {all,bySet}=prepare(Array.isArray(candidates)?candidates:[]);
 const pool=threshold>=1?bySet.get(setKey(asked))||[]:all;
 const out:{question:string,score:number}[]=[];
 for(const item of pool){
  if(item.negated!==negated||!factsAgree(text,item.question))continue;
  let shared=0;for(const word of asked)if(item.words.has(word))shared++;
  const score=2*shared/(asked.size+item.words.size);
  if(score>=threshold)out.push({question:item.question,score});
 }
 return out.sort((a,b)=>b.score-a.score);
}
export function similarQuestion(message:string,candidates:string[],options:{threshold?:number}={}){
 return similarQuestions(message,candidates,options)[0]||null;
}

// Clear paraphrases (TDR bridal testing, 2026.12.09). "What sizes can I try on?" did not match the reviewed reply
// "Which bridal sizes are available?", because the business's own sector word (bridal) and "try on" made the word sets
// differ. A second, still strict, tier compares the questions without the words that only name the sector
// (businessContext: for a bridal business, bridal, wedding and bride, which all mean the same there), and with "can I try
// (on)" read as "available". Words from the business's name are NOT ignored (audit of ff3d0be): a name often lists the
// products ("Kitchens and Bathrooms Direct", "Smith Plumbing and Heating", "Ivory and Lace Bridal"), so ignoring them
// let "bathroom" take the kitchen answer. Product words (dress, gown, veil) are never ignored either: "How much does a
// wedding cost?" is not "How much does a dress cost?". Everything else is as above: the remaining content words must be
// identical and at least one must be left; no digit or @; same negation; fact words and proper names agree; questions
// only. It also never matches a message that points back to something said earlier (it, that, this, these, those,
// them), which a sector word alone cannot resolve.
const BRIDAL_CONTEXT=['bridal'];
// matchWords stems "wedding" to "wedd".
const PARAPHRASE_SYNONYMS:Record<string,string>={wedd:'bridal',wedding:'bridal',bride:'bridal',bridalwear:'bridal'};
// "try" is read as "available" only as a verb the visitor will do ("can I try on", "to try"): "a fee for a try-on" keeps it.
const PARAPHRASE_FILLER=new Set(['try','tried','trying']);
const TRY_VERB=/\b(?:(?:can|could|may|do|will)\s+(?:i|we|she|they)|to)\s+try\b/i;
const BACK_REFERENCE=/\b(?:it|its|that|this|these|those|them)\b/i;
// The sector is read from the workspace's sector, or a bridal word in its name; only the fixed sector list is used.
export function businessContext(workspace:any){
 const name=String(workspace?.business_name||workspace?.name||'');
 const sector=String(workspace?.sector||workspace?.business_sector||'');
 return new Set<string>(/\b(?:bridal|bride|wedding)/i.test(name+' '+sector)?BRIDAL_CONTEXT:[]);
}
function paraphraseWords(text:string,context:Set<string>){
 const out=new Set<string>(),tryVerb=TRY_VERB.test(String(text||''));
 for(const word of matchWords(text)){const mapped=PARAPHRASE_SYNONYMS[word]||word;if(!(tryVerb&&PARAPHRASE_FILLER.has(mapped))&&!context.has(mapped))out.add(mapped);}
 return out;
}
export function paraphraseQuestion(message:string,candidates:string[],context:Set<string>){
 const text=String(message||'');
 if(/[\d@]/.test(text)||!questionLike(text,{greeting:true})||BACK_REFERENCE.test(text))return null;
 const asked=paraphraseWords(text,context);if(!asked.size)return null;
 const negated=NEGATION.test(text),key=setKey(asked);
 const nameWords=new Set([...context].map(word=>word.toLowerCase()));
 for(const candidate of Array.isArray(candidates)?candidates:[]){
  if(/[\d@]/.test(String(candidate||''))||!questionLike(candidate)||NEGATION.test(candidate)!==negated)continue;
  const words=paraphraseWords(candidate,context);
  if(!words.size||setKey(words)!==key)continue;
  const a=factWords(text),b=factWords(candidate);
  if(!sameSet(a.facts,b.facts))continue;
  const wordsA=lowerWords(text),wordsB=lowerWords(candidate);
  // A sector word written with a capital ("Bridal") is not a proper name.
  if(![...a.names].every(n=>nameWords.has(n)||wordsB.has(n))||![...b.names].every(n=>nameWords.has(n)||wordsA.has(n)))continue;
  return {question:candidate,score:1};
 }
 return null;
}

// The pre-answered questions for a workspace, cached against the evidence fingerprint.
const cache=new Map<string,{fingerprint:string,questions:string[],at:number}>();
const CACHE_LIMIT=500,MAX_AGE_MS=60*60*1000;
export async function warmCandidates(workspaceId:string,fingerprint:string,load:()=>Promise<string[]>,now=Date.now()){
 const held=cache.get(workspaceId);
 if(held&&held.fingerprint===fingerprint&&now-held.at<MAX_AGE_MS)return held.questions;
 const questions=await load();
 if(cache.size>=CACHE_LIMIT)cache.delete(cache.keys().next().value as string);
 cache.set(workspaceId,{fingerprint,questions,at:now});
 return questions;
}
// 6.1.1: the meaning-match index (meaning-match.ts) is cleared with the warm candidates, so a test or a reset that
// clears one clears both.
const clearHooks=new Set<()=>void>();
export const onWarmCandidatesCleared=(hook:()=>void)=>{clearHooks.add(hook);};
export const clearWarmCandidates=()=>{cache.clear();for(const hook of clearHooks)try{hook();}catch{}};
// RC2.1 speed: the background warm-up has just collected the same list, so it is held at once and the first visitor
// after a publish does not wait for it to be read again. The fingerprint must be read before the list is collected, so
// a list can only ever be held under evidence as old as itself or older (an older fingerprint is simply never asked for).
export function primeWarmCandidates(workspaceId:string,fingerprint:string,questions:string[],now=Date.now()){
 if(!workspaceId||!fingerprint||!Array.isArray(questions))return;
 if(!cache.has(workspaceId)&&cache.size>=CACHE_LIMIT)cache.delete(cache.keys().next().value as string);
 cache.set(workspaceId,{fingerprint,questions,at:now});
}

// 6.1.1 meaning match (meaning-match.ts). When none of the strict tiers above finds a reply, the visitor's message is
// compared by meaning (embeddings) with every instant reply question and alias and every published Conversation Web
// trigger. The embedding score decides which question is closest; these checks decide whether it may be used. Every
// strict safeguard is kept, and two more stop an extra or missing topic from taking the wrong answer:
//  - the visitor's message must be a question (statements carry the visitor's own circumstances), with no digit or @,
//    no word pointing back to something said earlier, and at least one content word;
//  - the saved question must be a question too, with no digit or @, and the same negation;
//  - fact words (months, weekdays, colours, sizes, numbers) must be the same, and proper names must appear on both sides;
//  - extra topic: every content word the visitor adds must already be in one of the matched reply's or step's own
//    questions or aliases (never its answer, which may mention other topics in passing). "How much are your bridesmaid
//    dresses?" does not take the reply for "How much do dresses cost?" unless one of that reply's questions mentions
//    bridesmaids;
//  - missing topic: a content word of the saved question that the visitor did not use must not be a word the business
//    uses in another reply or step (it is what tells those answers apart), and at most one may be missing. "How much
//    are your dresses?" never takes "How much are bridesmaid dresses?".
// The sector words (bridal, wedding, bride for a bridal business) are ignored on both sides, as in paraphraseQuestion.
export function meaningEligible(message:string){
 const text=String(message||'').replace(/\s+/g,' ').trim();
 if(!text||text.length>300||/[\d@]/.test(text)||!questionLike(text,{greeting:true})||BACK_REFERENCE.test(text))return false;
 return matchWords(text).size>0;
}
export function topicWords(text:string,context:Set<string>=new Set()){return paraphraseWords(text,context);}
export function meaningGuard(message:string,candidate:string,{context=new Set<string>(),covered=new Set<string>(),shared=new Map<string,number>()}:
 {context?:Set<string>,covered?:Set<string>,shared?:Map<string,number>}={}):string{
 const text=String(message||''),phrase=String(candidate||'');
 if(!meaningEligible(text))return 'message';
 if(/[\d@]/.test(phrase)||!questionLike(phrase))return 'candidate';
 if(NEGATION.test(text)!==NEGATION.test(phrase))return 'negation';
 const a=factWords(text),b=factWords(phrase);
 if(!sameSet(a.facts,b.facts))return 'facts';
 const nameWords=new Set([...context].map(word=>word.toLowerCase())),wordsA=lowerWords(text),wordsB=lowerWords(phrase);
 if(![...a.names].every(n=>nameWords.has(n)||wordsB.has(n))||![...b.names].every(n=>nameWords.has(n)||wordsA.has(n)))return 'names';
 const asked=paraphraseWords(text,context),saved=paraphraseWords(phrase,context);
 for(const word of asked)if(!saved.has(word)&&!covered.has(word))return 'extra_topic';
 const missing=[...saved].filter(word=>!asked.has(word));
 if(missing.length>1||missing.some(word=>(shared.get(word)||0)>1))return 'missing_topic';
 return '';
}
