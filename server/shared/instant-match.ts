// Instant replies for differently worded common questions (2026.12.02v0.9). Kept answers are stored under the exact
// wording of the question that was pre-answered (Conversation Web phrases from the customer's uploaded examples,
// knowledge FAQ lines and the core list; see answer-warm.ts). A visitor rarely types exactly that wording, so this
// finds the pre-answered question that means the same thing, and the kept answer stored under it is used.
//
// The match is deliberately strict, and errs towards no match (the normal answer path then runs):
//  - both questions are reduced to their content words (filler such as "do you", "offer", "provide" removed, plurals
//    and common endings stemmed, a few synonyms joined: cost/price/how much, booking/appointment...);
//  - the sets must be nearly identical (Dice score of at least 0.8), with at least one content word;
//  - a question with a digit or an @, or a negation that the other does not have, never matches.
// The pre-answered questions are business wording (never visitor text) and are held in memory per workspace,
// refreshed whenever the approved evidence or published setup changes (its fingerprint).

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

export const MATCH_THRESHOLD=0.8;
export function similarQuestion(message:string,candidates:string[],{threshold=MATCH_THRESHOLD}:{threshold?:number}={}){
 const text=String(message||'');
 if(/[\d@]/.test(text))return null;
 const asked=meaningWords(text);if(!asked.size)return null;
 const negated=NEGATION.test(text);
 let best:{question:string,score:number}|null=null;
 for(const candidate of candidates){
  if(NEGATION.test(candidate)!==negated)continue;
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
