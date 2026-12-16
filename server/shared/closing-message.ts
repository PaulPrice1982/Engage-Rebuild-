// Engage 6.1.1 (Paul, 16/12/2026): an optional closing message, said once after a visitor completes a request form,
// a booking or a callback request. The business writes it in one of two places:
//   - on a Conversation Web step that ends in an outcome (node.closing_message, published with the web), or
//   - once for the whole workspace on the Instant replies page (Workspace.closing_message.text), used when the
//     completion did not come from a step with its own closing message.
// The step's message wins, then the workspace default. Both blank means nothing is added, exactly as 6.1.
// The business's own wording is used as written: no model sees it or rewrites it. It is never sent after a failed or
// cancelled submission (callers only reach deliverClosing on success), and a conversation gets it at most once: Paul's
// wording is about the conversation ending, so an enquiry and then a booking in the same conversation are closed once
// (Conversation.closing_sent holds the completion that was closed, checked under the conversation's closing lock).
// It is stored as its own assistant message after the confirmation, with turn_trace.closing_message 'step' or
// 'default', and is not billed (billing.ts billableReply).
import {readState} from './conversation-state.ts';
import {tenantCapability} from './capabilities.ts';

export const CLOSING_LIMITS={text:400,sent:20};
// Example wording shown in the editor and the help (Paul's own words).
export const CLOSING_EXAMPLE='It has been great talking to you. We are really excited to help you with your wedding, and we look forward to meeting you in person.';
const WEB_ADDRESS=/\bhttps?:\/\/|\bwww\./i;

// The wording as it will be used: the business's text, trimmed, with line endings made plain. Never rewritten.
export const cleanClosing=(value:any)=>typeof value==='string'?value.replace(/\r\n?/g,'\n').trim():'';

// Why a closing message cannot be saved, in plain words, or '' when it can. Blank is allowed: it switches it off.
export function closingProblem(value:any){
 if(value===undefined||value===null)return '';
 if(typeof value!=='string')return 'The closing message must be text.';
 const text=cleanClosing(value);
 if(!text)return '';
 if(text.length>CLOSING_LIMITS.text)return 'Keep the closing message to '+CLOSING_LIMITS.text+' characters or fewer.';
 if(WEB_ADDRESS.test(text))return 'A closing message cannot include a web address, because it is also spoken aloud on voice calls.';
 return '';
}

// The workspace default, or '' when none is set.
export const defaultClosing=(workspace:any)=>{const text=cleanClosing(workspace?.closing_message?.text);return text&&!closingProblem(text)?text:'';};

// The Conversation Web step the visitor is at (its published, pinned graph), or null.
export function closingStep(workspace:any,config:any,conversation:any){
 const graph=config?.meta?.conversation_web;
 if(!graph||typeof graph!=='object'||!Array.isArray(graph.nodes)||!tenantCapability(workspace,'conversation_web_v1'))return null;
 const node=String((readState(conversation) as any)?.web?.node||'');
 return node?graph.nodes.find((item:any)=>item&&item.id===node)||null:null;
}

// The closing message for a completion: the step's own, else the workspace default, else null.
export function closingFor({workspace,config=null,conversation=null}:{workspace:any,config?:any,conversation?:any}):{text:string,source:'step'|'default'}|null{
 const own=cleanClosing(closingStep(workspace,config,conversation)?.closing_message);
 if(own&&!closingProblem(own))return {text:own,source:'step'};
 const fallback=defaultClosing(workspace);
 return fallback?{text:fallback,source:'default'}:null;
}

// The completion key: one closing per saved request, booking or callback (a revised request is the same completion).
export const closingKey=(kind:'lead'|'callback'|'booking',id:any)=>kind+':'+String(id||'');

// Whether this completion can have a closing message at all, worked out from what the caller already holds (no read,
// no lock). With the pinned config it is closingFor itself; without it, a step's own message needs Conversation Web
// and a position in it, so a workspace with neither and no default does no extra work.
export function closingPossible({workspace,config,conversation}:{workspace:any,config?:any,conversation:any}){
 if(Array.isArray(conversation?.closing_sent)&&conversation.closing_sent.length)return false;
 if(config!==undefined)return !!closingFor({workspace,config,conversation});
 if(defaultClosing(workspace))return true;
 return tenantCapability(workspace,'conversation_web_v1')&&!!String((readState(conversation) as any)?.web?.node||'');
}

