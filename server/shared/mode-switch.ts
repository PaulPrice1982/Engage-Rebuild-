// CH06 channel handover. Text and voice are transports for one conversation. A switch stops old output,
// settles input already spoken, records the switch on the shared record and acknowledges the state the
// new channel continues from. It never starts a new conversation and never restarts the greeting.
import {readState} from './conversation-state.ts';
import {pendingQuestion} from './pending-question.ts';
import {welcomeBack} from './visitor-memory.ts';
export const CHANNELS=['text','voice'] as const;
export const SWITCH_SETTLE_MS=4000;
export const CONTINUATION_OPENING='I’m listening. Go ahead whenever you’re ready.';

// Voice that starts part-way through a conversation continues it: an open request form asks its current
// question, an outstanding question is asked as it was delivered, otherwise a short listening prompt.
// Only a conversation with no messages gets the configured greeting. Recommendation 8: when consented memory was
// applied to this new conversation, the greeting is preceded by "Welcome back. Last time you asked about ...".
export function voiceOpening(conversation:any,{formQuestion='',greeting='',known={}}:any={}){
 if(formQuestion)return formQuestion;
 if(!(Number(conversation?.message_count)>0)){const recalled=welcomeBack(String(conversation?.memory_recall?.need||''));return recalled?(recalled+' '+String(greeting||'')).trim():greeting;}
 const outstanding=pendingQuestion(conversation,known);
 return outstanding?.wording||CONTINUATION_OPENING;
}

// Work that has started and whose outcome the new channel must not repeat or contradict.
export function pendingOperation(conversation:any){
 const form=conversation?.voice_form;
 const attempt=[...(Array.isArray(conversation?.action_attempts)?conversation.action_attempts:[])].reverse().find((item:any)=>['running','unknown','pending'].includes(item.status));
 if(attempt)return {kind:attempt.action,status:attempt.status,attempt_id:attempt.id};
 if(form&&['submitting','availability'].includes(form.phase))return {kind:form.phase==='submitting'?'request_submission':'availability_check',status:'running'};
 return null;
}

// Record the switch as an event on the shared record so later turns, traces and support can see it.
export function recordSwitch(previous:any,{from,to,status,at=new Date().toISOString(),outputGeneration=0}:any){
 const state=readState({conversation_state:previous});
 state.sequence=(Number(state.sequence)||0)+1;
 state.events=[...state.events,{seq:state.sequence,type:'channel_switch',from,to,status,output_generation:outputGeneration,at}].slice(-200);
 state.state_version=(Number(state.state_version)||0)+1;
 return state;
}
