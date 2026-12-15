// Build six: next-step messages. A next-step message is written by the business and shown on screen EXACTLY as written,
// as its own assistant bubble after the answer, when the visitor says one of the business's triggers; on screen it is
// never reworded. In voice its spoken version is said (spokenNextStep, never a web address, domain or email): read
// exactly by the standard voice (speakAgentReply), and in a Live voice call spoken by the Realtime voice model from the
// spoken version, then checked against what it actually said (next-step-turn.ts heardVoiceNextStep records
// next_step.spoken_match). Matching is deterministic word work (no model call, well under 5 ms for 50 messages
// of 30 triggers each, tests/server/next-step-messages.test.ts).
//
// Stored on the workspace record as next_step_messages (like instant_replies), written only under the workspace's
// next-step-messages lock (withNextStepLock). Each conversation keeps its own record of what was sent and how many
// visitor messages matched each message (next_step_state), so every firing rule is decided from records already loaded.
//
// Firing rules (chooseNextStep):
//  - only live messages, inside their date window in the workspace's time zone (drafts too in Try assistant and Test);
//  - each message at most once per conversation, and at least NEXT_STEP_GAP visitor turns between any two;
//  - immediate: the turn a trigger matches; after_repeats: when the matching visitor messages reach `repeats`;
//    conversation_end: when the visitor signals they are finishing and nothing else (no other next-step message, no
//    booking or request) has happened in the conversation;
//  - never while a form, booking or payment step is open, and never in a turn where the visitor declined something.
// The caller answers the visitor's question first and asks no qualifying question and makes no booking offer in a turn
// where a next-step message is sent.
import {normaliseQuestion} from './answer-cache.ts';
import {matchWords,factWords} from './instant-match.ts';
import {ON_SCREEN_LINE,hasAddress,withoutAddresses,spokenFor} from './spoken-address.mjs';

export type NextStepTiming='immediate'|'after_repeats'|'conversation_end';
export type NextStepStatus='draft'|'live'|'paused';
export type NextStepMessage={id:string,name:string,triggers:string[],strict:boolean,timing:NextStepTiming,repeats:number,message:string,spoken:string,
 active_from:string,active_to:string,status:NextStepStatus,version:number,updated_at:string,updated_by:string,history:{version:number,at:string,by:string,snapshot:any}[]};

export const NEXT_STEP_LIMITS={messages:50,triggers:30,trigger:300,message:1500,spoken:400,name:80,history:10};
// Close matching: the share of content words two wordings have in common (Dice score over the same word sets the instant
// matcher uses, so "Do you have boho or lace dresses?" and "Do you have lace dresses?" score 0.8).
export const NEXT_STEP_THRESHOLD=0.8;
// The weakest score shown as a near miss in Test and Coverage.
export const NEAR_MISS_FLOOR=0.5;
// Visitor turns between two next-step messages in one conversation.
export const NEXT_STEP_GAP=3;
const TIMINGS=new Set(['immediate','after_repeats','conversation_end']);
const STATUSES=new Set(['draft','live','paused']);
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const line=(value:any,limit:number)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,limit);
// The message keeps its own line breaks; only Windows line endings and trailing spaces at the very end are tidied.
const body=(value:any,limit:number)=>String(value??'').replace(/\r\n?/g,'\n').replace(/\s+$/,'').slice(0,limit);
const day=(value:any)=>DAY.test(String(value||''))?String(value):'';
const newId=()=>'nsm_'+Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4);

// What is wrong with a message the console is saving, or '' when nothing is. Save refuses rather than shortens: the
// normaliser below still trims stored (older) records to the limits, but a customer's edit is never cut off silently.
export function nextStepSaveProblem(raw:any):string{
 const value=raw&&typeof raw==='object'?raw:{};
 const L=NEXT_STEP_LIMITS;
 const name=String(value.name??'').trim();
 if(!name)return 'Give the message a name.';
 if(name.length>L.name)return 'Keep the name to '+L.name+' characters or fewer.';
 const triggers=(Array.isArray(value.triggers)?value.triggers:[]).map((t:any)=>String(t??'').trim()).filter(Boolean);
 if(triggers.length>L.triggers)return 'A message can have up to '+L.triggers+' triggers.';
 if(triggers.some((t:string)=>t.length>L.trigger))return 'Keep each trigger to '+L.trigger+' characters or fewer.';
 const message=String(value.message??'').replace(/\r\n?/g,'\n').replace(/\s+$/,'');
 if(message.length>L.message)return 'Keep the message to 1,500 characters or fewer.';
 const spoken=String(value.spoken??'').trim();
 if(spoken.length>L.spoken)return 'Keep the spoken version to '+L.spoken+' characters or fewer.';
 if(hasAddress(spoken))return 'The spoken version is read aloud, so leave out web addresses and email addresses (including ones like example.co.uk or bit.ly/offer). The links are shown on screen.';
 return '';
}

