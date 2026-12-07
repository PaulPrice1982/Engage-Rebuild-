// Commerce v0.7: cheap, synchronous checks run on every turn of a commerce-enabled workspace. They decide whether the
// commerce tools handle a turn at all (so ordinary replies are never slowed by a store call), recognise explicit purchase
// consent, refuse ambiguous consent, and keep card numbers out of the conversation.

const SHOPPING=/\b(?:buy|purchase|order(?:ing)?|basket|cart|checkout|check out|in stock|stock|price|prices|cost|how much|add (?:it|them|one|two|three|\d+)|add (?:the|a|an)\b|remove (?:it|the)|take (?:it|the) out|do you (?:sell|have|stock)|show me|looking for|available in|sizes?|colou?rs?|variants?|delivery|deliver|shipping|my order|order number|order status|where(?:'s| is) my order|track(?:ing)?|quote|total)\b/i;
export function shoppingIntent(text:string){return SHOPPING.test(String(text||''));}

const ORDER_STATUS=/\b(?:where(?:'s| is) my order|order (?:status|number)|track(?:ing)? (?:my )?(?:order|parcel)|has my order|my order)\b/i;
export function orderStatusIntent(text:string){return ORDER_STATUS.test(String(text||''));}

// Explicit consent: a clear instruction to place the order. "Yes" alone, "ok", "sure", "maybe" and questions are not
// consent (PAY-03: no purchase from ambiguous speech). Voice and text use the same rule.
const EXPLICIT=/\b(?:(?:yes|yeah|yep)[,.!]?\s+)?(?:please\s+)?(?:place (?:the|my) order|confirm (?:the|my) order|i confirm(?: the order| my order| the purchase)?|go ahead (?:and )?(?:with the|and place the|and buy|with my) (?:order|purchase|it)|buy (?:it|them|these|this) now|complete (?:the|my) (?:order|purchase)|i agree to (?:buy|pay|the order|the purchase)|pay now)\b/i;
const HEDGE=/\b(?:maybe|not sure|i think|perhaps|might|later|wait|hold on|hang on|don't|do not|not yet|no\b|cancel|how much|what|\?)/i;
export type ConsentReading='explicit'|'ambiguous'|'declined'|'none';
export function readConsent(text:string):ConsentReading{
 const clean=String(text||'').trim();
 if(!clean)return 'none';
 if(/^(?:no|nope|not now|cancel|stop)\b/i.test(clean))return 'declined';
 if(EXPLICIT.test(clean)&&!HEDGE.test(clean.replace(EXPLICIT,'')))return 'explicit';
 if(/^(?:yes|yeah|yep|ok|okay|sure|fine|go on|alright|all right|mm+|uh[- ]?huh|right|sounds good|great|perfect)\b/i.test(clean))return 'ambiguous';
 if(EXPLICIT.test(clean))return 'ambiguous';
 return 'none';
}
export const declinesOffer=(text:string)=>/^(?:no(?: thanks| thank you)?|not (?:for )?now|i'?m ok(?:ay)?|i'?m fine|just the|skip)\b/i.test(String(text||'').trim());

// PAY-02: never accept card details in chat or audio. A 13 to 19 digit run that passes the Luhn check is treated as a
// card number and removed before anything is stored or sent to a model.
export function luhn(digits:string){let sum=0,flip=false;for(let i=digits.length-1;i>=0;i--){let d=Number(digits[i]);if(flip){d*=2;if(d>9)d-=9;}sum+=d;flip=!flip;}return sum%10===0;}
export function containsCardNumber(text:string){
 for(const match of String(text||'').matchAll(/(?:\d[ -]?){13,19}/g)){const digits=match[0].replace(/\D/g,'');if(digits.length>=13&&digits.length<=19&&luhn(digits))return true;}
 return /\b(?:cvv|cvc|security code)\b\D{0,20}\d{3,4}\b/i.test(String(text||''));
}
export function redactCardNumbers(text:string){
 return String(text||'').replace(/(?:\d[ -]?){13,19}/g,match=>{const digits=match.replace(/\D/g,'');return digits.length>=13&&digits.length<=19&&luhn(digits)?'[card number removed]':match;})
  .replace(/\b((?:cvv|cvc|security code)\b\D{0,20})\d{3,4}\b/gi,'$1[removed]');
}

// A quantity spoken or typed: "two", "2", "a couple of" (2). Anything unclear is not a quantity.
const NUMBERS:Record<string,number>={a:1,an:1,one:1,single:1,two:2,pair:2,couple:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
export function quantityIn(text:string){
 const digits=/\b(\d{1,2})\s*(?:x\b|of\b|more\b|\b(?=[a-z]))/i.exec(text)||/\b(?:add|buy|want|order)\s+(\d{1,2})\b/i.exec(text);
 if(digits)return Number(digits[1]);
 const word=/\b(a couple of|a pair of|one|two|three|four|five|six|seven|eight|nine|ten|an?)\b/i.exec(text);
 if(!word)return null;
 const key=word[1].toLowerCase().replace(/^a (couple|pair) of$/,'$1');
 return NUMBERS[key]??null;
}
const words=(text:string)=>String(text||'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').split(/\s+/).filter(word=>word.length>2&&!['the','and','with','for','one','please','add','buy','want','some','that','this','those','these','them'].includes(word));
// How strongly a piece of text names a product or variant: the share of the name's significant words the visitor said.
export function nameScore(text:string,name:string){
 const said=new Set(words(text)),named=words(name);
 if(!named.length)return 0;
 return named.filter(word=>said.has(word)||said.has(word.replace(/s$/,''))||said.has(word+'s')).length/named.length;
}
