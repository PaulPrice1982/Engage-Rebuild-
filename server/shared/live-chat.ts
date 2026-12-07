// Typed chat through ChatGPT Live (v0.14). chatWithAgent hands every typed turn here once the conversation, the
// visitor's message and the turn are recorded. Live writes the reply; this module supplies its instructions and
// lookups from this business's own data, and stores the turn exactly as the previous engine did (agent message, facts,
// questions, Conversation Web position, booking state, turn trace with timings), so leads, the responsiveness dashboard
// and Detent Memory keep working. If Live cannot be reached the visitor is told so plainly; no other engine replies.
import {buildInstructions,exampleExchanges,runTool,auditReply,liveModel} from './live-brain.ts';
import {liveTextTurn} from './live-text.ts';
import {recordFacts,factsContext,readState} from './conversation-state.ts';
import {selectRoute,advance,allowedFollowUps,classifyIntent,classifyIntents,webPosition,setWebPosition,webEnabled,guardPosition} from './conversation-web.ts';
import {bookingMethod} from './booking-method.ts';
import {finishTurn,isCurrentRevision} from './conversation-turns.ts';
import {recordAnswers} from './bd.ts';
import {conceptLabel} from './live-labels.ts';
import {liveCorePack} from './live-core.ts';
// v0.7 Detent Actions: one registration call adds this workspace's enabled actions to the Live tools.
import {registerDetentActionTools,detentActionInstructions,finishDetentActionTurn} from './detent-actions-live.ts';

// Tests replace the Live connection with a simulated one; production always uses liveTextTurn.
import {providerStubEnabled,stubLiveTurn} from './provider-stub.ts';
const defaultTurn=()=>providerStubEnabled()?stubLiveTurn():liveTextTurn;
let turnImpl:any=null;
export const useLiveTurn=(fn:any)=>{turnImpl=fn||null;};
export const LIVE_UNAVAILABLE='Sorry, I can’t reply just now. Please try again in a moment.';

// Live handles every typed turn whenever an OpenAI key is configured, unless LIVE_ENGINE=off for the environment.
import {liveEngineEnabled} from './live-switch.ts';
export {liveEngineEnabled};

// Business-confirmed answers from the Instant replies page.
export const approvedAnswers=(workspace:any)=>(Array.isArray(workspace?.instant_replies)?workspace.instant_replies:[])
 .filter((item:any)=>['confirmed','edited'].includes(item?.status)&&item?.question&&item?.answer).map((item:any)=>({question:String(item.question),answer:String(item.answer)}));

