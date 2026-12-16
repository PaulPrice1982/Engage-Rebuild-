// 2026.12.16v0.7 hot-fix: the Conversation Web's preferred responses, given in the order the portal states.
//
// The portal says a visitor's message is answered by: 1. instant replies, 2. the Conversation Web (what visitors say,
// and the business's preferred response), 3. approved knowledge. Before this module the Conversation Web's wording was
// only passed to Live as "tone and style", so Live answered from knowledge and the business's saved response was never
// used. Now, once no instant reply fits:
//  - a visitor message that means the same as one of a published route's "What visitors say" lines (the trigger) is
//    answered with that step's preferred response, word for word, before any model call or knowledge lookup, in typed
//    chat and in a live voice call (the same strict matcher instant replies use: same content words, the same facts,
//    no digits, the same negation);
//  - a looser match (the route is entered by its words, live-turn-plan.ts) gives Live the preferred response to use as
//    its answer, so Live does not replace it with its own wording from knowledge.
// The preferred response is a step's approved response (portal: "What the assistant says"), or, for a step made from an
// uploaded or imported instant-reply row (step id "reply-..."), its suggested response. Either is used only while every
// figure and claim word in it is still in approved knowledge (the instant reply rule), and an approved response's quotes
// must still be in approved knowledge (conversation-web.ts validateVariant). 2026.12.16v0.81: wording the business wrote
// or saved itself (source 'owner') is approved by the business and said as written, with no knowledge check. Steps that
// run booking tools, and a visitor asking to book, are left to the booking path. Only the PUBLISHED web is used; a draft never reaches
// visitors. The latest published web is read (not the version a conversation started on), so a response saved and
// published while a conversation is open is used on its next message, as an edited instant reply is.
import {normaliseQuestion} from './answer-cache.ts';
import {matchWords,factWords,similarQuestion,paraphraseQuestion,businessContext} from './instant-match.ts';
import {validateVariant,allHold,ownerVariant} from './conversation-web.ts';
import {tenantCapability} from './capabilities.ts';
import {webStepRecord} from './message-source.mjs';
import {supportedNow,closingQuestion,answersAssistantQuestion,answerFirstEnabled,registerWebTriggerSteps} from './answer-first.ts';

export const WEB_CAPABILITY='conversation_web_v1';
const NEGATION=/\b(?:not|no|never|don'?t|doesn'?t|isn'?t|aren'?t|can'?t|cannot|won'?t|without)\b/i;
const text=(value:any)=>String(value??'').replace(/\s+/g,' ').trim();
const rows=(value:any)=>Array.isArray(value)?value:Array.isArray(value?.items)?value.items:[];

// The latest published Conversation Web for a workspace, with its version and that version's questions. Reads go
// through whatever service is passed (chatWithAgent passes its cached configuration reads).
export async function publishedWeb(service:any,workspace:any){
 if(!tenantCapability(workspace,WEB_CAPABILITY))return null;
 const version=rows(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:'published'},'-version',1).catch(()=>[]))[0];
 const graph=version?.conversation_web;
 if(!graph||typeof graph!=='object'||!Array.isArray(graph.nodes)||!Array.isArray(graph.routes))return null;
 const questions=rows(await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:version.version,status:{$in:['published','retired']}},'order',500).catch(()=>[]));
 return {graph,version:Number(version.version)||0,questions};
}

// The steps that can answer: each route's entry step that has trigger lines and runs no booking action (tools).
// 2026.12.16v0.80 (Paul: instant replies, then the Conversation Web, then knowledge): a step whose next step is to offer
// an appointment, a callback or the booking link (its outcome) still answers first. Before this, such a step was
// skipped and the visitor got a knowledge answer instead, and Build with AI sets that outcome by default. The outcome
// is unchanged: the visitor is placed on the step, so a booking that follows uses the step's method, and an offer is
// made under the usual pace rules. A visitor who asks to book still goes to the booking path (bookingAsked).
function answerSteps(graph:any,state:any=null){
 const nodes=new Map((graph?.nodes||[]).map((n:any)=>[n?.id,n]));
 const out:any[]=[];
 for(const route of graph?.routes||[]){
  const node:any=nodes.get(route?.entry);
  if(!node||(Array.isArray(node.tools)&&node.tools.length))continue;
  if(state&&!allHold(node.entry,state))continue;
  const phrases=[...(node.phrases||[]),...(node.aliases||[])].map(text).filter(Boolean);
  if(!phrases.length)continue;
  out.push({route:String(route.id),node,phrases});
 }
 return out;
}