// Live voice (v0.131): a call open on the conversation hears about a closing message the moment it is saved, so a form
// sent on screen during the call has its closing said aloud (live-voice.ts). One process, like live-form.ts
// onFormChange; a call in another process finds it on Conversation.closing_last at its next saved reply.
const closingListeners=new Map<string,Set<(closing:any)=>void>>();
export function onClosing(conversationId:string,listener:(closing:any)=>void){
 const set=closingListeners.get(conversationId)||new Set();set.add(listener);closingListeners.set(conversationId,set);
 return ()=>{set.delete(listener);if(!set.size)closingListeners.delete(conversationId);};
}
// The forced Live voice response that says the closing word for word. Tagged as forced, so the call never saves it as
// a reply of its own (live-brain-voice.ts FORCED_METADATA); the closing is already stored as its own message.
export const voiceClosingEvent=(text:string,messageId='')=>({type:'response.create',response:{conversation:'none',input:[],output_modalities:['audio'],tool_choice:'none',
 metadata:{engage:'forced',kind:'closing',...(messageId?{message_id:String(messageId).slice(0,128)}:{})},instructions:'Say exactly the following, word for word, in your usual voice, and nothing else: '+JSON.stringify(String(text||''))}});

// Saves the closing message after the confirmation and returns what the widget shows ({id,text,from}: from is 'step' or
// 'default'; a visitor response never carries a key named source, see visitor-safe.ts), or null when
// there is none or this conversation already had one. Any failure returns null: the saved request is never affected.
export async function deliverClosing(service:any,{workspace,conversation,config,kind,id,channel='text'}:{workspace:any,conversation:any,config?:any,kind:'lead'|'callback'|'booking',id:any,channel?:'text'|'voice'}){
 try{
  if(!workspace?.id||!conversation?.id||!id||conversation.workspace_id!==workspace.id)return null;
  // No closing message can apply: return before taking the lock or reading anything.
  if(!closingPossible({workspace,config,conversation}))return null;
  const {atomic}=await import('../runtime/store.ts');
  const key=closingKey(kind,id);
  const closing=await atomic('closing:'+conversation.id,async()=>{
   const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>null);
   if(!fresh||fresh.workspace_id!==workspace.id)return null;
   const sent=Array.isArray(fresh.closing_sent)?fresh.closing_sent.map(String):[];
   // Once per conversation, whichever completion came first.
   if(sent.length)return null;
   let pinned=config;
   if(pinned===undefined){const {handoffConfig}=await import('./handoff.ts');pinned=await handoffConfig(service,workspace,fresh).catch(()=>null);}
   const chosen=closingFor({workspace,config:pinned,conversation:fresh});
   if(!chosen)return null;
   // Stored a moment after the confirmation, so it always sorts below it in the transcript.
   await new Promise(resolve=>setTimeout(resolve,2));
   const record=await service.entities.Message.create({conversation_id:fresh.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:chosen.text,
    sources:[],grounded:true,closing_message:chosen.source,turn_trace:{version:2,engine:'closing',channel,delivery:'closing_message',closing_message:chosen.source,completion:kind}});
   await service.entities.Conversation.update(fresh.id,{closing_sent:[...sent,key].slice(-CLOSING_LIMITS.sent),closing_last:{id:String(record.id),text:chosen.text,channel,at:new Date().toISOString()}});
   return {id:String(record.id),text:chosen.text,from:chosen.source};
  });
  if(closing)for(const listener of closingListeners.get(conversation.id)||[])try{listener({...closing,channel});}catch{}
  return closing;
 }catch{return null;}
}

// Voice: the closing is said once, after the confirmation, and never across it.
//  - When the server speaks the reply itself (Live voice and the speech engine call conversationTurn with an answer
//    hook or a settleConfirmation control), it is joined to the end of the spoken confirmation, so it is one utterance;
//    the widget shows it as its own bubble (src/lib/closingMessage.js replyBubbles).
//  - Otherwise (the spoken voice path in the browser) it goes as the reply's nextStep, which the browser plays only
//    after the confirmation has finished and skips if the visitor spoke over it (useVoiceConversation).
export const serverSpeaksReply=(control:any)=>!!control&&(typeof control.onAnswerReady==='function'||Object.prototype.hasOwnProperty.call(control,'settleConfirmation'));
export function voiceClosingReply(reply:any,closing:{id:string,text:string,from:string}|null,{serverSpeaks=false}:{serverSpeaks?:boolean}={}){
 if(!closing?.text)return reply;
 const answer=String(reply?.answer||'').trim();
 if(serverSpeaks)return {...reply,answer:answer.endsWith(closing.text)?answer:(answer+' '+closing.text).trim(),closing:{...closing,joined:true}};
 return {...reply,closing,nextStep:{messageId:closing.id,text:closing.text,spoken:closing.text,closing:closing.from}};
}
