export function configuredRequestType(meta={}){
 if(['appointment','callback'].includes(meta.request_type))return meta.request_type;
 return /\b(?:appointment|consultation|meeting|visit)\b/i.test(String(meta.service_label||''))?'appointment':'callback';
}

const APPOINTMENT=/\b(?:appointments?|consultations?|site surveys?|meetings?|visits?|fittings?)\b/i;
const CALLBACK=/\b(?:callbacks?|call backs?|call me|phone me|ring me|give me a call|(?:a|the) (?:phone )?call)\b/i;
const START=/\b(?:book|schedule|arrange|make|set up|request|reserve)\b/i;
const DECLINED=/\b(?:don't|do not|never|not ready to|no longer)\s+(?:(?:want|need) to\s+)?(?:book|schedule|arrange|make|set up|request|reserve)\b/i;

export function schedulingIntent(message){
 const text=String(message||'').trim().replace(/[’‘]/g,"'");
 if(/^(?:how\s+(?:long|much|far)|when\s+(?:should|are|do|is)|what\s+(?:happens|is|are|does)|(?:can|could|how do)\s+(?:i|you)\s+(?:cancel|reschedule|change|move))\b/i.test(text))return '';
 const clauses=text.split(/[.!?;]+|,\s+(?=(?:but|and|i)\b)/i).filter(clause=>!DECLINED.test(clause));
 for(const clause of clauses){
  const appointment=APPOINTMENT.exec(clause),callback=CALLBACK.exec(clause);
  if(appointment&&callback&&callback.index<appointment.index&&!declinesPhoneContact(clause)&&
     (START.test(clause)||/\b(?:call|phone|ring) me\b/i.test(clause)))return 'callback';
  if(appointment&&START.test(clause)&&!/\b(?:cancel|reschedule|change|move)\b.{0,35}\b(?:appointment|booking|fitting|consultation)\b/i.test(clause))return 'appointment';
 }
 for(const clause of clauses){
  if(!CALLBACK.test(clause)||/\b(?:do not|don't|never|can't|cannot|no)\b/i.test(clause))continue;
  if(START.test(clause)||/\b(?:call|phone|ring) me\b/i.test(clause))return 'callback';
 }
 if(clauses.some(clause=>/\b(?:book|schedule|reserve)\s+(?:it\s+|one\s+)?(?:here|online|in (?:this )?chat|through (?:this )?chat)\b/i.test(clause)))return 'appointment';
 return '';
}

export function declinesPhoneContact(message){
 return /\b(?:(?:do not|don't|cannot|can't|would rather not|prefer not to)\s+(?:(?:want|like) to\s+)?(?:call|phone|ring|speak to|talk to)|(?:do not|don't|would rather not)\s+(?:want|need)\s+(?:a\s+)?(?:phone call|call(?: ?back)?))\b/i.test(message);
}

export function bookingRedirect(answer){
 return /\b(?:website|booking (?:page|link)|online scheduler|call (?:the|us)|phone (?:the|us)|ring (?:the|us)|email (?:the|us)|contact (?:the|us))\b/i.test(answer);
}

export function handoffRequestType(config,conversation={},message=''){
 const requested=schedulingIntent(message);
 if(requested)return requested;
 if(/\b(?:appointment|consultation|site survey|survey|meeting|visit)\b/i.test(message))return 'appointment';
 if(/\b(?:callback|call back|call me|phone me)\b/i.test(message))return 'callback';
 return ['appointment','callback'].includes(conversation.guided_request_type)?conversation.guided_request_type:configuredRequestType({request_type:config?.behaviour?.requestType});
}
export function handoffOffer(type,provider,custom=''){
 const question=typeof custom==='string'?custom.trim().split(/[.!]\s+/u).at(-1):'';
 if(/^(?:what|which|when|where|who|why|how|would|could|can|do|does|is|are|should|shall|may|will|have)\b[^?<>\n]*\?$/i.test(question))return question;
 return type==='appointment'?(provider==='internal'?'Would you like to book an appointment with the team?':'Would you like to request an appointment with the team?'):'Would you like the team to call you to discuss this?';
}
