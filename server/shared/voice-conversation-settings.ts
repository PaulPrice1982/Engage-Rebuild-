// Build 6.1 (2026.12.16v0.16): per-workspace conversation behaviour for live voice, aligned to the OpenAI Realtime
// session options (turn detection, threshold, prefix padding, silence duration, idle timeout and the functions the voice
// assistant may call). Stored on the Workspace row as live_voice_conversation, so it is read with the workspace the call
// already loads (runtime/config-cache.ts caches it per workspace and a save clears it): no extra read on session start.
//
// Defaults: nothing is stored until an owner changes something, and only values that differ from the recommended ones
// are stored. With nothing stored the session is built exactly as before this change (live-brain-voice.ts
// liveTurnDetection): loudspeakers use server VAD at threshold 0.6, 300 ms prefix padding and the tuned silence
// (650 ms, or LIVE_VOICE_SILENCE_MS on Dev); headsets use semantic VAD at eagerness high. Reset clears the stored value.
//
// MCP servers: not offered yet (MCP_STATUS below says why). Nothing here stores or returns a secret.
import {PHONE_TURN} from './phone-voice.ts';
export const VOICE_CONVERSATION_FIELD='live_voice_conversation';
export const TURN_MODES=['recommended','server_vad','semantic_vad'] as const;
export const EAGERNESS=['low','medium','high','auto'] as const;
// Sensible ranges. The Realtime API accepts wider ones; outside these the assistant either talks over visitors or
// leaves long silences. idle_timeout_ms is the Realtime API's own range (5 to 30 seconds, server VAD only).
export const LIMITS={
 threshold:{min:0.3,max:0.9,step:0.05},
 prefix_padding_ms:{min:100,max:1000,step:50},
 silence_duration_ms:{min:300,max:1500,step:50},
 idle_timeout_ms:{min:5000,max:30000,step:1000},
} as const;
// The values every workspace uses today. silence_duration_ms is supplied by the caller (liveSpeakerSilenceMs), so the
// Dev trial switch keeps working and the number is defined in one place.
export const RECOMMENDED={mode:'recommended',threshold:0.6,prefix_padding_ms:300,eagerness:'high',idle_timeout_ms:null as number|null};

// The functions the live voice assistant can call today, grouped as an owner thinks of them. Nothing here adds a function:
// each group only names tools that already exist (shared/live-brain.ts TOOLS, shared/live-cards.ts, Detent Actions).
// search_knowledge stays on: without it the assistant cannot check a single fact.
export const DETENT_ACTION_PREFIX='detent_action_';
export const VOICE_FUNCTIONS=[
 {key:'search_knowledge',label:'Look up your approved knowledge',help:'Checks facts such as products, prices, opening hours and policies before answering. Always on.',tools:['search_knowledge'],locked:true},
 {key:'conversation_guidance',label:'Follow your conversation flow',help:'Asks your conversation flow what to ask next.',warning:'If you switch this off, the voice assistant no longer follows your conversation flow, so its pacing and next questions from the flow stop in voice calls.',tools:['conversation_guidance']},
 {key:'record_details',label:'Save details the visitor gives',help:'Saves details such as a wedding date or a name so the visitor is not asked again and your team sees them.',tools:['record_details']},
 {key:'booking_options',label:'Booking and callback options',help:'Shows the visitor how to book an appointment or ask for a callback. It never books or moves a booking by itself.',warning:'If you switch this off, a visitor who asks to book in a voice call is told booking is not available by voice and is pointed to your website or your contact details.',tools:['booking_options'],booking:true},
 {key:'show_pages',label:'Show pages from your website',help:'Shows cards linking to matching pages on your website.',tools:['show_pages']},
 {key:'search_catalogue',label:'Catalogue lookups',help:'Searches your listings, when you have a catalogue.',tools:['search_catalogue']},
 {key:'shop',label:'Shop and basket',help:'Finds products, checks stock and manages the basket, when your shop is connected.',
  tools:['search_products','get_product','basket_add','basket_remove','basket_update','get_basket','get_quote','choose_delivery','decline_offer']},
 {key:'detent_actions',label:'Detent Actions',help:'Runs the Detent Actions you have switched on, when they are part of your plan.',tools:[],prefix:DETENT_ACTION_PREFIX},
] as const;
const FUNCTION_KEYS=new Set<string>(VOICE_FUNCTIONS.map(f=>f.key));
const LOCKED=new Set<string>(VOICE_FUNCTIONS.filter((f:any)=>f.locked).map(f=>f.key));

export const MCP_STATUS={available:false,
 reason:'Coming soon. Connecting your own MCP servers is not switched on yet, because the voice service would call those servers directly, so Engage could not yet cap what comes back, keep visitor details out, limit or time out each server, or log every call for you.'};