// The step's preferred response, checked against approved knowledge now, or null.
export function preferredResponse(node:any,approvedText:string,{turn=0}:{turn?:number}={}){
 const approved=String(approvedText||'');
 const variants=(Array.isArray(node?.variants)?node.variants:[]).filter((v:any)=>text(v?.text));
 const valid=variants.filter((v:any)=>{
  const ids=[...new Set((Array.isArray(v.evidence)?v.evidence:[]).map((e:any)=>String(e?.source_id||'')))];
  const sources=ids.map(id=>({id,approved:true,archived:false,status:'ready',content:approved}));
  // 2026.12.16v0.81: the business's own wording is approved by the business: said as written, prices included.
  if(ownerVariant(v))return validateVariant(v,{sources,chunks:[]}).valid;
  return validateVariant(v,{sources,chunks:[]}).valid&&supportedNow(String(v.text),approved);
 });
 // 2026.12.16v0.86: the business's own wording is recorded as owner_response, so the turn trace shows who wrote it.
 if(valid.length){const v=valid[Math.abs(Number(turn)||0)%valid.length];return {text:text(v.text),variant:String(v.id||''),kind:ownerVariant(v)?'owner_response':'approved_response'};}
 // An imported instant-reply row keeps its suggested response as an example; it is the business's preferred response.
 if(!variants.length&&String(node?.id||'').startsWith('reply-')){
  const example=(Array.isArray(node.examples)?node.examples:[]).map((e:any)=>text(e?.text)).find((t:string)=>t&&supportedNow(t,approved));
  if(example)return {text:example,variant:'',kind:'imported_response'};
 }
 return null;
}

