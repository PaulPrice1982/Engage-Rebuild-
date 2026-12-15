// Build six: delivering a next-step message in a turn (typed checked answers, Live typed, Live voice and spoken turns
// through converseWithAgent). The choice is pure (next-step-messages.ts chooseNextStep, no database read and no model
// call); this module saves the message as its own assistant bubble after the answer, with its metadata, and returns the
// conversation fields and the payload the widget shows. Nothing here is sent to a model.
import {spokenMatches} from './spoken-address.mjs';
import {chooseNextStep,nextStepMetadata,nextStepPayload,spokenNextStep,nextStepTraceLine} from './next-step-messages.ts';

// A form, booking or payment step is open on this conversation (as stored).
export function stepOpen(conversation:any){
 const pending=!conversation?.lead_id&&!(Array.isArray(conversation?.callback_request_ids)&&conversation.callback_request_ids.length);
 return (pending&&['details_required','finding_time'].includes(String(conversation?.bd_state||''))&&conversation?.bd_handoff==='accepted')
  ||conversation?.live_form?.status==='open'
  ||(!!conversation?.voice_form&&typeof conversation.voice_form==='object'&&!!conversation.voice_form.phase&&conversation.voice_form.phase!=='complete')
  ||conversation?.commerce_active===true;
}
// This turn opened a form, a booking step or a booking button.
export const stepOpenedNow=(bd:any)=>!!(bd&&(bd.detailsRequired||bd.bookingLink||bd.calendarReady||bd.booking||['details_required','finding_time','link_offered'].includes(String(bd.state||''))));

export function planNextStep({workspace,conversation,text,channel='text',turn=0,includeDrafts=false,now=Date.now(),formOpen=false}:{workspace:any,conversation:any,text:string,channel?:string,turn?:number,includeDrafts?:boolean,now?:number,formOpen?:boolean}){
 const choice:any=chooseNextStep(workspace,conversation,text,{now,channel,turn,includeDrafts,formOpen:formOpen||stepOpen(conversation)});
 return {...choice,fires:!!choice.message,trace:nextStepTraceLine(choice)};
}
// The record of what was matched, without this turn's send (used when the send was stopped after the answer).
export const withoutSend=(plan:any)=>plan&&plan.fires?{...plan,fires:false,message:null,state:{...plan.state,sent:(plan.state?.sent||[]).slice(0,-1)},
 reason:'Matched '+plan.message.name+', but a form or booking step took this turn.'}:plan;
// Whether a due next-step message may follow this turn's reply, by how the turn was answered. The same on every path
// (typed, converse and Live): it fires whether or not the knowledge answered the question ("Are you open over
// Christmas?" still gets the Christmas hours message), but never after a repeated question, a handover or request
// step, a person taking over or a refused instruction. The other firing rules (forms, declines, gaps) apply as well.
const NO_NEXT_STEP_AFTER=new Set(['repeat_question','handoff','handoff_declined','handoff_unavailable','person_in_control','policy_refused','request_form','booking_action']);
export const nextStepAfter=(answerStatus:any)=>!NO_NEXT_STEP_AFTER.has(String(answerStatus||''));

// The conversation fields this turn changes (what was sent and the matching counts), or nothing.
export function nextStepFields(plan:any,fired:boolean){
 if(!plan)return {};
 if(fired)return {next_step_state:plan.state};
 const kept=withoutSend(plan);
 return kept.changed?{next_step_state:kept.state}:{};
}

// Saves the next-step message (after the answer, so it is always shown below it) and returns the widget payload.
export async function saveNextStep(service:any,{workspace,conversation,plan,channel='text'}:{workspace:any,conversation:any,plan:any,channel?:string}){
 // The answer was saved a moment ago: the next-step message is always stored after it, never in the same millisecond.
 await new Promise(resolve=>setTimeout(resolve,2));
 const record=await service.entities.Message.create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:plan.message.message,
  sources:[],grounded:true,next_step:nextStepMetadata(plan),spoken_text:spokenNextStep(plan.message),
  turn_trace:{version:2,engine:'next_step',channel,delivery:'next_step_message',next_step:{id:plan.message.id,version:plan.message.version}}});
 return {record,payload:nextStepPayload(plan,record.id)};
}

