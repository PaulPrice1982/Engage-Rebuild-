// Recommendation 8: remember a returning visitor, only with their explicit consent. The widget keeps a random
// memory token on the visitor's device only after they tick "Remember this conversation on this device". The
// server stores only its digest on the conversation (memory_digest), never the token. A new conversation that
// presents the same token may reuse a small, fixed set of non-contact facts from the most recent earlier
// conversation in the same workspace, while that conversation is still within retention and not anonymised.
// Contact details, budget and every other fact are never carried. Nothing is ever shared across workspaces.
// A recalled need is stripped of dates and numbers, is shown to the answer model as remembered rather than stated,
// and never counts as answered (see recalledNeed and answeredState below).
import {digestToken} from './guardrails.ts';
import {readState,recordFacts,currentFact} from './conversation-state.ts';
import {finishTurn,isCurrentRevision,isAnonymised} from './conversation-turns.ts';
import {replySource} from './message-source.mjs';

const DAY_MS=86_400_000;
export const MEMORY_CONCEPTS=['service.need','booking.preferred_time','booking.meeting_format'] as const;
export const MEMORY_NEED_LIMIT=60;
export const FORGET_REQUEST=/^\s*(?:please\s+)?(?:can you\s+|could you\s+)?forget\s+me(?:\s+please)?\s*[.!]?\s*$/i;
export const FORGET_CONFIRMED='Done. This assistant will no longer remember you. Earlier conversations kept by this business stay under its normal retention period.';
export const FORGET_NOTHING='There was nothing remembered for you on this device. This assistant will not remember you unless you choose to.';

// The widget generates 32 random bytes as hex. Anything else is ignored, so a malformed value can never become a digest.
export const validMemoryToken=(value:any)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const memoryDigest=async(token:any)=>validMemoryToken(token)?await digestToken('visitor-memory\n'+token):'';
export const forgetRequested=(text:any)=>FORGET_REQUEST.test(String(text||''));

// The same retention window the retention job applies: at most 30 days, at least 1, default 30.
export function retentionCutoff(workspace:any,now=Date.now()){
 const days=Math.min(30,Math.max(1,Number(workspace?.conversation_retention_days)||30));
 return now-days*DAY_MS;
}

// A remembered need must be a short description, not a message: no digits (dates, prices, references, numbers)
// and no email-like text. Anything longer or richer is not carried.
export const rememberableNeed=(value:any)=>{const text=String(value||'').replace(/\s+/g,' ').trim();return !!text&&text.length<=MEMORY_NEED_LIMIT&&!/\d/.test(text)&&!text.includes('@');};

// 2026.12.02 audit: a need is remembered without its dates and numbers. "wedding dress for October" was right on the
// last visit and may be wrong now, so month, weekday, relative-date and number words are removed before the need is
// reused or repeated back, together with a preposition or article left dangling at the end.
const DATE_AND_NUMBER_WORDS=new RegExp('\\b(?:'+[
 'january','february','march','april','may','june','july','august','september','october','november','december',
 'jan','feb','mar','apr','jun','jul','aug','sept?','oct','nov','dec',
 '(?:mon|tues|wednes|thurs|fri|satur|sun)days?','weekends?','today','tonight','tomorrow','yesterday',
 '(?:next|this|last|coming)\\s+(?:week|month|year|spring|summer|autumn|winter)','spring','summer','autumn','winter',
 'one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen',
 'sixteen','seventeen','eighteen','nineteen','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety',
 'hundred','thousand','million','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth',
 '\\d+(?:st|nd|rd|th)?'].join('|')+')\\b','gi');
const DANGLING=/(?:\s+(?:in|on|for|by|at|from|until|till|of|the|a|an|and|or|to|around|about|before|after|next|this|last|early|late|mid|end))+\s*$/i;
export function recalledNeed(value:any){
 let text=String(value||'').replace(DATE_AND_NUMBER_WORDS,' ').replace(/\s+/g,' ').trim();
 for(let guard=0;guard<4&&DANGLING.test(' '+text);guard++)text=(' '+text).replace(DANGLING,'').trim();
 return text.replace(/^[\s,;:.-]+|[\s,;:-]+$/g,'').trim();
}