// The same strict meaning match instant replies use, for a trigger written as a statement too: the same content
// words, the same facts and names, the same negation, and no digit or @ on either side.
function sameMeaning(message:string,phrase:string){
 if(/[\d@]/.test(message)||/[\d@]/.test(phrase))return false;
 if(NEGATION.test(message)!==NEGATION.test(phrase))return false;
 const a=matchWords(message),b=matchWords(phrase);
 if(!a.size||a.size!==b.size||![...a].every(w=>b.has(w)))return false;
 const fa=factWords(message),fb=factWords(phrase);
 if(fa.facts.size!==fb.facts.size||![...fa.facts].every(f=>fb.facts.has(f)))return false;
 const la=new Set(message.toLowerCase().replace(/['’`]/g,'').match(/[\p{L}]+/gu)||[]),lb=new Set(phrase.toLowerCase().replace(/['’`]/g,'').match(/[\p{L}]+/gu)||[]);
 return [...fa.names].every(n=>lb.has(n))&&[...fb.names].every(n=>la.has(n));
}

// 6.1.1: every answer step and its trigger phrases, for the meaning match (meaning-match.ts). The meaning match chooses
// a phrase; the step is then found by that phrase through matchWebTrigger below (exact tier), so the visitor's current
// position (state) and every other rule for which steps can answer still apply.
export const webTriggerSteps=(graph:any)=>answerSteps(graph);
registerWebTriggerSteps(webTriggerSteps);

// The published step whose trigger the message matches, or null. Pure.
export function matchWebTrigger(graph:any,message:string,workspace:any=null,state:any=null){
 const said=text(message);const key=normaliseQuestion(said);
 if(!key||said.length>300)return null;
 const steps=answerSteps(graph,state);if(!steps.length)return null;
 const byPhrase=new Map<string,any>();
 for(const step of steps)for(const phrase of step.phrases)if(!byPhrase.has(phrase))byPhrase.set(phrase,step);
 for(const [phrase,step] of byPhrase)if(normaliseQuestion(phrase)===key)return {...step,phrase,how:'exact'};
 const best=similarQuestion(said,[...byPhrase.keys()]);
 if(best)return {...byPhrase.get(best.question),phrase:best.question,how:'similar'};
 const near=paraphraseQuestion(said,[...byPhrase.keys()],businessContext(workspace));
 if(near)return {...byPhrase.get(near.question),phrase:near.question,how:'paraphrase'};
 for(const [phrase,step] of byPhrase)if(sameMeaning(said,phrase))return {...step,phrase,how:'same_meaning'};
 return null;
}

// The Conversation Web answer for one typed turn, in the same shape as answer-first.ts instantAnswer, or null.
// web: publishedWeb(...). approvedText: () => the approved knowledge text (answer-first.ts approvedTextFor), read only
// when a trigger matched, so a turn with no match costs nothing more.
export async function webAnswer({web,workspace,message,approvedText,turn=0,bookingAsked=false,state=null}:{web:any,workspace:any,message:string,approvedText:()=>Promise<string>,turn?:number,bookingAsked?:boolean,state?:any}){
 if(!answerFirstEnabled()||!web?.graph||bookingAsked)return null;
 const found=matchWebTrigger(web.graph,message,workspace,state);
 if(!found)return null;
 const preferred=preferredResponse(found.node,await approvedText(),{turn});
 if(!preferred)return {skipped:'no_valid_response',entry:{route:found.route,node:found.node.id,version:web.version}};
 const label=text((web.graph.routes||[]).find((r:any)=>r?.id===found.route)?.label)||found.route;
 return {answer:preferred.text,question:found.phrase,how:found.how,variant:preferred.variant,kind:preferred.kind,label,
  entry:{route:found.route,node:String(found.node.id),version:web.version},graph:web.graph,
  // 2026.12.16v0.7.1: the Conversations view names the step from the web that matched (the latest published one),
  // not the conversation's pinned version, where a newly published route does not exist yet.
  record:webStepRecord(web.graph,{route:found.route,node:String(found.node.id)}),questions:web.questions||[]};
}

// The checked preferred responses of a published web, for a live voice call (worked out at call start and again when
// approved knowledge changes), so the per-turn check stays pure. Map of node id to response.
// Every step except one that runs a booking action (tools) is included, so the step the server plan chose for Live can
// use it too. 2026.12.16v0.80: a step with a booking outcome answers first, as in answerSteps.
export function checkedResponses(web:any,approvedText:string){
 const out=new Map<string,any>();
 for(const node of Array.isArray(web?.graph?.nodes)?web.graph.nodes:[]){
  if(!node?.id||(Array.isArray(node.tools)&&node.tools.length))continue;
  const preferred=preferredResponse(node,approvedText);if(preferred)out.set(String(node.id),preferred);
 }
 return out;
}

// Live voice: the Conversation Web reply for the visitor's words, with the same guards as a spoken instant reply
// (answer-first.ts voiceInstantReply): not while a form or times are on screen, not when the words may answer the
// question the last reply asked, and the outstanding question is asked again afterwards unless the visitor only wants
// answers. Pure.
export function voiceWebReply({web,checked,workspace,message,formOpen=false,lastReply='',answerOnly=false,bookingAsked=false,state=null}:{web:any,checked:Map<string,any>|null,workspace:any,message:string,
 formOpen?:boolean,lastReply?:string,answerOnly?:boolean,bookingAsked?:boolean,state?:any}){
 if(!answerFirstEnabled()||!web?.graph||!checked||bookingAsked)return null;
 const found=matchWebTrigger(web.graph,message,workspace,state);
 if(!found)return null;
 const preferred=checked.get(String(found.node.id));
 if(!preferred)return {skipped:'no_valid_response'};
 if(formOpen)return {skipped:'form'};
 const asked=closingQuestion(lastReply);
 if(asked&&answersAssistantQuestion(asked,message))return {skipped:'answering'};
 const answer=preferred.text;
 const follow=asked&&!answerOnly&&!/\?\s*["'”’)]?\s*$/.test(answer)?asked:'';
 return {answer,said:follow?answer+' '+follow:answer,question:found.phrase,how:found.how,web:{route:found.route,node:String(found.node.id),version:web.version,variant:preferred.variant,kind:preferred.kind,
  record:webStepRecord(web.graph,{route:found.route,node:String(found.node.id)})}};
}

// For Live (typed and voice): the preferred response of the step the server plan chose, when it has one that passes
// the checks. Given to Live as the answer to use, instead of "tone and style only".
export const preferredFor=(checked:Map<string,any>|null)=>(node:any)=>checked?.get(String(node?.id||''))?.text||'';