export function normaliseNextStepMessage(raw:any):NextStepMessage{
 const value=raw&&typeof raw==='object'?raw:{};
 const triggers=[...new Map((Array.isArray(value.triggers)?value.triggers:[]).map((t:any)=>line(t,NEXT_STEP_LIMITS.trigger)).filter(Boolean).map((t:string)=>[normaliseQuestion(t),t])).values()].slice(0,NEXT_STEP_LIMITS.triggers) as string[];
 const timing:NextStepTiming=TIMINGS.has(value.timing)?value.timing:'immediate';
 const repeats=Math.min(5,Math.max(2,Math.round(Number(value.repeats)||2)));
 let from=day(value.active_from),to=day(value.active_to);
 if(from&&to&&from>to)[from,to]=[to,from];
 return {id:line(value.id,64)||newId(),name:line(value.name,NEXT_STEP_LIMITS.name)||'Next-step message',triggers,strict:value.strict===true,timing,repeats,
  message:body(value.message,NEXT_STEP_LIMITS.message),spoken:line(value.spoken,NEXT_STEP_LIMITS.spoken),active_from:from,active_to:to,
  status:STATUSES.has(value.status)?value.status:'draft',version:Math.max(1,Math.round(Number(value.version)||1)),
  updated_at:String(value.updated_at||''),updated_by:String(value.updated_by||''),
  history:(Array.isArray(value.history)?value.history:[]).filter((h:any)=>h&&typeof h==='object'&&h.snapshot).slice(-NEXT_STEP_LIMITS.history)
   .map((h:any)=>({version:Math.max(1,Math.round(Number(h.version)||1)),at:String(h.at||''),by:String(h.by||''),snapshot:h.snapshot}))};
}

// The workspace's messages, cleaned. A message with no trigger or no text is kept (the editor shows it) but never fires.
export function nextStepMessages(workspace:any):NextStepMessage[]{
 const rows=Array.isArray(workspace?.next_step_messages)?workspace.next_step_messages:[];
 const seen=new Set<string>();
 return rows.filter((row:any)=>row&&typeof row==='object').slice(0,NEXT_STEP_LIMITS.messages).map(normaliseNextStepMessage).filter(m=>!seen.has(m.id)&&!!seen.add(m.id));
}
// A message as stored in a history snapshot (without its own history).
export const snapshotOf=(message:NextStepMessage)=>{const {history:_h,...rest}=message;return rest;};

