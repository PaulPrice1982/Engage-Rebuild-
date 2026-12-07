// AT50 (v0.7 ops): Engage has no payment or checkout action and the platform never holds a card number. A card number
// a visitor types or says is removed from the message before it is stored, captured as a detail or sent to a model.
// Only digit runs that pass the Luhn check are removed, so phone numbers and references stay as they are.
export const CARD_REMOVED='[card number removed]';
const CARD=/\b(?:\d[ -]?){12,18}\d\b/g;
export function luhnValid(digits:string){if(digits.length<13||digits.length>19)return false;let sum=0,alt=false;for(let i=digits.length-1;i>=0;i--){let n=Number(digits[i]);if(alt){n*=2;if(n>9)n-=9;}sum+=n;alt=!alt;}return sum%10===0;}
export function redactCardNumbers(text:string){return String(text??'').replace(CARD,match=>luhnValid(match.replace(/\D/g,''))?CARD_REMOVED:match);}