// The lookups Live uses, over this business's own data, shared by typed chat and voice. `state` holds what the visitor
// has said; every change is also kept in `ops` so it can be replayed onto the freshly read conversation when saved.
export function liveTools({service,workspace,conversation,engagement,calendarLive,search,channel,visitor}:{service:any,workspace:any,conversation:any,engagement:any,
 calendarLive:boolean,search:(query:string,limit:number)=>Promise<any[]>,channel:'text'|'voice',visitor:()=>{id:string,text:string,at:number}}){
 const self:any={state:readState(conversation),ops:[] as any[],bd:null,position:webPosition(conversation),sources:new Set<string>(),evidence:new Set<string>()};
 const apply=(op:any)=>{self.state=op(self.state);self.ops.push(op);};
 const graph=webEnabled(workspace,engagement)?engagement.meta.conversation_web:null;
 if(graph)self.position=guardPosition(graph,self.position);
 self.graph=graph;self.booking=bookingMethod(engagement?.meta||{},{calendarLive});
 self.run=async(name:string,args:any)=>runTool(name,args,{
  questions:engagement?.questions||[],
  search:async(query:string,limit:number)=>{const chunks=await search(query,limit);for(const chunk of chunks||[]){if(chunk?.source_title)self.sources.add(String(chunk.source_title));if(chunk?.source_id)self.evidence.add(String(chunk.source_id));}return chunks;},
  guidance:(message:string)=>{
   if(!graph)return null;
   const state=self.state,position=self.position;
   const entered=selectRoute(graph,{message,intent:classifyIntent(message),intents:classifyIntents(message),state});
   let route=position.route,node=position.node;
   if(entered&&entered.id!==route){route=entered.id;node=entered.entry;}
   if(!route||!node)return null;
   const step=advance(graph,node,state,{visitorInput:true}).node as any;
   if(!step)return null;
   self.position={...position,route,node:step.id};
   apply((s:any)=>setWebPosition(s,{version:engagement.version,route,node:step.id,stack:position.stack||[]}));
   const example=(step.examples||[]).map((e:any)=>e?.text).find(Boolean)||(step.variants||[]).map((v:any)=>v?.text).find(Boolean)||'';
   return {step:String(step.purpose||'').slice(0,300),ask_next:allowedFollowUps(step,self.state).map(conceptLabel).slice(0,3),
    example_reply_style:String(example).replace(/[£$€]?\s?\d[\d,.:/-]*/g,'[detail]').slice(0,300),...(step.outcome?{booking:step.outcome}:{})};
  },
  record:async(entries:any[])=>{
   const said=visitor();
   apply((s:any)=>recordFacts(s,entries.map(e=>({concept:e.concept,value:e.value,raw:said.text,inputSeq:said.at,reason:'live'})),{messageId:said.id,channel}).state);
   const keyed=entries.filter(e=>e.key);
   if(keyed.length&&engagement)await recordAnswers(service,{workspace,config:engagement,conversationId:conversation.id,messageId:said.id,
    entries:keyed.map(e=>({key:e.key,raw:e.value,rawEvidence:said.text,confidence:0.9,source:'visitor',confirmed:true}))}).catch(()=>[]);
  },
  booking:()=>{
   const node=self.position.node&&graph?(graph.nodes||[]).find((n:any)=>n.id===self.position.node):null;
   const method=node?bookingMethod(engagement?.meta||{},{calendarLive,stepOutcome:String(node.outcome||'')}):self.booking;
   if(method.method==='booking_link'){self.bd={state:'link_offered',bookingLink:{url:method.url,label:method.label},handoff:'accepted'};return {method:'booking_link',tell_visitor:'A booking button is now on their screen.'};}
   if(method.method==='calendar'){self.bd={state:'finding_time',calendar:{live:true},calendarReady:true,handoff:'accepted'};return {method:'calendar',tell_visitor:'Available times are now on their screen to choose from.'};}
   self.bd={state:'details_required',detailsRequired:true,qualifiedForHandoff:true,requestType:'appointment',handoff:'accepted',collectedFields:[]};
   return {method:'callback_request',tell_visitor:'A short form is now on their screen for their details; the team will confirm a time.'};
  },
 });
 return self;
}

// The conversation fields a turn changes, worked out against the freshly read record.
export function liveConversationPatch(fresh:any,live:any){
 return {...(live.ops.length?{conversation_state:live.ops.reduce((next:any,op:any)=>op(next),readState(fresh))}:{}),
  ...(live.bd?{bd_state:live.bd.state,bd_handoff:'accepted',...(live.bd.state==='link_offered'?{booking_link_offered_at:new Date().toISOString()}:{})}:{})};
}

