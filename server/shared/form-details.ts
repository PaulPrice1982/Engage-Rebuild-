// Spec v3.2 D3: the assistant never asks for details the on-screen form collects.
//
// In a typed conversation the visitor's name, email and phone are collected by the form on their screen (the callback
// form for "Collect details for my team", the time picker review for a calendar, the business's own page for a link).
// So in text the assistant never asks for them in chat. When the callback form is shown it says once:
// FORM_DETAILS_LINE. Details the visitor types anyway are kept as facts and put into the form for them to check.
// The one-question-at-a-time conversational form is for voice calls only, and since RC2.1 only when the visitor asks to
// give their details aloud; otherwise a call points to the form too (converseWithAgent obeyFormRule).
//
// Everything here is plain string and regular-expression work, so it adds no time to a visitor's reply.

export const FORM_DETAILS_LINE='Please add your details in the form below and I\'ll pass them to the team.';

// v0.7 (product owner, auditor B5): in a ChatGPT Live voice call the assistant never asks for what the on-screen form
// collects either. It points to the form, as typed chat does. RC2.1: so does the older voice path (LIVE_ENGINE=off).
// RC2.1 audit M-RC21-2: a caller may be on voice because the form is hard for them, so the line also says how to give
// the details aloud. The phrase it offers is one asksToSayDetails (shared/live-form.ts) recognises.
export const VOICE_FORM_ALOUD='If you would rather tell me your details, just say "I\'d rather tell you".';
export const VOICE_FORM_LINE='I\'ve put a short form on your screen. Please add your details there and I\'ll pass them to the team. '+VOICE_FORM_ALOUD;
export const VOICE_FORM_CORRECTION='You can add those details in the form on your screen.';
export const LIVE_VOICE_CONTACT_RULE='CONTACT DETAILS (voice call): the visitor\'s name, email address, phone number and anything else the form asks go in the form on their screen. Never ask for any of them aloud, even if a flow step, script, guidance or example says to. When booking_options opens a form, say exactly once: "'+VOICE_FORM_LINE+'" If the visitor says one of these details anyway, save it with record_details so it is put into the form, thank them briefly and do not ask for it or anything else the form collects. If the visitor says they would rather tell you their details (for example "I\'d rather tell you" or "I can\'t see the form"), say "Of course, go ahead." and save each detail they say with record_details; still never ask for a detail by name.';

export type Channel='text'|'voice';
export const channelOf=(value:any):Channel=>value==='voice'?'voice':'text';

// True when the on-screen callback form is shown in place of asking: a typed conversation whose booking method is
// "Collect details for my team" (including the fallbacks to it when a calendar is not live or no link is set).
export const formOnScreen=({channel,method}:{channel:any,method:any})=>channelOf(channel)==='text'&&method==='callback_request';

// A request for the visitor's name, email or phone. Used on the assistant's own wording, never on the visitor's.
const CONTACT=String.raw`(?:full\s+)?name|e-?mail(?:\s+address)?|(?:tele)?phone(?:\s+number)?|mobile(?:\s+number)?|(?:contact|callback|best)\s+(?:number|details|phone|email)|number`;
const ASKS=[
 new RegExp(String.raw`\b(?:what(?:'|’)?s|what\s+is|what\s+are)\s+(?:your|the\s+best)\s+(?:${CONTACT})`,'i'),
 new RegExp(String.raw`\b(?:can|could|may|might)\s+(?:i|we)\s+(?:have|take|get|grab|ask\s+for|collect|note\s+down)\s+(?:your|a|the\s+best|some)\b[^.?!]{0,60}\b(?:${CONTACT})\b`,'i'),
 new RegExp(String.raw`\b(?:can|could|would|will)\s+you\s+(?:give|share|send|tell|provide|let\s+me\s+have|pass\s+on)\b[^.?!]{0,40}\b(?:${CONTACT})\b`,'i'),
 new RegExp(String.raw`\b(?:please\s+)?(?:share|send|give|provide|tell|type|enter)\s+(?:me\s+|us\s+)?(?:your|the\s+best)\b[^.?!]{0,40}\b(?:${CONTACT})\b`,'i'),
 new RegExp(String.raw`\b(?:who\s+am\s+i\s+speaking\s+(?:to|with)|and\s+your\s+name|your\s+name\s+please|best\s+(?:number|email)\s+to\s+reach)\b`,'i'),
 new RegExp(String.raw`\b(?:i(?:'|’)ll|i\s+will|i(?:'|’)d|i\s+would|let\s+me)\s+(?:just\s+)?(?:need|take|get|grab|collect)\s+(?:your|a\s+few|some)\b[^.?!]{0,40}\b(?:${CONTACT}|details)\b`,'i'),
];
// "Please add your details in the form below" points to the form; it is not a question to answer in chat.
const POINTS_TO_FORM=/\b(?:in|on|into|using|via)\s+the\s+(?:form|boxes|fields)\b|\bform\s+below\b/i;
// True when one sentence asks for a contact detail, even if it also mentions the form ("What's your email, or pop it in the form?").
export const sentenceAsksForContact=(sentence:any)=>ASKS.some(pattern=>pattern.test(String(sentence??'')));
export function asksForContactDetails(text:any){
 const value=String(text??'');
 return value.split(/(?<=[.?!])\s+|\n+/).some(sentence=>!POINTS_TO_FORM.test(sentence)&&ASKS.some(pattern=>pattern.test(sentence)));
}

