// Detent Memory for the business: what the assistant has learned from its own conversations (server/shared/detent-memory.ts).
// get: the stored memory. refresh: rebuild it now from recent conversations, then pre-answer any newly learned questions.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {activeConfig} from '../../shared/bd.ts';
import {refreshMemory} from '../../shared/detent-memory.ts';

const view=(memory:any)=>memory?{updated_at:memory.updated_at||'',window_days:memory.window_days||0,conversations:memory.conversations||0,
 learned_questions:(memory.learned_questions||[]).slice(0,30),adjustments:memory.adjustments||[]}:null;

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req);
  const user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in to see Detent Memory.'},{status:401});
  const body=await req.json().catch(()=>({}));
  const service=base44.asServiceRole;
  const auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const workspace=auth.workspace;
  if(body.action==='get')return Response.json({memory:view(workspace.detent_memory)});
  if(body.action==='refresh'){
   const config=await activeConfig(service,workspace.id).catch(()=>null);
   const {memory,newQuestions}=await refreshMemory(service,workspace,{config});
   if(newQuestions)await import('../../shared/speech-prewarm.ts').then(m=>m.scheduleAnswerWarm(service,{...workspace,detent_memory:memory})).catch(()=>{});
   return Response.json({memory:view(memory),newQuestions});
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch{return Response.json({error:'Detent Memory could not be loaded. Please try again.'},{status:500});}
}