export type VoiceConversation={mode?:string,threshold?:number,prefix_padding_ms?:number,silence_duration_ms?:number,eagerness?:string,idle_timeout_ms?:number|null,functions_off?:string[]};

export class SettingsError extends Error{}
const ALLOWED=new Set(['mode','threshold','prefix_padding_ms','silence_duration_ms','eagerness','idle_timeout_ms','functions_off']);
const LABELS:Record<string,string>={threshold:'Threshold',prefix_padding_ms:'Prefix padding',silence_duration_ms:'Silence duration',idle_timeout_ms:'Idle timeout'};
function inRange(key:keyof typeof LIMITS,value:any){
 const n=Number(value),limit=LIMITS[key];
 if(value===''||value===null||value===undefined||typeof value==='boolean'||!Number.isFinite(n)||n<limit.min||n>limit.max){
  const unit=key==='threshold'?'':key==='idle_timeout_ms'?' seconds':' ms';const scale=key==='idle_timeout_ms'?1000:1;
  throw new SettingsError(LABELS[key]+' must be between '+(limit.min/scale)+' and '+(limit.max/scale)+unit+'.');
 }
 return key==='threshold'?Math.round(n*100)/100:Math.round(n);
}

// Validates what the settings page sends and returns only what differs from the recommended values. Throws
// SettingsError with a plain message. MCP servers are refused while MCP_STATUS.available is false.
export function validateVoiceConversation(raw:any,{silenceDefault}:{silenceDefault:number}):VoiceConversation{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new SettingsError('Send the conversation settings.');
 if('mcp_servers' in raw||'mcp' in raw)throw new SettingsError('MCP servers are coming soon and cannot be added yet.');
 for(const key of Object.keys(raw))if(!ALLOWED.has(key))throw new SettingsError('Unsupported conversation setting.');
 const out:VoiceConversation={};
 const mode=raw.mode??RECOMMENDED.mode;
 if(!TURN_MODES.includes(mode))throw new SettingsError('Choose a supported turn detection type.');
 if(mode!==RECOMMENDED.mode)out.mode=mode;
 if(raw.threshold!==undefined){const v=inRange('threshold',raw.threshold);if(v!==RECOMMENDED.threshold)out.threshold=v;}
 if(raw.prefix_padding_ms!==undefined){const v=inRange('prefix_padding_ms',raw.prefix_padding_ms);if(v!==RECOMMENDED.prefix_padding_ms)out.prefix_padding_ms=v;}
 if(raw.silence_duration_ms!==undefined){const v=inRange('silence_duration_ms',raw.silence_duration_ms);if(v!==silenceDefault)out.silence_duration_ms=v;}
 if(raw.eagerness!==undefined){if(!EAGERNESS.includes(raw.eagerness))throw new SettingsError('Choose a supported eagerness.');if(raw.eagerness!==RECOMMENDED.eagerness)out.eagerness=raw.eagerness;}
 if(raw.idle_timeout_ms!==undefined&&raw.idle_timeout_ms!==null&&raw.idle_timeout_ms!==''&&raw.idle_timeout_ms!==0)out.idle_timeout_ms=inRange('idle_timeout_ms',raw.idle_timeout_ms);
 if(raw.functions_off!==undefined){
  if(!Array.isArray(raw.functions_off)||raw.functions_off.length>FUNCTION_KEYS.size)throw new SettingsError('Choose the functions to switch off.');
  const off=[...new Set(raw.functions_off.map(String))];
  for(const key of off){if(!FUNCTION_KEYS.has(key))throw new SettingsError('Unknown function.');if(LOCKED.has(key))throw new SettingsError('Looking up your approved knowledge is always on.');}
  if(off.length)out.functions_off=(off as string[]).sort();
 }
 return out;
}

// What is stored, read defensively: anything malformed (an older or hand-edited row) is ignored, so a bad value can
// never stop a call from starting; it falls back to the recommended value.
export function readVoiceConversation(workspace:any):VoiceConversation{
 const raw=workspace?.[VOICE_CONVERSATION_FIELD];
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return {};
 const out:VoiceConversation={};
 if(TURN_MODES.includes(raw.mode))out.mode=raw.mode;
 for(const key of ['threshold','prefix_padding_ms','silence_duration_ms','idle_timeout_ms'] as const){
  const n=Number(raw[key]),limit=LIMITS[key];if(raw[key]!==null&&raw[key]!==undefined&&Number.isFinite(n)&&n>=limit.min&&n<=limit.max)(out as any)[key]=n;
 }
 if(EAGERNESS.includes(raw.eagerness))out.eagerness=raw.eagerness;
 if(Array.isArray(raw.functions_off)){const off=raw.functions_off.map(String).filter((k:string)=>FUNCTION_KEYS.has(k)&&!LOCKED.has(k));if(off.length)out.functions_off=off;}
 return out;
}