// --- Matching --------------------------------------------------------------------------------------------------
const NEGATION=/\b(?:not|no|never|don'?t|doesn'?t|isn'?t|aren'?t|can'?t|cannot|won'?t|without)\b/i;
type Prepared={message:NextStepMessage,trigger:string,key:string,words:Set<string>,negated:boolean,facts:Set<string>};
const preparedCache=new WeakMap<object,Prepared[]>();
function prepare(messages:NextStepMessage[]):Prepared[]{
 const held=preparedCache.get(messages);if(held)return held;
 const out:Prepared[]=[];
 for(const message of messages)for(const trigger of message.triggers)out.push({message,trigger,key:normaliseQuestion(trigger),words:matchWords(trigger),negated:NEGATION.test(trigger),facts:factWords(trigger).facts});
 preparedCache.set(messages,out);return out;
}
const sameSet=(a:Set<string>,b:Set<string>)=>a.size===b.size&&[...a].every(x=>b.has(x));
// How closely a visitor message matches one trigger: 1 for the same wording (after normalising), else the Dice score of
// their content words. A negation on one side only, or different fact words (months, numbers, colours, sizes), is 0.
function scoreOf(item:Prepared,text:{key:string,words:Set<string>,negated:boolean,facts:Set<string>}){
 if(item.key&&item.key===text.key)return 1;
 if(item.message.strict||!item.words.size||!text.words.size||item.negated!==text.negated||!sameSet(item.facts,text.facts))return 0;
 let shared=0;for(const w of text.words)if(item.words.has(w))shared++;
 return Math.round(2*shared/(item.words.size+text.words.size)*1000)/1000;
}
const prepareText=(raw:any)=>{const text=String(raw||'');return {key:normaliseQuestion(text),words:matchWords(text),negated:NEGATION.test(text),facts:factWords(text).facts};};
// Every message's best trigger for this text, best first.
function scored(messages:NextStepMessage[],raw:any){
 const text=prepareText(raw);if(!text.key)return [];
 const best=new Map<string,{message:NextStepMessage,trigger:string,score:number,closest:number}>();
 for(const item of prepare(messages)){
  const score=scoreOf(item,text);
  // For a strict message the close score is still worked out, so Test can show it as a near miss.
  const closest=item.message.strict&&score<1?scoreOf({...item,message:{...item.message,strict:false}},text):score;
  const held=best.get(item.message.id);
  if(!held||score>held.score||(score===held.score&&closest>held.closest))best.set(item.message.id,{message:item.message,trigger:item.trigger,score,closest});
 }
 return [...best.values()].sort((a,b)=>b.score-a.score||b.closest-a.closest);
}
const matches=(entry:{score:number})=>entry.score>=NEXT_STEP_THRESHOLD;

// The local day (YYYY-MM-DD) in the workspace's time zone.
export function localDay(now:number|Date|string,timeZone='Europe/London'){
 const ms=now instanceof Date?now.getTime():typeof now==='number'?now:Date.parse(String(now));
 let zone=timeZone;try{new Intl.DateTimeFormat('en-CA',{timeZone:zone});}catch{zone='Europe/London';}
 return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
}
export const workspaceTimeZone=(workspace:any)=>String(workspace?.display_timezone||'Europe/London');
export function inWindow(message:NextStepMessage,today:string){
 return (!message.active_from||today>=message.active_from)&&(!message.active_to||today<=message.active_to);
}
// The messages that may fire now: live ones (and drafts in Try assistant and Test), inside their date window, with
// text and at least one trigger.
// Kept per stored list (the workspace record's array), day and drafts setting, so the triggers are prepared once and each
// visitor message is only compared, not re-normalised (matching 50 messages of 30 triggers stays well under 5 ms).
const usableCache=new WeakMap<object,Map<string,NextStepMessage[]>>();
export function usableMessages(workspace:any,{now=Date.now(),includeDrafts=false}:{now?:number|Date|string,includeDrafts?:boolean}={}){
 const today=localDay(now,workspaceTimeZone(workspace));
 const raw=Array.isArray(workspace?.next_step_messages)?workspace.next_step_messages:null;
 const key=today+'|'+(includeDrafts?1:0);
 const held=raw?usableCache.get(raw)?.get(key):null;if(held)return held;
 const list=nextStepMessages(workspace).filter(m=>(m.status==='live'||(includeDrafts&&m.status==='draft'))&&inWindow(m,today)&&m.triggers.length>0&&!!m.message.trim());
 if(raw){const byKey=usableCache.get(raw)||new Map();if(byKey.size>8)byKey.clear();byKey.set(key,list);usableCache.set(raw,byKey);}
 return list;
}