// The only facts a new conversation may reuse. Only confirmed values; never contact.*, purchase.* or custom facts.
export function memoryFacts(state:any){
 const facts:any[]=[];
 for(const concept of MEMORY_CONCEPTS){
  const value=currentFact(state,concept);
  if(!value)continue;
  const kept=concept==='service.need'?recalledNeed(value):value;
  if(concept==='service.need'&&(!rememberableNeed(value)||!kept))continue;
  facts.push({concept,value:kept,raw:kept,status:'confirmed',reason:'remembered_with_consent'});
 }
 return facts;
}

// A usable source: same workspace, same digest, not anonymised, not forgotten, not a staff test conversation
// (test_harness) and still inside retention.
export function usableSource(conversation:any,workspace:any,digest:string,{now=Date.now(),excludeId=''}:any={}){
 if(!conversation||!digest||conversation.id===excludeId)return false;
 if(conversation.workspace_id!==workspace?.id||conversation.memory_digest!==digest)return false;
 if(conversation.anonymised===true||conversation.memory_forgotten_at||conversation.test_harness===true)return false;
 const last=Date.parse(conversation.updated_date||conversation.last_activity_at||'');
 return Number.isFinite(last)&&last>=retentionCutoff(workspace,now);
}

export async function findMemorySource(service:any,workspace:any,digest:string,{now=Date.now(),excludeId=''}:any={}){
 if(!digest||!workspace?.id)return null;
 const rows=await service.entities.Conversation.filter({workspace_id:workspace.id,memory_digest:digest,anonymised:{$ne:true}},'-updated_date',20);
 const list=Array.isArray(rows)?rows:rows?.items||[];
 // Sorted most recent first; checked again here so a stale index or clock cannot widen what is reused.
 return list.find((row:any)=>usableSource(row,workspace,digest,{now,excludeId}))||null;
}

export const welcomeBack=(need:string)=>{const text=recalledNeed(need);return text?'Welcome back. Last time you asked about '+text.replace(/[.!?]+$/,'')+'.':'';};

// Recalled facts come from an earlier visit. They are offered to the answer model separately from what the visitor
// has said in this conversation, as remembered and not yet confirmed, and a recalled need never counts as an
// answered question: the visitor may want something different this time.
export const RECALLED_LABEL='remembered from an earlier visit, not yet confirmed in this conversation';
export const isRecalled=(fact:any)=>fact?.source==='memory';
export function withoutRecalled(state:any){
 const facts=state?.facts||{};
 if(!Object.values(facts).some(isRecalled))return state;
 return {...state,facts:Object.fromEntries(Object.entries(facts).filter(([,fact])=>!isRecalled(fact)))};
}
// The state used to decide what has been answered: a recalled need is left out; other recalled preferences stay.
export function answeredState(state:any){
 const fact=state?.facts?.['service.need'];
 if(!isRecalled(fact))return state;
 const facts={...state.facts};delete facts['service.need'];
 return {...state,facts};
}
export function recalledFacts(state:any){
 return Object.fromEntries(Object.entries(state?.facts||{}).filter(([concept,fact]:any)=>isRecalled(fact)&&fact.status==='confirmed'&&!concept.startsWith('contact.')).map(([concept,fact]:any)=>[concept,String(fact.value||'')]));
}

