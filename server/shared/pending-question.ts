// The outstanding qualification question is the last question actually delivered to the visitor that
// has not been answered. It is stored with its delivered wording and message, so resume and repeat
// requests restore what the visitor saw instead of regenerating or reselecting a question.
export const REPEAT_QUESTION_REQUEST=/\b(?:repeat (?:the |that |your )?question|say (?:that|it) again|ask (?:me )?(?:that |it )?again|what (?:was|is) (?:the|your|that) question|what did you (?:just )?ask)\b/i;
export const QUESTION_REPEAT_LIMIT=20;

export function pendingQuestion(conversation,known={}){
 const pending=conversation?.bd_pending_question;
 if(!pending||typeof pending!=='object'||!pending.key||!String(pending.wording||'').trim())return null;
 if(String(known?.[pending.key]??'').trim())return null;
 if(pending.key==='handoff_interest'&&conversation.bd_handoff==='declined')return null;
 return {key:String(pending.key),wording:String(pending.wording),message_id:String(pending.message_id||''),asked_at:String(pending.asked_at||'')};
}

// A stored question is only restored while the published configuration that asked it still enables it.
export function restoredQuestion(config,pending,{bookingRequested=false}={}){
 if(!pending)return null;
 const base=(config?.questions||[]).find(question=>question.key===pending.key&&question.enabled!==false&&question.collect_in_form!==true);
 if(!base||(bookingRequested&&base.required_mode!=='required_qualification'))return null;
 return {...base,wording:pending.wording};
}

export function pendingRecord(question,messageId,at=new Date()){
 return {key:String(question.key),wording:String(question.wording),message_id:String(messageId||''),asked_at:at.toISOString()};
}

export function repeatRecords(existing,key,messageId,at=new Date()){
 return [...(Array.isArray(existing)?existing:[]),{key:String(key),reason:'visitor_requested_repeat',message_id:String(messageId||''),at:at.toISOString()}].slice(-QUESTION_REPEAT_LIMIT);
}
