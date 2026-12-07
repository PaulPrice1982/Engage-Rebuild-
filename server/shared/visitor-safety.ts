// UX-06 user control and REG-05 sensitive and vulnerable users (Master Requirements v1.0).
// Plain text checks only: no model call, so they add no measurable time to a reply. Each returns a category, never the
// visitor's words, so what is recorded about a sensitive turn is the category alone (minimal data).

// UX-06: a request to stop. "stop", "please stop", "stop asking" end prompting; in voice they also end the microphone.
const STOP=/^\s*(?:(?:please|ok(?:ay)?|just|can you|could you)[ ,]+)?(?:stop|stop it|stop now|stop talking|stop asking(?: me)?(?: questions)?|stop please|that'?s enough|enough|be quiet|shut up|end (?:the )?(?:chat|call|conversation)|leave me alone|go away)(?:[ ,]+(?:please|now|thanks|thank you))?[\s.!]*$/i;
// A soft decline with nothing pending ("no thanks", "not now") is honoured as "do not prompt me again".
const DECLINE=/^\s*(?:no|nope|nah)?[ ,]*(?:no thanks|no thank you|not now|not today|not interested|i'?m not interested|i'?m just looking|just looking|just browsing|i'?m just browsing)[\s.!]*$/i;
export function stopRequest(text:string):''|'stop'|'decline'{
 const value=String(text||'').replace(/[’]/g,"'");
 if(STOP.test(value))return 'stop';
 if(DECLINE.test(value))return 'decline';
 return '';
}
export const STOP_REPLY='Okay, I’ll stop here. I won’t ask you anything else. If you need anything later, type a message or choose Talk to a person.';
export const DECLINE_REPLY='No problem. I won’t ask you any more questions. Ask me anything whenever you like, or choose Talk to a person.';

// REG-05: signals that a visitor may be in distress, a minor, at risk of exploitation, or asking for an adjustment.
// Each route is a safe escalation: a calm reply, the option of a person, no selling and no further qualification.
export type SafeguardingCategory='distress'|'minor'|'exploitation'|'accessibility';
const SIGNALS:Array<[SafeguardingCategory,RegExp]>=[
 ['distress',/\b(?:kill(?:ing)? myself|end (?:my|it all|my own) life|suicid(?:e|al)|self[- ]harm|hurt(?:ing)? myself|don'?t want to (?:live|be alive|be here anymore)|can'?t (?:go on|cope|take (?:it|this) any ?more)|want to die|i'?m in danger|being abused|domestic (?:abuse|violence))\b/i],
 ['minor',/\b(?:i'?m|i am|im) (?:only )?(?:1[0-7]|[5-9]|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)(?:(?: years old| yrs? old| y\/?o)\b|(?=\s*(?:$|[.,!?;]|and\b|but\b|so\b)))|\b(?:i'?m|i am) (?:still )?(?:at|in) (?:primary|secondary) school\b|\b(?:i'?m|i am) under (?:18|eighteen|age)\b/i],
 ['exploitation',/\b(?:someone|somebody|he|she|they|my (?:partner|carer|son|daughter|boyfriend|girlfriend|husband|wife)) (?:is|are|keeps) (?:forcing|making|pressuring|pressurising|threatening) me\b|\b(?:being|been) (?:forced|pressured|pressurised|threatened|scammed|coerced) (?:to|into)\b|\b(?:told|made) me to (?:send|transfer|pay) (?:money|my savings)\b/i],
 ['accessibility',/\b(?:i'?m|i am) (?:deaf|blind|partially sighted|hard of hearing|dyslexic|visually impaired)\b|\bi (?:have|live with) (?:a disability|dementia|a learning disability|a brain injury)\b|\b(?:struggle|find it hard) to (?:read|hear|type|understand)\b/i],
];
export function safeguardingSignal(text:string):SafeguardingCategory|''{
 const value=String(text||'').replace(/[’]/g,"'");
 for(const [category,pattern] of SIGNALS)if(pattern.test(value))return category;
 return '';
}
export const SAFEGUARDING_REPLIES:Record<SafeguardingCategory,string>={
 distress:'I’m sorry you’re going through this. I’m an AI assistant and can’t help with this safely, but people can. If you are in immediate danger, call 999. You can talk to Samaritans at any time, free, on 116 123. If you would like someone from this business to contact you, choose Talk to a person.',
 minor:'Thanks for telling me. I can share general information, but I can’t take personal details or arrange anything for someone under 18. Please ask a parent, guardian or another adult you trust to contact the business with you.',
 exploitation:'Thank you for telling me. You do not have to pay, sign or agree to anything today. If you are in danger, call 999. If you would like someone from this business to contact you, choose Talk to a person, and nothing else will be asked of you.',
 accessibility:'Thank you for letting me know. Take as long as you need, and tell me if I should keep answers shorter or simpler. If you would prefer to speak to someone, choose Talk to a person and the team can contact you in the way that suits you.',
};