// Removes every sentence that asks for a contact detail and makes sure the form line is said, once. `alreadySaid`
// is true when an earlier reply in this conversation said it, so it is not repeated.
export function formReply(answer:any,{announce=true,alreadySaid=false}:{announce?:boolean,alreadySaid?:boolean}={}){
 const text=String(answer??'').trim();
 const parts=text.split(/(?<=[.?!])\s+|\n+/).map(part=>part.trim()).filter(Boolean);
 const kept=parts.filter(part=>POINTS_TO_FORM.test(part)||!ASKS.some(pattern=>pattern.test(part)));
 const mentioned=kept.some(part=>part.includes(FORM_DETAILS_LINE)||/\bdetails\b[^.?!]*\bform\b/i.test(part));
 if(announce&&!alreadySaid&&!mentioned)kept.push(FORM_DETAILS_LINE);
 return kept.join(' ').trim()||(alreadySaid?'':FORM_DETAILS_LINE);
}

// "My name is Jane Smith", "I'm called Jane", "name's Jane": a name the visitor typed, for the form to prefill.
const NAME_INTRO=/\b(?:my\s+name\s+is|my\s+name(?:'|’)s|name(?:'|’)s|i\s+am\s+called|i(?:'|’)m\s+called|this\s+is|call\s+me)\s+/i;
const NAME=/^([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+){0,3})/;
export function typedName(text:any){
 const value=String(text??''),intro=NAME_INTRO.exec(value);
 if(!intro)return '';
 const match=NAME.exec(value.slice(intro.index+intro[0].length));
 if(!match)return '';
 const name=match[1].replace(/\s+(?:And|My|Email|Phone|Number|Mobile)\b.*$/,'').trim();
 return name.length>=2&&name.length<=100?name:'';
}

// The details the form starts with: what the visitor has already given, for them to check. Values only, never
// shown to the model; an empty object when nothing is known.
export function formPrefill(contacts:any){
 const out:Record<string,string>={};
 for(const key of ['name','email','phone'])if(typeof contacts?.[key]==='string'&&contacts[key].trim())out[key]=contacts[key].trim().slice(0,key==='email'?254:key==='phone'?60:100);
 return out;
}

// The instruction each channel gets about contact details.
export function contactRule(channel:any){
 return channelOf(channel)==='voice'
  ?'CONTACT DETAILS (voice call): there is nothing for the caller to type into, so when booking_options asks you to collect details, ask for their name, then the best email address and phone number, one question at a time, and save each answer with record_details as soon as it is given. Never ask for a detail they have already given.'
  :'CONTACT DETAILS (typed chat): never ask the visitor for their name, email address or phone number in the chat. The form on their screen collects them. When booking_options returns a form, say exactly once: "'+FORM_DETAILS_LINE+'" and do not list the fields. If the visitor types their details anyway, call record_details with them so they are put into the form for the visitor to check, thank them briefly, and do not ask for them again. This rule overrides any script, guidance or example that says to ask for a name, email or phone number.';
}

// Sector and business scripts: a step that says to collect the visitor's name or contact details applies only when
// there is no on-screen form. In a typed chat that step is marked so the assistant does not ask for them in chat.
const SCRIPT_CONTACT=/\b(?:collect|ask\s+for|take|get|capture|request|gather|note)\b[^\n]{0,80}\b(?:name|e-?mail|phone|contact\s+(?:details|number)|telephone|mobile)\b/i;
export const TYPED_CHAT_NOTE='(Typed chat: the on-screen form collects name, email and phone. Do not ask for them in chat; ask only for anything else this step mentions.)';
export function scriptForChannel(script:any,channel:any){
 const text=String(script??'');
 if(channelOf(channel)==='voice'||!text)return text;
 return text.split(/\r?\n/).map(line=>SCRIPT_CONTACT.test(line)&&!line.includes(TYPED_CHAT_NOTE)?line.replace(/\s*$/,' ')+TYPED_CHAT_NOTE:line).join('\n');
}
export const scriptAsksForContact=(script:any)=>String(script??'').split(/\r?\n/).some(line=>SCRIPT_CONTACT.test(line)&&!line.includes(TYPED_CHAT_NOTE));