// Live voice: the voice model is asked to say the spoken line word for word, as an out-of-band response once the reply
// has finished playing. Nothing makes the model obey, so what it actually said (the response's output transcript) is
// compared afterwards and recorded on the stored message as next_step.spoken_match (heardVoiceNextStep). It is tagged
// as a forced reply, so the call's brain never saves it as a reply of its own (live-brain-voice.ts FORCED_METADATA).
export const voiceNextStepEvent=(spoken:string,messageId='')=>({type:'response.create',response:{conversation:'none',input:[],output_modalities:['audio'],tool_choice:'none',
 metadata:{engage:'forced',kind:'next_step',...(messageId?{message_id:String(messageId).slice(0,128)}:{})},instructions:'Say exactly the following, word for word, in your usual voice, and nothing else: '+JSON.stringify(String(spoken||''))}});

// Live voice keeps its own count of the visitor's turns in a call (spoken turns do not move input_revision). The turn
// recorded for a send is the conversation's input_revision, so typed chat after the call still keeps the gap.
// The words the voice model said in a finished response: its output transcript.
export const responseTranscript=(response:any)=>(Array.isArray(response?.output)?response.output:[]).flatMap((item:any)=>Array.isArray(item?.content)?item.content:[])
 .map((part:any)=>String(part?.transcript??part?.text??'')).join(' ').replace(/\s+/g,' ').trim();
// A finished next-step response: compares what was said with the spoken line, after normalising (case, punctuation,
// spacing), and records the result on the stored next-step message. Returns the result, or null for any other event.
export async function heardVoiceNextStep(event:any,{store,expected}:{store:(name:string)=>any,expected:(messageId:string)=>string|undefined}){
 if(event?.type!=='response.done'||event.response?.metadata?.kind!=='next_step')return null;
 const messageId=String(event.response.metadata.message_id||'');const spoken=messageId?expected(messageId):undefined;
 if(!messageId||spoken===undefined)return null;
 const heard=responseTranscript(event.response);
 const spoken_match=event.response.status==='completed'&&spokenMatches(spoken,heard);
 const row=await store('Message').get(messageId).catch(()=>null);
 if(row)await store('Message').update(messageId,{next_step:{...(row.next_step||{}),spoken_match,spoken_heard:heard.slice(0,600)},
  ...(row.turn_trace&&typeof row.turn_trace==='object'?{turn_trace:{...row.turn_trace,next_step:{...(row.turn_trace.next_step||{}),spoken_match}}}:{})});
 return {messageId,spoken_match,heard};
}

export function createVoiceNextStep({workspace,conversation,store,lock,service,formOpen,send,voiceState,visitorAt,channel='voice'}:{
 workspace:()=>any,conversation:any,store:(name:string)=>any,lock:(key:string,work:()=>Promise<any>)=>Promise<any>,service:any,formOpen:()=>boolean,
 send:(event:any)=>void,voiceState:()=>string|null,visitorAt:()=>number,channel?:string}){
 let turns=0,sentAt:number|null=null;
 const speaking=new Map<string,string>();
 const speakWhenFree=(spoken:string,heardAt:number,messageId:string,tries=0)=>{
  if(visitorAt()!==heardAt)return;
  if(['speaking','thinking','preparing'].includes(String(voiceState()||''))&&tries<40){const retry=setTimeout(()=>speakWhenFree(spoken,heardAt,messageId,tries+1),250);(retry as any).unref?.();return;}
  send(voiceNextStepEvent(spoken,messageId));};
 const next=async(text:string)=>{
  turns++;
  const current=workspace();
  let payload:any=null;
  await lock('conversation:'+conversation.id,async()=>{
   const fresh=await store('Conversation').get(conversation.id);if(!fresh)return;
   const base=Number(fresh.input_revision)||0;
   const turn=sentAt===null?base+turns:base+(turns-sentAt);
   const plan=planNextStep({workspace:current,conversation:fresh,text,channel,turn,formOpen:formOpen()});
   if(!plan.fires){if(plan.changed)await store('Conversation').update(conversation.id,{next_step_state:plan.state});return;}
   const state={...plan.state,sent:plan.state.sent.map((s:any,i:number,all:any[])=>i===all.length-1?{...s,turn:base}:s)};
   const saved=await saveNextStep(service,{workspace:current,conversation,plan,channel});
   await store('Conversation').update(conversation.id,{next_step_state:state,message_count:(Number(fresh.message_count)||0)+1});
   sentAt=turns;payload=saved.payload;});
  if(payload){speaking.set(payload.messageId,payload.spoken);if(speaking.size>8)speaking.delete(speaking.keys().next().value as string);speakWhenFree(payload.spoken,visitorAt(),payload.messageId);}
  return payload;};
 // Called with every event from the voice model: checks a finished next-step response against its spoken line.
 return Object.assign(next,{heard:(event:any)=>heardVoiceNextStep(event,{store,expected:(id:string)=>speaking.get(id)})});
}
