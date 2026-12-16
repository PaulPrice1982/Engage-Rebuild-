// Engage 6.1.1: the optional closing message the business writes, said once after a visitor completes a request form,
// a booking or a callback (server/shared/closing-message.ts decides which one and saves it). Pure helpers, so they
// are tested without a browser.
export const CLOSING_LIMIT=400;
export const CLOSING_EXAMPLE='It has been great talking to you. We are really excited to help you with your wedding, and we look forward to meeting you in person.';
// The step outcomes that end in something the visitor completes: a booking (or the request form when times are not
// offered) and a callback request. A booking link is followed on another site, so it has no completion here.
export const CLOSING_OUTCOMES=new Set(['calendar','callback_request']);
const WEB_ADDRESS=/\bhttps?:\/\/|\bwww\./i;

// The same rule as the server, so the editor can say so before saving.
export function closingProblem(value){
 const text=String(value??'').trim();
 if(!text)return '';
 if(text.length>CLOSING_LIMIT)return 'Keep the closing message to '+CLOSING_LIMIT+' characters or fewer.';
 if(WEB_ADDRESS.test(text))return 'A closing message cannot include a web address, because it is also spoken aloud on voice calls.';
 return '';
}

// The closing bubble to add after a confirmation: none when there is no closing message or it is already shown.
export function closingBubble(previous,closing){
 if(!closing?.text)return [];
 if(closing.id&&(previous||[]).some(message=>message?.closingId===closing.id))return [];
 return [{role:'agent',content:String(closing.text),closingId:closing.id||'',closing:closing.from||''}];
}

// A spoken reply where the server joined the closing to the confirmation (so it is said once, after it): the
// confirmation and the closing are still shown as two bubbles.
export function replyBubbles(reply){
 const answer=String(reply?.answer??''),closing=reply?.closing;
 if(!closing?.joined||!closing.text)return {answer:reply?.answer,closing:null};
 const text=String(closing.text);
 return {answer:answer.endsWith(text)?answer.slice(0,answer.length-text.length).trim():answer,closing};
}
