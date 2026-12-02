// CH05 approved-wording delivery: split an already validated answer into complete speakable units so the
// first unit can be synthesised and played while later units are prepared. The words are never changed:
// joining the segments reproduces the answer. A condition, exclusion, price qualification or caveat is
// always kept in the same unit as the claim it qualifies, so an interruption can never leave a price
// heard without its conditions.
export const SEGMENT_TARGET=220;

const ABBREVIATIONS=/\b(?:Mr|Mrs|Ms|Dr|Prof|St|Ltd|Co|Inc|No|approx|incl|excl|e\.g|i\.e|etc|vs)\.$/i;
// A sentence that qualifies the previous one belongs with it.
const QUALIFIER=/^(?:but|however|although|though|except|excluding|excludes|exclusive of|plus|including|includes|inclusive of|subject to|unless|only|provided|providing|as long as|where|if|this (?:excludes|includes|does not include|is subject|applies|price|fee|cost)|these (?:exclude|include|apply)|that (?:excludes|includes|price|fee)|prices?|fees?|costs?|vat|terms|conditions|eligibility|availability|minimum|maximum|delivery|installation)\b/i;
const QUALIFYING_TERMS=/\b(?:vat|excl|exclud|inclusive|plus|from|starting|subject to|conditions? apply|terms apply|minimum|maximum|per (?:hour|day|month|year|person|session)|eligible|eligibility)\b/i;
export const MONEY=/[£$€]\s?\d|\b\d+(?:\.\d+)?\s?(?:pounds|gbp|percent|%)/i;
// True when a sentence qualifies the one before it (a condition, exclusion, price qualification or caveat),
// so the two must be delivered as one unit. Shared with sentence-release.ts.
export function qualifiesPrevious(previous:string,sentence:string){
 return QUALIFIER.test(sentence)||(MONEY.test(previous)&&QUALIFYING_TERMS.test(sentence)&&!MONEY.test(sentence))||sentence.length<24;
}

function sentences(paragraph:string){
 const out:string[]=[];let start=0;
 const re=/[.!?]+["”’)]*(?=\s+)/g;let match;
 while((match=re.exec(paragraph))){
  const end=match.index+match[0].length;
  const candidate=paragraph.slice(start,end);
  if(ABBREVIATIONS.test(candidate.trim())||/\d\.$/.test(candidate)&&/^\s+\d/.test(paragraph.slice(end)))continue;
  out.push(candidate.trim());start=end;
 }
 const rest=paragraph.slice(start).trim();if(rest)out.push(rest);
 return out;
}

export function speechSegments(text:string,target=SEGMENT_TARGET){
 const paragraphs=String(text||'').split(/\n\s*\n|\n/).map(part=>part.replace(/\s+/g,' ').trim()).filter(Boolean);
 const units:string[]=[];
 for(const paragraph of paragraphs){
  for(const sentence of sentences(paragraph)){
   const previous=units.at(-1);
   const qualifies=previous!==undefined&&qualifiesPrevious(previous,sentence);
   if(qualifies)units[units.length-1]=previous+' '+sentence;
   else units.push(sentence);
  }
 }
 // Combine short neighbours to avoid choppy delivery, without exceeding the target. Never split a unit.
 const segments:string[]=[];
 for(const unit of units){
  const last=segments.at(-1);
  if(last!==undefined&&last.length+1+unit.length<=target&&last.length<80)segments[segments.length-1]=last+' '+unit;
  else segments.push(unit);
 }
 return segments;
}

export const sameWords=(a:string,b:string)=>String(a||'').replace(/\s+/g,' ').trim()===String(b||'').replace(/\s+/g,' ').trim();