// The best matching message for this text, or null. Deterministic: no model call.
export function matchNextStep(workspace:any,text:any,{now=Date.now(),includeDrafts=false}:{now?:number|Date|string,includeDrafts?:boolean}={}){
 const best=scored(usableMessages(workspace,{now,includeDrafts}),text).find(matches);
 return best?{message:best.message,trigger:best.trigger,score:best.score}:null;
}
// Triggers that came close without matching (a strict message whose wording differs, or a close score under the threshold).
export function nearMisses(workspace:any,text:any,{now=Date.now(),includeDrafts=true,limit=5}:{now?:number|Date|string,includeDrafts?:boolean,limit?:number}={}){
 return scored(usableMessages(workspace,{now,includeDrafts}),text).filter(e=>!matches(e)&&e.closest>=NEAR_MISS_FLOOR).slice(0,limit)
  .map(e=>({id:e.message.id,name:e.message.name,trigger:e.trigger,score:e.closest}));
}
// Two messages clash when a trigger of one matches a trigger of the other (same normalised wording, or a close score at
// or above the threshold when neither is strict).
export function findClashes(messages:any[]){
 const list=(Array.isArray(messages)?messages:[]).map(normaliseNextStepMessage).filter(m=>m.status!=='paused');
 const items=prepare(list);const out:{a:string,a_name:string,a_trigger:string,b:string,b_name:string,b_trigger:string,score:number}[]=[];const seen=new Set<string>();
 for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){
  const x=items[i],y=items[j];if(x.message.id===y.message.id)continue;
  const pair=[x.message.id,y.message.id].sort().join('|');if(seen.has(pair))continue;
  const score=x.key===y.key?1:(x.message.strict||y.message.strict)?0:scoreOf(x,y);
  if(score>=NEXT_STEP_THRESHOLD){seen.add(pair);out.push({a:x.message.id,a_name:x.message.name,a_trigger:x.trigger,b:y.message.id,b_name:y.message.name,b_trigger:y.trigger,score});}
 }
 return out;
}

