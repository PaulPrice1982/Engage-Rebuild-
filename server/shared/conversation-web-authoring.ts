// CH10 authoring, simulation and publication rules for the Conversation Web. Publishing creates a new immutable
// enquiry configuration version: the live settings and questions are copied unchanged and the approved graph
// snapshot is added with a publication record. Existing conversations stay on the version they are pinned to.
import {createHash} from 'node:crypto';
import {validateGraph,selectRoute,advance,allowedFollowUps,selectVariant,classifyIntent,noteVisitorAsked} from './conversation-web.ts';
import {recordFacts,contactStatements,readState} from './conversation-state.ts';
import {list} from './bd.ts';

export const TOOLS=['check_availability','create_booking','send_email','submit_request','handoff'];
export const digest=(value:any)=>createHash('sha256').update(JSON.stringify(value??null)).digest('hex');

// Plain-language reasons that stop publication.
export function publicationBlockers({graph,sourceIds,imports=[],published,separation=false,approval=null,revision=0,editor='',publisher='',replies=null}:any){
 const blockers:string[]=[];
 if(!published)blockers.push('Save booking choices in Enquiry setup first. The Conversation Web is published together with them.');
 if(!graph)blockers.push('There is no draft Conversation Web to publish yet.');
 else{
  blockers.push(...validateGraph(graph,{sourceIds}).errors);
  for(const node of graph.nodes||[])if(node.tools!==undefined&&(!Array.isArray(node.tools)||node.tools.some((t:any)=>!TOOLS.includes(t))))blockers.push('Node '+node.id+' uses an action that is not available.');
  // Spec v3.1 FLOW-02d: a step linked to a Suggested quick reply needs that reply to still be active (accepted, not removed).
  if(Array.isArray(replies)){const active=new Set(replies.filter((r:any)=>r?.proposal_id&&['confirmed','edited'].includes(r.status)).map((r:any)=>r.proposal_id));
   for(const node of graph.nodes||[])for(const id of Array.isArray(node.linked_reply_ids)?node.linked_reply_ids:[])if(!active.has(id))blockers.push('Step '+node.id+' is linked to a quick reply that is no longer active. Accept it again on the Instant replies page, or remove the link.');}
 }
 for(const job of imports)for(const item of job?.proposal?.items||[])if(item.kind==='conflict'&&!(job.resolved_items||[]).includes(item.id)&&(job.merged_items||[]).length)
  blockers.push('A transcript you used ('+job.file_name+') states '+(item.figures||[]).join(', ')+', which your approved knowledge does not contain. Review it and mark it resolved before publishing.');
 if(separation){
  if(!approval||approval.revision!==revision||approval.digest!==digest(graph))blockers.push('This draft needs to be approved before it is published.');
  else if(approval.by===editor)blockers.push('The draft must be approved by someone other than the person who last edited it.');
  if(approval&&publisher&&approval.by===publisher&&publisher===editor)blockers.push('The draft cannot be edited, approved and published by the same person.');
 }
 return [...new Set(blockers)];
}

// Copy the live version and add (or remove) the Conversation Web snapshot as a new published version.
export async function publishVersion(service:any,workspace:any,email:string,{graph,publication}:any){
 const live=list(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:'published'},'-version',1))[0];
 if(!live)throw Object.assign(Error('Save booking choices in Enquiry setup first.'),{status:409});
 const versions=list(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id},'-version',500));
 const version=versions.reduce((max:number,item:any)=>Math.max(max,Number(item.version)||0),0)+1;
 const questions=list(await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:live.version,status:{$in:['published','retired']}},'order',500));
 const {id:_id,created_date:_c,updated_date:_u,created_by:_cb,created_by_id:_cbi,version:_v,status:_s,transcript_imports:_t,conversation_web_revision:_r,...settings}=live;
 await service.entities.BDQuestion.updateMany({workspace_id:workspace.id,status:'published'},{$set:{status:'retired'}});
 await service.entities.BDConfigVersion.updateMany({workspace_id:workspace.id,status:'published'},{$set:{status:'retired'}});
 await service.entities.BDQuestion.bulkCreate(questions.map((q:any)=>{const {id:_qi,created_date:_qc,updated_date:_qu,created_by:_qcb,created_by_id:_qcbi,...row}=q;return {...row,config_version:version,status:'published'};}));
 await service.entities.BDConfigVersion.create({...settings,version,status:'published',published_at:new Date().toISOString(),published_by:email,
  conversation_web:graph,conversation_web_publication:publication});
 return version;
}

// Live Conversation Web fields to keep when the enquiry questions are republished or rolled back.
export async function liveWebFields(service:any,workspaceId:string){
 const live=list(await service.entities.BDConfigVersion.filter({workspace_id:workspaceId,status:'published'},'-version',1))[0];
 return live?.conversation_web?{conversation_web:live.conversation_web,conversation_web_publication:live.conversation_web_publication||null}:{};
}

// Run a draft against example messages. Nothing is written: tool steps are labelled as simulated and no booking,
// email, lead or message is created. Responses use the same evidence checks as live conversations.
export function simulate(graph:any,messages:string[],{sources=[],chunks=[]}:any={}){
 let state=readState(null),route='',node='';const steps:any[]=[];
 for(const [index,message] of (Array.isArray(messages)?messages:[]).slice(0,20).entries()){
  const text=String(message||'').slice(0,1200),intent=classifyIntent(text);
  const facts=contactStatements(text).filter(item=>item.value).map(item=>({concept:item.concept,value:item.value}));
  if(facts.length)state=recordFacts(state,facts,{channel:'simulation'}).state;
  state=noteVisitorAsked(state,text);
  const entered=selectRoute(graph,{message:text,intent,state});
  if(entered&&entered.id!==route){route=entered.id;node=entered.entry;}
  const current=route?advance(graph,node,state,{visitorInput:!entered}).node:null;
  if(current)node=current.id;
  const variant=current?selectVariant(current,{sources,chunks,turn:index}):null;
  steps.push({message:text,intent,route:route||null,node:node||null,
   response:variant?{text:variant.text,variant:variant.id||'',evidence:(variant.evidence||[]).map((e:any)=>e.source_id)}:null,
   response_status:variant?'approved_response':current?.variants?.length?'no_valid_response':'answered_from_knowledge',
   follow_ups:current?allowedFollowUps(current,state):[],
   tools:(current?.tools||[]).map((tool:string)=>({tool,outcome:'simulated',side_effects:false}))});
 }
 return {simulated:true,steps};
}
