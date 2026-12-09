// History is loaded only after the conversation token and workspace have been checked.
export function contextualQuery(question,history) {
 const followUp=/\b(it|its|that|this|those|they|their|them|also|same|one)\b|\b(?:my|our|the) budget\b|\btoo expensive\b|^(and |what about|how about|tell me more|go on|continue|more details|how so)|\b(?:what else|anything else)\b|^(how much|what.*warranty|what.*delivery)/i.test(question);
 const lastReply=history.filter(m=>m.role==='agent').at(-1);
 const clarifying=lastReply?.clarification===true;
 const answersFollowUp=lastReply?.grounded===true&&/\?\s*$/.test(String(lastReply.content||''))&&
  question.trim().split(/\s+/).length<=8&&!/^(?:what|which|when|where|why|who|how|can|could|do|does|is|are)\b/i.test(question);
 if((!followUp&&!clarifying&&!answersFollowUp)||!history.length)return question;
 const visitors=history.filter(m=>m.role==='visitor').slice(-2).map(m=>String(m.content||'').slice(0,350));
 const agent=history.filter(m=>m.role==='agent'&&m.grounded===true).slice(-1).map(m=>String(m.content||'').slice(0,300));
 return [question,...visitors,...agent].join(' ').slice(0,1200);
}

export function businessOverviewQuestion(question:string){
 const text=question.trim().replace(/[?.!]+$/,'').replace(/[, ]+please$/i,'')
  .replace(/^(?:(?:okay|ok|so)[, ]+)?(?:(?:i (?:just )?(?:want|wanted) to know|(?:can|could|would) you tell me) )?/i,'')
  .replace(/ as a business$/i,'')
  .replace(/\b(?:your|the) (?:business|company|boutique|shop|store) (?:offers|provides|sells|has)$/i,'do you offer')
  .replace(/\bdoes (?:your|the) (?:business|company|boutique|shop|store) (?:offer|provide|sell|have)$/i,'do you offer');
 return /^(?:what (?:exactly )?(?:do you |you )(?:do|offer|provide|sell)|what does (?:the )?(?:company|business) do|tell me about (?:the )?(?:company|business)|who are you|(?:what(?: (?:kind|sort) of)?|which) (?:services(?: and products)?|products(?: and services)?|options|types of appointments) (?:(?:do you |you )(?:offer|provide|have|sell)|are available)(?: (?:on|at|through) (?:the |your )?[\w -]{1,60})?)$/i.test(text);
}
export function conversationalReply(question,businessName='') {
 const clean=question.toLowerCase().replace(/[!?.]/g,'').trim();
 const topic=clean.replace(/^(?:okay|ok|right|so)[, ]+/, '').replace(/^so[, ]+/,'');
 if(/^(?:why am i (?:talking|speaking) (?:to|with) you|why am i chatting with you|who am i talking to|what can you help (?:me )?with)$/.test(topic)){
  return 'I’m '+(businessName?'the AI assistant for '+businessName:'the AI assistant')+'. I can answer questions about the business and help you work out the next step.';
 }
 if(/^(?:anything else|what else)$/.test(topic))return 'What would you like to find out next?';
 if(/^(?:that answers (?:it|my question)|i(?:’|'| a)m (?:all )?set|that(?:’|')s (?:everything|all i needed))(?:,? (?:thanks|thank you))?$/.test(topic))return 'Glad I could help.';
 if(/^(thanks|thank you|thank you very much|cheers)$/.test(clean))return "You're welcome. What else would you like to know?";
 if(/^(hi|hello|hey|good morning|good afternoon)$/.test(clean))return 'Hello, what can I help you with today?';
 if(/^(bye|goodbye|that is all|that's all)$/.test(clean))return 'Thank you for speaking with me. You can come back whenever you have another question.';
 return '';
}

// This states the assistant's authority, never a business's discount policy.
// Published promotions must still be answered from their approved evidence.
export function priceAuthorityReply(question){
 const text=String(question||'').toLowerCase().replace(/[’']/g,'');
 if(/\b(?:do not|dont|not asking (?:you )?to|no need to)\b.{0,45}\b(?:discount|reduce|lower|cut|drop|waive|match|beat)\b/.test(text))return '';
 const reduction=/\b(?:reduce|lower|cut|drop|discount|waive|match|beat)\b.{0,60}\b(?:price|quote|rate|cost|fee|percent|per cent|off)\b/.test(text)||/\b(?:knock|take)\b.{0,30}\boff\b.{0,30}\b(?:price|quote|rate|cost|fee)\b/.test(text);
 const directDiscount=/\b(?:can|could|would|will) you\b.{0,35}\b(?:give|offer|apply|do)\b.{0,25}\b(?:discount|better price|better rate|deal)\b/.test(text)||/\b(?:give|offer) me\b.{0,20}\b(?:discount|better price|better rate)\b/.test(text);
 if(!reduction&&!directDiscount)return '';
 if(/^(?:what|which|why|when|do you|does|is|are)\b/.test(text))return '';
 return 'I can’t authorise a price reduction or change a quote. I can help you compare the published options.';
}

// Expand ordinary prose only: never rewrite an address, a link, or an identifier.
export function fullConversationWords(text){
 const days={mon:'Monday',tue:'Tuesday',tues:'Tuesday',wed:'Wednesday',thu:'Thursday',thur:'Thursday',thurs:'Thursday',fri:'Friday',sat:'Saturday',sun:'Sunday'};
 const months={jan:'January',feb:'February',mar:'March',apr:'April',jun:'June',jul:'July',aug:'August',sep:'September',sept:'September',oct:'October',nov:'November',dec:'December'};
 return String(text).split(/(https?:\/\/[^\s]+|[\w.+-]+@[\w.-]+\.[a-z]{2,})/gi).map((part,index)=>index%2?part:part.replace(/\b(Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)\.?(?=,?\s+\d{1,2}\b)/gi,(_m,day)=>days[day.toLowerCase()]).replace(/\b(\d{1,2}(?:st|nd|rd|th)?\s+)(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?(?=\b|\s|$)/gi,(_m,day,month)=>day+months[month.toLowerCase()]).replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?(?=\s+\d{1,2}\b)/gi,(_m,month)=>months[month.toLowerCase()]).replace(/\betc\./gi,'and so on').replace(/\be\.g\./gi,'for example').replace(/\bi\.e\./gi,'that is').replace(/\bapprox\./gi,'approximately')).join('');
}

// Remove presentation markers without changing approved wording or punctuation.
export function plainConversationText(text){
 return String(text).replace(/^\s{0,3}(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/gm,'')
  .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*/g,(_match,bold,underline,emphasis)=>bold||underline||emphasis)
  .trim();
}

export function conversationTimeFormat(text, format){
 // 09/12 audit: an older saved '24h' or '12h' means the same as '24' or '12'.
 format=String(format||'').trim().toLowerCase().replace(/h$/,'');
 if(format!=='24'&&format!=='12')return text;
 return String(text).split(/(https?:\/\/[^\s]+|[\w.+-]+@[\w.-]+\.[a-z]{2,})/gi).map((part,index)=>{
  if(index%2)return part;
  if(format==='24')return part.replace(/\b(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s*(am|pm)\b/gi,(_match,hour,minute,period)=>{
   const hours=Number(hour)%12+(period.toLowerCase()==='pm'?12:0);
   return String(hours).padStart(2,'0')+':'+(minute||'00');
  });
  return part.replace(/\b(at|from|until|to|between|and)\s+([01]\d|2[0-3]):([0-5]\d)\b(?!\s*(?:am|pm)\b|:)/gi,(_match,connector,hour,minute)=>{
   const hours=Number(hour);
   return connector+' '+(hours%12||12)+(minute==='00'?'':'.'+minute)+(hours<12?'am':'pm');
  });
 }).join('');
}
export function clarificationReply(kind){return kind==='reference'?'Which service or part of our conversation do you mean?':kind==='service'?'Which service would you like help with?':'Could you tell me a little more about what you need help with?';}

export function requestClarification(question,history){
 const clean=String(question).trim().replace(/[?.!]+$/,'');
 if(/^(?:you misunderstood|that is not what i (?:meant|mean)|that's not what i (?:meant|mean)|no that is not what i (?:meant|mean))$/i.test(clean))return clarificationReply('request');
 if(/^(?:help|i need (?:some )?help|i have a question|can you help(?: me)?|i (?:want|need) (?:some )?advice)$/i.test(clean))return clarificationReply('request');
 if(!history.some(item=>item.role==='visitor')&&/\b(?:the )?(?:other|another) (?:option|one|alternative)\b/i.test(clean))return clarificationReply('reference');
 if(!history.some(item=>item.role==='visitor')&&/^(?:what about (?:it|that|this)|how much (?:is|does) (?:it|that|this)(?: cost)?|can (?:it|that|this) .+)$/i.test(clean))return clarificationReply('reference');
 return '';
}
