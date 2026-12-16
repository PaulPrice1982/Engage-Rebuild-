// CH10 authoring, simulation and publication rules for the Conversation Web. Publishing creates a new immutable
// enquiry configuration version: the live settings and questions are copied unchanged and the approved graph
// snapshot is added with a publication record. Existing conversations stay on the version they are pinned to.
import {createHash} from 'node:crypto';
import {validateGraph,selectRoute,advance,allowedFollowUps,selectVariant,classifyIntent,noteVisitorAsked,OWNER_SOURCE,ownerVariant,numbersIn} from './conversation-web.ts';
import {recordFacts,contactStatements,readState} from './conversation-state.ts';
import {list} from './bd.ts';

export const TOOLS=['check_availability','create_booking','send_email','submit_request','handoff'];
export const digest=(value:any)=>createHash('sha256').update(JSON.stringify(value??null)).digest('hex');

// 2026.12.16v0.81 (Paul, 16/12/2026: "the owner's word is approved"): a save from the Conversation Web editor marks the
// business's own wording. A response that is new in this save, or whose wording changed, was written by the business
// in the editor, so it becomes source 'owner' with who saved it and when. A response saved unchanged keeps the
// provenance it already had, whatever the browser sent: an imported response is not made the business's own just by
// saving the draft around it. Pure.
// 2026.12.16v0.86 (answer-order audit): wording the system drafted (Build with AI, a gap suggestion or a suggested flow;
// drafted-text.ts systemDraftedTexts) that is saved exactly as drafted is NOT the business's own: it is left unmarked,
// so it keeps the knowledge checks and an unsupported figure still blocks publishing. Once the business changes the
// wording (even one character), it is its own. `systemDrafted` holds those exact texts, trimmed.
export function stampOwnerVariants(previous:any,next:any,{by,at,systemDrafted=new Set<string>()}:{by:string,at:string,systemDrafted?:Set<string>}){
 if(!next||typeof next!=='object'||!Array.isArray(next.nodes))return next;
 const previousNodes=Array.isArray(previous?.nodes)?previous.nodes:[];
 const before=new Map(previousNodes.map((node:any)=>[node?.id,node]));
 const allBefore=previousNodes.flatMap((node:any)=>Array.isArray(node?.variants)?node.variants:[]);
 // 2026.12.16v0.86: an imported step keeps example wording (from an upload or an instant-reply row) on the step; that
 // wording, copied into a response unchanged, is not the business's own either.
 const examples=new Set<string>();
 for(const node of previousNodes)for(const item of Array.isArray(node?.examples)?node.examples:[]){const t=typeof item==='string'?item:item?.text;if(typeof t==='string'&&t.trim())examples.add(t.trim());}
 const strip=(variant:any)=>{const {source:_source,owner_by:_by,owner_at:_at,...rest}=variant;return rest;};
 const nodes=next.nodes.map((node:any)=>{
  if(!node||typeof node!=='object'||!Array.isArray(node.variants))return node;
  const old:any=before.get(node.id),oldVariants=Array.isArray(old?.variants)?old.variants:[];
  const variants=node.variants.map((variant:any)=>{
   if(!variant||typeof variant!=='object')return variant;
   // 2026.12.16v0.86: the mark is never taken from the browser, whatever the shape of the response.
   const rest=strip(variant);
   if(typeof variant.text!=='string')return rest;
   const same=(item:any)=>item&&typeof item==='object'&&String(item.text)===variant.text;
   // The same wording anywhere in the previous draft keeps its provenance (2026.12.16v0.86: not only in this step, so
   // imported wording moved to a new step stays imported). Unmarked wording wins over marked when both exist.
   const prior=oldVariants.find((item:any)=>same(item)&&item.id===variant.id)||oldVariants.find(same)||allBefore.find((item:any)=>same(item)&&!ownerVariant(item))||allBefore.find(same);
   if(!prior){
    const drafted=systemDrafted.has(variant.text.trim())||examples.has(variant.text.trim());
    return drafted?rest:{...rest,source:OWNER_SOURCE,owner_by:String(by||'').slice(0,200),owner_at:at};
   }
   return ownerVariant(prior)?{...rest,source:OWNER_SOURCE,...(prior.owner_by?{owner_by:prior.owner_by}:{}),...(prior.owner_at?{owner_at:prior.owner_at}:{})}:rest;
  });
  return {...node,variants};
 });
 return {...next,nodes};
}