export async function liveChatTurn(ctx:any){
 const {service,workspace,conversation,token,visitorMessage,visitorText,turnKey,inputRevision,history,channel,engagement,guidance,lock,calendarLive,search,started,onAnswerReady,turnId=''}=ctx;
 const live=liveTools({service,workspace,conversation,engagement,calendarLive,search,channel:channel==='voice'?'voice':'text',
  visitor:()=>({id:visitorMessage.id,text:visitorText,at:Date.parse(visitorMessage.created_date)||Date.now()})});
 // Detent Actions load in parallel with the core pack (one cached read), so ordinary replies are not slowed.
 const holding=(text:string)=>{if(typeof onAnswerReady!=='function'||!text)return;try{onAnswerReady({text,answer:text,holding:true,turn:turnKey,turnId,conversationId:conversation.id,sessionToken:token,sources:[]});}catch{}};
 const actionsReady=registerDetentActionTools(live,{service,workspace,conversation,channel:'text',onWaiting:holding,
  visitor:()=>({id:visitorMessage.id,text:visitorText})}).catch(()=>[]);
 const graph=live.graph,booking=live.booking;
 const core=await (ctx.core?Promise.resolve(ctx.core):liveCorePack(service,workspace.id)).catch(()=>'');
 const toolDefinitions=await actionsReady;const tools=live.run;
 const instructions=buildInstructions({workspace,guidance,examples:exampleExchanges(graph),approved:approvedAnswers(workspace),channel:'text',booking,known:factsContext(live.state),core})+detentActionInstructions(live);
 let answer=LIVE_UNAVAILABLE,answerStatus='answer_unavailable',result:any=null;
 try{
  // Live's own holding line ("Bear with me one moment.") is shown at once; the full reply replaces it when ready.
  const onHolding=holding;
  result=await (turnImpl||defaultTurn())({conversationId:conversation.id,apiKey:process.env.OPENAI_API_KEY||'',instructions,history,userText:visitorText,tools,onHolding,toolDefinitions});
  if(result?.reply){answer=result.reply;answerStatus='answered';}
 }catch{result=null;}
 // Earlier replies in this conversation were themselves built from lookups, so a figure from them is not new.
 const earlier=(history||[]).filter((m:any)=>m.role==='agent').map((m:any)=>String(m.content||''));
 const audit=result?auditReply(answer,{lookups:[...result.lookups,core,...earlier],visitor:visitorText,approved:approvedAnswers(workspace).map(a=>a.answer)}):{ok:true,unsupported:[]};
 const grounded=(!!result?.lookups?.length||!!core)&&audit.ok&&answerStatus==='answered';
 // Detent Actions: the reply never claims success unless an action succeeded this turn.
 const actionTurn=finishDetentActionTurn(live,answer);answer=actionTurn.reply;
 const turnTrace={version:2,engine:'live',model:liveModel(),channel,delivery:'live',lookups:(result?.calls||[]).map((c:any)=>c.name),audit,evidence:[...live.evidence].slice(0,20),
  ...(live.position.route?{conversationWeb:{route:live.position.route,node:live.position.node}}:{}),
  ...(actionTurn.trace?{detentActions:actionTurn.trace}:{}),
  timings:{answer_ready_ms:Math.round(Date.now()-started),total_ms:Math.round(Date.now()-started),...(result?.timings?{live_first_text_ms:result.timings.first_text_ms,live_total_ms:result.timings.total_ms}:{})}};
 const reply=await service.entities.Message.create({conversation_id:conversation.id,workspace_id:workspace.id,owner_email:workspace.owner_email,role:'agent',content:answer,sources:[...live.sources],grounded,turn_trace:turnTrace});
 const response={conversationId:conversation.id,sessionToken:token,messageId:reply.id,answer,grounded,sources:[...live.sources],answerStatus,bd:live.bd,questionMessageId:'',answerVersion:'live-v1',responseClass:'verified',...(result?.simulated?{simulated:true}:{})};
 const committed=await lock(async()=>{
  const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>conversation);
  if(!isCurrentRevision(fresh,inputRevision))return false;
  await service.entities.Conversation.update(conversation.id,{message_count:(fresh.message_count||0)+2,preview:visitorText.slice(0,160),
   ...liveConversationPatch(fresh,live),
   chat_turns:finishTurn(fresh.chat_turns,turnKey,{status:'completed',messageId:reply.id,response})});
  return true;
 });
 if(!committed){
  // A newer message replaced this turn: facts the visitor gave are kept; the reply is withdrawn (as the previous engine did).
  await service.entities.Message.delete(reply.id).catch(()=>{});
  await lock(async()=>{const fresh=await service.entities.Conversation.get(conversation.id).catch(()=>conversation);
   await service.entities.Conversation.update(conversation.id,{chat_turns:finishTurn(fresh.chat_turns,turnKey,{status:'superseded'}),message_count:(fresh.message_count||0)+1,
    ...(live.ops.length?{conversation_state:live.ops.reduce((next:any,op:any)=>op(next),readState(fresh))}:{})});});
  return Response.json({error:'A newer message in this conversation replaced this reply.',superseded:true,conversationId:conversation.id},{status:409});
 }
 return Response.json(response);
}