// Everything the page shows: the effective values (stored or recommended).
export function effectiveVoiceConversation(workspace:any,{silenceDefault}:{silenceDefault:number}){
 const s=readVoiceConversation(workspace);
 return {mode:s.mode||RECOMMENDED.mode,threshold:s.threshold??RECOMMENDED.threshold,prefix_padding_ms:s.prefix_padding_ms??RECOMMENDED.prefix_padding_ms,
  silence_duration_ms:s.silence_duration_ms??silenceDefault,eagerness:s.eagerness||RECOMMENDED.eagerness,idle_timeout_ms:s.idle_timeout_ms??null,functions_off:s.functions_off||[]};
}

// The Realtime turn_detection for this call. loud: the device is a loudspeaker (today's server VAD branch).
// With nothing stored this returns exactly what liveTurnDetection returned before, key for key.
// Build 6.1.1: phone (shared/phone-voice.ts). Under "Recommended (chosen by device)" a phone on its own loudspeaker gets
// server VAD at threshold 0.8 and 400 ms prefix padding, with create_response and interrupt_response off: Engage confirms
// real words before the answer is stopped or a reply starts. A threshold, padding, silence or idle timeout the owner
// has set still applies. A mode the owner chose (server VAD or semantic VAD) applies exactly as on every other device.
export function conversationTurnDetection(loud:boolean,settings:VoiceConversation,{silenceDefault,phone=false}:{silenceDefault:number,phone?:boolean}){
 const mode=settings.mode||RECOMMENDED.mode;
 if(phone&&mode==='recommended'){
  const out:any={type:'server_vad',threshold:settings.threshold??PHONE_TURN.threshold,prefix_padding_ms:settings.prefix_padding_ms??PHONE_TURN.prefix_padding_ms,
   silence_duration_ms:settings.silence_duration_ms??silenceDefault,create_response:false,interrupt_response:false};
  if(settings.idle_timeout_ms)out.idle_timeout_ms=settings.idle_timeout_ms;
  return out;
 }
 const server=mode==='server_vad'||(mode==='recommended'&&loud);
 if(server){
  const out:any={type:'server_vad',threshold:settings.threshold??RECOMMENDED.threshold,prefix_padding_ms:settings.prefix_padding_ms??RECOMMENDED.prefix_padding_ms,
   silence_duration_ms:settings.silence_duration_ms??silenceDefault,create_response:true,interrupt_response:true};
  // The Realtime API prompts the visitor itself after this long without speech (server VAD only).
  if(settings.idle_timeout_ms)out.idle_timeout_ms=settings.idle_timeout_ms;
  return out;
 }
 return {type:'semantic_vad',eagerness:settings.eagerness||RECOMMENDED.eagerness,create_response:true,interrupt_response:true};
}

// Whether the voice assistant may call this tool for this workspace.
export function voiceToolAllowed(name:string,settings:VoiceConversation){
 const off=new Set(settings.functions_off||[]);if(!off.size)return true;
 for(const group of VOICE_FUNCTIONS as readonly any[]){
  if(!off.has(group.key))continue;
  if(group.tools.includes(name))return false;
  if(group.prefix&&String(name).startsWith(group.prefix))return false;
 }
 return true;
}
export const voiceToolsAllowed=(tools:any[],settings:VoiceConversation)=>tools.filter(tool=>voiceToolAllowed(String(tool?.name||''),settings));
// v0.16.1 (audit): the instructions say which functions are off, so a rule elsewhere that says to call one (for example
// HELPFUL FIRST and BOOKING: "call booking_options") is overridden instead of leading to a refused call.
export function functionsOffInstructions(settings:VoiceConversation){
 const off=new Set(settings.functions_off||[]),lines:string[]=[];
 if(off.has('booking_options'))lines.push('BOOKING IN THIS CALL: booking_options is switched off for voice by this business. This overrides every instruction to call booking_options. If the visitor asks to book, arrange an appointment or be called back, say plainly that booking is not available in this voice call and suggest they use the business\'s website or contact details. Never say anything is booked. When you cannot help with a question (CAN\'T HELP), say only "Unfortunately, I can\'t help you with that question." and do not offer a call or a form.');
 if(off.has('conversation_guidance'))lines.push('FLOW IN THIS CALL: conversation_guidance is switched off for voice by this business. Do not call it; answer from knowledge and ask only what the visitor\'s request needs.');
 const other=[...off].filter(k=>k!=='booking_options'&&k!=='conversation_guidance');
 if(other.length)lines.push('SWITCHED OFF IN THIS CALL: '+other.join(', ')+'. Do not offer what these do.');
 return lines.length?'\n\n'+lines.join('\n'):'';
}
export const FUNCTION_OFF_RESULT={unavailable:true,message:'This is not available in this conversation. Offer what you can, or suggest the visitor contacts the business.'};