// 2026.12.16v0.86: the wording in a save that stampOwnerVariants would mark as new (not in the previous graph), trimmed,
// so the server can check which of it the system drafted. Pure.
export function newVariantTexts(previous:any,next:any){
 const before=new Set<string>();
 for(const node of Array.isArray(previous?.nodes)?previous.nodes:[])for(const variant of Array.isArray(node?.variants)?node.variants:[])if(typeof variant?.text==='string')before.add(variant.text);
 const out=new Set<string>();
 for(const node of Array.isArray(next?.nodes)?next.nodes:[])for(const variant of Array.isArray(node?.variants)?node.variants:[])
  if(typeof variant?.text==='string'&&variant.text.trim()&&!before.has(variant.text))out.add(variant.text.trim());
 return [...out].slice(0,500);
}

// 2026.12.16v0.81: a gentle note, never a blocker. The business's own wording is said as written; where it states a
// figure that approved knowledge does not contain, the editor says so, so a typo in a price can be caught.
export function ownerFigureNotes(graph:any,approvedText:string){
 const known=new Set(numbersIn(String(approvedText||'')).map(value=>value.replace(/[£$€%]/g,'')));
 const notes:string[]=[];
 const names=new Map((Array.isArray(graph?.routes)?graph.routes:[]).map((route:any)=>[route?.entry,String(route?.label||'')]));
 for(const node of Array.isArray(graph?.nodes)?graph.nodes:[])for(const variant of Array.isArray(node?.variants)?node.variants:[]){
  if(!ownerVariant(variant))continue;
  const missing=[...new Set(numbersIn(variant.text).filter(value=>!known.has(value.replace(/[£$€%]/g,''))))];
  if(missing.length)notes.push((names.get(node.id)?'"'+names.get(node.id)+'"':'Step "'+String(node.purpose||node.id).slice(0,60)+'"')+' says '+missing.join(', ')+', which is not in your approved knowledge. It is used exactly as you wrote it, so check it is right.');
 }
 return [...new Set(notes)];
}

// Plain-language reasons that stop publication.
export function publicationBlockers({graph,sourceIds,imports=[],published,separation=false,approval=null,revision=0,editor='',publisher='',replies=null}:any){
 const blockers:string[]=[];
 if(!published)blockers.push('Save booking choices in Enquiry setup first. The Conversation Web is published together with them.');
 if(!graph)blockers.push('There is no draft Conversation Web to publish yet.');
 else{
  // 2026.12.16v0.86: wording the business did not write itself (drafted by Build with AI, from a suggestion or an
  // import) that states a figure with no approved evidence cannot be published, as in 6.1. Said plainly first.
  const names=new Map((Array.isArray(graph.routes)?graph.routes:[]).map((route:any)=>[route?.entry,String(route?.label||'')]));
  for(const node of Array.isArray(graph.nodes)?graph.nodes:[])for(const variant of Array.isArray(node?.variants)?node.variants:[]){
   if(!variant||typeof variant.text!=='string'||ownerVariant(variant)||!numbersIn(variant.text).length||(Array.isArray(variant.evidence)&&variant.evidence.length))continue;
   blockers.push((names.get(node.id)?'"'+names.get(node.id)+'"':'Step "'+String(node.purpose||node.id).slice(0,60)+'"')+' says '+[...new Set(numbersIn(variant.text))].join(', ')+' in wording that was drafted for you, and your approved knowledge does not back it. Check the figure: change the wording (it then becomes your own and is said as you write it), or add the figure to your approved knowledge, then publish again.');
  }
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
