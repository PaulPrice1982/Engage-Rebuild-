// Instant replies for differently worded common questions (2026.12.02v0.9). Kept answers are stored under the exact
// wording of the question that was pre-answered (Conversation Web phrases from the customer's uploaded examples,
// knowledge FAQ lines and the core list; see answer-warm.ts). A visitor rarely types exactly that wording, so this
// finds the pre-answered question that means the same thing, and the kept answer stored under it is used.
//
// The match is deliberately strict, and errs towards no match (the normal answer path then runs):
//  - both questions are reduced to their content words (filler such as "do you", "offer", "provide" removed, plurals
//    and common endings stemmed, a few synonyms joined: cost/price/how much, booking/appointment...);
//  - the sets must be nearly identical (Dice score of at least 0.8), with at least one content word;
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
export function meaningWords(text:string){
 const out=new Set<string>();
 // "how much" is a price question; the words themselves are filler.
 if(/\bhow much\b/i.test(text))out.add('price');
 for(const raw of String(text||'').toLowerCase().replace(/['’`]/g,'').match(/[\p{L}]+/gu)||[]){
  if(FILLER.has(raw))continue;
  const mapped=SYNONYMS[raw]||stem(raw);
  if(mapped.length>=3&&!FILLER.has(mapped))out.add(SYNONYMS[mapped]||mapped);
 }
 return out;
}

// A question: it ends with a question mark or opens with a question word. Shared with answer-warm.ts, so only
// questions are ever pre-answered.
const QUESTION_OPENING=/^(?:what|whats|how|why|where|wheres|when|which|who|whos|whom|whose|do|does|did|is|isnt|are|arent|can|cant|could|would|will|should|shall|may|might|have|has|was|were|am)\b/;
export function questionLike(text:any){
 const clean=String(text||'').trim();
 if(!clean)return false;
 if(/\?\s*$/.test(clean))return true;
 return QUESTION_OPENING.test(clean.toLowerCase().replace(/['’`]/g,'').replace(/^[^\p{L}]+/u,''));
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

export const MATCH_THRESHOLD=0.8;
export function similarQuestion(message:string,candidates:string[],{threshold=MATCH_THRESHOLD}:{threshold?:number}={}){
 const text=String(message||'');
 if(/[\d@]/.test(text)||!questionLike(text))return null;
 const asked=meaningWords(text);if(!asked.size)return null;
 const negated=NEGATION.test(text);
 let best:{question:string,score:number}|null=null;
 for(const candidate of candidates){
  if(/[\d@]/.test(String(candidate||''))||!questionLike(candidate))continue;
  if(NEGATION.test(candidate)!==negated)continue;
  if(!factsAgree(text,candidate))continue;
  const words=meaningWords(candidate);if(!words.size)continue;
  let shared=0;for(const word of asked)if(words.has(word))shared++;
  const score=2*shared/(asked.size+words.size);
  if(score>=threshold&&(!best||score>best.score))best={question:candidate,score};
 }
 return best;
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
export const clearWarmCandidates=()=>cache.clear();
