// Risk-based answer checking (2026.12.02v0.9). The full AI check of a drafted answer takes about 1.8 s. It always runs
// for anything that could cost a business money or a visitor a wrong decision: prices, amounts, figures, dates and
// times, promises, offers, eligibility, conditions and negations. A plain descriptive answer to a plain question,
// where every sentence closely matches the approved evidence the model selected, is checked here instead, word for word,
// in well under a millisecond. Anything this check is unsure about goes to the full AI check, never the other way round.
// RISK_BASED_CHECKS=off makes every answer take the full AI check again.

export const riskBasedChecksEnabled=(env:any=process.env)=>String(env?.RISK_BASED_CHECKS||'').trim().toLowerCase()!=='off';

// Words that make an answer (or the question) need the full check.
const RISK=/\b(?:free|complimentary|included?|includes|including|inclusive|exclud\w*|guarantee\w*|warrant\w*|refund\w*|discount\w*|offers?|deals?|promotion\w*|voucher\w*|always|never|every|all|only|must|required?|requires|mandatory|cannot|can'?t|won'?t|not|no|none|nothing|don'?t|doesn'?t|isn'?t|aren'?t|unless|except|eligib\w*|qualif\w*|entitle\w*|deposit\w*|price\w*|pric\w*|costs?|fees?|charg\w*|vat|tax\w*|pay\w*|cheap\w*|expensive|budget|finance|instal\w*ments?|terms|conditions|policy|policies|cancel\w*|deadline\w*|weeks?|days?|months?|years?|hours?|minutes?|today|tomorrow|tonight|weekend|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|legal|medical|advice|recommend\w*|best|cheapest|fastest|quickest|safe|safest|risk\w*)\b/i;
const FIGURE=/[\d£€$%]/;
const STOP=new Set('a an and are as at be been but by can could do does for from had has have how i if in into is it its of on or our so than that the their them then there these they this to us was we were what when where which who why will with would you your yours about also any be very just more most some such too'.split(' '));

const stem=(word:string)=>word.replace(/(?:ies)$/,'y').replace(/(?:ing|ed|es|s)$/,'');
const contentWords=(text:string)=>(String(text||'').toLowerCase().match(/[\p{L}]+/gu)||[]).filter(word=>word.length>=3&&!STOP.has(word)).map(stem);

export function lowRiskAnswer({message,answer,evidence,maxSentences=3}:{message:string;answer:string;evidence:string[];maxSentences?:number}){
 const text=String(answer||'').replace(/\s+/g,' ').trim();
 if(!text||!evidence.length)return {ok:false,reason:'empty'};
 if(FIGURE.test(text)||FIGURE.test(String(message||'')))return {ok:false,reason:'figure'};
 if(RISK.test(text)||RISK.test(String(message||''))||/\bhow (?:much|many|long|soon)\b/i.test(String(message||'')))return {ok:false,reason:'risk_word'};
 const sentences=text.split(/(?<=[.!])\s+/).filter(Boolean);
 if(sentences.length>maxSentences)return {ok:false,reason:'length'};
 const source=new Set(evidence.flatMap(contentWords));
 for(const sentence of sentences){
  const used=contentWords(sentence);
  if(used.length<3)return {ok:false,reason:'thin'};
  const covered=used.filter(word=>source.has(word)).length/used.length;
  if(covered<0.8)return {ok:false,reason:'unsupported_words'};
 }
 return {ok:true,reason:'low_risk'};
}