// Fields to store on a NEW conversation. Without a valid token there is no consent: nothing is stored or looked up.
export async function memoryStart(service:any,workspace:any,token:any,{now=Date.now(),state=undefined}:any={}){
 const digest=await memoryDigest(token);
 if(!digest)return {fields:{},applied:false,need:''};
 const at=new Date(now).toISOString();
 const fields:any={memory_digest:digest,memory_consent_at:at};
 const source=await findMemorySource(service,workspace,digest,{now});
 const facts=source?memoryFacts(readState(source)):[];
 if(!facts.length)return {fields,applied:false,need:''};
 const {state:next,changed}=recordFacts(state,facts,{channel:'memory',at,source:'memory'});
 const need=changed.includes('service.need')?currentFact(next,'service.need'):'';
 // The source conversation is not linked by id: only what was reused, and when, is recorded.
 fields.conversation_state=next;
 fields.memory_recall={applied_at:at,concepts:changed,need};
 return {fields,applied:changed.length>0,need};
}

// Consent given part-way through a conversation (ticked after it started) is recorded on later turns. A
// conversation where the visitor said "forget me" is never re-linked, even if an old token is still sent.
export async function memoryConsentUpdate(conversation:any,token:any,now=Date.now()){
 const digest=await memoryDigest(token);
 if(!digest||conversation?.memory_forgotten_at||conversation?.memory_digest===digest)return null;
 return {memory_digest:digest,memory_consent_at:new Date(now).toISOString()};
}

// Clears the digest on every conversation in this workspace that holds it, so no later conversation can find
// it. Returns how many conversations were cleared. Other workspaces are never touched.
export async function forgetMemory(service:any,workspaceId:string,digest:string,{now=Date.now(),currentId=''}:any={}){
 if(!workspaceId||!digest)return {cleared:0};
 const at=new Date(now).toISOString();let cleared=0;
 for(let guard=0;guard<50;guard++){
  const rows=await service.entities.Conversation.filter({workspace_id:workspaceId,memory_digest:digest},'id',100);
  const list=(Array.isArray(rows)?rows:rows?.items||[]).filter((row:any)=>row.workspace_id===workspaceId&&row.memory_digest===digest);
  if(!list.length)break;
  for(const row of list){await service.entities.Conversation.update(row.id,{memory_digest:'',memory_consent_at:'',memory_forgotten_at:at});cleared++;}
 }
 if(currentId){
  const current=await service.entities.Conversation.get(currentId).catch(()=>null);
  if(current&&current.workspace_id===workspaceId&&!current.memory_forgotten_at)await service.entities.Conversation.update(currentId,{memory_digest:'',memory_consent_at:'',memory_forgotten_at:at});
 }
 return {cleared};
}

// The chat phrase "forget me": clears recall for this device's digest (from the token sent, or the one stored on
// this conversation), answers with the real outcome and records the turn like any other reply.
export async function forgetTurn({service,workspace,conversation,token,visitorMessage,turnKey,inputRevision,memoryToken,lock=(work:any)=>work(),now=Date.now()}:any){
 const digest=conversation.memory_digest||await memoryDigest(memoryToken);
 const {cleared}=await forgetMemory(service,workspace.id,digest,{now,currentId:conversation.id});
 const answer=cleared>0?FORGET_CONFIRMED:FORGET_NOTHING;
 const reply=await service.entities.Message.create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:answer,sources:[],grounded:false,reply_source:replySource('memory','Forget me request')});
 const result={conversationId:conversation.id,sessionToken:token,messageId:reply.id,answer,grounded:false,sources:[],answerStatus:'memory_forgotten',bd:null,memoryForgotten:true,memoryCleared:cleared};
 const recorded=await lock(async()=>{
  const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>conversation);if(isAnonymised(fresh))return false;
  const turns=isCurrentRevision(fresh,inputRevision)?finishTurn(fresh.chat_turns,turnKey,{status:'completed',messageId:reply.id,response:result}):fresh.chat_turns;
  await service.entities.Conversation.update(conversation.id,{message_count:(fresh.message_count||0)+2,preview:String(visitorMessage?.content||'').slice(0,160),chat_turns:turns});
 });
 if(recorded===false)await service.entities.Message.delete(reply.id).catch(()=>{});
 return result;
}
