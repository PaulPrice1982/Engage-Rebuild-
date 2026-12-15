// Build six: Next-step messages page. The business's own messages, shown word for word after the assistant's answer when
// a visitor's words match one of the triggers (server/shared/next-step-messages.ts), and the assistant's pace (Helpful
// first or Book actively, assistant_behaviour.pace).
//
// Owner and admin users of the workspace, and Detent staff acting for a customer (recorded in the staff audit log). Every
// change is made under the workspace's next-step-messages lock against the list as it is now. Only the calling
// workspace's data is read or changed. Nothing about visitors' words is logged.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {normaliseAssistantBehaviour,readAssistantBehaviour,ASSISTANT_PACES} from '../../shared/assistant-behaviour.mjs';
import {paceOf} from '../../shared/pace.ts';
import {nextStepMessages,saveNextStepMessage,setStatus,rollbackNextStep,publishProblems,findClashes,withNextStepLock,matchNextStep,nearMisses,
 chooseNextStep,NEXT_STEP_LIMITS,nextStepSaveProblem,type NextStepMessage} from '../../shared/next-step-messages.ts';

const CONVERSATIONS=500;
const SAMPLES=5;
const rows=(result:any)=>Array.isArray(result)?result:result?.items||[];

// The clashes that involve one message (both sides named), for the save response.
const clashesFor=(list:NextStepMessage[],id:string)=>findClashes(list).filter(c=>c.a===id||c.b===id);

// Coverage: the visitor messages of the last 500 conversations, newest first, run through the matcher (live and draft).
async function coverage(service:any,workspace:any){
 const conversations=rows(await service.entities.Conversation.filter({workspace_id:workspace.id},'-created_date',CONVERSATIONS).catch(()=>[]));
 const ids=conversations.map((c:any)=>c.id);
 const messages=ids.length?rows(await service.entities.Message.filter({workspace_id:workspace.id,role:'visitor',conversation_id:{$in:ids}},'-created_date',10000).catch(()=>[])):[];
 const list=nextStepMessages(workspace);
 const per=new Map(list.map(m=>[m.id,{id:m.id,name:m.name,count:0,samples:[] as string[]}]));
 const near:any[]=[];const unmatched:string[]=[];
 for(const row of messages){
  const text=String(row?.content||'').trim();if(!text)continue;
  const hit=matchNextStep(workspace,text,{includeDrafts:true});
  if(hit){const entry=per.get(hit.message.id)!;entry.count++;if(entry.samples.length<SAMPLES&&!entry.samples.includes(text))entry.samples.push(text.slice(0,300));continue;}
  const miss=nearMisses(workspace,text,{includeDrafts:true,limit:1})[0];
  if(miss){if(near.length<50)near.push({text:text.slice(0,300),...miss});}
  else if(unmatched.length<20&&!unmatched.includes(text))unmatched.push(text.slice(0,300));
 }
 return {per_message:[...per.values()],near_misses:near,unmatched_sample:unmatched};
}