// --- Firing ----------------------------------------------------------------------------------------------------
// The visitor is finishing: thanks, goodbye, that's all, no more questions.
const FINISHING=/^\s*(?:(?:ok(?:ay)?|great|lovely|perfect|brilliant|amazing|fab(?:ulous)?|that'?s (?:great|lovely|perfect|brilliant|really helpful|helpful|great thanks)|cool)[\s,!.]*)?(?:(?:thanks|thank you|thank u|ty|cheers|many thanks)(?:\s+(?:so much|very much|a lot|for (?:your|the|all (?:your|the))? ?help|for that))?|that'?s (?:all|everything|it)(?: for now| thanks| thank you)?|no more questions|nothing else|i'?m all set|all good|bye|goodbye|see you|speak soon)\b[\s\S]{0,60}$/i;
export const finishingSignal=(text:any)=>FINISHING.test(String(text||'').replace(/[’]/g,"'"))&&!/\?\s*$/.test(String(text||'').trim());
// A visitor who said no to something this turn.
const DECLINED=/^\s*(?:no|nope|nah|not now|not yet|not today|maybe later|no thanks|no thank you|not interested|i'?m not interested)\b/i;
export const declinedThisTurn=(text:any)=>DECLINED.test(String(text||'').replace(/[’]/g,"'"));

export type NextStepState={sent:{id:string,version:number,turn:number,at:string}[],matches:Record<string,number>};
export function readNextStepState(conversation:any):NextStepState{
 const raw=conversation?.next_step_state&&typeof conversation.next_step_state==='object'?conversation.next_step_state:{};
 return {sent:(Array.isArray(raw.sent)?raw.sent:[]).filter((s:any)=>s?.id).slice(-60).map((s:any)=>({id:String(s.id),version:Number(s.version)||1,turn:Number(s.turn)||0,at:String(s.at||'')})),
  matches:Object.fromEntries(Object.entries(raw.matches&&typeof raw.matches==='object'?raw.matches:{}).filter(([k,v])=>k&&Number(v)>0).slice(0,60).map(([k,v])=>[k,Math.min(99,Number(v))]))};
}
// conversation: the stored conversation (next_step_state, booking and request fields); turn: this visitor turn's number;
// blocked: what the caller knows about this turn (a form, booking or payment step open, a booking made).
// The conversation states in which nothing is offered or sent: a stop or other visitor control, or a safeguarding signal
// (which includes a visitor who may be under 18, safeguarding.category 'minor').
export const blockedConversation=(conversation:any)=>!!(conversation?.safeguarding||conversation?.visitor_control);

export function chooseNextStep(workspace:any,conversation:any,visitorText:any,{now=Date.now(),channel='text',turn=0,includeDrafts=false,formOpen=false,booked=false}:
 {now?:number|Date|string,channel?:string,turn?:number,includeDrafts?:boolean,formOpen?:boolean,booked?:boolean}={}){
 const state=readNextStepState(conversation);
 const list=usableMessages(workspace,{now,includeDrafts});
 const none=(reason:string,extra:any={})=>({message:null as NextStepMessage|null,trigger:'',score:0,reason,state,changed:false,...extra});
 if(!list.length)return none(nextStepMessages(workspace).length?'No next-step message is live today.':'No next-step messages are set up.');
 const ranked=scored(list,visitorText);
 const matched=ranked.filter(matches);
 // Matching visitor messages are counted per message, whatever else happens this turn.
 const counts={...state.matches};
 for(const entry of matched)counts[entry.message.id]=(counts[entry.message.id]||0)+1;
 const next:NextStepState={sent:state.sent,matches:counts};
 const changed=matched.length>0;
 // Never after a stop or other visitor control, a safeguarding signal or a visitor who may be under 18 (the same rule as
 // conversation-threads.ts offersAllowed). Applies on every path: typed, converse, Live typed and Live voice.
 if(blockedConversation(conversation))return none('No next-step message: the visitor asked the assistant to stop, or a safeguarding signal is on this conversation.',{state:next,changed});
 const sentIds=new Set(state.sent.map(s=>s.id));
 const finishing=finishingSignal(visitorText);
 const madeBooking=booked||!!conversation?.lead_id||(Array.isArray(conversation?.callback_request_ids)&&conversation.callback_request_ids.length>0)||conversation?.bd_state==='requested'||!!conversation?.booking_link_clicked_at||!!conversation?.calendar_booking_id;
 const candidates:{message:NextStepMessage,trigger:string,score:number}[]=[];
 for(const entry of matched){
  if(entry.message.timing==='immediate')candidates.push(entry);
  else if(entry.message.timing==='after_repeats'&&counts[entry.message.id]>=entry.message.repeats)candidates.push(entry);
  else if(entry.message.timing==='conversation_end')candidates.push(entry);
 }
 // An after_repeats message whose count was reached on an earlier, blocked turn still fires on its next match.
 if(finishing)for(const message of list)if(message.timing==='conversation_end'&&!candidates.some(c=>c.message.id===message.id))candidates.push({message,trigger:'(visitor finishing)',score:0});
 const result=(fields:any)=>({...fields,state:next,changed});
 if(!candidates.length){
  const counting=matched.find(e=>e.message.timing==='after_repeats');
  if(counting)return result({message:null,trigger:counting.trigger,score:counting.score,reason:'Matched "'+counting.trigger+'" for '+counting.message.name+' ('+counts[counting.message.id]+' of '+counting.message.repeats+' matching messages).'});
  const near=ranked.find(e=>e.closest>=NEAR_MISS_FLOOR);
  return result({message:null,trigger:'',score:0,reason:near?'No trigger matched. Closest: "'+near.trigger+'" ('+near.message.name+', '+Math.round(near.closest*100)+'%).':'No trigger matched.'});
 }
 const first=candidates[0];
 const blocked=(reason:string)=>result({message:null,trigger:first.trigger,score:first.score,reason,matchedId:first.message.id});
 if(formOpen)return blocked('Matched '+first.message.name+', but a form, booking or payment step is open.');
 if(declinedThisTurn(visitorText))return blocked('Matched '+first.message.name+', but the visitor declined something in this message.');
 const open=candidates.filter(c=>!sentIds.has(c.message.id)&&!(c.message.timing==='conversation_end'&&(state.sent.length>0||madeBooking)));
 if(!open.length)return blocked(sentIds.has(first.message.id)?first.message.name+' was already sent in this conversation.':'Matched '+first.message.name+', but a next-step message or booking has already happened in this conversation.');
 const last=state.sent.reduce((max,s)=>Math.max(max,s.turn),-Infinity);
 if(Number.isFinite(last)&&turn-last<NEXT_STEP_GAP)return blocked('Matched '+open[0].message.name+', but another next-step message was sent less than '+NEXT_STEP_GAP+' visitor turns ago.');
 const chosen=open[0];
 const sent=[...state.sent,{id:chosen.message.id,version:chosen.message.version,turn,at:new Date(typeof now==='number'||now instanceof Date?now:Date.parse(String(now))).toISOString()}];
 return {message:chosen.message,trigger:chosen.trigger,score:chosen.score,reason:'Next-step message: '+chosen.message.name+' (matched "'+chosen.trigger+'")',state:{sent,matches:counts},changed:true,channel};
}

// --- Delivery --------------------------------------------------------------------------------------------------
const URL_PATTERN=/\bhttps?:\/\/[^\s<>"'()]+/gi;
const trimUrl=(url:string)=>url.replace(/[.,!?;:]+$/,'');
// The links in a message, in order, each once.
export const messageLinks=(text:any)=>[...new Set((String(text||'').match(URL_PATTERN)||[]).map(trimUrl))];
// A line is never read aloud with a web address, bare domain or email address in it (shared/spoken-address.mjs, the
// same rule the console editor and manageNextStepMessages save apply).
export const withoutUrls=(text:any)=>withoutAddresses(text);
export {ON_SCREEN_LINE,hasAddress};
// What voice says: the business's spoken version, or the first sentence of the message that can be spoken whole (a
// sentence that would lose its link is left out), then "I've put the details on screen."
export function spokenNextStep(message:{message:string,spoken?:string}){
 return spokenFor({message:String(message?.message||''),spoken:String(message?.spoken||'')});
}
// What the widget and the reply carry: the text exactly as written, its links and the spoken line.
export function nextStepPayload(choice:{message:NextStepMessage,trigger:string},messageId:string){
 return {messageId,id:choice.message.id,name:choice.message.name,version:choice.message.version,trigger:choice.trigger,text:choice.message.message,
  links:messageLinks(choice.message.message),spoken:spokenNextStep(choice.message)};
}
export const nextStepMetadata=(choice:{message:NextStepMessage,trigger:string})=>({id:choice.message.id,name:choice.message.name,version:choice.message.version,trigger:choice.trigger});
// The Test trace line for this turn.
export const nextStepTraceLine=(choice:any)=>choice?.message?'Next-step message: '+choice.message.name+' (matched "'+choice.trigger+'")':String(choice?.reason||'No next-step message.');

// The one locked save for next_step_messages: re-read under the workspace's next-step-messages lock and change that
// current list, so two people editing at once never lose each other's change.
export const nextStepLockKey=(workspaceId:string)=>'next-step-messages:'+workspaceId;
export async function withNextStepLock<T>(service:any,workspace:any,work:(current:any)=>Promise<T>):Promise<T>{
 const lock=typeof service?.atomic==='function'?service.atomic:(_key:string,run:()=>Promise<T>)=>run();
 return lock(nextStepLockKey(workspace.id),async()=>work({...workspace,...((await service.entities.Workspace.get(workspace.id).catch(()=>null))||{})}));
}
// Saves one message (create or update). New and edited messages save as draft with a new version; the previous version
// is kept in its history (the last 10).
export function saveNextStepMessage(list:NextStepMessage[],raw:any,{actor,now}:{actor:string,now:string}){
 const incoming=normaliseNextStepMessage({...raw,status:'draft'});
 const current=list.find(m=>m.id===String(raw?.id||''));
 if(!current&&list.length>=NEXT_STEP_LIMITS.messages)throw Object.assign(Error('You can have up to '+NEXT_STEP_LIMITS.messages+' next-step messages.'),{status:400});
 const version=current?current.version+1:1;
 const history=current?[...current.history,{version:current.version,at:current.updated_at||now,by:current.updated_by||actor,snapshot:snapshotOf(current)}].slice(-NEXT_STEP_LIMITS.history):[];
 const saved={...incoming,id:current?current.id:incoming.id,version,updated_at:now,updated_by:actor,history};
 return {saved,list:current?list.map(m=>m.id===saved.id?saved:m):[...list,saved]};
}
export function setStatus(list:NextStepMessage[],ids:string[],status:NextStepStatus,{actor,now}:{actor:string,now:string}){
 const wanted=new Set(ids.map(String));
 return list.map(m=>wanted.has(m.id)&&m.status!==status?{...m,status,updated_at:now,updated_by:actor}:m);
}
export function rollbackNextStep(list:NextStepMessage[],id:string,version:number,{actor,now}:{actor:string,now:string}){
 const current=list.find(m=>m.id===id);if(!current)return null;
 const entry=current.history.find(h=>h.version===Number(version));if(!entry)return null;
 return saveNextStepMessage(list,{...entry.snapshot,id},{actor,now});
}
// Problems that stop a message going live.
export function publishProblems(message:NextStepMessage){
 const out:string[]=[];
 if(!message.triggers.length)out.push('Add at least one trigger.');
 if(!message.message.trim())out.push('Write the message.');
 return out;
}