// Report: for each message, how often it was sent in the period, the links clicked in it, and the conversations where a
// lead, request or booking followed it.
async function report(service:any,workspace:any,days:number){
 const since=Date.now()-days*86400000;
 const conversations=rows(await service.entities.Conversation.filter({workspace_id:workspace.id},'-created_date',5000).catch(()=>[]));
 const list=nextStepMessages(workspace);
 const per=new Map(list.map(m=>[m.id,{id:m.id,name:m.name,fired:0,clicks:new Map<string,number>(),conversations_with_lead_after:0}]));
 const leadAt=async(conversation:any)=>{
  if(conversation.lead_id){const lead=await service.entities.LeadRequest.get(conversation.lead_id).catch(()=>null);if(lead?.created_date)return Date.parse(lead.created_date);}
  const callback=Array.isArray(conversation.callback_request_ids)?conversation.callback_request_ids[0]:'';
  if(callback){const request=await service.entities.CallbackRequest.get(callback).catch(()=>null);if(request?.created_date)return Date.parse(request.created_date);}
  if(conversation.booking_link_clicked_at)return Date.parse(conversation.booking_link_clicked_at);
  return conversation.lead_id||callback||conversation.bd_state==='requested'?Infinity:NaN;
 };
 for(const conversation of conversations){
  const sent=(Array.isArray(conversation?.next_step_state?.sent)?conversation.next_step_state.sent:[]).filter((s:any)=>Date.parse(s?.at)>=since);
  const clicks=(Array.isArray(conversation?.next_step_clicks)?conversation.next_step_clicks:[]).filter((c:any)=>Date.parse(c?.at)>=since);
  if(!sent.length&&!clicks.length)continue;
  for(const click of clicks){const entry=per.get(String(click.id));if(entry)entry.clicks.set(String(click.url),(entry.clicks.get(String(click.url))||0)+1);}
  if(!sent.length)continue;
  const after=await leadAt(conversation);
  for(const s of sent){const entry=per.get(String(s.id));if(!entry)continue;entry.fired++;
   // A lead whose time is unknown (Infinity) counts as after: it is recorded on the conversation the message was sent in.
   if(Number.isFinite(after)?after>=Date.parse(s.at):after===Infinity)entry.conversations_with_lead_after++;}
 }
 return {per_message:[...per.values()].map(e=>({id:e.id,name:e.name,fired:e.fired,clicks:[...e.clicks.entries()].map(([url,count])=>({url,count})).sort((a,b)=>b.count-a.count),conversations_with_lead_after:e.conversations_with_lead_after}))};
}

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req);
  const user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in to manage next-step messages.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  const auth:any=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const service=base44.asServiceRole;
  const workspace=auth.workspace;
  const actor=String(user.email||'');
  const now=new Date().toISOString();
  const staff=user.role==='admin';
  const audit=(action:string,after:any,reason:string)=>staff?recordStaffAudit(service,{workspaceId:workspace.id,actor,action,after,reason}).catch(()=>{}):Promise.resolve();
  const write=async(change:(list:NextStepMessage[],latest:any)=>any)=>withNextStepLock(service,workspace,async(latest:any)=>{
   const outcome=await change(nextStepMessages(latest),latest);
   if(outcome?.error)return outcome;
   await service.entities.Workspace.update(workspace.id,{next_step_messages:outcome.list});
   return outcome;});
  const ids=(value:any)=>[...new Set((Array.isArray(value)?value:[value]).map((v:any)=>String(v||'')).filter(Boolean))].slice(0,NEXT_STEP_LIMITS.messages);

  if(body.action==='list')return Response.json({messages:nextStepMessages(workspace),pace:paceOf(await readAssistantBehaviour(service,workspace).catch(()=>workspace.assistant_behaviour))});

  if(body.action==='save'){
   const raw=body.message&&typeof body.message==='object'?body.message:null;
   if(!raw)return Response.json({error:'Nothing to save.'},{status:400});
   // Build six audit: checked here, not cut to fit (shared/next-step-messages.ts nextStepSaveProblem).
   const problem=nextStepSaveProblem(raw);if(problem)return Response.json({error:problem},{status:400});
   const outcome:any=await write((list)=>{try{return saveNextStepMessage(list,raw,{actor,now});}catch(error:any){return {error:error?.message||'The message could not be saved.',status:error?.status||400};}});
   if(outcome.error)return Response.json({error:outcome.error},{status:outcome.status||400});
   await audit('next_step_message_save',{id:outcome.saved.id,version:outcome.saved.version},'Next-step message saved for the customer');
   return Response.json({message:outcome.saved,clashes:clashesFor(outcome.list,outcome.saved.id)});
  }

  if(body.action==='publish'||body.action==='pause'){
   const id=String(body.id||'');const status=body.action==='publish'?'live':'paused';
   const outcome:any=await write((list)=>{const current=list.find(m=>m.id===id);if(!current)return {error:'That message was not found.',status:404};
    const problems=status==='live'?publishProblems(current):[];if(problems.length)return {error:problems.join(' '),status:400};
    return {list:setStatus(list,[id],status,{actor,now})};});
   if(outcome.error)return Response.json({error:outcome.error},{status:outcome.status});
   await audit('next_step_message_'+body.action,{id},'Next-step message '+(status==='live'?'published':'paused')+' for the customer');
   const message=outcome.list.find((m:NextStepMessage)=>m.id===id);
   return Response.json({message,clashes:clashesFor(outcome.list,id)});
  }

  if(body.action==='bulk_status'){
   const wanted=ids(body.ids);const status=String(body.status||'');
   if(!['draft','live','paused'].includes(status))return Response.json({error:'Choose draft, live or paused.'},{status:400});
   const outcome:any=await write((list)=>{const blocked=status==='live'?list.filter(m=>wanted.includes(m.id)&&publishProblems(m).length).map(m=>m.id):[];
    return {list:setStatus(list,wanted.filter(id=>!blocked.includes(id)),status as any,{actor,now}),blocked};});
   await audit('next_step_message_bulk_status',{ids:wanted,status},'Next-step messages changed for the customer');
   return Response.json({messages:outcome.list,...(outcome.blocked?.length?{not_changed:outcome.blocked}:{})});
  }

  if(body.action==='delete'){
   const wanted=ids(body.ids);
   const outcome:any=await write((list)=>({list:list.filter(m=>!wanted.includes(m.id))}));
   await audit('next_step_message_delete',{ids:wanted},'Next-step messages deleted for the customer');
   return Response.json({messages:outcome.list});
  }

  if(body.action==='rollback'){
   const id=String(body.id||'');
   const outcome:any=await write((list)=>rollbackNextStep(list,id,Number(body.version),{actor,now})||{error:'That version was not found.',status:404});
   if(outcome.error)return Response.json({error:outcome.error},{status:outcome.status});
   await audit('next_step_message_rollback',{id,version:Number(body.version)},'Next-step message restored for the customer');
   return Response.json({message:outcome.saved,clashes:clashesFor(outcome.list,id)});
  }

  if(body.action==='test'){
   const text=String(body.text||'').slice(0,2000);
   const history=(Array.isArray(body.history)?body.history:[]).map((t:any)=>String(t||'').slice(0,2000)).slice(-50);
   // The earlier visitor messages are replayed so after_repeats counts and the once-per-conversation and gap rules apply
   // as they would in a real conversation. Drafts are included, as in Try assistant.
   let conversation:any={};let turn=0;
   for(const earlier of history){turn++;const step=chooseNextStep(workspace,conversation,earlier,{turn,includeDrafts:true});conversation={...conversation,next_step_state:step.state};}
   const choice:any=chooseNextStep(workspace,conversation,text,{turn:turn+1,includeDrafts:true});
   const hit=choice.message?{message:choice.message,trigger:choice.trigger,score:choice.score}:matchNextStep(workspace,text,{includeDrafts:true});
   const matchedId=hit?.message?.id||choice.matchedId||'';
   const matched=matchedId?nextStepMessages(workspace).find(m=>m.id===matchedId):null;
   const match=matched?{id:matched.id,name:matched.name,trigger:hit?.trigger||choice.trigger,score:hit?.score??choice.score,timing:matched.timing,would_fire:!!choice.message,reason:choice.reason}:null;
   return Response.json({match,near_misses:match?[]:nearMisses(workspace,text,{includeDrafts:true}),...(match?{}:{reason:choice.reason})});
  }

  if(body.action==='coverage')return Response.json(await coverage(service,workspace));

  if(body.action==='report'){
   const days=[7,30,90].includes(Number(body.days))?Number(body.days):30;
   return Response.json({days,...await report(service,workspace,days)});
  }

  if(body.action==='set_pace'){
   const pace=String(body.pace||'');
   if(!ASSISTANT_PACES.some((p:any)=>p.value===pace))return Response.json({error:'Choose Helpful first or Book actively.'},{status:400});
   const updated:any=await withNextStepLock(service,workspace,async(latest:any)=>{
    // The settings as the assistant reads them now (the published setup when the workspace has none of its own), with
    // only the pace changed.
    const current=await readAssistantBehaviour(service,latest);
    const assistant_behaviour=normaliseAssistantBehaviour({...current,pace});
    await service.entities.Workspace.update(workspace.id,{assistant_behaviour});return assistant_behaviour;});
   await audit('assistant_pace_change',{pace},'Assistant pace changed for the customer');
   return Response.json({pace:paceOf(updated)});
  }

  return Response.json({error:'Unknown action.'},{status:400});
 }catch{return Response.json({error:'Next-step messages could not be updated. Please try again.'},{status:500});}
}
